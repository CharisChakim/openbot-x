import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { plugin } from "bun";
import { Effect, Exit } from "effect";

globalThis.__OPENBOT_X_BUILD__ = true;
let available = true;
const envelopes = new Map();
const safeStorage = {
  isEncryptionAvailable: () => available,
  encryptString: (value) => {
    assert(available);
    const id = randomUUID();
    envelopes.set(id, value);
    return Buffer.from(id);
  },
  decryptString: (id) => {
    assert(available);
    assert(envelopes.has(id.toString()));
    return envelopes.get(id.toString());
  },
};
plugin({
  name: "synthetic-windows-keyring",
  setup(build) {
    build.module("electron", () => ({ exports: { app: { isReady: () => true }, safeStorage }, loader: "object" }));
  },
});

const { AgentApiKeys } = await import("../src/backend/agent-api-keys");
const { createSecretStorage } = await import("../src/main/secret-storage-cipher");
const { VaultService } = await import("../src/main/vault-service");
const { VaultStore } = await import("../src/main/vault-store");
const { redactText } = await import("@openbot/logging");
const output = resolve(import.meta.dirname, "../.openbot-build/openbot-x-vault-e2e");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "run-"));
const legacy = join(root, "agent-api-keys");
const vaultPath = join(root, "vault");
const storage = createSecretStorage({ keyPath: join(root, "fallback"), platform: "win32" });
const cipher = storage.cipher(() => "Test keyring unavailable", { requireSystemKeyring: true });
async function openKeys() {
  const vault = new VaultService({ store: new VaultStore(vaultPath, cipher), canPersist: cipher.canPersist });
  await Effect.runPromise(vault.load());
  const keys = new AgentApiKeys(legacy, vault.items);
  assert.equal(keys.vaultOnly, true);
  await Effect.runPromise(keys.syncVault());
  return keys;
}

const agent = { id: "alpha", name: "Alpha" };
const secret = randomUUID();
const name = "FIXTURE_KEY";
const keys = await openKeys();
const metadata = { name, access: "vault-only" };
assert.deepEqual(await Effect.runPromise(keys.save(agent, name, secret)), metadata);
assert(!redactText(secret).includes(secret));
assert.deepEqual(await Effect.runPromise(keys.list("alpha")), [metadata]);
assert.deepEqual(await Effect.runPromise(keys.list("bravo")), []);
const original = await readFile(vaultPath);
assert(!original.includes(secret));
assert.deepEqual(await readdir(root), ["vault"]);

available = false;
assert.equal(cipher.canPersist(), false);
assert.throws(() => cipher.encrypt(secret), /unavailable/);
const locked = await openKeys();
assert(Exit.isFailure(await Effect.runPromiseExit(locked.save(agent, name, randomUUID()))));
assert(Exit.isFailure(await Effect.runPromiseExit(locked.list("alpha"))));
assert((await readFile(vaultPath)).equals(original));
assert.deepEqual(await readdir(root), ["vault"]);

available = true;
const marker = join(legacy, "alpha", "LEGACY_MARKER");
await mkdir(join(legacy, "alpha"), { recursive: true });
await writeFile(marker, "preserve");
const reopened = await openKeys();
assert.deepEqual(await Effect.runPromise(reopened.list("alpha")), [metadata]);
assert.equal(await Effect.runPromise(reopened.remove("alpha", name)), true);
assert.deepEqual(await Effect.runPromise((await openKeys()).list("alpha")), []);
assert.equal(await readFile(marker, "utf8"), "preserve");
assert.equal(storage.madeKeyFile(), false);
const report = {
  passed: true,
  keyring: "synthetic",
  scopedMetadataOnly: true,
  redacted: true,
  lockedWritesRefused: true,
  noFallbackKey: true,
  restoredAndRemoved: true,
  preservedLegacyFile: true,
};
await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write("OpenBot X Vault checks passed.\n");
