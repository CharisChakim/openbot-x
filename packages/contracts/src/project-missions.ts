import { integerInRange, isIdentifier } from "./ipc-bounded-values";
import { isDynamicRecord, isOneOf } from "./runtime-values";

export const MISSION_CONTROLS = ["pause", "resume", "stop"] as const;
export type MissionControl = (typeof MISSION_CONTROLS)[number];
export type MissionSummaryRequest =
  | { kind: "list" }
  | { kind: MissionControl; missionId: string; requestId: string; expectedSequence: number };
const SUMMARY_STATES = [
  "queued",
  "running",
  "checking",
  "waiting",
  "failed",
  "stopping",
  "stopped",
  "done",
  "paused",
  "review",
] as const;
export interface MissionSummary {
  missionId: string;
  title: string;
  sequence: number;
  state: (typeof SUMMARY_STATES)[number];
  position: number;
  total: number;
  controls: MissionControl[];
}
export function parseMissionSummaryRequest(value: unknown): MissionSummaryRequest {
  if (isDynamicRecord(value) && value.kind === "list" && Object.keys(value).length === 1) return { kind: "list" };
  if (
    isDynamicRecord(value) &&
    Object.keys(value).length === 4 &&
    isOneOf(MISSION_CONTROLS, value.kind) &&
    isIdentifier(value.missionId) &&
    isIdentifier(value.requestId) &&
    integerInRange(value.expectedSequence, 0, Number.MAX_SAFE_INTEGER)
  )
    return {
      kind: value.kind,
      missionId: value.missionId,
      requestId: value.requestId,
      expectedSequence: value.expectedSequence,
    };
  throw new TypeError("Invalid Mission control.");
}
export function decodeMissionSummaries(value: unknown): { missions: MissionSummary[] } {
  if (
    !isDynamicRecord(value) ||
    Object.keys(value).length !== 1 ||
    !Array.isArray(value.missions) ||
    value.missions.length > 512
  )
    throw new TypeError("Invalid Mission list.");
  const missions = value.missions.map((row): MissionSummary => {
    if (
      !isDynamicRecord(row) ||
      Object.keys(row).length !== 7 ||
      typeof row.title !== "string" ||
      row.title.length > 256 ||
      !isIdentifier(row.missionId) ||
      !integerInRange(row.sequence, 0, Number.MAX_SAFE_INTEGER) ||
      !isOneOf(SUMMARY_STATES, row.state) ||
      !integerInRange(row.total, 1, 512) ||
      !integerInRange(row.position, 1, row.total) ||
      !Array.isArray(row.controls) ||
      row.controls.length > 3 ||
      !row.controls.every((c) => isOneOf(MISSION_CONTROLS, c))
    )
      throw new TypeError("Invalid Mission summary.");
    return {
      missionId: row.missionId,
      title: row.title,
      sequence: row.sequence,
      state: row.state,
      position: row.position,
      total: row.total,
      controls: row.controls,
    };
  });
  return { missions };
}
