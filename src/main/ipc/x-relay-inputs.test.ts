import { expect, test } from "vitest";
import { parseXRelayRequest } from "./x-relay-inputs";

test("only fixed official route and validated owner scope payload", () => {
  expect(
    parseXRelayRequest({
      action: "configure",
      range: "24h",
      route: "openai-responses",
      key: "synthetic",
      agentIds: ["a", "a"],
    }),
  ).toEqual({ action: "configure", range: "24h", route: "openai-responses", key: "synthetic", agentIds: ["a"] });
  expect(() =>
    parseXRelayRequest({ action: "configure", range: "24h", route: "unknown", key: "synthetic", agentIds: ["a"] }),
  ).toThrow();
  expect(() =>
    parseXRelayRequest({
      action: "configure",
      range: "24h",
      route: "openai-responses",
      key: "synthetic",
      agentIds: [],
    }),
  ).toThrow();
  expect(() => parseXRelayRequest({ action: "status", range: "invalid" })).toThrow();
});

test("provider sign-in cannot select a callback, grant agents, or exchange a code on another route", () => {
  const request = { range: "24h", route: "groq-openai" };
  expect(parseXRelayRequest({ ...request, action: "authorize", url: "https://example.com" })).toEqual({
    ...request,
    action: "authorize",
  });
  expect(() => parseXRelayRequest({ ...request, action: "exchange", code: "example" })).toThrow();
  expect(parseXRelayRequest({ ...request, action: "connect", key: "example", agentIds: ["a"] })).toEqual({
    ...request,
    action: "connect",
    key: "example",
  });
  expect(parseXRelayRequest({ ...request, action: "access", agentIds: [] })).toEqual({
    ...request,
    action: "access",
    agentIds: [],
  });
});
