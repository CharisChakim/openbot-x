import type { RelayRecord, RelayRouteId } from "./relay-core.ts";

export type UsageFilters = Readonly<{
  fromMs: number;
  toMs: number;
  route?: RelayRouteId;
  clientId?: string;
  accountId?: string;
  agentId?: string;
}>;
type TokenAggregate = Readonly<{ reportedTotal: number | null; reportedRequests: number; unknownRequests: number }>;
function tokenAggregate(rows: readonly RelayRecord[], field: "input" | "output" | "cachedInput"): TokenAggregate {
  let total = 0,
    known = 0;
  for (const row of rows) {
    const value = row.usage[field];
    if (value !== null) {
      total += value;
      known++;
    }
  }
  return { reportedTotal: known === 0 ? null : total, reportedRequests: known, unknownRequests: rows.length - known };
}
function totals(rows: readonly RelayRecord[]) {
  const outcome = { completed: 0, failed: 0, "rate-limited": 0, interrupted: 0, blocked: 0 };
  for (const row of rows) outcome[row.outcome]++;
  const attempted = rows.filter((row) => row.networkAttempted).length;
  const completed = rows.filter((row) => row.outcome === "completed");
  return {
    requests: rows.length,
    attempted,
    outcome,
    inputTokens: tokenAggregate(rows, "input"),
    outputTokens: tokenAggregate(rows, "output"),
    cachedInputTokens: tokenAggregate(rows, "cachedInput"),
    completedAvgLatencyMs:
      completed.length === 0
        ? null
        : Math.round(completed.reduce((sum, row) => sum + row.latencyMs, 0) / completed.length),
    estimatedSpend: null,
    compressionSavings: null,
  };
}
function breakdown(rows: readonly RelayRecord[], field: "route" | "clientId" | "accountId" | "agentId" | "model") {
  const groups = new Map<string, RelayRecord[]>();
  for (const row of rows) {
    const group = groups.get(row[field]) ?? [];
    group.push(row);
    groups.set(row[field], group);
  }
  return [...groups]
    .map(([id, group]) => ({ id, ...totals(group) }))
    .sort((a, b) => b.requests - a.requests || a.id.localeCompare(b.id));
}
export function usageDashboard(rows: readonly RelayRecord[], filters: UsageFilters) {
  if (!Number.isFinite(filters.fromMs) || !Number.isFinite(filters.toMs) || filters.fromMs > filters.toMs)
    throw new Error("invalid-window");
  const matches = rows.filter(
    (row) =>
      row.startedAt >= filters.fromMs &&
      row.startedAt < filters.toMs &&
      (filters.route === undefined || row.route === filters.route) &&
      (filters.clientId === undefined || row.clientId === filters.clientId) &&
      (filters.accountId === undefined || row.accountId === filters.accountId) &&
      (filters.agentId === undefined || row.agentId === filters.agentId),
  );
  return {
    ...totals(matches),
    byProvider: breakdown(matches, "route"),
    byClient: breakdown(matches, "clientId"),
    byAccount: breakdown(matches, "accountId"),
    byAgent: breakdown(matches, "agentId"),
    byModel: breakdown(matches, "model"),
    recentRequests: [...matches].reverse().slice(0, 50),
    source: "retained local request records only",
  };
}
export function capacityGuidance(active: number, maxConcurrent: number) {
  if (
    !Number.isInteger(active) ||
    !Number.isInteger(maxConcurrent) ||
    active < 0 ||
    maxConcurrent < 1 ||
    active > maxConcurrent
  )
    throw new Error("invalid-capacity");
  return {
    active,
    maxConcurrent,
    remainingSlots: maxConcurrent - active,
    state: active === maxConcurrent ? "saturated" : active === 0 ? "idle" : "available",
    source: "local concurrency limit (not provider rate limit or RAM capacity)",
    ramSavings: null,
    recommendation:
      active === maxConcurrent
        ? "Wait for a turn to complete before starting another."
        : "Tune only after comparable host/process memory and workload measurements.",
  };
}
