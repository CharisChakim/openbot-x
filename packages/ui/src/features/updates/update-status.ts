import type { UpdateStatus } from "@openbot/contracts/ipc";
import { isUpdateBusyPhase } from "@openbot/contracts/ipc";
import { isNewerRelease } from "@openbot/contracts/release-version";
import type { AppTextKey } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source-english";
import { currentText, type TextValue } from "../../text";

export interface UpdateStatusPresentation {
  actionLabel: string;
  busy: boolean;
  detail: string;
  supported: boolean;
  managed: boolean;
}

export function customUpdateVersion(status: UpdateStatus): string | null {
  const version = status.availableVersion;
  if (!version || status.managedByHost || !/-x\.\d+$/u.test(status.currentVersion)) return null;
  if (status.phase === "available" && !status.stagedVersion && /^\d+\.\d+\.\d+$/u.test(version))
    return isNewerRelease(version, status.currentVersion.replace(/-x\.\d+$/u, "")) ? version : null;
  return status.phase === "ready" &&
    /^\d+\.\d+\.\d+-x\.[1-9]\d*$/u.test(version) &&
    version === status.stagedVersion &&
    isNewerRelease(version, status.currentVersion)
    ? version
    : null;
}

export function needsManualDownload(status: UpdateStatus): boolean {
  return (
    !status.managedByHost &&
    status.phase === "error" &&
    status.errorCode === "install_failed" &&
    status.message === sourceText("error.update.macSignatureRejected")
  );
}

export function waitsForIdleInstall(status: UpdateStatus): boolean {
  const restart = status.idleRestart;
  return (
    status.phase === "ready" && !status.managedByHost && restart?.target === "update" && restart.error === undefined
  );
}

export function presentUpdateStatus(
  status: UpdateStatus,
  text: Pick<TextValue, "t" | "format"> = currentText(),
): UpdateStatusPresentation {
  const busy = isUpdateBusyPhase(status.phase);
  const managed = status.managedByHost === true;
  let actionLabel: AppTextKey = "update.action.check";

  switch (status.phase) {
    case "checking":
      actionLabel = "update.action.checking";
      break;
    case "available":
      actionLabel = customUpdateVersion(status) ? "update.custom.install" : "update.action.download";
      break;
    case "downloading":
      actionLabel = /-x\.\d+$/u.test(status.currentVersion) ? "update.custom.preparing" : "update.action.downloading";
      break;
    case "ready":
      actionLabel = customUpdateVersion(status) ? "update.custom.install" : "update.action.restart";
      break;
    case "installing":
      actionLabel = "update.action.restarting";
      break;
    case "error":
      if (needsManualDownload(status)) actionLabel = "update.required.download";
      else if (status.errorCode === "download_failed") actionLabel = "update.action.retryDownload";
      break;
  }

  let detail = "";
  if (status.phase === "downloading" && status.progress !== null)
    detail = text.format.percent(Math.round(status.progress) / 100);
  else if (status.availableVersion) detail = `v${status.availableVersion}`;
  else if (status.phase === "up-to-date") detail = text.t("update.upToDate");
  else if (status.currentVersion) detail = `v${status.currentVersion}`;

  return {
    actionLabel: text.t(managed ? "update.managedByHost" : actionLabel),
    busy,
    detail,
    supported: status.phase !== "unsupported",
    managed,
  };
}
