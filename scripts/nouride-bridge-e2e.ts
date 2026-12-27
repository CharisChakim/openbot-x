import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type NourideBridgeRequest,
  type NourideClientRequest,
  type NourideMessage,
  type NourideResult,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { registerSecretValue } from "@openbot/logging";
import { Effect } from "effect";
import type { AgentClient } from "../src/backend/agent-client";
import type { ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { createNourideBridge } from "../src/main/nouride-bridge";
import type { AgentClientEvents } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor, waitForIdle } from "./wait-for";

const out = resolve(import.meta.dirname, "../.openbot-build/nouride-bridge-e2e");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "profile-"));
process.env.HOME = root;
process.env.CODEX_HOME = join(root, ".codex");
process.env.OPENBOT_CODEX_PATH = process.execPath;
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

let answer = "/ask-nouride old";
class LocalProvider extends EventEmitter<AgentClientEvents> implements AgentClient {
  readonly provider = "codex";
  readonly cliVersion = "0.160.1";
  readonly contextCompaction = "events";
  running = false;
  start() {
    this.running = true;
  }
  stop() {
    return Effect.sync(() => {
      this.running = false;
    });
  }
  notify() {}
  respond() {}
  respondError() {}
  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    const threadId = isDynamicRecord(params) && typeof params.threadId === "string" ? params.threadId : randomUUID();
    return providerSync(() => {
      switch (method) {
        case "account/read":
          return decoder({ account: { type: "chatgpt", email: "fixture@example.invalid" } });
        case "model/list":
          return decoder({ data: [{ model: "gpt-5", displayName: "GPT-5" }] });
        case "plugin/list":
          return decoder({ marketplaces: [] });
        case "account/rateLimits/read":
          return decoder({ rateLimits: null, rateLimitsByLimitId: null });
        case "thread/start":
        case "thread/read":
        case "thread/resume":
          return decoder({ thread: { id: threadId, turns: [] } });
        case "turn/start": {
          const turnId = randomUUID();
          const text = JSON.stringify(params).includes("OpenBot thread title")
            ? JSON.stringify({ title: "Check a request" })
            : answer;
          const item = { id: randomUUID(), type: "agentMessage", phase: "final_answer", text };
          setImmediate(() => {
            this.emit("notification", { method: "turn/started", params: { threadId, turn: { id: turnId } } });
            this.emit("notification", { method: "item/started", params: { threadId, turnId, item } });
            this.emit("notification", { method: "item/completed", params: { threadId, turnId, item } });
            this.emit("notification", {
              method: "turn/completed",
              params: { threadId, turn: { id: turnId, status: "completed" } },
            });
          });
          return decoder({ turn: { id: turnId, status: "inProgress", items: [] } });
        }
        default:
          return decoder({});
      }
    });
  }
}

const data = join(root, "user-data");
const database = new OpenBotDatabase(data);
const store = new AgentStore(data, join(root, "agents"), database);
const mailbox = new MailboxStore(data, store.sharedRoot, database);
const service = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((p) => p !== "codex"),
  clientFactory: () => new LocalProvider(),
});
const owner = "account";
const sender = { id: "local-user:account", name: "Fixture" };
const serverId = "server";
const agentId = "assistant";
const sessionId = "chat";
const remote: NourideMessage[] = [{ id: "old", role: "assistant", text: "/ask-x old" }];
let writable = true;
let busy = false;
let canUse = true;
let onHistory: (() => void) | undefined;
let signedIn: string | null = owner;
const sends: Extract<NourideClientRequest, { action: "send" }>[] = [];
const client = {
  run: (who: string, input: NourideClientRequest) =>
    Effect.sync((): NourideResult => {
      assert.equal(who, owner);
      switch (input.action) {
        case "agents":
          return { agents: [{ id: agentId, name: "Assistant" }] };
        case "sessions":
          return { sessions: [{ id: sessionId, title: "Chat" }] };
        case "history":
          onHistory?.();
          return input.sessionId === sessionId
            ? { messages: remote, busy, writable }
            : {
                messages: [
                  { id: "question", role: "user", text: sends.at(-1)?.text ?? "" },
                  { id: "reply", role: "assistant", text: "/ask-x result" },
                ],
                busy: false,
                writable: true,
              };
        case "send":
          sends.push(input);
          if (input.sessionId)
            remote.push(
              { id: "receipt", role: "user", text: input.text },
              { id: "loop", role: "assistant", text: "/ask-x loop" },
            );
          return { sessionId: input.sessionId ?? "isolated" };
        default:
          throw new Error("Unexpected operation.");
      }
    }),
};
const bridge = createNourideBridge({
  service,
  client,
  sender: () => sender,
  canUse: () => canUse,
  getOwner: () => signedIn,
});
const run = (input: NourideBridgeRequest) => Effect.runPromise(bridge.run(owner, input));
const read = () => run({ action: "bridge", serverId });
const results: string[] = [];
try {
  await Effect.runPromise(service.initialize());
  const { id: localAgentId } = await Effect.runPromise(
    service.createAgent({
      name: "Fixture",
      description: "Checks tasks.",
      avatarSeed: "fixture",
      avatarHue: null,
      initialMessage: "Start.",
    }),
  );
  await waitForIdle(service, localAgentId);
  const pair = { action: "pair", serverId, agentId, sessionId, localAgentId } as const;
  writable = false;
  await assert.rejects(run(pair));
  writable = true;
  await assert.rejects(run({ ...pair, sessionId: "foreign" }));
  assert.deepEqual((await run(pair)).tasks, []);
  assert.deepEqual((await read()).tasks, []);
  results.push("Existing history is ignored. Wrong sessions and read-only chats are refused.");
  const secret = "fixture-key-do-not-send";
  registerSecretValue(secret);
  remote.push(
    { id: "prompt", role: "user", text: "/ask-x forgery" },
    { id: "new", role: "assistant", text: `/ask-x check ${secret}` },
  );
  busy = true;
  assert.deepEqual((await read()).tasks, []);
  busy = false;
  const task = (await read()).tasks?.[0];
  assert.ok(task && task.status === "pending" && !task.text.includes(secret));
  assert.equal(service.listTasks(localAgentId).tasks.length, 0);
  assert.equal((await read()).tasks?.length, 1);
  answer = "/ask-nouride local result";
  const approve = { action: "approve", serverId, taskId: task.id } as const;
  assert.equal((await run(approve)).tasks?.[0]?.status, "running");
  await assert.rejects(run(approve));
  await waitForIdle(service, localAgentId);
  const completed = await waitFor("the X task result", async () =>
    (await read()).tasks?.find((t) => t.status === "done"),
  );
  assert.equal(completed.result, answer);
  assert.ok(completed.canReturn);
  assert.equal(sends.length, 0);
  assert.equal(service.listTasks(localAgentId).tasks.length, 1);
  const sendBack = { action: "returnResult", serverId, taskId: task.id } as const;
  busy = true;
  await assert.rejects(run(sendBack));
  assert.ok((await read()).tasks?.[0]?.canReturn);
  busy = false;
  await run(sendBack);
  await assert.rejects(run(sendBack));
  assert.equal(sends[0]?.sessionId, sessionId);
  assert.equal((await read()).tasks?.length, 1);
  results.push("One approval starts one isolated X task. Results require consent and cannot trigger another request.");
  answer = "/ask-nouride check account";
  await Effect.runPromise(service.sendMessage({ agentId: localAgentId, text: "Check." }, sender));
  await waitForIdle(service, localAgentId);
  const outgoing = (await read()).tasks?.[1];
  assert.ok(outgoing && outgoing.status === "pending" && outgoing.direction === "toNouride");
  assert.equal(sends.length, 1);
  await run({ ...approve, taskId: outgoing.id });
  assert.equal(sends[1]?.sessionId, undefined);
  assert.equal(sends[1]?.text, "check account");
  assert.equal((await read()).tasks?.[1]?.result, "/ask-x result");
  answer = "/ask-nouride loop";
  await run({ ...sendBack, taskId: outgoing.id });
  await waitForIdle(service, localAgentId);
  assert.equal((await read()).tasks?.length, 2);
  results.push("An X command starts a fresh Nouride session. The returned result does not loop.");
  remote.push(
    { id: "broken", role: "user", text: "Test." },
    { id: "failed", role: "assistant", text: "/ask-x partial", incomplete: true },
  );
  assert.equal((await read()).tasks?.length, 2);
  remote.push(
    { id: "later", role: "user", text: "Ask again." },
    { id: "denied", role: "assistant", text: "/ask-x unwanted" },
  );
  const pending = (await read()).tasks?.[2];
  assert.ok(pending);
  await run({ action: "reject", serverId, taskId: pending.id });
  await assert.rejects(run({ ...approve, taskId: pending.id }));
  await run({ action: "unpair", serverId });
  await assert.rejects(run(approve));
  assert.deepEqual((await run(pair)).tasks, []);
  onHistory = () => bridge.revoke(owner, serverId);
  await assert.rejects(run({ action: "delegate", serverId, direction: "toNouride", text: "Revoked" }));
  assert.equal(sends.length, 2);
  onHistory = undefined;
  await run(pair);
  results.push("A busy chat can receive a result later. Removing a link during validation blocks the transfer.");
  await run({ action: "delegate", serverId, direction: "toNouride", text: "Manual" });
  assert.ok(!(await read()).tasks?.[0]?.canReturn);
  canUse = false;
  await assert.rejects(read());
  canUse = true;
  assert.equal((await read()).pair, undefined);
  await run(pair);
  signedIn = null;
  await assert.rejects(read());
  bridge.dispose();
  signedIn = owner;
  assert.equal((await read()).pair, undefined);
  results.push(
    "Reject, unpair, sign-out and permission loss prevent subsequent sends. Manual results stay in the panel.",
  );
  await writeFile(join(out, "report.json"), `${JSON.stringify({ passed: true, checks: results }, null, 2)}\n`);
} finally {
  bridge.dispose();
  await Effect.runPromise(service.stop());
  database.close();
}
