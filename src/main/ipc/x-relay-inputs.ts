import {
  X_RELAY_GATEWAY_PAGES,
  X_RELAY_ROUTES,
  type XRelayGatewayRequest,
  type XRelayRequest,
} from "@openbot/contracts/ipc";
import { isObject, requireString } from "./validation";

const invalid = (): never => {
  throw new Error("Invalid X Relay request.");
};
function gatewayRequest(value: unknown): XRelayGatewayRequest {
  if (!isObject(value)) return invalid();
  const providerId = () => {
    const id = requireString(value.providerId, "providerId", 128);
    return /^[a-zA-Z0-9_-]+$/.test(id) ? id : invalid();
  };
  switch (value.op) {
    case "login": {
      const raw = requireString(value.origin, "origin", 2048).trim();
      if (!/^https?:\/\/[^/?#@\\\s]+(?:\/(?:dashboard(?:\/llm-gateway)?\/?)?)?$/i.test(raw)) return invalid();
      const url = URL.parse(raw);
      if (!url || (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
        return invalid();
      return { op: "login", origin: url.origin };
    }
    case "dashboard": {
      const page = X_RELAY_GATEWAY_PAGES.find((name) => name === value.page);
      if (value.page !== undefined && !page) return invalid();
      if (value.providerId !== undefined && page !== "providers" && page !== undefined) return invalid();
      return {
        op: "dashboard",
        ...(page ? { page } : {}),
        ...(value.providerId !== undefined ? { providerId: providerId() } : {}),
      };
    }
    case "accounts":
    case "start":
      return { op: value.op, providerId: providerId() };
    case "complete":
      return { op: value.op, callback: requireString(value.callback, "callback", 8192).trim() };
    case "refresh":
    case "logout":
    case "cancel":
    case "open":
    case "verify":
      return { op: value.op };
    default:
      return invalid();
  }
}
export function parseXRelayRequest(value: unknown): XRelayRequest {
  if (!isObject(value)) return invalid();
  if (value.action === "gateway") return { action: "gateway", request: gatewayRequest(value.request) };
  const range = value.range;
  if (range !== "24h" && range !== "7d" && range !== "30d") return invalid();
  if (value.action === "status") return { action: "status", range };
  const route = X_RELAY_ROUTES.find((id) => id === value.route);
  if (!route) return invalid();
  switch (value.action) {
    case "authorize":
      return { action: "authorize", range, route };
    case "connect":
      return { action: "connect", range, route, key: requireString(value.key, "key", 4096).trim() };
    case "exchange":
      if (route !== "openrouter-free") return invalid();
      return { action: "exchange", range, route, code: requireString(value.code, "code", 4096).trim() };
    case "access":
    case "configure": {
      if (!Array.isArray(value.agentIds) || value.agentIds.length > 64) return invalid();
      const agentIds = [...new Set(value.agentIds.map((id: unknown) => requireString(id, "agentId", 128)))];
      if (value.action === "access") return { action: "access", range, route, agentIds };
      if (!agentIds.length) return invalid();
      return { action: "configure", range, route, key: requireString(value.key, "key", 4096), agentIds };
    }
    case "disconnect":
      return { action: "disconnect", range, route };
    case "playground":
      return {
        action: "playground",
        range,
        route,
        agentId: requireString(value.agentId, "agentId", 128),
        text: requireString(value.text, "text", 8192),
      };
    default:
      return invalid();
  }
}
