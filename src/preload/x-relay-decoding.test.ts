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

test("gateway results contain only public fields and known states", () => {
  const gateway = {
    status: "device",
    origin: "http://127.0.0.1:35001",
    providerId: "kiro",
    userCode: "ABCD",
    providers: [
      {
        id: "kiro",
        displayName: "Kiro",
        count: 1,
        limit: null,
        modelCount: 5,
        isCustom: false,
        flow: "device-code",
        config: "private",
      },
    ],
    accounts: [{ label: "Team", status: "connected", lastActive: 17, accessToken: "private", refreshToken: "private" }],
    device_code: "private",
    redirectUrl: "private",
  };
  expect(() => decodeXRelayResult({ gateway: { ...gateway, origin: "https://example.org" } })).toThrow();
  const result = decodeXRelayResult({ gateway });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(result).toMatchObject({ gateway: { status: "device", userCode: "ABCD", accounts: [{ label: "Team" }] } });
  expect(() => decodeXRelayResult({ gateway: { ...gateway, status: "arbitrary" } })).toThrow();
  expect(() =>
    decodeXRelayResult({ gateway: { ...gateway, providers: [{ ...gateway.providers[0], count: -1 }] } }),
  ).toThrow();
});
