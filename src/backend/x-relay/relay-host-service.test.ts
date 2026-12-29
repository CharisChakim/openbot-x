import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { test } from "vitest";
import { RelayError } from "./relay-core.ts";
import { createRelayHost, type HostCipher } from "./relay-host-service.ts";

const req = {
  route: "openai-responses" as const,
  agentId: "agent-a",
  clientId: "client-1",
  messages: [{ role: "user" as const, content: "private test prompt" }],
};
const ok = {
  output: [{ type: "message", content: [{ type: "output_text", text: "test response" }] }],
  usage: { input_tokens: 12, output_tokens: 3 },
};
function cipherFixture(ready = () => true) {
  const key = randomBytes(32);
  const cipher: HostCipher = {
    canPersist: ready,
    encrypt: (text) => {
      const iv = randomBytes(12),
        c = createCipheriv("aes-256-gcm", key, iv),
        body = Buffer.concat([c.update(text), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    decrypt: (bytes) => {
      const d = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      d.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([d.update(bytes.subarray(28)), d.final()]).toString();
    },
  };
  return cipher;
}
const allTime = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };
test("separate sealed credential, agent scope, persistent redacted usage and disconnected restart", async () => {
  const cipher = cipherFixture();
  let disk: unknown = null,
    calls = 0;
  const repository = {
    load: async () => structuredClone(disk),
    save: async (value: unknown) => {
      disk = structuredClone(value);
    },
  };
  const options = {
    cipher,
    repository,
    fetcher: async () => {
      calls++;
      return new Response(JSON.stringify(ok));
    },
  };
  let host = await createRelayHost(options);
  await host.configure({ route: "openai-responses", apiKey: "fabricated-secret", allowedAgentIds: ["agent-a"] });
  assert(!JSON.stringify(disk).includes("fabricated-secret"));
  const metadata = JSON.stringify(host.dashboard(allTime));
  assert(!metadata.includes("ciphertext"));
  assert(!metadata.includes("fabricated-secret"));
  assert.deepEqual(host.dashboard(allTime).accounts[0]?.allowedAgents, [{ id: "agent-a" }]);
  await assert.rejects(
    host.send({ ...req, agentId: "agent-b" }),
    (e) => e instanceof RelayError && e.code === "key-unavailable",
  );
  assert.equal(calls, 0);
  await host.send(req);
  assert.equal(calls, 1);
  assert(!JSON.stringify(disk).includes("private test prompt"));
  assert(!JSON.stringify(disk).includes("test response"));
  host = await createRelayHost(options);
  assert.equal(host.dashboard(allTime).usage.requests, 2);
  assert.equal(host.dashboard(allTime).usage.inputTokens.reportedTotal, 12);
  await host.setAccess(req.route, []);
  host = await createRelayHost(options);
  assert.equal(host.dashboard(allTime).accounts[0]?.keyConfigured, true);
  await assert.rejects(host.send(req), (e) => e instanceof RelayError && e.code === "key-unavailable");
  assert.equal(calls, 1);
  await host.setAccess(req.route, ["agent-a"]);
  assert.deepEqual(host.dashboard(allTime).accounts[0]?.allowedAgents, [{ id: "agent-a" }]);
  assert(!JSON.stringify(disk).includes("fabricated-secret"));
  await host.disconnect("openai-responses");
  host = await createRelayHost(options);
  assert.equal(host.dashboard(allTime).accounts[0]?.keyConfigured, false);
  assert.deepEqual(host.dashboard(allTime).accounts[0]?.allowedAgents, []);
  await assert.rejects(host.send(req), (e) => e instanceof RelayError && e.code === "key-unavailable");
  assert.equal(calls, 1);
});
test("keyring unavailable fails closed with no persistence or network", async () => {
  let writes = 0;
  const host = await createRelayHost({
    cipher: cipherFixture(() => false),
    repository: {
      load: async () => null,
      save: async () => {
        writes++;
      },
    },
    fetcher: async () => {
      throw new Error("unexpected network");
    },
  });
  await assert.rejects(
    host.configure({ route: "openai-responses", apiKey: "fabricated", allowedAgentIds: ["agent-a"] }),
    /keyring-unavailable/,
  );
  assert.equal(writes, 0);
});
test("usage disk failure preserves actual completed response and exposes failed persistence", async () => {
  let fail = false,
    calls = 0,
    disk: unknown = null;
  const host = await createRelayHost({
    cipher: cipherFixture(),
    repository: {
      load: async () => disk,
      save: async (value) => {
        if (fail) throw new Error("disk");
        disk = value;
      },
    },
    fetcher: async () => {
      calls++;
      return new Response(JSON.stringify(ok));
    },
  });
  await host.configure({ route: "openai-responses", apiKey: "fabricated", allowedAgentIds: ["agent-a"] });
  fail = true;
  const result = await host.send(req);
  assert.equal(result.text, "test response");
  assert.equal(calls, 1);
  assert.equal(host.dashboard(allTime).persistence.health, "write-failed");
});
test("unreadable version fails closed; no credential decryption at load", async () => {
  const cipher = cipherFixture();
  let decrypts = 0;
  const spy = {
    ...cipher,
    decrypt: (bytes: Buffer) => {
      decrypts++;
      return cipher.decrypt(bytes);
    },
  };
  await assert.rejects(
    createRelayHost({
      cipher: spy,
      repository: {
        load: async () => ({ version: 2 }),
        save: async () => {
          throw Error("must not write");
        },
      },
    }),
    /state-unreadable/,
  );
  assert.equal(decrypts, 0);
});
test("key stored but keyring locked is distinct from missing key; inference fails closed", async () => {
  let ready = true,
    disk: unknown = null,
    calls = 0;
  const cipher = cipherFixture(() => ready);
  const host = await createRelayHost({
    cipher,
    repository: {
      load: async () => disk,
      save: async (value) => {
        disk = value;
      },
    },
    fetcher: async () => {
      calls++;
      return new Response(JSON.stringify(ok));
    },
  });
  await host.configure({ route: "openai-responses", apiKey: "fabricated", allowedAgentIds: ["agent-a"] });
  ready = false;
  assert.equal(host.dashboard(allTime).accounts[0]?.keyConfigured, true);
  assert.equal(host.dashboard(allTime).keyringAvailable, false);
  await assert.rejects(host.send(req), (e) => e instanceof RelayError && e.code === "key-unavailable");
  assert.equal(calls, 0);
});
