import assert from "node:assert/strict";
import { test } from "vitest";
import { createRelay, decodeRelayRequest, RelayError, ROUTES } from "./relay-core.ts";

const req = {
  route: "openai-responses" as const,
  agentId: "agent-a",
  clientId: "client-1",
  messages: [{ role: "user" as const, content: "synthetic private prompt" }],
};
const meta = (id: string) => ({ configured: true, accountId: id + ":account" });
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const ok = {
  output: [{ type: "message", content: [{ type: "output_text", text: "synthetic reply" }] }],
  usage: { input_tokens: 10, output_tokens: 2, input_tokens_details: { cached_tokens: 3 } },
};
const expectCode = (code: string) => (err: unknown) => err instanceof RelayError && err.code === code;
test("fixed route, explicitly authorized credential, metadata-only usage and no redirection", async () => {
  let called = 0;
  let resolverArgs: string[] = [];
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async (...args) => {
      resolverArgs = args;
      return "synthetic-credential";
    },
    fetcher: async (url, init) => {
      called++;
      assert.equal(url, ROUTES["openai-responses"].endpoint);
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer synthetic-credential");
      assert.equal(JSON.parse(String(init?.body)).store, false);
      return response(ok);
    },
  });
  const initial = relay.snapshot();
  assert.equal(initial.accounts.length, 3);
  assert.equal(initial.accounts[0]?.connection, "not verified");
  assert.equal(called, 0);
  assert.deepEqual(resolverArgs, []);
  const result = await relay.send(req);
  assert.equal(called, 1);
  assert.deepEqual(resolverArgs, ["openai-responses", "agent-a", "openai-responses:account"]);
  assert.equal(result.text, "synthetic reply");
  assert.deepEqual(result.record.usage, { input: 10, output: 2, cachedInput: 3, source: "provider-reported" });
  const serialized = JSON.stringify(relay.snapshot());
  for (const s of ["synthetic-credential", "synthetic private prompt", "synthetic reply"])
    assert(!serialized.includes(s));
});
test("free route is pinned and carries explicit zero-price limits", async () => {
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => "k",
    fetcher: async (url, init) => {
      assert.equal(url, ROUTES["openrouter-free"].endpoint);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "openrouter/free");
      assert.deepEqual(body.provider, { max_price: { prompt: 0, completion: 0 }, allow_fallbacks: false });
      return response({ choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: 4, completion_tokens: 1 } });
    },
  });
  const r = await relay.send({ ...req, route: "openrouter-free" });
  assert.equal(r.record.usage.cachedInput, null);
  assert.equal(r.record.usage.input, 4);
});
test("Groq official endpoint, usage absent remains null, no assumed free tier", async () => {
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => "k",
    fetcher: async (url) => {
      assert.equal(url, ROUTES["groq-openai"].endpoint);
      return response({ choices: [{ message: { content: "OK" } }] });
    },
  });
  const r = await relay.send({ ...req, route: "groq-openai" });
  assert.equal(r.record.usage.source, "unavailable");
  assert.equal(r.record.usage.input, null);
  const account = relay.snapshot().accounts.find((a) => a.route === "groq-openai");
  assert.ok(account);
  assert.match(account.billing, /unknown/);
});
test("status 429 redacted, no retry or fallback", async () => {
  let attempts = 0;
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => "k",
    fetcher: async () => {
      attempts++;
      return response({ error: "SECRET upsteam body" }, 429);
    },
  });
  await assert.rejects(relay.send(req), expectCode("upstream-rate-limit"));
  assert.equal(attempts, 1);
  assert.equal(relay.snapshot().usage[0]?.status, 429);
  assert(!JSON.stringify(relay.snapshot()).includes("SECRET"));
});
test("missing authorization cannot call upstream; inactive metadata card does not fetch keys", async () => {
  let calls = 0;
  const relay = createRelay({
    metadata: () => ({ configured: false, accountId: "none" }),
    resolveAuthorizedKey: async () => {
      calls++;
      return "k";
    },
    fetcher: async () => {
      calls++;
      return response(ok);
    },
  });
  assert.equal(relay.snapshot().accounts[0]?.keyConfigured, false);
  await assert.rejects(relay.send(req), expectCode("key-unavailable"));
  assert.equal(calls, 0);
});
test("capacity atomically enforced before credential resolution; stable record then slot released", async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const relay = createRelay({
    concurrency: 1,
    metadata: meta,
    resolveAuthorizedKey: async () => {
      calls++;
      await wait;
      return "k";
    },
    fetcher: async () => response(ok),
  });
  const inFlight = relay.send(req);
  assert.equal(relay.snapshot().capacity.active, 1);
  await assert.rejects(relay.send({ ...req, agentId: "agent-b" }), expectCode("capacity"));
  assert.equal(calls, 1);
  release();
  await inFlight;
  assert.equal(relay.snapshot().capacity.active, 0);
  assert.equal(relay.snapshot().usage.filter((row) => row.outcome === "blocked").length, 1);
});
test("scope denial from host remains blocked", async () => {
  let calls = 0;
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => null,
    fetcher: async () => {
      calls++;
      return response(ok);
    },
  });
  await assert.rejects(relay.send(req), expectCode("key-unavailable"));
  assert.equal(calls, 0);
  assert.equal(relay.snapshot().usage[0]?.outcome, "blocked");
});
test("aborted request before send never reaches network", async () => {
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => {
      calls++;
      return "k";
    },
    fetcher: async () => {
      calls++;
      return response(ok);
    },
  });
  await assert.rejects(relay.send({ ...req, signal: controller.signal }), expectCode("interrupted"));
  assert.equal(calls, 0);
});
test("held response is bounded and invalid content yields redacted failure", async () => {
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => "k",
    fetcher: async () => new Response("x".repeat(2 * 1024 * 1024 + 1)),
  });
  await assert.rejects(relay.send(req), expectCode("invalid-response"));
  assert.equal(relay.snapshot().usage[0]?.outcome, "failed");
});
test("retention and immutable snapshot; no fake cost or compression", async () => {
  const relay = createRelay({
    retentionRows: 2,
    metadata: meta,
    resolveAuthorizedKey: async () => "k",
    fetcher: async () => response(ok),
  });
  for (let i = 0; i < 3; i++) await relay.send(req);
  const s = relay.snapshot();
  assert.equal(s.usage.length, 2);
  assert.equal(s.cost.estimatedSpend, null);
  assert.equal(s.compression.enabled, false);
  assert.equal(s.storage.persistent, false);
  s.usage.pop();
  assert.equal(relay.snapshot().usage.length, 2);
});
test("unapproved route and non-text messages rejected without key access", async () => {
  let calls = 0;
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => {
      calls++;
      return "k";
    },
    fetcher: async () => {
      calls++;
      return response(ok);
    },
  });
  assert.throws(() => decodeRelayRequest({ ...req, route: "custom" }), expectCode("unsupported-route"));
  assert.throws(
    () => decodeRelayRequest({ ...req, messages: [{ role: "tool", content: "secret" }] }),
    expectCode("invalid-input"),
  );
  await assert.rejects(
    relay.send({ ...req, messages: [{ role: "assistant", content: "invalid final role" }] }),
    expectCode("invalid-input"),
  );
  assert.equal(calls, 0);
});
test("cancel while credential resolver waits sends no network request and records no attempt", async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const controller = new AbortController();
  const relay = createRelay({
    metadata: meta,
    resolveAuthorizedKey: async () => {
      await wait;
      return "k";
    },
    fetcher: async () => {
      calls++;
      return response(ok);
    },
  });
  const pending = relay.send({ ...req, signal: controller.signal });
  controller.abort();
  release();
  await assert.rejects(pending, expectCode("interrupted"));
  assert.equal(calls, 0);
  assert.equal(relay.snapshot().usage[0]?.networkAttempted, false);
  assert.equal(relay.snapshot().capacity.active, 0);
});
