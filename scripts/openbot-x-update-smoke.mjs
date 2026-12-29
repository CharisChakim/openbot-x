import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { parse } from "yaml";

assert(process.argv[2] && process.platform === "win32");
const root = resolve(import.meta.dirname, "..");
const folder = resolve(process.argv[2]);
const version = parse(await readFile(join(root, "electron-builder.x.yml"), "utf8")).extraMetadata.version;
const executable = join(folder, "OpenBot X.exe");
assert.notEqual(
  executable.toLowerCase(),
  join(process.env.LOCALAPPDATA, "Programs", "OpenBot X", "OpenBot X.exe").toLowerCase(),
);
for (const file of [
  "app.asar",
  "openbot-x/install-update.ps1",
  "voice/runtime/sherpa-onnx.node",
  "cua-driver/win32/x64/cua-driver.exe",
  "remote-desktop-runtime/win32/x64/sunshine.exe",
]) {
  await access(join(folder, "resources", file));
}
const output = join(root, ".openbot-build", "x-update-smoke");
await mkdir(output, { recursive: true });
const home = await mkdtemp(join(output, "run-"));
const roaming = join(home, "AppData", "Roaming");
const local = join(home, "AppData", "Local");
const profile = join(roaming, "OpenBot X");
for (const folder of ["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos"]) {
  await mkdir(join(home, folder));
}
await mkdir(local, { recursive: true });
await mkdir(profile, { recursive: true });
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
await new Promise((accept) => server.close(accept));
const endpoint = "http://127.0.0.1:" + port;
const env = {
  HOME: home,
  USERPROFILE: home,
  LOCALAPPDATA: local,
  APPDATA: roaming,
  OPENBOT_AUTH_API_URL: "http://127.0.0.1:1",
};
for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "PATH", "COMSPEC", "PATHEXT", "USERNAME"])
  env[name] = process.env[name];
const desktop = spawn(
  executable,
  ["--user-data-dir=" + profile, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port],
  { env, stdio: "ignore" },
);
const closed = once(desktop, "exit");
const report = { version, passed: false };
const deadline = Date.now() + 120000;
async function waitFor(check, label) {
  while (desktop.exitCode === null && Date.now() < deadline) {
    const value = await check().catch(() => null);
    if (value) return value;
    await delay(30);
  }
  throw new Error("Could not verify " + label);
}
const targets = async () => (await fetch(endpoint + "/json/list", { signal: AbortSignal.timeout(1000) })).json();
let browser;
try {
  const bar = await waitFor(
    async () =>
      (await targets()).find(
        ({ url }) => url.startsWith("data:text/html") && decodeURIComponent(url).includes('role="progressbar"'),
      ),
    "startup bar",
  );
  await waitFor(
    async () => (await targets()).some(({ url }) => url.startsWith("openbot-app://app/index.html")),
    "main window",
  );
  browser = await chromium.connectOverCDP(endpoint);
  const main = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((page) => page.url().startsWith("openbot-app://app/index.html"));
  const info = await waitFor(() => main.evaluate(() => window.openbot?.getAppInfo()), "app identity");
  assert.equal(info.name, "Rakitron");
  assert.equal(info.version, version);
  assert.equal(info.variant, "production");
  assert(info.telemetryOff && info.telemetryDisabled);
  await waitFor(async () => !(await targets()).some(({ id }) => id === bar.id), "startup bar dismissal");
  await waitFor(async () => {
    const state = JSON.parse(await readFile(join(profile, "openbot-start-attempts-v1.json"), "utf8"));
    return state.lastGoodVersion === version && state.consecutiveFailures === 0;
  }, "completed desktop startup");
  report.loadingBar = true;
  await waitFor(
    async () => main.evaluate(async () => (await window.openbot.auth.getState()).status === "signed_out"),
    "local access with the account service offline",
  );
  const relayReady = await main.evaluate(async () => {
    const result = await window.openbot.xRelay.run({ action: "gateway", request: { op: "refresh" } });
    return !result.error;
  });
  assert(relayReady);
  report.localRelay = true;
  if (!desktop.pid) throw new Error("Missing disposable desktop PID");
  const native = await waitFor(async () => {
    const result = execFileSync(
      join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        join(root, "scripts/rakitron-taskbar-native-check.ps1"),
        "-DesktopPid",
        String(desktop.pid),
        "-ProfilePath",
        profile,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    return JSON.parse(result);
  }, "Rakitron taskbar relaunch icon and native window icons");
  assert(native.passed);
  report.taskbar = native;
  const update = await main.evaluate(() => window.openbot.update.getStatus());
  assert(!update.stagedVersion && update.phase !== "ready");
  const db = new DatabaseSync(join(profile, "openbot.db"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA quick_check").get().quick_check, "ok");
    report.schema = db.prepare("SELECT max(version) AS version FROM schema_migrations").get().version;
    assert(report.schema >= 91);
  } finally {
    db.close();
  }
  await main.locator("button.language-wheel-continue").click();
  await main.getByRole("button", { name: "Skip setup", exact: true }).press("Enter");
  await waitFor(
    async () =>
      main.evaluate(async () => {
        const api = window.openbot;
        return (
          (await api.getSetupState()).completed &&
          (await api.auth.getState()).status === "signed_out" &&
          (await api.agent.listAgents("local")).length === 0 &&
          document.body.innerText.includes("Search")
        );
      }),
    "empty local workspace without a hosted sign-in",
  );
  report.localWorkspace = true;
  report.passed = true;
} finally {
  await browser?.close();
  if (desktop.exitCode === null) desktop.kill();
  await closed;
  await writeFile(join(home, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(join(home, "report.json") + "\n");
}
