import { randomUUID } from "node:crypto";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

/** Host-only text relay. No server listener or agent-client registration. */
const RELAY_ROUTE_IDS = ["openai-responses", "groq-openai", "openrouter-free"] as const;
export type RelayRouteId = (typeof RELAY_ROUTE_IDS)[number];
export type RouteSpec = Readonly<{
  provider: string;
  model: string;
  endpoint: string;
  auth: "api-key";
  billing: string;
}>;
export const ROUTES: Readonly<Record<RelayRouteId, RouteSpec>> = Object.freeze({
  "openai-responses": Object.freeze({
    provider: "OpenAI API",
    model: "gpt-5-mini",
    endpoint: "https://api.openai.com/v1/responses",
    auth: "api-key",
    billing: "API account billing; separate from ChatGPT subscription",
  }),
  "groq-openai": Object.freeze({
    provider: "Groq API",
    model: "openai/gpt-oss-20b",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    auth: "api-key",
    billing: "Account plan unknown; consult provider",
  }),
  "openrouter-free": Object.freeze({
    provider: "OpenRouter Free",
    model: "openrouter/free",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    auth: "api-key",
    billing: "Zero-price route only; availability and usage limits vary",
  }),
});

export type RelayOutcome = "completed" | "failed" | "rate-limited" | "interrupted" | "blocked";
export type RelayUsage = Readonly<{
  input: number | null;
  output: number | null;
  cachedInput: number | null;
  source: "provider-reported" | "unavailable";
}>;
export type RelayRecord = Readonly<{
  id: string;
  startedAt: number;
  latencyMs: number;
  route: RelayRouteId;
  model: string;
  agentId: string;
  clientId: string;
  accountId: string;
  outcome: RelayOutcome;
  status: number | null;
  networkAttempted: boolean;
  usage: RelayUsage;
}>;
export type RouteCredentialMetadata = Readonly<{ configured: boolean; accountId: string }>;
type RelayErrorCode =
  | "invalid-input"
  | "unsupported-route"
  | "capacity"
  | "key-unavailable"
  | "upstream-rate-limit"
  | "upstream-error"
  | "invalid-response"
  | "interrupted";
export class RelayError extends Error {
  readonly code: RelayErrorCode;
  constructor(code: RelayErrorCode) {
    super(code);
    this.name = "RelayError";
    this.code = code;
  }
}
type Request = Readonly<{
  route: RelayRouteId;
  agentId: string;
  clientId: string;
  messages: readonly Readonly<{ role: "user" | "assistant"; content: string }>[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
}>;
export type RelayFetcher = (url: string, init: RequestInit) => Promise<Response>;
export type RelayResponse = Readonly<{ text: string; record: RelayRecord }>;
type Options = Readonly<{
  /** Host-only metadata lookup; cards never call credential resolver. */
  metadata: (route: RelayRouteId) => RouteCredentialMetadata;
  /** Host-only resolver must later be scoped to explicit route+agent authorization. */
  resolveAuthorizedKey: (route: RelayRouteId, agentId: string, accountId: string) => Promise<string | null>;
  onRecord?: (record: RelayRecord) => void;
  fetcher?: RelayFetcher;
  now?: () => number;
  concurrency?: number;
  retentionRows?: number;
}>;
const noUsage = (): RelayUsage => ({ input: null, output: null, cachedInput: null, source: "unavailable" });
const idPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const boundedInteger = (value: number | undefined, fallback: number, min: number, max: number) => {
  const result = value ?? fallback;
  if (!Number.isInteger(result) || result < min || result > max) throw new RelayError("invalid-input");
  return result;
};
function routeSpec(route: RelayRouteId): RouteSpec {
  if (!Object.hasOwn(ROUTES, route)) throw new RelayError("unsupported-route");
  return ROUTES[route];
}
export function decodeRelayRequest(value: unknown): Request {
  if (!isDynamicRecord(value)) throw new RelayError("invalid-input");
  const route = RELAY_ROUTE_IDS.find((id) => id === value.route);
  if (!route) throw new RelayError("unsupported-route");
  const { agentId, clientId, messages, maxOutputTokens, signal } = value;
  if (
    typeof agentId !== "string" ||
    !idPattern.test(agentId) ||
    typeof clientId !== "string" ||
    !idPattern.test(clientId) ||
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > 32 ||
    (maxOutputTokens !== undefined && typeof maxOutputTokens !== "number") ||
    (signal !== undefined && !(signal instanceof AbortSignal))
  )
    throw new RelayError("invalid-input");
  const parsed: { role: "user" | "assistant"; content: string }[] = [];
  let characters = 0;
  for (const message of messages) {
    if (
      !isDynamicRecord(message) ||
      (message.role !== "user" && message.role !== "assistant") ||
      typeof message.content !== "string" ||
      !message.content.length
    )
      throw new RelayError("invalid-input");
    characters += message.content.length;
    if (characters > 64 * 1024) throw new RelayError("invalid-input");
    parsed.push({ role: message.role, content: message.content });
  }
  if (parsed.at(-1)?.role !== "user") throw new RelayError("invalid-input");
  return {
    route,
    agentId,
    clientId,
    messages: parsed,
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(signal === undefined ? {} : { signal }),
  };
}
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function object(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : {};
}
type ParsedRelayResult = { text: string; usage: RelayUsage };
function parseResult(route: RelayRouteId, data: unknown): ParsedRelayResult {
  const root = object(data),
    usage = object(root.usage);
  const openai = route === "openai-responses";
  const input = count(usage[openai ? "input_tokens" : "prompt_tokens"]),
    output = count(usage[openai ? "output_tokens" : "completion_tokens"]);
  const cachedInput = count(object(usage[openai ? "input_tokens_details" : "prompt_tokens_details"]).cached_tokens);
  const report: RelayUsage = {
    input,
    output,
    cachedInput,
    source: input === null && output === null && cachedInput === null ? "unavailable" : "provider-reported",
  };
  let text: string | undefined;
  if (openai) {
    const pieces: string[] = [];
    if (Array.isArray(root.output))
      for (const item of root.output) {
        const row = object(item);
        if (row.type !== "message" || !Array.isArray(row.content)) continue;
        for (const part of row.content) {
          const p = object(part);
          if (p.type === "output_text" && typeof p.text === "string") pieces.push(p.text);
        }
      }
    text = pieces.length ? pieces.join("") : undefined;
  } else {
    const first = Array.isArray(root.choices) ? object(root.choices[0]) : {};
    const content = object(first.message).content;
    if (typeof content === "string") text = content;
  }
  if (text === undefined) throw new RelayError("invalid-response");
  return { text, usage: report };
}
async function boundedResult(
  response: Response,
  route: RelayRouteId,
  limit = 2 * 1024 * 1024,
): Promise<ParsedRelayResult> {
  const reader = response.body?.getReader();
  if (!reader) throw new RelayError("invalid-response");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0,
    result = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new RelayError("invalid-response");
      result += decoder.decode(value, { stream: true });
    }
    result += decoder.decode();
    return parseResult(route, JSON.parse(result));
  } catch {
    try {
      await reader.cancel();
    } catch {}
    throw new RelayError("invalid-response");
  } finally {
    reader.releaseLock();
  }
}
function payload(req: Request, model: string, max: number) {
  const messages = req.messages.map(({ role, content }) => ({ role, content }));
  if (req.route === "openai-responses") return { model, input: messages, max_output_tokens: max, store: false };
  return {
    model,
    messages,
    max_tokens: max,
    stream: false,
    ...(req.route === "openrouter-free"
      ? { provider: { max_price: { prompt: 0, completion: 0 }, allow_fallbacks: false } }
      : {}),
  };
}
export function createRelay(options: Options) {
  const fetcher = options.fetcher ?? fetch,
    now = options.now ?? Date.now;
  const maximum = boundedInteger(options.concurrency, 2, 1, 8),
    retention = boundedInteger(options.retentionRows, 1000, 1, 5000);
  let active = 0,
    rows: RelayRecord[] = [];
  const accountMetadata = (id: RelayRouteId): RouteCredentialMetadata => {
    const m = options.metadata(id);
    if (!idPattern.test(m.accountId) || typeof m.configured !== "boolean") throw new RelayError("invalid-input");
    return m;
  };
  function push(row: RelayRecord) {
    const immutable = Object.freeze({ ...row, usage: Object.freeze({ ...row.usage }) });
    rows.push(immutable);
    if (rows.length > retention) rows = rows.slice(-retention);
    try {
      options.onRecord?.(immutable);
    } catch {}
    return immutable;
  }
  const send = async (input: Request): Promise<RelayResponse> => {
    const req = decodeRelayRequest(input),
      spec = routeSpec(req.route);
    const max = boundedInteger(req.maxOutputTokens, 1024, 1, 2048),
      metadata = accountMetadata(req.route);
    const startedAt = now(),
      id = randomUUID();
    let status: number | null = null,
      networkAttempted = false;
    const record = (outcome: RelayOutcome, usage = noUsage()) =>
      push({
        id,
        startedAt,
        latencyMs: Math.max(0, now() - startedAt),
        route: req.route,
        model: spec.model,
        agentId: req.agentId,
        clientId: req.clientId,
        accountId: metadata.accountId,
        outcome,
        status,
        networkAttempted,
        usage,
      });
    if (req.signal?.aborted) {
      record("interrupted");
      throw new RelayError("interrupted");
    }
    if (active >= maximum) {
      record("blocked");
      throw new RelayError("capacity");
    }
    if (!metadata.configured) {
      record("blocked");
      throw new RelayError("key-unavailable");
    }
    active++;
    try {
      let key: string | null = null;
      try {
        key = await options.resolveAuthorizedKey(req.route, req.agentId, metadata.accountId);
      } catch {
        throw new RelayError("key-unavailable");
      }
      if (req.signal?.aborted) throw new RelayError("interrupted");
      if (typeof key !== "string" || !key || /[\r\n]/.test(key)) throw new RelayError("key-unavailable");
      const signal = req.signal
        ? AbortSignal.any([req.signal, AbortSignal.timeout(60_000)])
        : AbortSignal.timeout(60_000);
      networkAttempted = true;
      const response = await fetcher(spec.endpoint, {
        method: "POST",
        redirect: "error",
        signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload(req, spec.model, max)),
      });
      status = response.status;
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {}
        throw new RelayError(status === 429 ? "upstream-rate-limit" : "upstream-error");
      }
      const parsed = await boundedResult(response, req.route);
      return { text: parsed.text, record: record("completed", parsed.usage) };
    } catch (cause) {
      const code = req.signal?.aborted ? "interrupted" : cause instanceof RelayError ? cause.code : "upstream-error";
      record(
        code === "interrupted"
          ? "interrupted"
          : code === "upstream-rate-limit"
            ? "rate-limited"
            : code === "key-unavailable"
              ? "blocked"
              : "failed",
      );
      throw new RelayError(code);
    } finally {
      active--;
    }
  };
  return {
    send,
    snapshot: () => ({
      accounts: RELAY_ROUTE_IDS.map((id) => {
        const spec = ROUTES[id],
          meta = accountMetadata(id);
        return {
          route: id,
          provider: spec.provider,
          model: spec.model,
          auth: spec.auth,
          keyConfigured: meta.configured,
          accountId: meta.accountId,
          billing: spec.billing,
          connection: "not verified" as const,
          quota: null,
          quotaSource: "unavailable" as const,
        };
      }),
      usage: [...rows],
      capacity: {
        active,
        maxConcurrent: maximum,
        maxInputCodeUnits: 64 * 1024,
        maxOutputTokens: 2048,
        limitsSource: "local relay guardrail, not provider quota" as const,
      },
      compression: { enabled: false, reason: "Text-only pilot; tool-result compression unavailable" as const },
      cost: { estimatedSpend: null, reason: "No verified price book or invoice reconciliation" as const },
      storage: { retentionRows: retention, persistent: false },
    }),
  };
}
