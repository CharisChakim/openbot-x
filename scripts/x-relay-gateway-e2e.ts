import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildDesktopProbe, electronPath } from "./desktop-probe";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

const folder = resolve(import.meta.dirname, "../.openbot-build/x6-standalone");
mkdirSync(folder, { recursive: true });
const out = mkdtempSync(join(folder, "gateway-"));
const profile = join(out, "profile");
mkdirSync(profile);
const bundle = join(out, "gateway.mjs");
const report = join(out, "report.json");
process.stdout.write(`${report}\n`);
buildDesktopProbe("x-relay-gateway-e2e", bundle);
const child = spawnSync(
  electronPath(),
  [
    bundle,
    "--user-data-dir=" + profile,
    "--relay-root=" + resolve(import.meta.dirname, ".."),
    "--disable-background-networking",
    "--no-proxy-server",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ],
  {
    env: withoutElectronRuntimeFlags(process.env),
    stdio: "inherit",
    timeout: 120000,
  },
);
if (child.error) throw child.error;
const result = JSON.parse(readFileSync(report, "utf8"));
assert.equal(child.status, 0, result.phase);
assert.equal(result.passed, true);
process.stdout.write(`PASS ${JSON.stringify(result.checks)}\n`);
