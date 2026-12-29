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

test("gateway login accepts only dashboard origins and provider paths are fixed", () => {
  const parse = (request: unknown) => parseXRelayRequest({ action: "gateway", request });
  for (const origin of [
    "https://example.org/dashboard/llm-gateway",
    "http://127.0.0.1:3000/dashboard/",
    "http://[::1]:2222",
  ]) {
    expect(parse({ op: "login", origin })).toEqual({
      action: "gateway",
      request: { op: "login", origin: new URL(origin).origin },
    });
  }
  for (const origin of [
    "http://example.org",
    "https://user@example.org",
    "https://example.org/?token=abc",
    "https://example.org/#abc",
    "https://example.org/admin",
    "file:///dashboard",
    "https://example.org/../dashboard",
    "https://example.org\\@other.test",
  ]) {
    expect(() => parse({ op: "login", origin })).toThrow();
  }
  expect(() => parse({ op: "dashboard", page: "//example.org" })).toThrow();
  expect(() => parse({ op: "accounts", providerId: "../admin" })).toThrow();
  expect(() => parse({ op: "start", providerId: "a%2fadmin" })).toThrow();
  expect(parse({ op: "open", url: "file:///unsafe" })).toEqual({ action: "gateway", request: { op: "open" } });
  expect(parse({ op: "verify", device_code: "untrusted" })).toEqual({ action: "gateway", request: { op: "verify" } });
});
