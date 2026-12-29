import { randomUUID } from "node:crypto";
import type { XRelayGatewayRequest, XRelayGatewayState, XRelayResult } from "@openbot/contracts/ipc";
import { decodeRecord, requiredString } from "@openbot/contracts/ipc-decoding";
import { Effect } from "effect";
import { BrowserWindow, dialog, net, type Session, session } from "electron";
import { runCauseEffect } from "../backend/effect-boundary";
import { readLimitedBody } from "../backend/limited-body";
import type { XRelayDependencies } from "./ipc/x-relay-handlers";
import {
  gatewayAccounts,
  gatewayCallback,
  gatewayIssuer,
  gatewayProviderPage,
  gatewayProviders,
} from "./x-relay-gateway-data";

import { startXRelayRuntime, type XRelayRuntime } from "./x-relay-runtime";

type GatewayDependencies = Pick<XRelayDependencies, "translate" | "openExternal" | "getOwner" | "sessionSignal"> & {
  startRuntime?: typeof startXRelayRuntime;
};
type Pending = { issuer: URL; expires: number; device?: string };
type Connection = {
  owner: string;
  signal: AbortSignal;
  partition: Session;
  window?: BrowserWindow;
  pending?: Pending;
  state: XRelayGatewayState;
  abort: AbortController;
  dispose: () => Promise<void>;
};

function offline(): XRelayGatewayState {
  return { status: "offline", origin: "", providers: [], accounts: [] };
}

function connect(runtime: XRelayRuntime, owner: string, signal: AbortSignal): Connection {
  const { origin } = runtime;
  const partition = session.fromPartition(`x-relay-${randomUUID()}`, { cache: false });
  const abort = new AbortController();
  const trusted = (value: string) =>
    !abort.signal.aborted && !runtime.signal.aborted && URL.parse(value)?.origin === origin;
  partition.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  partition.setPermissionCheckHandler(() => false);
  partition.on("will-download", (event, item, contents) => {
    const url = URL.parse(item.getURL());
    if (
      !url ||
      !trusted(url.href) ||
      url.pathname !== "/api/metrics/export" ||
      item.getMimeType() !== "text/csv" ||
      !/^nougate-usage-(24h|7d|14d|30d|60d|90d)\.csv$/.test(item.getFilename()) ||
      item.getURLChain().length !== 1 ||
      contents !== connection.window?.webContents ||
      URL.parse(contents.getURL())?.pathname !== "/frontend/tokens"
    ) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({ defaultPath: "x-relay-usage.csv" });
  });
  partition.webRequest.onBeforeRequest((request, done) => done({ cancel: !trusted(request.url) }));
  partition.webRequest.onBeforeSendHeaders((request, done) => {
    if (!trusted(request.url)) return done({ cancel: true });
    done({ requestHeaders: { ...request.requestHeaders, "X-Rakitron-Session": runtime.secret } });
  });
  const connection: Connection = {
    owner,
    signal,
    partition,
    abort,
    state: { ...offline(), origin, status: "ready" },
    dispose: () => {
      if (!abort.signal.aborted) {
        signal.removeEventListener("abort", cleanup);
        runtime.signal.removeEventListener("abort", cleanup);
        abort.abort();
        if (connection.window && !connection.window.isDestroyed()) connection.window.destroy();
        connection.pending = undefined;
        connection.state = offline();
        void partition.closeAllConnections().catch(() => undefined);
        void partition.clearData().catch(() => undefined);
      }
      return runtime.stop();
    },
  };
  function cleanup() {
    void connection.dispose();
  }
  signal.addEventListener("abort", cleanup, { once: true });
  runtime.signal.addEventListener("abort", cleanup, { once: true });
  return connection;
}

async function showDashboard(
  c: Connection,
  request: Extract<XRelayGatewayRequest, { op: "dashboard" }>,
  open: (issuer: URL) => Promise<void>,
) {
  const url = new URL("/frontend/", c.state.origin);
  if (request.providerId) {
    if (!c.state.providers.some((p) => p.id === request.providerId)) throw new Error();
    url.pathname += "providers/" + request.providerId;
  } else if (request.page && request.page !== "overview") url.pathname += request.page;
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
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      const page = URL.parse(win.webContents.getURL());
      const id = page?.pathname.match(/^\/frontend\/providers\/([\w-]+)\/?$/)?.[1];
      if (page?.origin !== c.state.origin) return { action: "deny" };
      if (gatewayProviderPage(page.pathname, target)) {
        void open(new URL(target)).catch(() => undefined);
      } else if (id && c.state.providers.some((p) => p.id === id && !p.isCustom)) {
        void openDashboardIssuer(c, id, target, open).catch(() => undefined);
      }
      return { action: "deny" };
    });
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
  const response = await c.partition.fetch(`${c.state.origin}/api/providers${path}`, {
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
    c.state = { ...offline(), origin: c.state.origin, status: "expired" };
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
      url: `${c.state.origin}/oauth/start`,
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

async function openDashboardIssuer(c: Connection, id: string, target: string, open: (issuer: URL) => Promise<void>) {
  const destination =
    id === "antigravity" && target === c.state.origin + "/oauth/start" ? await gatewayRedirect(c) : target;
  const issuer = gatewayIssuer(id, destination);
  if (!c.abort.signal.aborted) await open(issuer);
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
    if (
      typeof data.user_code === "string" &&
      /^[a-zA-Z0-9 -]{1,64}$/.test(data.user_code) &&
      (data.user_code !== device || id === "minimax-code")
    )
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
  let cancelPending = false;
  const confirm = async (origin: string) =>
    (
      await dialog.showMessageBox({
        type: "question",
        title: d.translate("customProvider.xRelay.title"),
        message: d.translate("customProvider.xRelay.gatewayOpen"),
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
    if (signal.aborted || d.getOwner() !== owner || d.sessionSignal() !== signal) return failed();
    if (current && (current.owner !== owner || current.signal !== signal || current.abort.signal.aborted)) {
      const previous = current;
      current = undefined;
      await previous.dispose();
    }
    if (request.op === "logout") {
      active = undefined;
      const previous = current;
      current = undefined;
      await previous?.dispose();
      return { gateway: offline() };
    }
    if (request.op === "cancel") {
      if (current?.pending) clearFlow(current, "ready");
      if (active) cancelPending = true;
      return { gateway: current?.state ?? offline() };
    }
    if (active) return failed();
    active = operation;
    cancelPending = false;
    try {
      if (!current && request.op === "refresh") {
        const runtime = await (d.startRuntime ?? startXRelayRuntime)(owner, signal);
        if (!valid() || runtime.signal.aborted) {
          await runtime.stop();
          return failed();
        }
        try {
          current = connect(runtime, owner, signal);
        } catch {
          await runtime.stop();
          return failed();
        }
      }
      const c = current;
      if (!c) return { gateway: offline() };
      await runCauseEffect(
        Effect.tryPromise({
          try: async () => {
            if (request.op === "dashboard") {
              await showDashboard(c, request, async (issuer) => {
                if (
                  (await confirm(issuer.origin)) &&
                  !c.abort.signal.aborted &&
                  current === c &&
                  d.getOwner() === owner &&
                  d.sessionSignal() === signal
                )
                  await d.openExternal(issuer.href);
              });
            } else if (request.op === "refresh") {
              await refresh(c);
            } else if (request.op === "accounts") {
              if (!c.state.providers.some((p) => p.id === request.providerId)) throw new Error();
              const accounts = await call(c, `/${request.providerId}/accounts`, gatewayAccounts);
              if (request.providerId !== c.state.providerId) clearFlow(c, "ready");
              c.state = { ...c.state, accounts, providerId: request.providerId };
            } else if (request.op === "start") {
              await start(c, request.providerId);
              if (cancelPending) clearFlow(c, "ready");
            } else {
              const pending = c.pending;
              const id = c.state.providerId;
              if (!pending || !id) throw new Error();
              if (Date.now() >= pending.expires) return clearFlow(c, "expired");
              if (request.op === "open") {
                if ((await confirm(pending.issuer.origin)) && valid() && current === c && c.pending === pending)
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
