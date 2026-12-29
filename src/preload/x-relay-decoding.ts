import { X_RELAY_ROUTES, type XRelayCount, type XRelayResult } from "@openbot/contracts/ipc";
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
export function decodeXRelayResult(value: unknown): XRelayResult {
  const r = decodeRecord(value, "X Relay result");
  if (r.error !== undefined) return { error: requiredString(r, "error") };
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
