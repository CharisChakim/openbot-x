import { integerInRange, isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { isDynamicRecord, isOneOf } from "./runtime-values";

export const PROJECT_WORK_KINDS = [
  "read",
  "save",
  "generate",
  "cancel",
  "approve",
  "sync",
  "edit",
  "archive",
  "restore",
  "start",
  "pause",
  "resume",
  "stop",
  "retry",
  "review",
] as const;
export type ProjectWorkKind = (typeof PROJECT_WORK_KINDS)[number];
const ERRORS = ["access", "invalid", "conflict", "busy", "unavailable", "generation", "cancelled", "stale"] as const;
export type ProjectWorkError = (typeof ERRORS)[number];
export const PROJECT_ITEM_LIMIT = 512;
export const PROJECT_BRIEF_LIMIT = 16000;
const encoder = new TextEncoder();
function fits(value: unknown, kib: number) {
  return encoder.encode(JSON.stringify(value)).byteLength <= kib * 1024;
}
const STATES = ["queued", "running", "checking", "waiting", "failed", "stopping", "stopped", "done"] as const;
const REASONS = ["paused", "review", "unknown_outcome", "busy", "limit", "access", "build", "delivery"] as const;
export type ProjectRequirement = {
  id: string;
  title: string;
  criteria: string;
};
export type ProjectPrd = {
  overview: string;
  requirements: ProjectRequirement[];
  features: string;
  flows: string;
  architecture: string;
  data: string;
  stack: string;
};
export function emptyProjectPrd(): ProjectPrd {
  return { overview: "", requirements: [], features: "", flows: "", architecture: "", data: "", stack: "" };
}
export interface ProjectVersion {
  version: number;
  prd: ProjectPrd;
  approvedAt: number;
}
export const PROJECT_TASK_KINDS = ["build", "research", "design", "test", "documentation"] as const;
export type ProjectItem = ProjectRequirement & {
  taskKind?: (typeof PROJECT_TASK_KINDS)[number];
  phase: string;
  feature: string;
  subfeature: string;
  instructions: string;
  priority: "P0" | "P1" | "P2";
  dependencies: string[];
  requirementIds: string[];
  manual: boolean;
};
export interface ProjectEvidence {
  stale?: boolean;
  inputDigest: string;
  outputDigest: string;
  files: string[];
  completedAt: number;
}
const BUILD_OUTCOMES = ["timeout", "unavailable", "failed", "unchanged", "changed", "passed"] as const;
export const PROJECT_MISSION_MAX_MINUTES = 30;

function validBudget(value: unknown) {
  return value === undefined || integerInRange(value, 1, PROJECT_MISSION_MAX_MINUTES);
}

export interface ProjectMission {
  budgetMinutes?: number;
  buildOutcome?: (typeof BUILD_OUTCOMES)[number] | undefined;
  historySaved?: boolean | undefined;
  baselineDigest?: string | null;
  id: string;
  state: (typeof STATES)[number];
  waitReason: (typeof REASONS)[number] | null;
  taskIds: string[];
  index: number;
  attempt: number;
  deliveryId: string | null;
  turnId: string | null;
  startedAt: number | null;
  elapsedMs: number;
  evidence: ProjectEvidence | null;
  actorId: string;
  pauseRequested: boolean;
}
export interface ProjectWorkSnapshot {
  agentId: string;
  sequence: number;
  archived: boolean;
  brief: string;
  prd: ProjectPrd;
  version: number;
  versions: ProjectVersion[];
  items: ProjectItem[];
  proposal: ProjectItem[] | null;
  syncedVersion: number;
  mission: ProjectMission | null;
  acceptedOutputs?: string[];
  operations: ProjectWorkKind[];
}
export type ProjectWorkRequest =
  | { kind: "read"; agentId: string; beforeVersion?: number }
  | ({ agentId: string; requestId: string; expectedSequence: number } & (
      | { kind: "save"; brief: string; prd: ProjectPrd }
      | { kind: "generate"; target: "prd" | "items" }
      | { kind: "cancel" | "approve" | "archive" | "restore" | "pause" | "stop" | "retry" }
      | { kind: "resume"; budgetMinutes?: number }
      | { kind: "sync" | "edit"; items: ProjectItem[] }
      | { kind: "start"; taskIds: string[]; budgetMinutes?: number }
      | { kind: "review"; accept: boolean }
    ));
export type ProjectWorkResult =
  | { kind: "ok"; project: ProjectWorkSnapshot }
  | { kind: "error"; code: ProjectWorkError };

function count(value: unknown) {
  return integerInRange(value, 0, Number.MAX_SAFE_INTEGER);
}
function ids(value: unknown, limit: number): value is string[] {
  return (
    Array.isArray(value) && value.length <= limit && value.every(isIdentifier) && new Set(value).size === value.length
  );
}
function exact(value: unknown, keys: string[]) {
  return isDynamicRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}
function requirement(value: unknown): boolean {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isBoundedString(value.title, 512) &&
    isBoundedString(value.criteria, 4000)
  );
}
export function isProjectPrd(value: unknown): value is ProjectPrd {
  return (
    isDynamicRecord(value) &&
    exact(value, Object.keys(emptyProjectPrd())) &&
    ["overview", "features", "flows", "architecture", "data", "stack"].every((key) =>
      isBoundedString(value[key], PROJECT_BRIEF_LIMIT),
    ) &&
    Array.isArray(value.requirements) &&
    value.requirements.length <= 128 &&
    value.requirements.every((row) => requirement(row) && exact(row, ["id", "title", "criteria"])) &&
    new Set(value.requirements.map((row) => row.id)).size === value.requirements.length &&
    fits(value, 96)
  );
}
export function isProjectItems(value: unknown): value is ProjectItem[] {
  return (
    Array.isArray(value) &&
    value.length <= PROJECT_ITEM_LIMIT &&
    value.every(
      (row) =>
        isDynamicRecord(row) &&
        requirement(row) &&
        exact(row, [
          "id",
          "title",
          "criteria",
          "phase",
          "feature",
          "subfeature",
          "instructions",
          "priority",
          "dependencies",
          "requirementIds",
          "manual",
          "taskKind",
        ]) &&
        (row.taskKind === undefined || isOneOf(PROJECT_TASK_KINDS, row.taskKind)) &&
        isBoundedString(row.phase, 256) &&
        isBoundedString(row.feature, 256) &&
        isBoundedString(row.subfeature, 256) &&
        isBoundedString(row.instructions, 4000) &&
        isOneOf(["P0", "P1", "P2"], row.priority) &&
        ids(row.dependencies, 64) &&
        ids(row.requirementIds, 128) &&
        typeof row.manual === "boolean",
    ) &&
    new Set(value.map((row) => row.id)).size === value.length &&
    fits(value, 448)
  );
}
export function isProjectWorkRequest(value: unknown): value is ProjectWorkRequest {
  if (!isDynamicRecord(value) || !isIdentifier(value.agentId) || !isOneOf(PROJECT_WORK_KINDS, value.kind)) return false;
  if (value.kind === "read")
    return (
      exact(value, ["kind", "agentId", "beforeVersion"]) &&
      (value.beforeVersion === undefined || integerInRange(value.beforeVersion, 1, Number.MAX_SAFE_INTEGER))
    );
  if (!isIdentifier(value.requestId) || !count(value.expectedSequence)) return false;
  const fields = (...keys: string[]) => exact(value, ["kind", "agentId", "requestId", "expectedSequence", ...keys]);
  switch (value.kind) {
    case "save":
      return fields("brief", "prd") && isBoundedString(value.brief, PROJECT_BRIEF_LIMIT) && isProjectPrd(value.prd);
    case "generate":
      return fields("target") && isOneOf(["prd", "items"], value.target);
    case "edit":
    case "sync":
      return fields("items") && isProjectItems(value.items);
    case "start":
      return (
        fields("taskIds", "budgetMinutes") &&
        validBudget(value.budgetMinutes) &&
        ids(value.taskIds, PROJECT_ITEM_LIMIT) &&
        value.taskIds.length > 0
      );
    case "resume":
      return fields("budgetMinutes") && validBudget(value.budgetMinutes);
    case "review":
      return fields("accept") && typeof value.accept === "boolean";
    default:
      return fields();
  }
}
function evidence(value: unknown): value is ProjectEvidence {
  return (
    isDynamicRecord(value) &&
    exact(value, ["inputDigest", "outputDigest", "files", "completedAt", "stale"]) &&
    (value.stale === undefined || typeof value.stale === "boolean") &&
    isIdentifier(value.inputDigest) &&
    isIdentifier(value.outputDigest) &&
    Array.isArray(value.files) &&
    value.files.length <= 512 &&
    value.files.every((file) => isBoundedString(file, 1024)) &&
    count(value.completedAt)
  );
}
export function isProjectMission(value: unknown): value is ProjectMission {
  return (
    isDynamicRecord(value) &&
    exact(value, [
      "id",
      "state",
      "waitReason",
      "taskIds",
      "index",
      "attempt",
      "deliveryId",
      "turnId",
      "startedAt",
      "elapsedMs",
      "budgetMinutes",
      "evidence",
      "actorId",
      "pauseRequested",
      "baselineDigest",
      "buildOutcome",
      "historySaved",
    ]) &&
    (value.buildOutcome === undefined || isOneOf(BUILD_OUTCOMES, value.buildOutcome)) &&
    (value.historySaved === undefined || typeof value.historySaved === "boolean") &&
    (value.baselineDigest === undefined || value.baselineDigest === null || isIdentifier(value.baselineDigest)) &&
    isIdentifier(value.id) &&
    isOneOf(STATES, value.state) &&
    (value.waitReason === null || isOneOf(REASONS, value.waitReason)) &&
    ids(value.taskIds, PROJECT_ITEM_LIMIT) &&
    value.taskIds.length > 0 &&
    integerInRange(value.index, 0, value.taskIds.length) &&
    integerInRange(value.attempt, 1, 2) &&
    (value.deliveryId === null || isIdentifier(value.deliveryId)) &&
    (value.turnId === null || isIdentifier(value.turnId)) &&
    (value.startedAt === null || count(value.startedAt)) &&
    count(value.elapsedMs) &&
    validBudget(value.budgetMinutes) &&
    (value.evidence === null || evidence(value.evidence)) &&
    isIdentifier(value.actorId) &&
    typeof value.pauseRequested === "boolean" &&
    fits(value, 96)
  );
}
export function isProjectWorkSnapshot(value: unknown): value is ProjectWorkSnapshot {
  return (
    isDynamicRecord(value) &&
    exact(value, [
      "agentId",
      "sequence",
      "archived",
      "brief",
      "prd",
      "version",
      "versions",
      "items",
      "proposal",
      "syncedVersion",
      "mission",
      "operations",
      "acceptedOutputs",
    ]) &&
    isIdentifier(value.agentId) &&
    count(value.sequence) &&
    typeof value.archived === "boolean" &&
    isBoundedString(value.brief, PROJECT_BRIEF_LIMIT) &&
    isProjectPrd(value.prd) &&
    count(value.version) &&
    Array.isArray(value.versions) &&
    value.versions.length <= 32 &&
    value.versions.every(
      (v) =>
        isDynamicRecord(v) &&
        exact(v, ["version", "approvedAt", "prd"]) &&
        count(v.version) &&
        count(v.approvedAt) &&
        isProjectPrd(v.prd),
    ) &&
    fits(value.versions, 256) &&
    isProjectItems(value.items) &&
    (value.proposal === null || isProjectItems(value.proposal)) &&
    count(value.syncedVersion) &&
    (value.mission === null || isProjectMission(value.mission)) &&
    (value.acceptedOutputs === undefined ||
      (Array.isArray(value.acceptedOutputs) &&
        value.acceptedOutputs.length <= (value.mission?.taskIds.length ?? 0) &&
        value.acceptedOutputs.every((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)))) &&
    Array.isArray(value.operations) &&
    value.operations.length <= PROJECT_WORK_KINDS.length &&
    value.operations.every((kind) => isOneOf(PROJECT_WORK_KINDS, kind))
  );
}
export function isProjectWorkResult(value: unknown): value is ProjectWorkResult {
  return (
    isDynamicRecord(value) &&
    ((value.kind === "ok" && exact(value, ["kind", "project"]) && isProjectWorkSnapshot(value.project)) ||
      (value.kind === "error" && exact(value, ["kind", "code"]) && isOneOf(ERRORS, value.code)))
  );
}
export function parseProjectWorkRequest(value: unknown): ProjectWorkRequest {
  if (!isProjectWorkRequest(value)) throw new TypeError("Invalid project work request");
  return value;
}
export function decodeProjectWorkResult(value: unknown): ProjectWorkResult {
  if (!isProjectWorkResult(value)) throw new TypeError("Invalid project work result");
  return value;
}
