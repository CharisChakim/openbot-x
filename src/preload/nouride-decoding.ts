import type { NourideAgent, NourideFile, NourideMessage, NourideResult, NourideTask } from "@openbot/contracts/ipc";
import {
  decodeList,
  decodeRecord,
  requiredBoolean,
  requiredNumber,
  requiredString,
} from "@openbot/contracts/ipc-decoding";
import { type DynamicRecord, isOneOf } from "@openbot/contracts/runtime-values";

function agent(record: DynamicRecord): NourideAgent {
  return { id: requiredString(record, "id"), name: requiredString(record, "name") };
}

function file(record: DynamicRecord): NourideFile {
  const index = requiredNumber(record, "index");
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("Invalid file index.");
  return {
    name: requiredString(record, "name"),
    sessionId: requiredString(record, "sessionId"),
    turnId: requiredString(record, "turnId"),
    index,
    available: requiredBoolean(record, "available"),
  };
}

function message(record: DynamicRecord): NourideMessage {
  const { role } = record;
  if (role !== "user" && role !== "assistant") throw new Error("Invalid message role.");
  const item: NourideMessage = { id: requiredString(record, "id"), role, text: requiredString(record, "text") };
  if (record.incomplete !== undefined) item.incomplete = requiredBoolean(record, "incomplete");
  if (record.files !== undefined) item.files = decodeList(record.files, "Nouride files", file);
  return item;
}

function task(record: DynamicRecord): NourideTask {
  const { direction, status } = record;
  if (direction !== "toX" && direction !== "toNouride") throw new Error("Invalid task direction.");
  if (!isOneOf(["pending", "running", "done", "failed", "rejected", "returned"] as const, status))
    throw new Error("Invalid task status.");
  const item: NourideTask = {
    id: requiredString(record, "id"),
    direction,
    status,
    text: requiredString(record, "text"),
  };
  if (record.result !== undefined) item.result = requiredString(record, "result");
  if (record.canReturn !== undefined) item.canReturn = requiredBoolean(record, "canReturn");
  return item;
}

export function decodeNourideResult(value: unknown): NourideResult {
  const data = decodeRecord(value, "Nouride response");
  if (data.error !== undefined) return { error: requiredString(data, "error") };
  const result: NourideResult = {};
  for (const key of ["serverId", "sessionId", "live"] as const)
    if (data[key] !== undefined) result[key] = requiredString(data, key);
  for (const key of ["busy", "writable"] as const)
    if (data[key] !== undefined) result[key] = requiredBoolean(data, key);
  if (data.servers !== undefined)
    result.servers = decodeList(data.servers, "Nouride servers", (record) => ({
      ...agent(record),
      url: requiredString(record, "url"),
    }));
  if (data.agents !== undefined) result.agents = decodeList(data.agents, "Nouride agents", agent);
  if (data.localAgents !== undefined) result.localAgents = decodeList(data.localAgents, "local agents", agent);
  if (data.sessions !== undefined)
    result.sessions = decodeList(data.sessions, "Nouride sessions", (record) => ({
      id: requiredString(record, "id"),
      title: requiredString(record, "title"),
    }));
  if (data.messages !== undefined) result.messages = decodeList(data.messages, "Nouride messages", message);
  if (data.tasks !== undefined) result.tasks = decodeList(data.tasks, "Nouride tasks", task);
  if (data.pair !== undefined) {
    const pair = decodeRecord(data.pair, "Nouride pair");
    result.pair = {
      agentId: requiredString(pair, "agentId"),
      sessionId: requiredString(pair, "sessionId"),
      localAgentId: requiredString(pair, "localAgentId"),
    };
  }
  return result;
}
