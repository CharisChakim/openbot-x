import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import type {
  NourideAttachment,
  NourideClientRequest,
  NourideMessage,
  NourideResult,
  NourideServer,
} from "@openbot/contracts/ipc";
import { Effect, Result, Schema, Semaphore } from "effect";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { isMissingFileError } from "../backend/file-errors";
import { readLimitedBody } from "../backend/limited-body";

interface Desktop {
  available(): boolean;
  encrypt(value: string): Buffer;
  decrypt(value: Buffer): string;
  choosePath(name: string): Promise<string | undefined>;
}

const storageError = () => new Error("storage");
const networkError = () => new Error("network");
const attachmentError = () => new Error("attachment");
const invalid = () => new Error("invalid");
const denied = () => new Error("denied");
const maxFileBytes = 8 * 1024 * 1024;

function serverOrigin(value: string) {
  if (!/^https?:\/\/[^\s\\/?#@]+\/?$/iu.test(value)) throw invalid();
  const url = new URL(value);
  if (url.protocol === "http:" && !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) throw invalid();
  return url.origin;
}

// A copied dashboard address is convenient at connection time. The stored server URL is always an origin.
function connectOrigin(value: string) {
  const dashboard = /^(https?:\/\/[^\s\\/?#@]+)\/dashboard\/?$/u.exec(value);
  return serverOrigin(dashboard?.[1] ?? value);
}

const id = Schema.NonEmptyString.check(Schema.isMaxLength(512), Schema.isPattern(/^(?!\.{1,2}$)[^\p{Cc}\p{Cs}]+$/u));
const credential = Schema.Struct({
  id,
  name: Schema.NonEmptyString,
  url: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  owner: Schema.NonEmptyString,
});
const vault = Schema.Struct({ version: Schema.Literal(1), servers: Schema.Array(credential) });
type Credential = typeof credential.Type;

const status = Schema.Struct({
  agents: Schema.Array(Schema.Struct({ id, displayName: Schema.String, enabled: Schema.Boolean })),
});
const sessions = Schema.Struct({
  sessions: Schema.Array(Schema.Struct({ id, agentId: id, title: Schema.optionalKey(Schema.String) })),
});
const turn = Schema.Struct({
  id,
  agentId: id,
  sessionId: Schema.optionalKey(id),
  status: Schema.String,
  prompt: Schema.String,
  reply: Schema.String,
  system: Schema.optionalKey(Schema.Boolean),
  attachments: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        direction: Schema.Literals(["in", "out"]),
        url: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});
const transcript = Schema.Struct({
  session: Schema.NullOr(Schema.Struct({ id, agentId: id, writable: Schema.Boolean })),
  earlier: Schema.Array(Schema.Struct({ role: Schema.Literals(["user", "assistant"]), content: Schema.String })),
  turns: Schema.Array(turn),
});
const live = Schema.Struct({ turn: Schema.NullOr(turn) });
const uploaded = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({ path: Schema.NonEmptyString, name: Schema.String, mimeType: Schema.String, bytes: Schema.Number }),
  ),
});
const sent = Schema.Struct({ sessionId: id, agentId: id });

const request = Effect.fn("Nouride.request")(function* (server: Credential, route: string, body?: FormData | string) {
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(`${server.url}/api/control${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "x-nouride-token": server.token,
          ...(typeof body === "string" ? { "content-type": "application/json" } : {}),
        },
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        body,
      }),
    catch: networkError,
  });
  if (!response.ok) {
    yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve());
    if (response.status === 401) return yield* Effect.fail(new Error("auth"));
    if (response.status === 403) return yield* Effect.fail(denied());
    if (response.status === 413 || response.status === 410) return yield* Effect.fail(attachmentError());
    if ([404, 409, 501].includes(response.status)) return yield* Effect.fail(new Error("unsupported"));
    return yield* Effect.fail(new Error("failed"));
  }
  return yield* readLimitedBody(response, maxFileBytes, (reason) =>
    reason === "too-large" ? attachmentError() : networkError(),
  ).pipe(Effect.ensuring(Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve())));
});

function json<A>(server: Credential, route: string, decoder: Schema.Decoder<A>, body?: FormData | string) {
  return request(server, route, body).pipe(
    Effect.flatMap((bytes) =>
      Effect.try({
        try: () =>
          Schema.decodeUnknownSync(decoder)(
            JSON.parse(bytes.toString("utf8"), (_, value: unknown) =>
              typeof value === "string" ? value.replaceAll(server.token, "[redacted]") : value,
            ),
          ),
        catch: () => new Error("unsupported"),
      }),
    ),
  );
}

function fileName(name: string) {
  const base = name
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    ?.replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, "-")
    .replace(/[. ]+$/gu, "");
  return !base || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(base) ? "attachment" : base;
}

const upload = Effect.fn("Nouride.upload")(function* (server: Credential, files: NourideAttachment[]) {
  if (files.length > 4) return yield* Effect.fail(attachmentError());
  const form = new FormData();
  for (const { name, data } of files) {
    if (!data.byteLength || data.byteLength > maxFileBytes || fileName(name) !== name)
      return yield* Effect.fail(attachmentError());
    form.append("files", new Blob([new Uint8Array(data)], { type: attachmentMimeTypeForName(name) }), name);
  }
  const result = yield* json(server, "/chat/upload", uploaded, form);
  if (
    result.files.length !== files.length ||
    result.files.some((file, i) => file.bytes !== files[i]?.data.byteLength)
  ) {
    return yield* Effect.fail(attachmentError());
  }
  return result.files.map(({ path, name, mimeType }) => ({ path, filename: name, mimeType }));
});

function messagesFor(sessionId: string, data: typeof transcript.Type, latest: typeof turn.Type | null) {
  const messages: NourideMessage[] = data.earlier.map(({ role, content }, i) => ({
    id: `earlier-${i}`,
    role,
    text: content,
  }));
  const turns = [...data.turns];
  if (latest && !turns.some((item) => item.id === latest.id)) turns.push(latest);
  for (const item of turns) {
    const files = (direction: "in" | "out") =>
      (item.attachments ?? []).flatMap((file, index) =>
        file.direction === direction
          ? [
              {
                name: fileName(file.name),
                turnId: item.id,
                sessionId: item.sessionId ?? sessionId,
                index,
                available: Boolean(file.url),
              },
            ]
          : [],
      );
    const input = files("in");
    const output = files("out");
    if (!item.system && (item.prompt || input.length))
      messages.push({ id: `${item.id}-user`, role: "user", text: item.prompt, files: input });
    if (item.status !== "running" && (item.reply || output.length))
      messages.push({
        id: `${item.id}-assistant`,
        role: "assistant",
        text: item.reply,
        files: output,
        incomplete: item.status !== "done" || Boolean(item.system),
      });
  }
  return messages;
}

function publicServers(servers: readonly Credential[], owner: string): NourideServer[] {
  return servers.filter((item) => item.owner === owner).map(({ id, name, url }) => ({ id, name, url }));
}

export function createNourideControl(directory: string, desktop: Desktop) {
  const path = join(directory, "openbot-x-nouride-v1.bin");
  const writes = Semaphore.makeUnsafe(1);
  const load = Effect.fn("Nouride.load")(function* () {
    const file = yield* Effect.result(Effect.tryPromise(() => readFile(path)));
    if (Result.isFailure(file)) {
      if (isMissingFileError(file.failure.cause)) return [];
      return yield* Effect.fail(storageError());
    }
    return yield* Effect.try({
      try: () => {
        if (!desktop.available()) throw storageError();
        const stored = Schema.decodeUnknownSync(vault)(JSON.parse(desktop.decrypt(file.success)));
        if (stored.servers.some((server) => serverOrigin(server.url) !== server.url)) throw storageError();
        return stored.servers;
      },
      catch: storageError,
    });
  });
  const save = Effect.fn("Nouride.save")(function* (servers: readonly Credential[]) {
    const encrypted = yield* Effect.try({
      try: () => {
        if (!desktop.available()) throw storageError();
        return desktop.encrypt(JSON.stringify({ version: 1, servers }));
      },
      catch: storageError,
    });
    yield* writeFileAtomically(path, encrypted, { createDirectory: true }).pipe(Effect.mapError(storageError));
  });
  const modify = Effect.fn("Nouride.modify")(function* (owner: string, change: Credential | string) {
    const stored = yield* load();
    const servers = stored.filter(
      (item) => item.owner !== owner || (typeof change === "string" ? item.id !== change : item.url !== change.url),
    );
    if (typeof change === "string") {
      if (stored.length === servers.length) return yield* Effect.fail(denied());
      yield* save(servers);
      return { servers: publicServers(servers, owner) };
    }
    const existing = stored.find((item) => item.owner === owner && item.url === change.url);
    servers.push(change);
    yield* save(servers);
    return { servers: publicServers(servers, owner), serverId: change.id, replacedServerId: existing?.id };
  }, writes.withPermits(1));
  const run = Effect.fn("Nouride.run")(function* (
    owner: string,
    input: NourideClientRequest,
  ): Effect.fn.Return<NourideResult & { replacedServerId?: string | undefined }, Error> {
    if (!owner.trim()) return yield* Effect.fail(denied());
    if (input.action === "connect") {
      const url = yield* Effect.try({
        try: () => connectOrigin(input.url.trim()),
        catch: () => new Error("invalid-url"),
      });
      const token = input.token.trim();
      const name = input.name.trim() || new URL(url).host;
      if (!/^[\x21-\x7e]+$/u.test(token) || url.includes(token) || name.includes(token))
        return yield* Effect.fail(new Error("invalid-token"));
      const server = { id: randomUUID(), name, url, token, owner };
      yield* json(server, "/status", status);
      return yield* modify(owner, server);
    }
    if (input.action === "disconnect") return yield* modify(owner, input.serverId);
    const stored = yield* load();
    if (input.action === "list") return { servers: publicServers(stored, owner) };
    const server = stored.find((item) => item.owner === owner && item.id === input.serverId);
    if (!server) return yield* Effect.fail(denied());
    if (input.action === "agents") {
      const { agents } = yield* json(server, "/status", status);
      return {
        agents: agents.filter((agent) => agent.enabled).map(({ id, displayName }) => ({ id, name: displayName || id })),
      };
    }
    if (!("agentId" in input) || !Schema.is(id)(input.agentId) || input.agentId.includes(server.token))
      return yield* Effect.fail(invalid());
    if (input.action === "sessions") {
      const data = yield* json(server, `/sessions?agent=${encodeURIComponent(input.agentId)}&limit=200`, sessions);
      return {
        sessions: data.sessions
          .filter((item) => item.agentId === input.agentId)
          .map(({ id, title }) => ({ id, title: title || id })),
      };
    }
    const sessionId = input.sessionId;
    if (sessionId !== undefined && (!Schema.is(id)(sessionId) || sessionId.includes(server.token)))
      return yield* Effect.fail(invalid());
    const route = `/sessions/${encodeURIComponent(sessionId ?? "")}`;
    const data = sessionId ? yield* json(server, `${route}/turns`, transcript) : undefined;
    if (data?.session && (data.session.id !== sessionId || data.session.agentId !== input.agentId))
      return yield* Effect.fail(denied());
    if (input.action === "send") {
      if (sessionId && !data?.session?.writable) return yield* Effect.fail(denied());
      if (input.text.length > 32_000 || (!input.text.trim() && !input.attachments?.length))
        return yield* Effect.fail(invalid());
      const attachments = input.attachments?.length ? yield* upload(server, input.attachments) : undefined;
      const result = yield* json(
        server,
        "/chat/send",
        sent,
        JSON.stringify({ agent: input.agentId, sessionId, text: input.text, attachments }),
      );
      if (result.agentId !== input.agentId || (sessionId && result.sessionId !== sessionId))
        return yield* Effect.fail(denied());
      return { sessionId: result.sessionId };
    }
    if (!sessionId || !data) return yield* Effect.fail(invalid());
    if (input.action === "download") {
      const item = data.turns.find(
        (t) => t.id === input.turnId && t.agentId === input.agentId && (!t.sessionId || t.sessionId === sessionId),
      );
      const file = item?.attachments?.[input.index];
      if (!item || !file?.url || !Number.isSafeInteger(input.index) || item.id.includes(server.token))
        return yield* Effect.fail(attachmentError());
      const destination = yield* Effect.tryPromise({
        try: () => desktop.choosePath(fileName(file.name)),
        catch: attachmentError,
      });
      if (!destination) return {};
      const bytes = yield* request(server, `${route}/turns/${encodeURIComponent(item.id)}/files/${input.index}`);
      yield* writeFileAtomically(destination, bytes).pipe(Effect.mapError(attachmentError));
      return {};
    }
    const { turn: latest } = yield* json(server, `${route}/live`, live);
    const foreign = (item: typeof turn.Type) =>
      item.agentId !== input.agentId || (item.sessionId !== undefined && item.sessionId !== sessionId);
    if (data.turns.some(foreign) || (latest && foreign(latest))) return yield* Effect.fail(denied());
    const busy = latest?.status === "running";
    return {
      messages: messagesFor(sessionId, data, latest),
      busy,
      live: busy ? latest.reply : undefined,
      writable: data.session?.writable ?? true,
    };
  });
  return { run };
}
