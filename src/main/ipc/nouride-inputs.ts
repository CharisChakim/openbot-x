import type { NourideAttachment, NourideRequest } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { isObject, requireString } from "./validation";

function invalid(): never {
  throw new Error(sourceText("error.nouride.invalid"));
}

function attachment(input: unknown): NourideAttachment {
  if (
    !isObject(input) ||
    !(input.data instanceof Uint8Array) ||
    input.data.byteLength > 8 * 1024 * 1024 ||
    input.data.buffer.byteLength > 8 * 1024 * 1024
  )
    throw new Error(sourceText("error.nouride.attachment"));
  const name = requireString(input.name, "name", 255);
  if (/[\\/\r\n:]/u.test(name) || name.includes(String.fromCharCode(0)) || name === "." || name === "..")
    return invalid();
  return { name, data: input.data.slice() };
}

export function parseNourideRequest(value: unknown): NourideRequest {
  if (!isObject(value)) return invalid();
  const { action } = value;
  const id = (field: string) => requireString(value[field], field, 512);
  if (action === "list") return { action };
  if (action === "connect")
    return {
      action,
      name: value.name === "" ? "" : requireString(value.name, "name", 120).trim(),
      url: requireString(value.url, "url", 2048).trim(),
      token: requireString(value.token, "token", 8192).trim(),
    };
  const serverId = id("serverId");
  switch (action) {
    case "agents":
    case "disconnect":
    case "bridge":
    case "unpair":
      return { action, serverId };
    case "approve":
    case "reject":
    case "returnResult":
      return { action, serverId, taskId: id("taskId") };
    case "delegate": {
      const { direction } = value;
      if (direction !== "toX" && direction !== "toNouride") return invalid();
      return { action, serverId, direction, text: requireString(value.text, "text", 32000) };
    }
    case "pair":
      return { action, serverId, agentId: id("agentId"), sessionId: id("sessionId"), localAgentId: id("localAgentId") };
    case "sessions":
      return { action, serverId, agentId: id("agentId") };
    case "history":
      return { action, serverId, agentId: id("agentId"), sessionId: id("sessionId") };
    case "download": {
      const { index } = value;
      if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) return invalid();
      return {
        action,
        serverId,
        agentId: id("agentId"),
        sessionId: id("sessionId"),
        turnId: id("turnId"),
        index,
        name: requireString(value.name, "name", 255),
      };
    }
    case "send": {
      const { attachments, text } = value;
      if (attachments !== undefined && (!Array.isArray(attachments) || attachments.length > 4))
        throw new Error(sourceText("error.nouride.attachment"));
      if (typeof text !== "string" || text.length > 32000 || (!text.trim() && !attachments?.length)) return invalid();
      return {
        action,
        serverId,
        agentId: id("agentId"),
        text,
        ...(value.sessionId === undefined ? {} : { sessionId: id("sessionId") }),
        ...(attachments === undefined ? {} : { attachments: attachments.map(attachment) }),
      };
    }
    default:
      return invalid();
  }
}
