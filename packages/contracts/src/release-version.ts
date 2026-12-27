import { isDynamicRecord, isString } from "./runtime-values";

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

const NUMERIC_IDENTIFIER = /^\d+$/u;

export interface ReleaseVersion {
  readonly parts: readonly number[];
  readonly prerelease: readonly string[];
}

export function isValidSemver(version: string): boolean {
  return SEMVER.test(version);
}

export function parseReleaseVersion(version: string): ReleaseVersion | null {
  const match = SEMVER.exec(version);
  if (!match) return null;
  return {
    parts: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split(".") ?? [],
  };
}

export function compareReleaseVersions(version: ReleaseVersion, other: ReleaseVersion): number {
  for (let index = 0; index < Math.max(version.parts.length, other.parts.length); index += 1) {
    const difference = (version.parts[index] ?? 0) - (other.parts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return comparePrerelease(version.prerelease, other.prerelease);
}

function comparePrerelease(version: readonly string[], other: readonly string[]): number {
  if (version.length === 0 || other.length === 0) return other.length - version.length;
  for (let index = 0; index < Math.min(version.length, other.length); index += 1) {
    const left = version[index] ?? "";
    const right = other[index] ?? "";
    if (left === right) continue;
    const leftNumeric = NUMERIC_IDENTIFIER.test(left);
    const rightNumeric = NUMERIC_IDENTIFIER.test(right);
    if (leftNumeric && rightNumeric) return Number(left) - Number(right);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return left < right ? -1 : 1;
  }
  return version.length - other.length;
}

export function isNewerRelease(candidate: string, current: string): boolean {
  const next = parseReleaseVersion(candidate);
  const now = parseReleaseVersion(current);
  return next !== null && now !== null && compareReleaseVersions(next, now) > 0;
}

export interface OfficialReleaseNotes {
  version: string;
  date: string;
  notices: string[];
  groups: { type: "added" | "changed" | "fixed"; items: string[] }[];
}

function noteLines(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    !value.every((line) => isString(line) && line.length <= 2_000 && !/[\u202a-\u202e\u2066-\u2069]/u.test(line))
  )
    throw new Error("Invalid release note text.");
  return value;
}

export function parseOfficialReleaseNotes(value: unknown): OfficialReleaseNotes {
  if (
    !isDynamicRecord(value) ||
    !isString(value.version) ||
    value.version.length > 64 ||
    !/^\d+\.\d+\.\d+$/u.test(value.version) ||
    !isValidSemver(value.version) ||
    !isString(value.date) ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(value.date) ||
    !Array.isArray(value.groups) ||
    value.groups.length > 3
  )
    throw new Error("Invalid release notes.");
  return {
    version: value.version,
    date: value.date,
    notices: noteLines(value.notices),
    groups: value.groups.map((group: unknown) => {
      if (!isDynamicRecord(group) || (group.type !== "added" && group.type !== "changed" && group.type !== "fixed"))
        throw new Error("Invalid release note group.");
      return { type: group.type, items: noteLines(group.items) };
    }),
  };
}
