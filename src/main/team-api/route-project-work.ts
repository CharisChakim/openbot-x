import { isStudioProject } from "@openbot/contracts/game-studio";
import { type AgentAccessLevel, agentAccessRank } from "@openbot/contracts/ipc";
import {
  type MissionControl,
  type MissionSummary,
  parseMissionSummaryRequest,
} from "@openbot/contracts/project-missions";
import { type ProjectWorkSnapshot, parseProjectWorkRequest } from "@openbot/contracts/project-work";
import { PROJECT_MISSIONS_ROUTE, PROJECT_WORK_ROUTE } from "@openbot/contracts/team-protocol/current";
import { STUDIO_HISTORY_CAPABILITY } from "@openbot/contracts/team-protocol/studio-history-v1";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import { sourceText } from "@openbot/i18n/source";
import { redactSecrets } from "@openbot/logging";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ProjectWorkActor } from "../../backend/project-work";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import { isPeerHiddenProvider } from "./provider-visibility";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson } from "./request-helpers";

function summarize(project: ProjectWorkSnapshot, edit: boolean, title: string): MissionSummary | null {
  const m = project.mission;
  if (!m || project.archived) return null;
  const controls: MissionControl[] = [];
  if (edit) {
    if (!m.pauseRequested && (m.state === "queued" || m.state === "running" || m.state === "checking"))
      controls.push("pause");
    if (m.state === "waiting" && m.waitReason === "paused") controls.push("resume");
    if (m.state !== "stopping" && m.state !== "stopped" && m.state !== "done") controls.push("stop");
  }
  const state =
    m.state === "waiting" && (m.waitReason === "paused" || m.waitReason === "review") ? m.waitReason : m.state;
  return {
    missionId: m.id,
    title: redactSecrets(title).slice(0, 256),
    sequence: project.sequence,
    state,
    position: Math.min(m.index + 1, m.taskIds.length),
    total: m.taskIds.length,
    controls: controls.filter((c) => project.operations.includes(c)),
  };
}

export async function routeProjectWork(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "listAgents" | "projectWork" | "studioHistory">,
  policy: { enabled: () => boolean; access: (id: string, summary: boolean) => AgentAccessLevel },
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member, protocol } = context;
  const summary = url.pathname === PROJECT_MISSIONS_ROUTE;
  if (method !== "POST" || (!summary && url.pathname !== PROJECT_WORK_ROUTE)) return "unmatched";
  const unavailable = () => new HttpError(404, sourceText("error.team.agentNotFound"));
  if (
    protocol < TEAM_PROTOCOL_V10 ||
    !agents.projectWork ||
    !agents.studioHistory ||
    !policy.enabled() ||
    (!summary && !capabilities.has(STUDIO_HISTORY_CAPABILITY))
  )
    throw unavailable();
  const body = await readJson(request);
  const actorFor = (id: string): ProjectWorkActor => {
    const allowed = (level: "chat" | "view") =>
      policy.enabled() &&
      agentAccessRank(policy.access(id, summary)) >= agentAccessRank(level) &&
      agents
        .listAgents()
        .some(
          (agent) =>
            agent.id === id &&
            !agent.hiddenAt &&
            isStudioProject(agent) &&
            !isPeerHiddenProvider(agent.provider, protocol),
        );
    return {
      id: member.id,
      sender: memberSender(member),
      canView: () => allowed("view"),
      canEdit: () => allowed("chat"),
    };
  };
  if (!summary) {
    const input = parseProjectWorkRequest(body);
    const actor = actorFor(input.agentId);
    if (!actor.canView() || (input.kind !== "read" && !actor.canEdit())) throw unavailable();
    const result = await runCauseEffect(agents.projectWork(input, actor));
    if (!actor.canView()) throw unavailable();
    return json(200, result);
  }
  const input = parseMissionSummaryRequest(body);
  const missions: { row: MissionSummary; actor: ProjectWorkActor }[] = [];
  let handled = input.kind === "list";
  for (const agent of agents.listAgents()) {
    if (!isStudioProject(agent) || agent.hiddenAt) continue;
    const actor = actorFor(agent.id);
    if (!actor.canView()) continue;
    let result = await runCauseEffect(agents.projectWork({ kind: "read", agentId: agent.id }, actor));
    if (result.kind !== "ok" || !actor.canView()) continue;
    if (input.kind !== "list" && !handled && result.project.mission?.id === input.missionId) {
      if (!actor.canEdit() || !summarize(result.project, true, agent.name)?.controls.includes(input.kind))
        throw unavailable();
      result = await runCauseEffect(
        agents.projectWork(
          { agentId: agent.id, kind: input.kind, requestId: input.requestId, expectedSequence: input.expectedSequence },
          actor,
        ),
      );
      if (result.kind === "error") throw new HttpError(409, sourceText("error.team.requestFailed"));
      handled = true;
    }
    const row = summarize(result.project, actor.canEdit(), agent.name);
    if (row) missions.push({ row, actor });
  }
  if (!handled) throw unavailable();
  if (missions.length > 512) throw new HttpError(413, sourceText("error.team.requestTooLarge"));
  return json(200, { missions: missions.filter(({ actor }) => actor.canView()).map(({ row }) => row) });
}
