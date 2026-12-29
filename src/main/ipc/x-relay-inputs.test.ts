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
