import { randomUUID } from "node:crypto";
import type { XRelayGatewayRequest, XRelayGatewayState, XRelayResult } from "@openbot/contracts/ipc";
import { decodeRecord, requiredString } from "@openbot/contracts/ipc-decoding";
import { Effect } from "effect";
import { BrowserWindow, dialog, net, type Session, session } from "electron";
import { runCauseEffect } from "../backend/effect-boundary";
import { readLimitedBody } from "../backend/limited-body";
import type { XRelayDependencies } from "./ipc/x-relay-handlers";
import { gatewayAccounts, gatewayCallback, gatewayIssuer, gatewayProviders } from "./x-relay-gateway-data";

type GatewayDependencies = Pick<XRelayDependencies, "translate" | "openExternal" | "getOwner" | "sessionSignal">;
type Pending = { issuer: URL; expires: number; device?: string };
type Connection = {
  owner: string;
  signal: AbortSignal;
  partition: Session;
  window?: BrowserWindow;
  pending?: Pending;
  state: XRelayGatewayState;
  abort: AbortController;
  dispose: () => void;
};

function offline(): XRelayGatewayState {
  return { status: "offline", origin: "", providers: [], accounts: [] };
}

function connect(origin: string, owner: string, signal: AbortSignal): Connection {
  const partition = session.fromPartition(`x-relay-${randomUUID()}`, { cache: false });
  const abort = new AbortController();
  partition.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  partition.setPermissionCheckHandler(() => false);
  partition.on("will-download", (event) => event.preventDefault());
  partition.webRequest.onBeforeRequest((request, done) => {
    const url = URL.parse(request.url);
    done({
      cancel: abort.signal.aborted || !url || url.origin !== origin || !["https:", "http:"].includes(url.protocol),
    });
  });
  const connection: Connection = {
    owner,
    signal,
    partition,
    abort,
    state: { ...offline(), origin, status: "login" },
    dispose: () => {
      signal.removeEventListener("abort", connection.dispose);
      abort.abort();
      if (connection.window && !connection.window.isDestroyed()) connection.window.destroy();
      connection.pending = undefined;
      connection.state = offline();
      void partition.closeAllConnections().catch(() => undefined);
      void partition.clearData().catch(() => undefined);
    },
  };
  signal.addEventListener("abort", connection.dispose, { once: true });
  return connection;
}

async function showDashboard(c: Connection, request: Extract<XRelayGatewayRequest, { op: "dashboard" }>) {
  const url = new URL("/dashboard/llm-gateway", c.state.origin);
  if (request.providerId) {
    if (!c.state.providers.some((p) => p.id === request.providerId)) throw new Error();
    url.searchParams.set("page", `/providers/${request.providerId}`);
  } else if (request.page && request.page !== "overview") url.searchParams.set("page", `/${request.page}`);
  if (!c.window || c.window.isDestroyed()) {
    const win = new BrowserWindow({
      width: 1120,
      height: 800,
      autoHideMenuBar: true,
      webPreferences: {
        session: c.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        devTools: false,
      },
    });
    c.window = win;
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const blockNavigation = (event: { url: string; preventDefault: () => void }) => {
      if (URL.parse(event.url)?.origin !== c.state.origin) event.preventDefault();
    };
    win.webContents.on("will-frame-navigate", blockNavigation);
    win.webContents.on("will-redirect", blockNavigation);
    win.on("closed", () => {
      if (c.window === win) c.window = undefined;
    });
  }
  c.window.show();
  c.window.focus();
  await c.window.loadURL(url.href);
}

function clearFlow(c: Connection, status: XRelayGatewayState["status"]) {
  c.pending = undefined;
  delete c.state.userCode;
  c.state.status = status;
}

async function call<T>(
  c: Connection,
  path: string,
  decode: (input: unknown) => T,
  body?: { code?: string; state?: string },
): Promise<T> {
  const response = await c.partition.fetch(`${c.state.origin}/llm-gateway/api/providers${path}`, {
    credentials: "include",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([c.abort.signal, AbortSignal.timeout(60000)]),
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: c.state.origin },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (response.status === 401) {
    c.pending = undefined;
    c.state = { ...offline(), origin: c.state.origin, status: c.state.status === "login" ? "login" : "expired" };
    throw new LoginRequired();
  }
  if (!response.ok) throw new Error();
  const bytes = await runCauseEffect(readLimitedBody(response, 2 * 1024 * 1024, () => ({ cause: new Error() })));
  c.abort.signal.throwIfAborted();
  return decode(JSON.parse(bytes.toString("utf8")));
}

class LoginRequired extends Error {}

async function refresh(c: Connection) {
  const providers = await call(c, "", gatewayProviders);
  const providerId = providers.find((p) => p.id === c.state.providerId)?.id;
  const accounts = providerId ? await call(c, `/${providerId}/accounts`, gatewayAccounts) : [];
  const added =
    providers.find((p) => p.id === providerId)?.count !== c.state.providers.find((p) => p.id === providerId)?.count;
  if (!providerId || !c.pending || added) clearFlow(c, "ready");
  else if (Date.now() >= c.pending.expires) clearFlow(c, "expired");
  c.state = { ...c.state, providers, accounts, providerId };
}

function gatewayRedirect(c: Connection) {
  return new Promise<string>((resolve, reject) => {
    const signal = AbortSignal.any([c.abort.signal, AbortSignal.timeout(15000)]);
    signal.throwIfAborted();
    const request = net.request({
      url: `${c.state.origin}/llm-gateway/oauth/start`,
      session: c.partition,
      useSessionCookies: true,
      redirect: "manual",
    });
    const fail = () => {
      reject(new Error());
      request.abort();
    };
    signal.addEventListener("abort", fail, { once: true });
    request.once("close", () => signal.removeEventListener("abort", fail));
    request.once("error", () => reject(new Error()));
    request.once("response", fail);
    request.once("redirect", (_status, _method, url) => {
      resolve(url);
      request.abort();
    });
    request.end();
  });
}

async function start(c: Connection, id: string) {
  const provider = c.state.providers.find((p) => p.id === id);
  if (
    !provider ||
    provider.isCustom ||
    !["device-code", "oauth-redirect"].includes(provider.flow ?? "") ||
    (provider.limit !== null && provider.count >= provider.limit)
  )
    throw new Error();
  clearFlow(c, "ready");
  const data = await call(c, `/${id}/accounts/add`, (input) => decodeRecord(input, "sign-in"), {});
  c.abort.signal.throwIfAborted();
  if (id !== c.state.providerId) c.state.accounts = [];
  c.state.providerId = id;
  const expires = Date.now() + 1000 * (typeof data.expires_in === "number" ? Math.min(data.expires_in, 3600) : 600);
  if (provider.flow === "device-code" && data.step === "device_flow") {
    const issuer = gatewayIssuer(id, data.verification_uri_complete || data.verification_uri);
    const device = requiredString(data, "device_code");
    if (!device || device.length > 4096) throw new Error();
    if (typeof data.user_code === "string" && /^[a-zA-Z0-9 -]{1,64}$/.test(data.user_code) && data.user_code !== device)
      c.state.userCode = data.user_code;
    c.pending = { issuer, device, expires };
    c.state.status = "device";
    return;
  }
  if (provider.flow !== "oauth-redirect") throw new Error();
  let target = data.redirectUrl;
  if (target === "/oauth/start" && id === "antigravity") {
    target = await gatewayRedirect(c);
  }
  c.pending = { issuer: gatewayIssuer(id, target), expires };
  c.state.status = "oauth";
}

export function createXRelayGateway(d: GatewayDependencies) {
  let current: Connection | undefined;
  let active: symbol | undefined;
  const confirm = async (origin: string, external: boolean) =>
    (
      await dialog.showMessageBox({
        type: "question",
        title: d.translate("customProvider.xRelay.title"),
        message: d.translate(external ? "customProvider.xRelay.gatewayOpen" : "customProvider.xRelay.gatewayConfirm"),
        detail: origin,
        buttons: [d.translate("common.cancel"), d.translate("common.continue")],
        defaultId: 0,
        cancelId: 0,
      })
    ).response === 1;
  return async (request: XRelayGatewayRequest, owner: string, signal: AbortSignal): Promise<XRelayResult> => {
    const operation = Symbol();
    const valid = () =>
      active === operation && !signal.aborted && d.getOwner() === owner && d.sessionSignal() === signal;
    const failed = () => ({ error: d.translate("customProvider.xRelay.gatewayFailed") });
    if (current && (current.owner !== owner || current.signal !== signal || current.abort.signal.aborted)) {
      current.dispose();
      current = undefined;
    }
    if (request.op === "logout" || (request.op === "cancel" && active)) {
      active = undefined;
      current?.dispose();
      current = undefined;
      return { gateway: offline() };
    }
    if (active || signal.aborted) return failed();
    active = operation;
    try {
      if (request.op === "login") {
        if (!(await confirm(request.origin, false)) || !valid())
          return { error: d.translate("customProvider.xRelay.denied") };
        if (current?.state.origin !== request.origin) {
          current?.dispose();
          current = connect(request.origin, owner, signal);
        }
      }
      const c = current;
      if (!c) return { gateway: offline() };
      await runCauseEffect(
        Effect.tryPromise({
          try: async () => {
            if (request.op === "login" || request.op === "dashboard") {
              await showDashboard(c, request.op === "login" ? { op: "dashboard" } : request);
            } else if (request.op === "refresh") {
              await refresh(c);
            } else if (request.op === "cancel") {
              if (c.pending) clearFlow(c, "ready");
              else if (c.state.status === "login") c.dispose();
            } else if (request.op === "accounts") {
              if (!c.state.providers.some((p) => p.id === request.providerId)) throw new Error();
              const accounts = await call(c, `/${request.providerId}/accounts`, gatewayAccounts);
              if (request.providerId !== c.state.providerId) clearFlow(c, "ready");
              c.state = { ...c.state, accounts, providerId: request.providerId };
            } else if (request.op === "start") {
              await start(c, request.providerId);
            } else {
              const pending = c.pending;
              const id = c.state.providerId;
              if (!pending || !id) throw new Error();
              if (Date.now() >= pending.expires) return clearFlow(c, "expired");
              if (request.op === "open") {
                if ((await confirm(pending.issuer.origin, true)) && valid() && current === c && c.pending === pending)
                  await d.openExternal(pending.issuer.href);
                return;
              }
              if (request.op === "verify" && pending.device) {
                const result = await call(
                  c,
                  `/${id}/device-status?device_code=${encodeURIComponent(pending.device)}`,
                  (input) => decodeRecord(input, "verification"),
                );
                if (result.status === "pending") {
                  c.state.status = "pending";
                  return;
                }
                if (result.status === "expired") return clearFlow(c, "expired");
                if (result.status !== "success") throw new Error();
              } else if (request.op === "complete" && !pending.device) {
                const payload = gatewayCallback(request.callback, pending.issuer);
                const result = await call(
                  c,
                  `/${id}/accounts/add`,
                  (input) => decodeRecord(input, "exchange"),
                  payload,
                );
                if (result.success !== true) throw new Error();
              } else throw new Error();
              clearFlow(c, "ready");
              await refresh(c);
            }
          },
          catch: (cause) => ({ cause: cause instanceof LoginRequired ? cause : new Error() }),
        }),
      );
      return valid() && current === c ? { gateway: c.state } : failed();
    } catch (error) {
      if (error instanceof LoginRequired && current && valid()) return { gateway: current.state };
      return failed();
    } finally {
      if (active === operation) active = undefined;
    }
  };
}
