import type { ProjectPrd, ProjectWorkSnapshot } from "@openbot/contracts/project-work";

type GuidedCommand =
  | { kind: "save"; brief: string; prd: ProjectPrd }
  | { kind: "approve" }
  | { kind: "generate"; target: "prd" | "items" };
type Dispatch = (command: GuidedCommand) => Promise<ProjectWorkSnapshot | undefined>;

export function mayDraftNewPlan(project: ProjectWorkSnapshot, supported: boolean): boolean {
  return (
    supported &&
    project.sequence === 1 &&
    !!project.brief.trim() &&
    !project.archived &&
    !project.version &&
    !project.mission &&
    !project.prd.overview.trim() &&
    !project.prd.requirements.length
  );
}

/** A refinement saves the amended brief first. Failure or navigation stops before generation. */
export async function refinePlan(options: {
  brief: string;
  prd: ProjectPrd;
  dispatch: Dispatch;
  canContinue: () => boolean;
  onSaved: () => void;
}) {
  const saved = await options.dispatch({ kind: "save", brief: options.brief, prd: options.prd });
  if (!saved) return;
  options.onSaved();
  if (options.canContinue()) await options.dispatch({ kind: "generate", target: "prd" });
}

/** Explicit PRD approval may propose tasks, but never applies them or starts a Mission. */
export async function approvePlanAndPropose(options: {
  edits: { brief: string; prd: ProjectPrd } | undefined;
  dispatch: Dispatch;
  canApprove: () => boolean;
  canPropose: () => boolean;
}) {
  if (options.edits && !(await options.dispatch({ kind: "save", ...options.edits }))) return;
  if (!options.canApprove()) return;
  const approved = await options.dispatch({ kind: "approve" });
  if (approved && options.canPropose()) await options.dispatch({ kind: "generate", target: "items" });
}
