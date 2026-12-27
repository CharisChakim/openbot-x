import { randomUUID } from "node:crypto";
import {
  type ConversationMessageSender,
  type ConversationSnapshot,
  type NourideBridgeRequest,
  type NourideMessage,
  type NouridePair,
  type NourideResult,
  type NourideTask,
  withoutWorkflowBuilder,
} from "@openbot/contracts/ipc";
import { redactSecrets } from "@openbot/logging";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { NourideClient } from "./nouride-client";

interface BridgeOptions {
  service: Pick<
    AgentService,
    "listAgents" | "readConversation" | "startTask" | "listTasks" | "readTask" | "sendMessage"
  >;
  client: Pick<NourideClient, "run">;
  getOwner: () => string | null;
  sender: () => ConversationMessageSender | undefined;
  canUse: (agentId: string) => boolean;
}

interface Entry {
  task: NourideTask;
  requested: boolean;
  target?: string;
}

interface Link {
  owner: string;
  serverId: string;
  pair: NouridePair;
  threadId: string | null;
  entries: Entry[];
  seen: Set<string>;
  timer?: NodeJS.Timeout;
  reading: boolean;
}

const LIMIT = 32_000;
const RESULT = "[Nouride ↔ OpenBot X]";
const denied = () => Effect.fail(new Error("denied"));
const failed = () => Effect.fail(new Error("failed"));

function finalMessages(snapshot: ConversationSnapshot): NourideMessage[] {
  return snapshot.messages.flatMap<NourideMessage>((message) => {
    const { id, text, author } = message;
    if (author === "user") return [{ id, text, role: author }];
    if (
      author !== "assistant" ||
      message.status !== "completed" ||
      message.questionPrompt ||
      (message.itemType && message.itemType !== "final_answer" && message.itemType !== "agentMessage")
    )
      return [];
    return [{ id, text, role: author }];
  });
}

function add(link: Link, direction: NourideTask["direction"], text: string, requested: boolean) {
  if (!text || text.length > LIMIT) return;
  if (link.entries.length >= 50) {
    const oldest = link.entries.findIndex(
      ({ task }) => task.status !== "running" && task.status !== "pending" && !task.canReturn,
    );
    if (oldest < 0) return;
    link.entries.splice(oldest, 1);
  }
  const entry: Entry = {
    task: { id: randomUUID(), direction, text: redactSecrets(text), status: "pending" },
    requested,
  };
  link.entries.push(entry);
  return entry;
}

function observe(link: Link, messages: NourideMessage[], direction: NourideTask["direction"]) {
  const prefix = direction === "toX" ? "/ask-x " : "/ask-nouride ";
  let returned = false;
  for (const [index, message] of messages.entries()) {
    if (message.role === "user") {
      returned = message.text.startsWith(RESULT);
      continue;
    }
    const key = `${direction}:${message.id}`;
    if (link.seen.has(key)) continue;
    link.seen.add(key);
    if (
      !link.timer ||
      returned ||
      message.incomplete ||
      (direction === "toX" && message.id.startsWith("earlier-")) ||
      messages[index + 1]?.role === "assistant" ||
      !message.text.startsWith(prefix)
    )
      continue;
    add(link, direction, message.text.slice(prefix.length).trim(), true);
  }
}

export function createNourideBridge({ service, client, getOwner, sender, canUse }: BridgeOptions) {
  const links = new Map<string, Link>();
  const localAgents = () =>
    withoutWorkflowBuilder(service.listAgents()).filter(
      (agent) => !agent.hiddenAt && !agent.setupGuide && canUse(agent.id),
    );
  function revoke(owner: string, serverId: string) {
    const link = links.get(serverId);
    if (link?.owner !== owner) return;
    clearInterval(link.timer);
    links.delete(serverId);
  }
  function dispose() {
    for (const link of links.values()) revoke(link.owner, link.serverId);
  }
  function active(link: Link) {
    if (links.get(link.serverId) !== link) return false;
    const agent = localAgents().find(({ id }) => id === link.pair.localAgentId);
    if (getOwner() !== link.owner || !agent || (link.threadId && agent.threadId !== link.threadId)) {
      revoke(link.owner, link.serverId);
      return false;
    }
    link.threadId ??= agent.threadId;
    return true;
  }

  const history = Effect.fn("NourideBridge.history")(function* (link: Link, sessionId: string) {
    if (!active(link)) return yield* denied();
    const result = yield* client.run(link.owner, {
      action: "history",
      serverId: link.serverId,
      agentId: link.pair.agentId,
      sessionId,
    });
    if (!active(link) || result.writable === false) return yield* denied();
    if (!result.messages || result.busy === undefined) return yield* failed();
    return { messages: result.messages, busy: result.busy };
  });

  const collect = Effect.fn("NourideBridge.collect")(function* (link: Link, entry: Entry, target: string) {
    const { task } = entry;
    let messages: NourideMessage[];
    if (task.direction === "toX") {
      const agentId = link.pair.localAgentId;
      const current = service.listTasks(agentId).tasks.find((item) => item.id === target);
      if (!current || current.state === "closed") return yield* failed();
      if (current.state !== "idle") return;
      if (current.outcome !== "completed") return yield* failed();
      messages = finalMessages(service.readTask(agentId, target));
    } else {
      const remote = yield* history(link, target).pipe(
        Effect.catchIf(
          (error) => error.message === "network",
          () => Effect.succeed(null),
        ),
      );
      if (!remote || remote.busy || !remote.messages.length) return;
      messages = remote.messages;
    }
    const last = messages.at(-1);
    const requests = messages.filter((message) => message.role === "user");
    if (
      last?.role !== "assistant" ||
      last.incomplete ||
      !last.text.trim() ||
      requests.length !== 1 ||
      requests[0]?.text !== task.text
    )
      return yield* failed();
    task.result = redactSecrets(last.text).slice(0, LIMIT - RESULT.length - task.id.length - 2);
    task.status = "done";
    if (entry.requested) task.canReturn = true;
  });

  const refresh = Effect.fn("NourideBridge.refresh")(function* (link: Link) {
    if (!active(link) || link.reading) return;
    link.reading = true;
    yield* Effect.gen(function* () {
      const local = yield* service
        .readConversation(link.pair.localAgentId)
        .pipe(Effect.mapError(() => new Error("failed")));
      if (!active(link)) return yield* denied();
      if (!local.activeTurnId || !link.timer) observe(link, finalMessages(local), "toNouride");
      const remote = yield* history(link, link.pair.sessionId);
      if (!remote.busy || !link.timer) observe(link, remote.messages, "toX");
      for (const entry of link.entries) {
        if (entry.task.status !== "running" || !entry.target) continue;
        if (!active(link)) return;
        yield* collect(link, entry, entry.target).pipe(
          Effect.catchCause(() =>
            Effect.sync(() => {
              entry.task.status = "failed";
            }),
          ),
        );
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          link.reading = false;
        }),
      ),
    );
  });

  const connect = Effect.fn("NourideBridge.connect")(function* (link: Link) {
    const { owner, serverId, pair } = link;
    if ([...links.values()].some((item) => item.serverId === serverId || item.pair.localAgentId === pair.localAgentId))
      return yield* denied();
    links.set(serverId, link);
    yield* Effect.gen(function* () {
      if (!active(link)) return yield* denied();
      const agents = yield* client.run(owner, { action: "agents", serverId });
      if (!active(link) || !agents.agents?.some((agent) => agent.id === pair.agentId)) return yield* denied();
      const sessions = yield* client.run(owner, { action: "sessions", serverId, agentId: pair.agentId });
      if (!active(link) || !sessions.sessions?.some((session) => session.id === pair.sessionId)) return yield* denied();
      yield* refresh(link);
      if (!active(link)) return yield* denied();
      link.timer = setInterval(() => Effect.runFork(refresh(link).pipe(Effect.ignoreCause)), 5_000);
      link.timer.unref();
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (!link.timer && links.get(serverId) === link) revoke(owner, serverId);
        }),
      ),
    );
  });

  const dispatch = Effect.fn("NourideBridge.dispatch")(function* (link: Link, entry: Entry, returning: boolean) {
    const { owner, serverId, pair } = link;
    const { task } = entry;
    const toX = returning ? task.direction === "toNouride" : task.direction === "toX";
    const text = returning ? `${RESULT} ${task.id}\n${task.result}` : task.text;
    const agents = yield* client.run(owner, { action: "agents", serverId });
    if (!active(link) || !agents.agents?.some((agent) => agent.id === pair.agentId)) return yield* denied();
    const remote = yield* history(link, pair.sessionId);
    if (!active(link)) return yield* denied();
    const actor = sender();
    if (!actor) return yield* denied();
    if (returning) {
      if (toX) {
        const local = yield* service.readConversation(pair.localAgentId);
        if (local.activeTurnId || !active(link) || !link.threadId || local.threadId !== link.threadId)
          return yield* denied();
      } else if (remote.busy) return yield* denied();
      delete task.canReturn;
    }
    if (toX) {
      const input = { agentId: pair.localAgentId, text: redactSecrets(text), clientMessageId: task.id };
      if (returning) yield* service.sendMessage(input, actor);
      else entry.target = (yield* service.startTask(input, actor)).id;
    } else {
      const sent = yield* client.run(owner, {
        action: "send",
        serverId,
        agentId: pair.agentId,
        text: redactSecrets(text),
        ...(returning ? { sessionId: pair.sessionId } : {}),
      });
      if (!sent.sessionId || (returning ? sent.sessionId !== pair.sessionId : sent.sessionId === pair.sessionId))
        return yield* failed();
      if (!returning) entry.target = sent.sessionId;
    }
    if (returning) task.status = "returned";
  });

  const run = Effect.fn("NourideBridge.run")(function* (
    owner: string,
    input: NourideBridgeRequest,
  ): Effect.fn.Return<NourideResult, Error> {
    if (!owner || getOwner() !== owner) return yield* denied();
    const { serverId } = input;
    if (input.action === "unpair") revoke(owner, serverId);
    if (input.action === "pair") {
      const { agentId, sessionId, localAgentId } = input;
      yield* connect({
        owner,
        serverId,
        pair: { agentId, sessionId, localAgentId },
        threadId: null,
        entries: [],
        seen: new Set(),
        reading: false,
      });
    }
    const link = links.get(serverId);
    if (link && (link.owner !== owner || !link.timer || !active(link))) return yield* denied();
    if (input.action === "bridge" && link) yield* refresh(link);
    if (input.action === "delegate" || "taskId" in input) {
      if (!link) return yield* denied();
      const entry =
        input.action === "delegate"
          ? add(link, input.direction, input.text.trim(), false)
          : link.entries.find((item) => item.task.id === input.taskId);
      if (!entry) return yield* denied();
      const { task } = entry;
      const returning = input.action === "returnResult";
      if (returning ? task.status !== "done" || !task.canReturn || !task.result : task.status !== "pending")
        return yield* denied();
      if (input.action === "reject") task.status = "rejected";
      else {
        task.status = "running";
        yield* dispatch(link, entry, returning).pipe(
          Effect.catchCause(() => {
            if (task.canReturn) {
              task.status = "done";
              return denied();
            }
            task.status = "failed";
            return Effect.void;
          }),
        );
      }
    }
    if (getOwner() !== owner || (link && !active(link))) return yield* denied();
    return {
      localAgents: localAgents().map(({ id, name }) => ({ id, name })),
      ...(link ? { pair: { ...link.pair }, tasks: link.entries.map(({ task }) => ({ ...task })) } : { tasks: [] }),
    };
  });
  return { run, revoke, dispose };
}
