import { randomUUID } from "node:crypto";
import { type DynamicRecord, isDynamicRecord, isOneOf } from "@openbot/contracts/runtime-values";
import { capacityGuidance, type UsageFilters, usageDashboard } from "./dashboard-read-model.ts";
import {
  createRelay,
  type RelayFetcher,
  type RelayOutcome,
  type RelayRecord,
  type RelayRouteId,
  ROUTES,
} from "./relay-core.ts";

/** Host-only adapter. Wire through existing requireSystemKeyring safeStorageCipher.
 * NEVER expose configure/disconnect/send to an unrestricted renderer or provider-origin code. */
export type HostCipher = Readonly<{
  canPersist: () => boolean;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
}>;
export type HostRepository = Readonly<{
  load: () => Promise<unknown>;
  save: (value: RelayHostSnapshot) => Promise<void>;
}>;
type Credential = Readonly<{
  route: RelayRouteId;
  accountId: string;
  allowedAgentIds: readonly string[];
  ciphertext: string;
}>;
export type RelayHostSnapshot = Readonly<{
  version: 1;
  credentials: readonly Credential[];
  usage: readonly RelayRecord[];
}>;
type Options = Readonly<{
  cipher: HostCipher;
  repository: HostRepository;
  fetcher?: RelayFetcher;
  concurrency?: number;
  retentionRows?: number;
  now?: () => number;
  registerSecret?: (key: string) => void;
}>;
const idRe = /^[A-Za-z0-9_.:-]{1,128}$/;
const ciphertextRe = /^[A-Za-z0-9+/]+={0,2}$/;
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === "string" && idRe.test(v);
const isRoute = (v: unknown): v is RelayRouteId => typeof v === "string" && Object.hasOwn(ROUTES, v);
const isNonnegative = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isCount = (v: unknown): v is number | null => v === null || isNonnegative(v);
const outcomes: readonly RelayOutcome[] = ["completed", "failed", "rate-limited", "blocked", "interrupted"];
const isStatus = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599);
const object = (v: unknown): DynamicRecord => (isDynamicRecord(v) ? v : {});
function scopedAgents(input: readonly string[]): string[] {
  if (!Array.isArray(input) || input.length > 64 || !input.every(isId)) throw new Error("invalid-agent-scope");
  return [...new Set(input)];
}
function decodeCredential(value: unknown): Credential {
  const c = object(value);
  if (
    !isRoute(c.route) ||
    typeof c.accountId !== "string" ||
    !uuidRe.test(c.accountId) ||
    !Array.isArray(c.allowedAgentIds) ||
    typeof c.ciphertext !== "string" ||
    c.ciphertext.length > 32768 ||
    !ciphertextRe.test(c.ciphertext)
  )
    throw new Error("unreadable-relay-state");
  return {
    route: c.route,
    accountId: c.accountId,
    allowedAgentIds: scopedAgents(c.allowedAgentIds),
    ciphertext: c.ciphertext,
  };
}
function decodeRecord(value: unknown): RelayRecord {
  const r = object(value),
    u = object(r.usage);
  if (
    typeof r.id !== "string" ||
    !uuidRe.test(r.id) ||
    !isNonnegative(r.startedAt) ||
    !isNonnegative(r.latencyMs) ||
    !isRoute(r.route) ||
    r.model !== ROUTES[r.route].model ||
    !isId(r.agentId) ||
    !isId(r.clientId) ||
    !isId(r.accountId) ||
    !isOneOf(outcomes, r.outcome) ||
    !isStatus(r.status) ||
    typeof r.networkAttempted !== "boolean" ||
    !isCount(u.input) ||
    !isCount(u.output) ||
    !isCount(u.cachedInput) ||
    !(u.source === "provider-reported" || u.source === "unavailable")
  )
    throw new Error("unreadable-relay-state");
  // Explicit reconstruction; unrecognized data is never included in dashboard or re-saved.
  return {
    id: r.id,
    startedAt: r.startedAt,
    latencyMs: r.latencyMs,
    route: r.route,
    model: ROUTES[r.route].model,
    agentId: r.agentId,
    clientId: r.clientId,
    accountId: r.accountId,
    outcome: r.outcome,
    status: r.status,
    networkAttempted: r.networkAttempted,
    usage: { input: u.input, output: u.output, cachedInput: u.cachedInput, source: u.source },
  };
}
export function decodeRelayHostSnapshot(value: unknown, max: number): RelayHostSnapshot {
  if (value === null) return { version: 1, credentials: [], usage: [] };
  const r = object(value);
  if (
    r.version !== 1 ||
    !Array.isArray(r.credentials) ||
    r.credentials.length > 3 ||
    !Array.isArray(r.usage) ||
    r.usage.length > 5000
  )
    throw new Error("unreadable-relay-state");
  const credentials = r.credentials.map(decodeCredential);
  if (new Set(credentials.map((c) => c.route)).size !== credentials.length) throw new Error("unreadable-relay-state");
  return { version: 1, credentials, usage: r.usage.map(decodeRecord).slice(-max) };
}
export async function createRelayHost(options: Options) {
  const max = options.retentionRows ?? 1000;
  if (!Number.isInteger(max) || max < 1 || max > 5000) throw new Error("invalid-retention");
  let state: RelayHostSnapshot;
  try {
    state = decodeRelayHostSnapshot(await options.repository.load(), max);
  } catch {
    throw new Error("relay-state-unreadable");
  }
  let persistHealth: "ready" | "write-failed" = "ready",
    serial = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = serial.then(operation);
    serial = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  const byRoute = (route: RelayRouteId) => state.credentials.find((c) => c.route === route);
  const save = async (next: RelayHostSnapshot) => {
    try {
      await options.repository.save(next);
      persistHealth = "ready";
    } catch {
      persistHealth = "write-failed";
      throw new Error("relay-state-write-failed");
    }
  };
  let generation = 0;
  const relay = createRelay({
    metadata: (route) => {
      const c = byRoute(route);
      return { configured: !!c && options.cipher.canPersist(), accountId: c?.accountId ?? "unconfigured:" + route };
    },
    resolveAuthorizedKey: async (route, agentId, accountId) => {
      const c = byRoute(route);
      if (!options.cipher.canPersist() || !c || c.accountId !== accountId || !c.allowedAgentIds.includes(agentId))
        return null;
      try {
        const key = options.cipher.decrypt(Buffer.from(c.ciphertext, "base64"));
        options.registerSecret?.(key);
        return key;
      } catch {
        return null;
      }
    },
    ...(options.fetcher ? { fetcher: options.fetcher } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    retentionRows: max,
    onRecord: (row) => {
      state = { ...state, usage: [...state.usage, row].slice(-max) };
      generation++;
    },
  });
  // Each operation updates only credential metadata; merge any concurrent usage safely.
  const configure = async (
    input: Readonly<{ route: RelayRouteId; apiKey: string; allowedAgentIds: readonly string[] }>,
  ): Promise<void> => {
    if (
      !isRoute(input.route) ||
      typeof input.apiKey !== "string" ||
      input.apiKey.length < 1 ||
      input.apiKey.length > 4096 ||
      /[\r\n]/.test(input.apiKey)
    )
      throw new Error("invalid-credential");
    const allowedAgentIds = scopedAgents(input.allowedAgentIds);
    return enqueue(async () => {
      if (!options.cipher.canPersist()) throw new Error("relay-keyring-unavailable");
      let sealed: string;
      try {
        sealed = options.cipher.encrypt(input.apiKey).toString("base64");
      } catch {
        throw new Error("relay-keyring-unavailable");
      }
      if (!sealed || sealed.length > 32768 || !ciphertextRe.test(sealed)) throw new Error("relay-keyring-unavailable");
      const credentials = [
        ...state.credentials.filter((c) => c.route !== input.route),
        { route: input.route, accountId: randomUUID(), ciphertext: sealed, allowedAgentIds },
      ];
      await save({ ...state, credentials });
      state = { ...state, credentials };
    });
  };
  const setAccess = (route: RelayRouteId, ids: readonly string[]) => {
    const allowedAgentIds = scopedAgents(ids);
    return enqueue(async () => {
      const current = byRoute(route);
      if (!current) throw new Error("relay-account-missing");
      const credentials = state.credentials.map((c) => (c === current ? { ...c, allowedAgentIds } : c));
      await save({ ...state, credentials });
      state = { ...state, credentials };
    });
  };
  const disconnect = async (route: RelayRouteId): Promise<void> => {
    if (!isRoute(route)) throw new Error("invalid-route");
    return enqueue(async () => {
      const credentials = state.credentials.filter((c) => c.route !== route);
      await save({ ...state, credentials });
      state = { ...state, credentials };
    });
  };
  const send = async (req: Parameters<typeof relay.send>[0]) => {
    const before = generation;
    try {
      return await relay.send(req);
    } finally {
      // A disk failure must never imply inference failed and trigger duplicate model requests.
      if (generation !== before)
        await enqueue(async () => {
          try {
            await save(state);
          } catch {
            /* persistence health visible, don't retry upstream */
          }
        });
    }
  };
  const dashboard = (filters: UsageFilters) => {
    const s = relay.snapshot();
    return {
      accounts: s.accounts.map((account) => ({
        ...account,
        keyConfigured: !!byRoute(account.route),
        allowedAgents: (byRoute(account.route)?.allowedAgentIds ?? []).map((id) => ({ id })),
      })),
      usage: usageDashboard(state.usage, filters),
      capacity: capacityGuidance(s.capacity.active, s.capacity.maxConcurrent),
      compression: s.compression,
      cost: s.cost,
      persistence: { health: persistHealth, retentionRows: max, persistent: true },
      keyringAvailable: options.cipher.canPersist(),
    };
  };
  return { configure, setAccess, disconnect, send, dashboard };
}
