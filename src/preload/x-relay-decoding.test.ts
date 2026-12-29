import { expect, test } from "vitest";
import { decodeXRelayResult } from "./x-relay-decoding";

const count = { reportedTotal: null, reportedRequests: 0, unknownRequests: 0 };
const dashboard = {
  accounts: [{ route: "openai-responses", model: "gpt-5-mini", keyConfigured: false, allowedAgents: [] }],
  byRoute: [],
  agents: [{ id: "agent", name: "Test agent" }],
  requests: 0,
  attempted: 0,
  failed: 0,
  input: count,
  output: count,
  cached: count,
  avgLatencyMs: null,
  active: 0,
  maxConcurrent: 2,
  keyringAvailable: false,
  persistence: "ready",
};
test("only declared metadata crosses preload; no credentials passed through", () => {
  const result = decodeXRelayResult({
    dashboard: {
      ...dashboard,
      accounts: [
        {
          ...dashboard.accounts[0],
          ciphertext: "synthetic-key",
          allowedAgents: [{ id: "agent", secret: "synthetic-key" }],
        },
      ],
      byRoute: [
        {
          route: "openai-responses",
          requests: 1,
          attempted: 1,
          failed: 0,
          input: count,
          output: count,
          secret: "synthetic-key",
        },
      ],
      credential: "synthetic-key",
    },
  });
  expect(JSON.stringify(result)).not.toContain("synthetic-key");
});
test("malformed route/capacity and token counts rejected", () => {
  expect(() => decodeXRelayResult({ dashboard: { ...dashboard, active: 3 } })).toThrow();
  expect(() =>
    decodeXRelayResult({ dashboard: { ...dashboard, accounts: [{ ...dashboard.accounts[0], route: "unknown" }] } }),
  ).toThrow();
  expect(() => decodeXRelayResult({ dashboard: { ...dashboard, input: { ...count, reportedTotal: -1 } } })).toThrow();
});
