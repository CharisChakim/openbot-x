import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer, get, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { X_RELAY_GATEWAY_PAGES, type XRelayGatewayRequest, type XRelayGatewayState } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { app, BrowserWindow, dialog, session } from "electron";
import { createXRelayGateway } from "../src/main/x-relay-gateway";

import { waitFor } from "./wait-for";

const root =
  process.argv.find((arg) => arg.startsWith("--relay-root="))?.slice("--relay-root=".length) ??
  app.commandLine.getSwitchValue("relay-root");
assert.ok(root);
app.getAppPath = () => root;
app.setPath("userData", join(import.meta.dirname, "profile"));
app.setPath("sessionData", app.getPath("userData"));
app.on("window-all-closed", () => undefined);
app.disableHardwareAcceleration();

const checks: string[] = [];
const screenshots: string[] = [];
const report = { passed: false, phase: "startup", checks, screenshots, electron: process.versions.electron };
const owner = "fixture-owner";
const login = new AbortController();
const opened: string[] = [];
const secret = randomBytes(32).toString("hex");
const fixtureLifetime = new AbortController();
const privateCode = "fixture-device-value";
const codex = [
  { label: "Design", lastUsed: 1700000000000 },
  { label: "Research", cooldowns: { model: Date.now() + 3600000 } },
  { label: "Archive", capabilities: { invalid: true } },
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
  if (request.headers["x-rakitron-session"] !== secret || request.headers.cookie) return reply(response, {}, 401);
  if (url.pathname === "/frontend/providers/codex") {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end("<!doctype html><title>Local gateway fixture</title>");
    return;
  }
  if (url.pathname === "/oauth/start") {
    const issuer = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    issuer.searchParams.set("redirect_uri", "http://localhost:3000/oauth-callback");
    response.writeHead(302, { Location: issuer.href });
    response.end();
    return;
  }
  const prefix = "/api/providers";
  if (!url.pathname.startsWith(prefix)) return reply(response, {}, 404);
  if (sessionError) return reply(response, {}, sessionError);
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
        id: "minimax-code",
        displayName: "MiniMax Code",
        accountCount: 0,
        accountLimit: null,
        modelCount: 1,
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
  if (path === "/minimax-code/accounts") return reply(response, []);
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
  if (path === "/minimax-code/accounts/add") {
    return reply(response, {
      step: "device_flow",
      verification_uri: "https://account.minimax.io/activate",
      device_code: "USER-1234",
      user_code: "USER-1234",
      expires_in: 300,
    });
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
const dependencies = {
  translate: translateFor("en"),
  getOwner: () => owner,
  sessionSignal: () => login.signal,
  openExternal: async (target: string) => {
    opened.push(new URL(target).origin);
  },
};
const gateway = createXRelayGateway({
  ...dependencies,
  startRuntime: async (runtimeOwner, signal) => {
    assert.equal(runtimeOwner, owner);
    signal.throwIfAborted();
    return { origin, secret, signal: fixtureLifetime.signal, stop: async () => fixtureLifetime.abort() };
  },
});
const bundled = createXRelayGateway(dependencies);

async function state(request: XRelayGatewayRequest, expected: XRelayGatewayState["status"]) {
  const result = await gateway(request, owner, login.signal);
  assert.ok("gateway" in result);
  assert.equal(result.gateway.status, expected);
  const payload = JSON.stringify(result.gateway);
  for (const privateValue of [privateCode, secret, "fixture-state", "fixture-completion"]) {
    assert.ok(!payload.includes(privateValue));
  }
  return result.gateway;
}

async function check(phase: string, run: () => Promise<void>) {
  report.phase = phase;
  await run();
  report.checks.push(phase);
}

function status(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = get(url, { agent: false, signal: AbortSignal.timeout(3000) }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNREFUSED") resolve(-1);
      else if (error.code === "ECONNRESET") resolve(0);
      else reject(error);
    });
  });
}

async function runBundled() {
  const run = async (request: XRelayGatewayRequest) => {
    const result = await bundled(request, owner, login.signal);
    assert.ok("gateway" in result);
    return result.gateway;
  };
  let address = "";
  let modelCount = 0;
  await check("bundled runtime and ten built-in providers", async () => {
    const local = await run({ op: "refresh" });
    assert.equal(local.status, "ready");
    assert.match(local.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    address = local.origin;
    modelCount = local.providers.reduce((total, provider) => total + provider.modelCount, 0);
    assert.deepEqual(
      local.providers
        .filter((provider) => !provider.isCustom)
        .map((provider) => provider.id)
        .sort(),
      ["antigravity", "claudecode", "codex", "copilot", "cursor", "glm", "grok", "kimi-code", "kiro", "minimax-code"],
    );
    assert.ok(local.providers.every((provider) => provider.count === 0));
  });
  await check("public client denied management and keyless model listing", async () => {
    for (const route of ["/api/providers", "/openai/v1/models"]) {
      const code = await status(address + route);
      assert.ok([401, 403, 404].includes(code));
      report.checks.push(route + " HTTP " + code);
    }
  });
  const pageContent = {
    overview: String(modelCount),
    providers: "Model prefix:",
    tokens: "Token Usage & Cost",
    "api-keys": "No active keys",
    playground: "Send a real request through the gateway",
    "custom-providers": "No custom providers yet",
    config: "Manage gateway strategy",
    logs: "System Telemetry Logs",
  };
  function dashboardContents() {
    const dashboard = BrowserWindow.getAllWindows()[0];
    assert.ok(dashboard);
    const contents = dashboard.webContents;
    assert.equal(contents.session.isPersistent(), false);
    assert.equal(new URL(contents.getURL()).origin, address);
    return contents;
  }
  async function rendered(text: string) {
    const contents = dashboardContents();
    await waitFor(
      text,
      async () =>
        (await contents.executeJavaScript("document.body.innerText.includes(" + JSON.stringify(text) + ")")) === true,
    );
  }
  async function waitForPage(page: (typeof X_RELAY_GATEWAY_PAGES)[number]) {
    await rendered(pageContent[page]);
    await waitFor(
      "active routing strategy",
      async () =>
        (await dashboardContents().executeJavaScript('Boolean(document.getElementById("xr-strategy")?.value)')) ===
        true,
    );
    if (page === "tokens") await rendered("No requests recorded yet");
    if (page === "providers") await rendered("No traffic through this provider in the last 7 days");
  }
  async function capture(name: string) {
    const contents = dashboardContents();
    await contents.executeJavaScript(
      `(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].filter(image => image.checkVisibility() && image.loading !== "lazy").map(image => image.decode().catch(() => undefined)));
        await Promise.allSettled(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < Infinity && animation.playState === "running").map(animation => animation.finished));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return true;
      })()`,
    );
    const image = await contents.capturePage();
    assert.ok(!image.isEmpty());
    const fileName = name + ".png";
    writeFileSync(join(import.meta.dirname, fileName), image.toPNG());
    screenshots.push(fileName);
  }
  for (const page of X_RELAY_GATEWAY_PAGES) {
    await check("rendered dashboard route " + page, async () => {
      await run({ op: "dashboard", page });
      await waitForPage(page);
      const url = new URL(dashboardContents().getURL());
      if (page === "providers") {
        assert.match(url.pathname, /^\/frontend\/providers\/[a-zA-Z0-9_-]+\/?$/);
      } else {
        assert.equal(url.pathname, "/frontend/" + (page === "overview" ? "" : page));
      }
      await capture(page === "overview" ? "dashboard" : page === "tokens" ? "usage" : page);
      if (page === "overview") {
        await check("dashboard Usage link opens the usage report", async () => {
          const contents = dashboardContents();
          await contents.executeJavaScript(
            '[...document.links].find(link => link.pathname === "/frontend/tokens" && link.innerText.trim().toLowerCase() === "usage" && link.checkVisibility()).click()',
          );
          await waitForPage("tokens");
          assert.equal(new URL(contents.getURL()).pathname, "/frontend/tokens");
        });
      }
      if (page === "custom-providers") {
        const contents = dashboardContents();
        const before = opened.length;
        await contents.executeJavaScript(
          'window.open("https://platform.openai.com/api-keys?unexpected=1");window.open("https://platform.openai.com/api-keys");true',
        );
        await waitFor("approved provider page", async () => opened.length > before);
        assert.deepEqual(opened.slice(before), ["https://platform.openai.com"]);
      }
      if (page === "tokens") {
        const contents = dashboardContents();
        let exportReady = false;
        contents.session.once("will-download", (event, item) => {
          exportReady = !event.defaultPrevented && item.getSaveDialogOptions().defaultPath === "x-relay-usage.csv";
          event.preventDefault();
        });
        await contents.executeJavaScript(
          '[...document.links].find(link => link.innerText.trim() === "Export CSV").click()',
        );
        await waitFor("CSV save dialog", async () => exportReady);
        await rendered("Token Usage & Cost");
      }
    });
  }
  await check("search providers and open the matching account pool", async () => {
    await run({ op: "dashboard", page: "overview" });
    await waitForPage("overview");
    const contents = dashboardContents();
    await contents.executeJavaScript(`(() => {
      const field = document.querySelector('input[type="search"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field,"codex");
      field.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await waitFor(
      "filtered providers",
      async () =>
        (await contents.executeJavaScript(
          '[...document.links].filter(link=>link.pathname.startsWith("/frontend/providers/") && link.checkVisibility()).length',
        )) === 1,
    );
    await contents.executeJavaScript(
      '[...document.links].find(link=>link.pathname.replace(/\\/$/,"") === "/frontend/providers/codex").click()',
    );
    await rendered("No accounts registered for this provider yet");
    assert.equal(new URL(contents.getURL()).searchParams.get("tab"), "accounts");
  });
  await check("bundled Codex provider overview and empty account pool", async () => {
    await run({ op: "dashboard", providerId: "codex" });
    const contents = dashboardContents();
    assert.equal(contents.getURL(), address + "/frontend/providers/codex");
    await rendered("No accounts yet. Add one on the Accounts tab");
    await rendered("No traffic through this provider in the last 7 days");
    await capture("codex-overview");
    await contents.executeJavaScript(
      '[...document.querySelectorAll("button")].find(button => button.innerText.trim() === "Accounts").click()',
    );
    await rendered("No accounts registered for this provider yet");
    assert.equal(
      await contents.executeJavaScript(
        '[...document.querySelectorAll("button")].some(button => button.innerText.trim() === "Add Account" && !button.disabled && button.checkVisibility())',
      ),
      true,
    );
    await capture("codex-accounts");
  });
  await check("narrow dashboard, usage, and provider views", async () => {
    const dashboard = BrowserWindow.getAllWindows()[0];
    assert.ok(dashboard);
    const { width, height } = dashboard.getContentBounds();
    dashboard.setContentSize(380, height);
    try {
      await run({ op: "dashboard", page: "overview" });
      await waitForPage("overview");
      await capture("dashboard-380");
      await run({ op: "dashboard", page: "tokens" });
      await waitForPage("tokens");
      await capture("usage-380");
      await run({ op: "dashboard", providerId: "codex" });
      await waitForPage("providers");
      await capture("codex-overview-380");
      await dashboardContents().executeJavaScript(
        '[...document.querySelectorAll("button")].find(button => button.innerText.trim() === "Accounts").click()',
      );
      await rendered("No accounts registered for this provider yet");
      await capture("codex-accounts-380");
    } finally {
      dashboard.setContentSize(width, height);
    }
  });
  await check("logout closes dashboard and restart reuses port", async () => {
    const offline = await run({ op: "logout" });
    assert.equal(offline.status, "offline");
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    await waitFor("closed relay port", async () => (await status(address + "/api/providers")) === -1);
    const restarted = await run({ op: "refresh" });
    assert.equal(restarted.status, "ready");
    assert.equal(restarted.origin, address);
  });
  await check("owner abort stops the child", async () => {
    login.abort();
    await waitFor("closed owner port", async () => (await status(address + "/api/providers")) === -1);
  });
}

async function main() {
  await app.whenReady();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = "http://127.0.0.1:" + address.port;
  dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  await check("automatic startup and private session header", async () => {
    assert.equal(await status(origin + "/api/providers"), 401);
    const list = await state({ op: "refresh" }, "ready");
    assert.ok(authorized);
    assert.deepEqual(
      list.providers.map((item) => [item.id, item.count]),
      [
        ["codex", 3],
        ["copilot", 0],
        ["minimax-code", 0],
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
    assert.equal(page.href, origin + "/frontend/providers/codex");
    assert.equal(dashboard.webContents.session.isPersistent(), false);
    assert.notEqual(dashboard.webContents.session, session.defaultSession);
    assert.equal(dashboard.webContents.getTitle(), "Local gateway fixture");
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
    const mismatched = await gateway(
      { op: "complete", callback: callback.replace("fixture-state", "wrong") },
      owner,
      login.signal,
    );
    assert.ok("error" in mismatched);
    assert.equal(codex.length, 3);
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
  await check("MiniMax user code activation", async () => {
    const device = await state({ op: "start", providerId: "minimax-code" }, "device");
    assert.equal(device.userCode, "USER-1234");
    await state({ op: "cancel" }, "ready");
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
    const cleared = await gateway({ op: "refresh" }, owner, login.signal);
    if ("gateway" in cleared) {
      assert.equal(cleared.gateway.status, "expired");
      assert.equal(cleared.gateway.accounts.length + cleared.gateway.providers.length, 0);
    } else {
      assert.ok("error" in cleared);
    }
    const offline = await state({ op: "logout" }, "offline");
    assert.equal(offline.origin, "");
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.ok(fixtureLifetime.signal.aborted);
  });
  await runBundled();
  report.phase = "complete";
  report.passed = true;
}

void main()
  .catch((error: unknown) => {
    const location =
      error instanceof Error ? error.stack?.split("\n").find((line) => line.includes("gateway.mjs:")) : undefined;
    process.stderr.write(`${report.phase} ${location ?? ""}\n`);
  })
  .finally(async () => {
    if (!login.signal.aborted) await bundled({ op: "logout" }, owner, login.signal).catch(() => undefined);
    login.abort();
    server.closeAllConnections();
    server.close();
    writeFileSync(join(import.meta.dirname, "report.json"), JSON.stringify(report, null, 2) + "\n");
    app.exit(report.passed ? 0 : 1);
  });
