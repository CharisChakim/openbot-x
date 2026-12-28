import {
  decodeMissionSummaries,
  type MissionSummary,
  type MissionSummaryRequest,
} from "@openbot/contracts/project-missions";
import { PROJECT_MISSIONS_ROUTE } from "@openbot/contracts/team-protocol/current";

export async function requestProjectMissions(
  request: (
    path: string,
    decode: typeof decodeMissionSummaries,
    body: MissionSummaryRequest,
  ) => Promise<{ missions: MissionSummary[] }>,
  input: MissionSummaryRequest,
) {
  const result = await request(PROJECT_MISSIONS_ROUTE, decodeMissionSummaries, input);
  return result.missions;
}
