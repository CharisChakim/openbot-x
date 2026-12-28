import type { MissionControl, MissionSummary, MissionSummaryRequest } from "@openbot/contracts/project-missions";
import * as Crypto from "expo-crypto";
import { Fragment, useRef, useState } from "react";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { useText } from "@/shared/lib/text";

export function ProjectMissionsSection({ serverId }: { serverId: string }) {
  const available = useMobileWorkspaceSelector((workspace) => workspace.canReadProjectMissions(serverId));
  return available ? <MissionList key={serverId} serverId={serverId} /> : null;
}

function MissionList({ serverId }: { serverId: string }) {
  const { t, format } = useText();
  const { projectMissions } = useMobileWorkspaceActions();
  const [rows, setRows] = useState<MissionSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function load(input: MissionSummaryRequest) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      setRows(await projectMissions(serverId, input));
    } catch {
      setFailed(true);
      setRows(null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function control(row: MissionSummary, kind: MissionControl) {
    void load({ kind, missionId: row.missionId, expectedSequence: row.sequence, requestId: Crypto.randomUUID() });
  }
  return (
    <SettingsSection title={t("mobile.settings.missions.title")}>
      <SettingsRow
        disabled={busy}
        disclosure={false}
        onPress={() => void load({ kind: "list" })}
        supportingText={failed ? t("mobile.settings.missions.error") : undefined}
      >
        {busy ? t("common.loading") : rows || failed ? t("common.refresh") : t("mobile.settings.missions.load")}
      </SettingsRow>
      {rows?.length === 0 ? <SettingsRow disclosure={false}>{t("mobile.settings.missions.empty")}</SettingsRow> : null}
      {rows?.map((row) => (
        <Fragment key={row.missionId}>
          <SettingsRow
            disclosure={false}
            supportingText={t(`mobile.settings.missions.${row.state}`)}
            value={t("mobile.settings.missions.progress", {
              position: format.number(row.position),
              total: format.number(row.total),
            })}
          >
            {row.title}
          </SettingsRow>
          {row.controls.map((kind) => (
            <SettingsRow key={kind} disclosure={false} disabled={busy} onPress={() => control(row, kind)}>
              {t(`mobile.settings.missions.${kind}`)}
            </SettingsRow>
          ))}
        </Fragment>
      ))}
    </SettingsSection>
  );
}
