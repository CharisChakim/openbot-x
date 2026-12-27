import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { stubElectron } from "./electron-stub";

const out = resolve(import.meta.dirname, "../.openbot-build/openbot-x-one-click");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "run-"));
const directory = join(root, "openbot-x");
const script = join(root, "scripts", "openbot-x-update.mjs");
await mkdir(directory);
await mkdir(join(root, "scripts"));
const from = "0.96.7-x.2";
const version = "0.96.8";
const source = "1".repeat(40);
let confirm = false;
let idle = true;
let prompts = 0;
let quits = 0;
let notices = 0;
class Notice {
  static isSupported() {
    return true;
  }
  on() {}
  show() {
    notices++;
  }
}
stubElectron("one-click", from, {
  app: {
    getVersion: () => from,
    getName: () => "OpenBot X",
    quit: () => {
      quits++;
    },
  },
  dialog: {
    showMessageBox: async () => {
      prompts++;
      return { response: confirm ? 1 : 0 };
    },
  },
  Notification: Notice,
});
Object.defineProperty(process, "resourcesPath", { value: root });
const { windowsUpdates } = await import("../src/main/openbot-x-update");
const { checkNourideRelease } = await import("../src/main/nouride-release");
const progress = [];
const flow = windowsUpdates(
  directory,
  (key) => key,
  () => idle,
  (status) => progress.push(status),
);
const run = (effect) => Effect.runPromise(effect);
assert.equal((await run(flow.check())).phase, "idle");
assert.equal((await run(flow.offer(version, true))).phase, "available");
assert.equal((await run(flow.install())).phase, "available");
assert.equal(prompts, 1);
confirm = true;
assert.equal((await run(flow.install())).message, "update.custom.setup");
const runner = [
  'import assert from "node:assert/strict";',
  'import {readFileSync,writeFileSync} from "node:fs";',
  'import {createHash} from "node:crypto";',
  'assert.deepEqual(process.argv.slice(2),["--auto","v0.96.8","--from","0.96.7-x.2","--source","1".repeat(40)]);',
  "assert(!process.env.ANTHROPIC_API_KEY);",
  'const mode=readFileSync("mode","utf8");',
  'if(mode==="conflict")process.exit(2);',
  'if(mode==="failed")process.exit(1);',
  'for(const stage of ["test","build","stage"])console.log("OPENBOT_X:"+stage);',
  'const bytes=readFileSync("candidate.json");',
  'writeFileSync("openbot-x/ready.json",bytes);',
  'console.log("OPENBOT_X:ready:"+createHash("sha256").update(bytes).digest("hex"));',
].join("\n");
await writeFile(script, runner);
await writeFile(
  join(directory, "builder.json"),
  JSON.stringify({
    source,
    root,
    node: process.execPath,
    bun: process.execPath,
    bunx: process.execPath,
    git: process.execPath,
    sha256: createHash("sha256").update(runner).digest("hex"),
  }),
);
process.env.ANTHROPIC_API_KEY = "synthetic-test-marker";
for (const [mode, expected] of [
  ["conflict", "review"],
  ["failed", "failed"],
]) {
  await writeFile(join(root, "mode"), mode);
  await run(flow.offer(version, true));
  const stopped = await run(flow.install());
  assert.equal(stopped.phase, "error");
  assert.equal(stopped.message, "update.custom." + expected);
  assert.equal((await run(flow.check())).phase, "error");
  await assert.rejects(readFile(join(directory, "ready.json")), { code: "ENOENT" });
}
const notes = { version, date: "2026-12-26", notices: [], groups: [{ type: "fixed", items: ["Fixture"] }] };
const files = [];
for (const path of ["OpenBot X.exe", "resources/app.asar", "resources/openbot-x/install-update.ps1"]) {
  const file = join(directory, "package", path);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, "test");
  files.push({ path, sha256: createHash("sha256").update("test").digest("hex") });
}
await writeFile(
  join(root, "candidate.json"),
  JSON.stringify({
    format: 1,
    product: "OpenBot X",
    from,
    version: version + "-x.1",
    source,
    notes: { en: notes, id: notes },
    files,
  }),
);
await writeFile(join(root, "mode"), "clean");
await run(flow.offer(version, true));
idle = false;
const ready = await run(flow.install());
assert.equal(ready.phase, "ready");
assert.equal(ready.message, "update.custom.busy");
assert.equal(ready.stagedVersion, "0.96.8-x.1");
assert.deepEqual(
  progress
    .filter((status) => status.phase === "downloading")
    .slice(-4)
    .map((s) => s.message),
  ["merge", "test", "build", "stage"].map((s) => "update.custom." + s),
);
assert.equal((await run(flow.notes("id"))).version, version);
await writeFile(join(directory, "ready.json"), "{}");
idle = true;
assert.equal((await run(flow.install())).phase, "error");
assert.equal(quits, 0);
const originalFetch = globalThis.fetch;
try {
  for (const tag of ["v0.8.72", "v0.8.73", "v0.8.73", "v0.8.80-beta"]) {
    globalThis.fetch = async (url) => {
      assert.equal(url, "https://api.github.com/repos/nouverse/nouride/releases/latest");
      return Response.json({ draft: false, prerelease: false, tag_name: tag });
    };
    await run(checkNourideRelease(directory, (key) => key));
  }
} finally {
  globalThis.fetch = originalFetch;
}
assert.equal(notices, 1);
const report = {
  passed: true,
  cancelled: true,
  setup: true,
  review: true,
  failedBuild: true,
  stagedWhileBusy: true,
  replacedPackageBlocked: true,
  nourideNotices: notices,
  quits,
};
await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2));
console.log(root, report);
