import { X_RELAY_ROUTES, type XRelayRequest } from "@openbot/contracts/ipc";
import { isObject, requireString } from "./validation";

const invalid = (): never => {
  throw new Error("Invalid X Relay request.");
};
export function parseXRelayRequest(value: unknown): XRelayRequest {
  if (!isObject(value)) return invalid();
  const range = value.range;
  if (range !== "24h" && range !== "7d" && range !== "30d") return invalid();
  if (value.action === "status") return { action: "status", range };
  const route = X_RELAY_ROUTES.find((id) => id === value.route);
  if (!route) return invalid();
  switch (value.action) {
    case "configure": {
      if (!Array.isArray(value.agentIds) || value.agentIds.length < 1 || value.agentIds.length > 64) return invalid();
      const agentIds = [...new Set(value.agentIds.map((id: unknown) => requireString(id, "agentId", 128)))];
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
