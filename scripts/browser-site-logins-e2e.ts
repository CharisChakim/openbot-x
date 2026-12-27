import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseSetBrowserSiteLogin } from "@openbot/contracts/ipc";
import { BrowserSiteLoginPolicy } from "../src/backend/browser-site-logins";
import { browserTabPartition, storedSessionFields, storedTabSession } from "../src/backend/browser-state";
import { runCauseEffect } from "../src/backend/effect-boundary";

const output = resolve(import.meta.dirname, "../.openbot-build/browser-site-logins-e2e");
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(output, "run-"));
const path = join(scratch, "access.json");
const origin = "https://accounts.example.org";
const other = "https://example.net";
const checks: string[] = [];
const first = new BrowserSiteLoginPolicy(path);
assert.equal(first.sessionFor("one", origin), undefined);
const set = (rules: BrowserSiteLoginPolicy, agentId: string, allowed: boolean) =>
  runCauseEffect(rules.set(parseSetBrowserSiteLogin({ origin, agentId, allowed })));
for (const invalid of ["https://name@example.org", "https://example.org/path", "http://example.org", "file:///"]) {
  assert.throws(() => parseSetBrowserSiteLogin({ origin: invalid, agentId: "one", allowed: true }));
}
checks.push("Reject non-origin and insecure site addresses");
await set(first, "one", true);
const firstSession = first.sessionFor("one", origin);
assert.ok(firstSession);
assert.equal(first.allows(firstSession, "one", `${origin}/test`), true);
assert.equal(first.allows(firstSession, "one", other), false);
assert.equal(first.allows(firstSession, "one", `${other}/image`, false), true);
assert.equal(first.allows(firstSession, "two", origin), false);
assert.throws(() => first.sessionFor("two", origin));
assert.throws(() => first.sessionFor(null, origin));
for (const url of [
  origin,
  "https://example.org",
  "https://other.example.org",
  "https://accounts.example.org.:443",
  "wss://accounts.example.org/ws",
  "http://accounts.example.org",
  "blob:https://accounts.example.org/abc",
]) {
  assert.equal(first.allows(undefined, "two", url), false);
  assert.equal(first.allows(undefined, "two", url, false), false);
  assert.equal(first.allows({ kind: "profile", profileId: "named" }, "two", url, false), false);
  assert.equal(first.allows({ kind: "agent", key: "own" }, "two", url, false), false);
}
assert.equal(first.allows(undefined, "two", other), true);
checks.push("Protect managed origins and related cookie domains across shared, named and individual sessions");
await set(first, "two", true);
const second = new BrowserSiteLoginPolicy(path);
const secondSession = second.sessionFor("two", origin);
assert.ok(secondSession);
assert.equal(browserTabPartition(secondSession), browserTabPartition(firstSession));
const restored = storedTabSession(storedSessionFields(firstSession));
assert.deepEqual(restored, firstSession);
checks.push("Authorized agents share the dedicated site login across restarts");
await set(second, "one", false);
const third = new BrowserSiteLoginPolicy(path);
assert.equal(third.allows(restored, "one", origin), false);
assert.equal(third.allows(secondSession, "two", origin), true);
assert.throws(() => third.sessionFor("one", origin));
await set(third, "two", false);
const fourth = new BrowserSiteLoginPolicy(path);
assert.equal(fourth.allows(undefined, "one", origin), false);
assert.throws(() => fourth.sessionFor("two", origin));
checks.push("Revocation applies to restored tabs and keeps the domain protected with no agents");
await set(fourth, "one", true);
assert.equal(fourth.allows(firstSession, "one", origin), true);
checks.push("An explicit new grant restores access");
await runCauseEffect(fourth.forgetAgent("one"));
assert.throws(() => new BrowserSiteLoginPolicy(path).sessionFor("one", origin));
checks.push("Removing an agent also removes access after restart");
for (const invalid of [
  "{",
  JSON.stringify({ version: 2, sites: [] }),
  JSON.stringify({ version: 1, sites: [{ origin, agentIds: [1] }] }),
]) {
  await writeFile(path, invalid);
  const closed = new BrowserSiteLoginPolicy(path);
  assert.throws(() => closed.list());
  assert.throws(() => closed.sessionFor("one", origin));
  assert.equal(closed.allows(firstSession, "one", origin), false);
  assert.equal(closed.allows(undefined, "one", other), false);
}
checks.push("Deny access on corrupt data or an unknown file version");
await writeFile(join(output, "report.json"), JSON.stringify({ passed: true, checks }, null, 2));
