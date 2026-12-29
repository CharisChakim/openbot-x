import type { ProjectWorkRequest, ProjectWorkResult } from "@openbot/contracts/project-work";

type ProjectWorkPort = (input: ProjectWorkRequest) => Promise<ProjectWorkResult>;

/** Seed exactly one new quiet Studio project, without overwriting an existing plan or sending an agent message. */
export async function seedStudioBrief(
  work: ProjectWorkPort,
  agentId: string,
  brief: string,
  requestId: string,
): Promise<boolean> {
  try {
    const current = await work({ kind: "read", agentId });
    if (current.kind !== "ok" || current.project.agentId !== agentId) return false;
    if (current.project.brief === brief) return true;
    if (current.project.sequence !== 0 || current.project.brief || !current.project.operations.includes("save"))
      return false;
    const saved = await work({
      kind: "save",
      agentId,
      requestId,
      expectedSequence: current.project.sequence,
      brief,
      prd: current.project.prd,
    });
    return saved.kind === "ok" && saved.project.agentId === agentId && saved.project.brief === brief;
  } catch {
    return false;
  }
}
