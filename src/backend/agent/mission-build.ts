import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { GODOT_PROJECT_FILE, THREE_GAME_FILE, WEB_GAME_FILE } from "@openbot/contracts/game-studio";
import type { ProjectEvidence, ProjectMission } from "@openbot/contracts/project-work";
import { Effect } from "effect";
import { isPathInside } from "../path-containment";
import type { GameBuildHost, GameProject } from "./game-build";
import type { StudioHistory } from "./studio-history";

const MAX_PAGE_BYTES = 16 * 1024 * 1024;

async function pageDigest(project: GameProject) {
  const root = await realpath(project.workspace);
  if (
    root !== project.workspace ||
    project.excludedFolders.some((folder) => isPathInside(folder, join(root, WEB_GAME_FILE)))
  )
    return null;
  for (const name of [GODOT_PROJECT_FILE, THREE_GAME_FILE]) {
    if (
      await lstat(join(root, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      })
    )
      return null;
  }
  const path = join(root, WEB_GAME_FILE);
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1 || file.size < 1 || file.size > MAX_PAGE_BYTES) return null;
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (opened.dev !== file.dev || opened.ino !== file.ino || opened.size !== file.size) return null;
    const page = Buffer.alloc(file.size);
    const { bytesRead } = await handle.read(page, 0, page.length, 0);
    if (bytesRead !== page.length || !/<(?:html|body|!doctype html)\b/i.test(page.toString("utf8"))) return null;
    return createHash("sha256").update(page).digest("hex");
  } finally {
    await handle.close();
  }
}

export function missionOutput(project: GameProject) {
  return Effect.tryPromise(() => pageDigest(project)).pipe(Effect.orElseSucceed(() => null));
}

export const verifyMissionBuild = Effect.fn("Mission.verifyBuild")(function* (
  project: GameProject,
  deliveryId: string,
  host: GameBuildHost | undefined | null,
  history: StudioHistory,
) {
  const result: { evidence: ProjectEvidence | null; buildOutcome: NonNullable<ProjectMission["buildOutcome"]> } = {
    evidence: null,
    buildOutcome: "unavailable",
  };
  const build = Effect.gen(function* () {
    const inputDigest = yield* missionOutput(project);
    if (!inputDigest || !host?.ready(project)) return;
    yield* host.build(project);
    const outputDigest = yield* missionOutput(project);
    if (outputDigest === inputDigest) {
      result.evidence = { inputDigest, outputDigest, files: [WEB_GAME_FILE], completedAt: Date.now() };
      result.buildOutcome = "passed";
    } else result.buildOutcome = "changed";
  }).pipe(
    Effect.timeout("4 minutes"),
    Effect.catch((error) =>
      Effect.sync(() => {
        result.buildOutcome = error._tag === "TimeoutError" ? "timeout" : "failed";
      }),
    ),
  );
  const historySaved = yield* history.saveResult(project.id, "after", deliveryId, build);
  return { ...result, historySaved };
});
