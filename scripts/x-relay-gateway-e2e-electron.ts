import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { XRelayGatewayRequest, XRelayGatewayState } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { app, BrowserWindow, dialog, session } from "electron";
import { createXRelayGateway } from "../src/main/x-relay-gateway";

app.setPath("userData", join(import.meta.dirname, "profile"));
app.setPath("sessionData", app.getPath("userData"));
app.on("window-all-closed", () => undefined);
app.disableHardwareAcceleration();

const checks: string[] = [];
const report = { passed: false, phase: "startup", checks, electron: process.versions.electron };
const owner = "fixture-owner";
const login = new AbortController();
const opened: string[] = [];
const localCookie = "fixture_login=present";
const privateCode = "fixture-device-value";
const codex = [
  { label: "Design", lastUsed: 1700000000000 },
  { label: "Research", cooldowns: { model: Date.now() + 3600000 } },
  { label: "Archive", disabled: true },
];
const copilot: { label: string }[] = [];
const google: { label: string }[] = [];
let origin = "";
let polls = 0;
let sessionError = 0;
let authorized = false;

function reply(response: ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(value));
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", origin);
  if (url.pathname === "/dashboard/llm-gateway") {
    response.writeHead(200, {
      "Content-Type": "text/html",
      "Set-Cookie": localCookie + "; Path=/; HttpOnly; SameSite=Lax",
    });
    response.end("<!doctype html><title>Local gateway fixture</title>");
    return;
  }
  if (url.pathname === "/llm-gateway/oauth/start" && request.headers.cookie === localCookie) {
    const issuer = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    issuer.searchParams.set("redirect_uri", "http://localhost:3000/oauth-callback");
    response.writeHead(302, { Location: issuer.href });
    response.end();
    return;
  }
  const prefix = "/llm-gateway/api/providers";
  if (!url.pathname.startsWith(prefix)) return reply(response, {}, 404);
  if (sessionError || request.headers.cookie !== localCookie) return reply(response, {}, sessionError || 401);
  authorized = true;
  const path = url.pathname.slice(prefix.length);
  if (path === "") {
    return reply(response, [
      {
        id: "codex",
        displayName: "Codex",
        accountCount: codex.length,
        accountLimit: 4,
        modelCount: 3,
        isCustom: false,
        accountFlow: "oauth-redirect",
      },
      {
        id: "copilot",
        displayName: "Copilot",
        accountCount: copilot.length,
        accountLimit: null,
        modelCount: 2,
        isCustom: false,
        accountFlow: "device-code",
      },
      {
        id: "antigravity",
        displayName: "Antigravity",
        accountCount: google.length,
        accountLimit: null,
        modelCount: 1,
        isCustom: false,
        accountFlow: "oauth-redirect",
      },
    ]);
  }
  if (path === "/antigravity/accounts") return reply(response, google);
  if (path === "/codex/accounts") return reply(response, codex);
  if (path === "/copilot/accounts") return reply(response, copilot);
  if (path === "/copilot/device-status" && url.searchParams.get("device_code") === privateCode) {
    if (++polls === 1) return reply(response, { status: "pending" });
    copilot.push({ label: "Engineering" });
    return reply(response, { status: "success" });
  }
  if (request.method !== "POST") return reply(response, {}, 404);
  const site = request.headers["sec-fetch-site"];
  if (
    site !== undefined
      ? site !== "same-origin" && site !== "none"
      : request.headers.origin !== undefined && request.headers.origin !== origin
  )
    return reply(response, {}, 403);
  let text = "";
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  if (path === "/antigravity/accounts/add") {
    if (!Object.keys(body).length) return reply(response, { redirectUrl: "/oauth/start" });
    if (body.code !== "fixture-google" || body.state !== undefined) return reply(response, {}, 400);
    google.push({ label: "Planning" });
    return reply(response, { success: true });
  }
  if (path === "/codex/accounts/add") {
    if (body.code === "fixture-completion" && body.state === "fixture-state") {
      codex.push({ label: "Support", lastUsed: 0 });
      return reply(response, { success: true });
    }
    if (Object.keys(body).length) return reply(response, {}, 400);
    const issuer = new URL("https://auth.openai.com/oauth/authorize");
    issuer.searchParams.set("state", "fixture-state");
    issuer.searchParams.set("redirect_uri", "http://localhost:1455/auth/callback");
    return reply(response, { redirectUrl: issuer.href, expires_in: 300 });
  }
  if (path === "/copilot/accounts/add") {
    return reply(response, {
      step: "device_flow",
      verification_uri: "https://github.com/login/device",
      device_code: privateCode,
      user_code: "TEST-1234",
      expires_in: 300,
    });
  }
  reply(response, {}, 404);
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => reply(response, {}, 500));
});
const gateway = createXRelayGateway({
  translate: translateFor("en"),
  getOwner: () => owner,
  sessionSignal: () => login.signal,
  openExternal: async (target) => {
    opened.push(new URL(target).origin);
  },
});

async function state(request: XRelayGatewayRequest, expected: XRelayGatewayState["status"]) {
  const result = await gateway(request, owner, login.signal);
  assert.ok("gateway" in result);
  assert.equal(result.gateway.status, expected);
  const payload = JSON.stringify(result.gateway);
  for (const privateValue of [privateCode, localCookie, "fixture-state", "fixture-completion"]) {
    assert.ok(!payload.includes(privateValue));
  }
  return result.gateway;
}

async function check(phase: string, run: () => Promise<void>) {
  report.phase = phase;
  await run();
  report.checks.push(phase);
}

async function main() {
  await app.whenReady();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = "http://127.0.0.1:" + address.port;
  dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  await check("isolated login window and session cookie", async () => {
    await state({ op: "login", origin }, "login");
    const windows = BrowserWindow.getAllWindows();
    assert.equal(windows.length, 1);
    const contents = windows[0]?.webContents;
    assert.ok(contents);
    assert.equal(contents.getURL(), origin + "/dashboard/llm-gateway");
    assert.equal(contents.session.isPersistent(), false);
    assert.notEqual(contents.session, session.defaultSession);
    assert.equal((await session.defaultSession.cookies.get({ url: origin })).length, 0);
    const list = await state({ op: "refresh" }, "ready");
    assert.ok(authorized);
    assert.deepEqual(
      list.providers.map((item) => [item.id, item.count]),
      [
        ["codex", 3],
        ["copilot", 0],
        ["antigravity", 0],
      ],
    );
  });
  await check("account pool and dashboard", async () => {
    const pool = await state({ op: "accounts", providerId: "codex" }, "ready");
    assert.deepEqual(
      pool.accounts.map((item) => item.status),
      ["connected", "cooldown", "expired"],
    );
    assert.equal(pool.accounts[0]?.lastActive, 1700000000000);
    await state({ op: "dashboard", providerId: "codex" }, "ready");
    const dashboard = BrowserWindow.getAllWindows()[0];
    assert.ok(dashboard);
    const page = new URL(dashboard.webContents.getURL());
    assert.equal(page.searchParams.get("page"), "/providers/codex");
  });
  await check("cancel pending OAuth", async () => {
    await state({ op: "start", providerId: "codex" }, "oauth");
    await state({ op: "cancel" }, "ready");
    assert.ok("error" in (await gateway({ op: "open" }, owner, login.signal)));
    assert.equal(opened.length, 0);
  });
  await check("OAuth completion and account limit", async () => {
    await state({ op: "start", providerId: "codex" }, "oauth");
    await state({ op: "open" }, "oauth");
    assert.deepEqual(opened, ["https://auth.openai.com"]);
    const callback = "http://localhost:1455/auth/callback?code=fixture-completion&state=fixture-state";
    const connected = await state({ op: "complete", callback }, "ready");
    assert.equal(connected.accounts.at(-1)?.label, "Support");
    assert.equal(connected.providers[0]?.count, 4);
    assert.ok("error" in (await gateway({ op: "start", providerId: "codex" }, owner, login.signal)));
  });
  await check("device code and pending verification", async () => {
    const device = await state({ op: "start", providerId: "copilot" }, "device");
    assert.equal(device.userCode, "TEST-1234");
    await state({ op: "open" }, "device");
    assert.deepEqual(opened, ["https://auth.openai.com", "https://github.com"]);
    await state({ op: "verify" }, "pending");
    const connected = await state({ op: "verify" }, "ready");
    assert.equal(connected.userCode, undefined);
    assert.equal(connected.accounts[0]?.label, "Engineering");
    assert.equal(polls, 2);
  });
  await check("gateway OAuth redirect and callback without state", async () => {
    await state({ op: "start", providerId: "antigravity" }, "oauth");
    await state({ op: "open" }, "oauth");
    assert.equal(opened.at(-1), "https://accounts.google.com");
    const callback = "http://localhost:3000/oauth-callback?code=fixture-google";
    const connected = await state({ op: "complete", callback }, "ready");
    assert.equal(connected.accounts[0]?.label, "Planning");
  });
  await check("access denied and recovery", async () => {
    sessionError = 403;
    assert.ok("error" in (await gateway({ op: "refresh" }, owner, login.signal)));
    sessionError = 0;
    await state({ op: "refresh" }, "ready");
  });
  await check("session expiry and logout", async () => {
    sessionError = 401;
    const cleared = await state({ op: "refresh" }, "expired");
    assert.equal(cleared.accounts.length + cleared.providers.length, 0);
    const offline = await state({ op: "logout" }, "offline");
    assert.equal(offline.origin, "");
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    await state({ op: "refresh" }, "offline");
  });
  report.phase = "complete";
  report.passed = true;
}

void main()
  .catch((error: unknown) => {
    const location =
      error instanceof Error ? error.stack?.split("\n").find((line) => line.includes("gateway.mjs:")) : undefined;
    process.stderr.write(`${report.phase} ${location ?? ""}\n`);
  })
  .finally(() => {
    login.abort();
    server.closeAllConnections();
    server.close();
    writeFileSync(join(import.meta.dirname, "report.json"), JSON.stringify(report, null, 2) + "\n");
    app.exit(report.passed ? 0 : 1);
  });
