import {
  X_RELAY_GATEWAY_FLOWS,
  X_RELAY_GATEWAY_STATUSES,
  X_RELAY_ROUTES,
  type XRelayCount,
  type XRelayGatewayState,
  type XRelayResult,
} from "@openbot/contracts/ipc";
import {
  decodeCount,
  decodeList,
  decodeOneOf,
  decodeRecord,
  nullableNumber,
  requiredBoolean,
  requiredString,
} from "@openbot/contracts/ipc-decoding";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";

function counts(record: DynamicRecord): XRelayCount {
  const reportedTotal = nullableNumber(record, "reportedTotal");
  if (reportedTotal !== null) decodeCount(reportedTotal, "reportedTotal");
  return {
    reportedTotal,
    reportedRequests: decodeCount(record.reportedRequests, "reportedRequests"),
    unknownRequests: decodeCount(record.unknownRequests, "unknownRequests"),
  };
}
function decodeGateway(g: DynamicRecord): XRelayGatewayState {
  const origin = requiredString(g, "origin");
  if (origin !== "" && (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin) || !URL.canParse(origin)))
    throw new Error("Invalid local gateway origin.");
  return {
    status: decodeOneOf(g.status, X_RELAY_GATEWAY_STATUSES, "gateway status"),
    origin,
    ...(g.providerId === undefined ? {} : { providerId: requiredString(g, "providerId") }),
    ...(g.userCode === undefined ? {} : { userCode: requiredString(g, "userCode") }),
    providers: decodeList(g.providers, "providers", (p) => ({
      id: requiredString(p, "id"),
      displayName: requiredString(p, "displayName"),
      count: decodeCount(p.count, "count"),
      limit: p.limit === null ? null : decodeCount(p.limit, "limit"),
      modelCount: decodeCount(p.modelCount, "modelCount"),
      flow: p.flow === null ? null : decodeOneOf(p.flow, X_RELAY_GATEWAY_FLOWS, "flow"),
      isCustom: requiredBoolean(p, "isCustom"),
    })),
    accounts: decodeList(g.accounts, "accounts", (a) => ({
      label: requiredString(a, "label"),
      status: decodeOneOf(a.status, ["connected", "cooldown", "expired"], "account status"),
      ...(a.lastActive === undefined ? {} : { lastActive: decodeCount(a.lastActive, "lastActive") }),
    })),
  };
}

export function decodeXRelayResult(value: unknown): XRelayResult {
  const r = decodeRecord(value, "X Relay result");
  if (r.error !== undefined) return { error: requiredString(r, "error") };
  if (r.gateway !== undefined) return { gateway: decodeGateway(decodeRecord(r.gateway, "gateway")) };
  const d = decodeRecord(r.dashboard, "X Relay dashboard");
  const accounts = decodeList(d.accounts, "X Relay accounts", (a) => ({
    route: decodeOneOf(a.route, X_RELAY_ROUTES, "route"),
    model: requiredString(a, "model"),
    keyConfigured: requiredBoolean(a, "keyConfigured"),
    allowedAgents: decodeList(a.allowedAgents, "X Relay scope", (agent) => ({ id: requiredString(agent, "id") })),
  }));
  if (accounts.length > 3 || new Set(accounts.map((a) => a.route)).size !== accounts.length)
    throw new Error("Invalid X Relay accounts.");
  const byRoute = decodeList(d.byRoute, "X Relay provider usage", (row) => ({
    route: decodeOneOf(row.route, X_RELAY_ROUTES, "route"),
    requests: decodeCount(row.requests, "requests"),
    attempted: decodeCount(row.attempted, "attempted"),
    failed: decodeCount(row.failed, "failed"),
    input: counts(decodeRecord(row.input, "input")),
    output: counts(decodeRecord(row.output, "output")),
  }));
  if (byRoute.length > 3 || new Set(byRoute.map((row) => row.route)).size !== byRoute.length)
    throw new Error("Invalid X Relay provider usage.");
  const agents = decodeList(d.agents, "X Relay agents", (a) => ({
    id: requiredString(a, "id"),
    name: requiredString(a, "name"),
  }));
  const avgLatencyMs = nullableNumber(d, "avgLatencyMs");
  if (avgLatencyMs !== null) decodeCount(avgLatencyMs, "avgLatencyMs");
  const active = decodeCount(d.active, "active"),
    maxConcurrent = decodeCount(d.maxConcurrent, "maxConcurrent");
  if (maxConcurrent < 1 || maxConcurrent > 8 || active > maxConcurrent) throw new Error("Invalid X Relay capacity.");
  return {
    dashboard: {
      accounts,
      byRoute,
      agents,
      requests: decodeCount(d.requests, "requests"),
      attempted: decodeCount(d.attempted, "attempted"),
      failed: decodeCount(d.failed, "failed"),
      input: counts(decodeRecord(d.input, "input")),
      output: counts(decodeRecord(d.output, "output")),
      cached: counts(decodeRecord(d.cached, "cached")),
      avgLatencyMs,
      active,
      maxConcurrent,
      keyringAvailable: requiredBoolean(d, "keyringAvailable"),
      persistence: decodeOneOf(d.persistence, ["ready", "write-failed"] as const, "persistence"),
    },
    ...(r.reply === undefined ? {} : { reply: requiredString(r, "reply") }),
  };
}
