import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { NourideClientRequest } from "@openbot/contracts/ipc";
import { Effect, Result } from "effect";
import { createNourideControl } from "../src/main/nouride-control";

const output = ".openbot-build/nouride-client";
await mkdir(output, { recursive: true });
const directory = await mkdtemp(join(output, "fixture-"));
const vault = join(directory, "openbot-x-nouride-v1.bin");
const token = randomUUID();
const agentId = "demo";
const sessionId = "web:demo:one";
const session = { id: sessionId, agentId, writable: true };
const turn = {
  id: "one",
  sessionId,
  agentId,
  prompt: "Hello",
  reply: "Hi",
  status: "done",
  attachments: [
    { name: "first.txt", direction: "in" },
    { name: "../../result.txt", direction: "out", url: "https://example.invalid/file" },
  ],
};
const running = { id: "two", agentId, sessionId, prompt: "More", status: "running", reply: "Part" };
const seen: string[] = [];
const received: unknown[] = [];
let uploads = 0;
let mode = "ok";
let cancelled = false;
let runningNow = true;
const host = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  seen.push(url.href);
  const route = url.pathname.replace(/^\/api\/control/u, "");
  const respond = (body: unknown, code = 200) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.headers["x-nouride-token"] !== token || mode === "expired") return respond({ token }, 401);
  if (mode === "redirect") {
    res.writeHead(307, { location: "/redirected" });
    res.end();
    return;
  }
  if (mode === "bad") return respond({ agents: [{ token }] });
  if (mode === "forbidden") return respond({ token }, 403);
  if (route === "/status")
    return respond({
      agents: [
        { id: agentId, displayName: "Demo", enabled: true },
        { id: "disabled", displayName: "Hidden", enabled: false },
      ],
    });
  if (route === "/sessions" && url.searchParams.get("agent") === agentId)
    return respond({
      sessions: [
        { ...session, title: "First" },
        { id: "another", agentId: "other", title: "Other agent" },
      ],
    });
  const path = `/sessions/${encodeURIComponent(sessionId)}`;
  if (route === `${path}/turns`)
    return respond({
      session,
      earlier: [{ role: "assistant", content: `Old ${token}` }],
      turns: runningNow ? [turn] : [turn, running],
    });
  if (route === `${path}/live`) return respond({ turn: mode === "idle" ? null : running });
  if (route === `${path}/turns/one/files/1`) {
    res.end("result");
    return;
  }
  const chunks: Buffer[] = [];
  for await (const part of req) chunks.push(Buffer.from(part));
  const data = Buffer.concat(chunks);
  if (req.method === "POST" && route === "/chat/upload") {
    if (
      !req.headers["content-type"]?.startsWith("multipart/form-data;") ||
      !data.includes('name="files"; filename="note.txt"') ||
      !data.includes("sample")
    )
      return respond({}, 400);
    uploads++;
    return respond({ files: [{ name: "note.txt", mimeType: "text/plain", path: "remote/uploads/one", bytes: 6 }] });
  }
  if (req.method === "POST" && route === "/chat/send") {
    received.push(JSON.parse(data.toString("utf8")));
    return respond({ sessionId, agentId, messageId: "one" });
  }
  return respond({}, 404);
});

await new Promise<void>((resolve, reject) => {
  host.once("error", reject);
  host.listen(0, "127.0.0.1", () => resolve());
});
try {
  const address = host.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const secrets = new Map<string, string>();
  const desktop = {
    available: () => true,
    encrypt: (value: string) => {
      const handle = randomUUID();
      secrets.set(handle, value);
      return Buffer.from(handle);
    },
    decrypt: (bytes: Buffer) => secrets.get(bytes.toString()) ?? "",
    choosePath: async (name: string) => {
      assert.equal(name, "result.txt");
      return cancelled ? undefined : join(directory, name);
    },
  };
  let client = createNourideControl(directory, desktop);
  const run = (input: NourideClientRequest, owner = "alice") => Effect.runPromise(client.run(owner, input));
  const fails = async (input: NourideClientRequest, reason: string, owner = "alice") => {
    const outcome = await Effect.runPromise(Effect.result(client.run(owner, input)));
    assert(Result.isFailure(outcome));
    assert.equal(outcome.failure.message, reason);
  };
  const connect = { action: "connect", name: "Test", url, token } as const;
  for (const value of [
    "http://example.com",
    "http://localhost.example.org",
    "https://user@localhost",
    "https://host/?token=foo",
    "https://host/#abc",
    "https://host/path",
    "https://host/dashboard/llm-gateway",
    "https://host//dashboard",
    "https://host/dashboard//",
    "https://host/dashboard/../",
    "https://host/dashboard?token=foo",
    "https://host/dashboard#fragment",
    "https://user@host/dashboard",
    "http://192.0.2.10/dashboard",
    "http://localhost.example.org/dashboard",
    "file:///tmp",
  ]) {
    await fails({ ...connect, url: value }, "invalid-url");
  }
  for (const value of ["", "bad token", "x\r\ny", "127.0.0.1", "Test"]) {
    await fails({ ...connect, token: value }, "invalid-token");
  }
  assert.equal(seen.length, 0);
  await fails({ ...connect, token: "wrong" }, "auth");
  mode = "redirect";
  await fails(connect, "network");
  assert(!seen.some((item) => item.includes("redirected")));
  mode = "bad";
  await fails(connect, "unsupported");
  mode = "ok";
  assert.deepEqual((await run({ action: "list" })).servers, []);
  const first = await run(connect);
  assert(first.serverId);
  const second = await run({ ...connect, url: url.replace("127.0.0.1", "localhost") });
  assert.equal(second.servers?.length, 2);
  await fails({ ...connect, token: "wrong" }, "auth");
  assert.equal((await run({ action: "agents", serverId: first.serverId })).agents?.length, 1);
  const slash = await run({ ...connect, url: `${url}/` });
  assert(slash.serverId);
  assert.equal(slash.replacedServerId, first.serverId);
  assert.notEqual(slash.serverId, first.serverId);
  const { serverId, replacedServerId, servers } = await run({ ...connect, url: `${url}/dashboard/` });
  assert(serverId);
  assert.equal(replacedServerId, slash.serverId);
  assert.notEqual(serverId, slash.serverId);
  assert.equal(servers?.find((item) => item.id === serverId)?.url, url);
  assert.equal(servers?.length, 2);
  await fails({ action: "agents", serverId: first.serverId }, "denied");
  await fails({ action: "agents", serverId: slash.serverId }, "denied");
  assert(!(await readFile(vault)).includes(token));
  client = createNourideControl(directory, desktop);
  const stored = await run({ action: "list" });
  assert.equal(stored.servers?.length, 2);
  assert(!JSON.stringify(stored).includes(token));
  assert.deepEqual((await run({ action: "list" }, "bob")).servers, []);
  await fails({ action: "agents", serverId }, "denied", "bob");
  await fails({ action: "disconnect", serverId }, "denied", "bob");
  const other = await run(connect, "bob");
  assert.notEqual(other.serverId, serverId);
  mode = "expired";
  await fails({ action: "agents", serverId }, "auth");
  mode = "forbidden";
  await fails({ action: "agents", serverId }, "denied");
  mode = "ok";
  assert.deepEqual((await run({ action: "agents", serverId })).agents, [{ id: agentId, name: "Demo" }]);
  assert.deepEqual((await run({ action: "sessions", serverId, agentId })).sessions, [
    { id: sessionId, title: "First" },
  ]);
  const history = { action: "history", serverId, sessionId, agentId } as const;
  await fails({ ...history, agentId: "wrong" }, "denied");
  await fails({ ...history, sessionId: ".." }, "invalid");
  mode = "idle";
  assert.equal((await run(history)).busy, false);
  mode = "ok";
  const live = await run(history);
  assert.equal(live.busy, true);
  assert.equal(live.live, "Part");
  assert.deepEqual(
    live.messages?.map((item) => item.text),
    ["Old [redacted]", "Hello", "Hi", "More"],
  );
  assert.equal(live.messages?.[2]?.files?.[0]?.index, 1);
  assert.equal(live.messages?.[1]?.files?.[0]?.available, false);
  runningNow = false;
  running.status = "done";
  running.reply = "Complete";
  const finished = await run(history);
  assert.equal(finished.busy, false);
  assert.deepEqual(
    finished.messages?.slice(3).map((item) => item.text),
    ["More", "Complete"],
  );
  running.status = "failed";
  assert.equal((await run(history)).messages?.at(-1)?.incomplete, true);
  running.status = "done";
  running.sessionId = "unrelated";
  await fails(history, "denied");
  running.sessionId = sessionId;
  const download = { ...history, action: "download", turnId: "one", index: 1, name: "ignored.exe" } as const;
  await fails({ ...download, index: 0 }, "attachment");
  cancelled = true;
  await run(download);
  assert(!seen.some((item) => item.endsWith("/files/1")));
  cancelled = false;
  const sessionEnd = new AbortController();
  const openDialog = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<string>();
  const interrupted = createNourideControl(directory, {
    ...desktop,
    choosePath: () => {
      openDialog.resolve();
      return answer.promise;
    },
  });
  const pending = Effect.runPromise(interrupted.run("alice", download), { signal: sessionEnd.signal });
  await openDialog.promise;
  sessionEnd.abort();
  answer.resolve(join(directory, "interrupted.txt"));
  await assert.rejects(pending);
  assert(!seen.some((item) => item.endsWith("/files/1")));
  await assert.rejects(readFile(join(directory, "interrupted.txt")), { code: "ENOENT" });
  await run(download);
  assert.equal(await readFile(join(directory, "result.txt"), "utf8"), "result");
  const send = { action: "send", serverId, agentId, text: "Test message" } as const;
  session.writable = false;
  assert.equal((await run(history)).writable, false);
  await fails({ ...send, sessionId }, "denied");
  session.writable = true;
  await fails({ ...send, attachments: [{ name: "test", data: new Uint8Array(8 * 1024 * 1024 + 1) }] }, "attachment");
  assert.equal(uploads, 0);
  assert.equal((await run(send)).sessionId, sessionId);
  await run({ ...send, sessionId, attachments: [{ name: "note.txt", data: Buffer.from("sample") }] });
  assert.equal(uploads, 1);
  assert.deepEqual(received, [
    { agent: agentId, text: send.text },
    {
      agent: agentId,
      sessionId,
      text: send.text,
      attachments: [{ path: "remote/uploads/one", filename: "note.txt", mimeType: "text/plain" }],
    },
  ]);
  assert(!seen.some((value) => value.includes(token)));
  assert.equal((await run({ action: "disconnect", serverId })).servers?.length, 1);
  await fails(history, "denied");
  assert.equal((await run({ action: "list" }, "bob")).servers?.length, 1);
  const future = desktop.encrypt(JSON.stringify({ version: 2, servers: [] }));
  await writeFile(vault, future);
  await fails(connect, "storage");
  assert.deepEqual(await readFile(vault), future);
  await writeFile(vault, "bad");
  await fails(connect, "storage");
  assert.equal(await readFile(vault, "utf8"), "bad");
  const summary = {
    passed: true,
    requests: seen.length,
    uploads,
    sends: received.length,
    accounts: 2,
    servers: 2,
    fixture: "Nouride v0.8.72 control API",
  };
  await writeFile(join(output, "report.json"), JSON.stringify(summary, null, 2));
  process.stdout.write(`${JSON.stringify(summary)}\n`);
} finally {
  host.closeAllConnections();
  await new Promise<void>((resolve) => host.close(() => resolve()));
}
