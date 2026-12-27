import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Effect } from "effect";
import { HostReleaseService } from "../src/main/host-release-service";
import { decodeOfficialReleaseNotes } from "../src/preload/app-decoding";

const version = "0.96.7";
const root = `https://raw.githubusercontent.com/openbot-hub/openbot/v${version}/src/renderer/src/features/updates/`;
const english = `${root}whats-new-releases.json`;
const indonesian = `${root}whats-new/id.json`;
const items = Array.from({ length: 6 }, (_, index) => `Fix ${index + 1}`);
const notes = { version, date: "2026-12-26", notices: [], groups: [{ type: "fixed", items }] };
let catalog: unknown = [{ ...notes, version: "0.96.6" }, notes];
const requests: string[] = [];
const service = new HostReleaseService({
  currentVersion: "0.96.5-x.1",
  packaged: true,
  platform: "win32",
  arch: "x64",
  environment: {},
  installationMode: null,
  updateStatus: () => ({ phase: "unsupported" }),
  fetch: Object.assign(
    async (address: string | URL | Request, options?: RequestInit) => {
      const url = String(address);
      requests.push(url);
      if (url === "https://github.com/openbot-hub/openbot/releases/latest/download/latest.yml")
        return new Response(`version: ${version}\nfiles:\n  - url: OpenBot-${version}-x64.exe`);
      assert.equal(options?.redirect, "error");
      if (url === indonesian) return new Response(null, { status: 404 });
      assert.equal(url, english);
      return Response.json(catalog);
    },
    { preconnect: fetch.preconnect },
  ),
});

const load = (locale: "en" | "id") => Effect.runPromise(service.officialNotes(locale)).then(decodeOfficialReleaseNotes);
assert.equal(await load("en"), null);
assert.equal(requests.length, 0);
assert.equal((await Effect.runPromise(service.check())).latestVersion, version);
assert.equal(requests.length, 1);
assert.deepEqual(await load("id"), notes);
assert.deepEqual(requests.slice(1), [indonesian, english]);
catalog = [{ ...notes, version: "0.96.6" }];
assert.equal(await load("en"), null);
catalog = [{ ...notes, groups: [{ type: "fixed", items: [{ html: "invalid" }] }] }];
assert.equal(await load("en"), null);
catalog = [{ ...notes, notices: ["x".repeat(1_048_577)] }];
assert.equal(await load("en"), null);
const output = resolve(import.meta.dirname, "../.openbot-build/openbot-x-release-notes-e2e");
await mkdir(output, { recursive: true });
await writeFile(
  resolve(output, "report.json"),
  JSON.stringify({
    version,
    fixes: items.length,
    onDemand: true,
    fallback: true,
    rejectedMismatchedAndMalformed: true,
  }),
);
