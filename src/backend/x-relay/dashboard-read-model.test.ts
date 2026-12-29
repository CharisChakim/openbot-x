import assert from "node:assert/strict";
import { test } from "vitest";
import { capacityGuidance, usageDashboard } from "./dashboard-read-model.ts";
import type { RelayRecord } from "./relay-core.ts";

const record: RelayRecord = {
  id: "1",
  startedAt: 100,
  latencyMs: 12,
  route: "openai-responses",
  model: "gpt-5-mini",
  agentId: "agent-a",
  clientId: "client-a",
  accountId: "account-a",
  outcome: "completed",
  status: 200,
  networkAttempted: true,
  usage: { input: 10, output: 2, cachedInput: 0, source: "provider-reported" },
};
const unknown: RelayRecord = {
  ...record,
  id: "2",
  agentId: "agent-b",
  outcome: "failed",
  status: 503,
  usage: { input: null, output: null, cachedInput: null, source: "unavailable" },
};
test("reported zero distinct from unknown, separated totals and no estimates", () => {
  const r = usageDashboard([record, unknown], { fromMs: 0, toMs: 200 });
  assert.equal(r.requests, 2);
  assert.deepEqual(r.cachedInputTokens, { reportedTotal: 0, reportedRequests: 1, unknownRequests: 1 });
  assert.deepEqual(r.inputTokens, { reportedTotal: 10, reportedRequests: 1, unknownRequests: 1 });
  assert.equal(r.estimatedSpend, null);
  assert.equal(r.compressionSavings, null);
  assert.equal(r.byAgent.length, 2);
});
test("filters combine and exclude upper bound; empty totals stay unavailable", () => {
  const r = usageDashboard([record, unknown], {
    fromMs: 100,
    toMs: 101,
    agentId: "agent-b",
    clientId: "client-a",
    route: "openai-responses",
    accountId: "account-a",
  });
  assert.equal(r.requests, 1);
  assert.equal(r.inputTokens.reportedTotal, null);
  assert.equal(usageDashboard([record], { fromMs: 0, toMs: 100 }).requests, 0);
});
test("blocked attempts visible but not provider attempts; no latency fiction", () => {
  const blocked: RelayRecord = { ...unknown, outcome: "blocked", networkAttempted: false };
  const r = usageDashboard([blocked], { fromMs: 0, toMs: 200 });
  assert.equal(r.attempted, 0);
  assert.equal(r.outcome.blocked, 1);
  assert.equal(r.completedAvgLatencyMs, null);
});
test("capacity describes local slots only and never estimates memory savings", () => {
  assert.equal(capacityGuidance(2, 2).state, "saturated");
  assert.equal(capacityGuidance(1, 2).remainingSlots, 1);
  assert.equal(capacityGuidance(0, 2).ramSavings, null);
  assert.throws(() => capacityGuidance(3, 2));
});
