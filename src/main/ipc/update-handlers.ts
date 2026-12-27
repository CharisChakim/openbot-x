import { isNewerRelease } from "@openbot/contracts/release-version";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { HostReleaseService } from "../host-release-service";
import type { IdleRestart } from "../idle-restart";
import type { windowsUpdates } from "../openbot-x-update";
import type { RequestedUpdate } from "../requested-update";
import { readUpdatePreference } from "../update-preference-store";
import type { RestartReadiness } from "../update-readiness";
import type { UpdateService } from "../update-service";
import { parseIdleRestartTarget, parseUpdatePreference } from "./app-inputs";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface UpdateIpcDependencies {
  updater: UpdateService;
  customUpdate?: ReturnType<typeof windowsUpdates>;
  updatePreferenceFile: string;
  officialRelease: Pick<HostReleaseService, "check" | "officialNotes"> | undefined;
  requestedUpdate: Pick<RequestedUpdate, "cancel" | "setPreference">;
  idleRestart: Pick<IdleRestart, "request" | "cancel" | "restartNow">;
  describeReadiness: () => RestartReadiness;
}

function restartWouldStopWork({ reasons }: RestartReadiness): boolean {
  return reasons.some((reason) => reason !== "initialization" && reason !== "open-question");
}

function parseReleaseLocale(value: unknown): "en" | "id" {
  if (value === "en" || value === "id") return value;
  throw new Error("Invalid release language.");
}

export function updateIpcHandlers({
  updater,
  customUpdate,
  updatePreferenceFile,
  officialRelease,
  requestedUpdate,
  idleRestart,
  describeReadiness,
}: UpdateIpcDependencies): Pick<IpcGroupHandlers, "update"> {
  const latest = async () => {
    if (!officialRelease) return null;
    const release = await runCauseEffect(officialRelease.check());
    if (release.phase !== "available" || !release.latestVersion) return null;
    const upstreamVersion = release.currentVersion.replace(/-x\.\d+$/u, "");
    return isNewerRelease(release.latestVersion, upstreamVersion) ? release.latestVersion : null;
  };
  return {
    update: {
      getStatus: handler(() => (customUpdate ? runCauseEffect(customUpdate.check()) : updater.getStatus())),
      check: handler(async () => {
        if (!customUpdate) return runCauseEffect(updater.checkForUpdates());
        const local = await runCauseEffect(customUpdate.check());
        if (local.phase === "ready" || local.phase === "downloading" || local.phase === "installing") return local;
        return runCauseEffect(customUpdate.offer(await latest(), true));
      }),
      checkOfficialRelease: handler(async () => {
        const version = await latest();
        if (customUpdate) await runCauseEffect(customUpdate.offer(version, false));
        return version;
      }),
      getOfficialReleaseNotes: payloadHandler(parseReleaseLocale, async (locale) => {
        const notes = customUpdate ? await runCauseEffect(customUpdate.notes(locale)) : null;
        if (notes) return notes;
        return officialRelease ? runCauseEffect(officialRelease.officialNotes(locale)) : null;
      }),
      download: handler(() => runCauseEffect(updater.downloadUpdate())),
      install: handler(async () => {
        if (customUpdate) return runCauseEffect(customUpdate.install());
        if (await runCauseEffect(updater.openDownloadPageIfInstallKeepsFailing())) return updater.getStatus();
        if (restartWouldStopWork(describeReadiness()))
          return idleRestart.request("update", { ignoreOpenQuestions: true });
        await runCauseEffect(updater.installUpdate());
        return updater.getStatus();
      }),
      getPreference: handler(() => runCauseEffect(readUpdatePreference(updatePreferenceFile))),
      setPreference: payloadHandler(parseUpdatePreference, (parsed) =>
        runCauseEffect(requestedUpdate.setPreference(parsed)),
      ),
      cancelScheduledRestart: handler(() => {
        requestedUpdate.cancel();
        return updater.getStatus();
      }),
      restartWhenIdle: payloadHandler(parseIdleRestartTarget, async (target) => {
        if (target === "update" && (await runCauseEffect(updater.openDownloadPageIfInstallKeepsFailing())))
          return idleRestart.request("relaunch");
        return idleRestart.request(target);
      }),
      cancelIdleRestart: handler(() => idleRestart.cancel()),
      restartNow: handler(() => idleRestart.restartNow()),
    },
  };
}
