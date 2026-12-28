import { isOpenBotXAppName } from "@openbot/contracts/app-language";
import { isNewerRelease, isValidSemver } from "@openbot/contracts/release-version";
import { toast } from "@openbot/ui";
import { customUpdateVersion } from "@openbot/ui/features/updates/update-status";
import { currentText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect } from "solid-js";
import { usePlatform } from "../../platform";
import { useUpdates } from "./updates-context";
import { updatesPort } from "./updates-port";

const TOAST_ID = "official-openbot-release";
const UPDATE_PROGRESS_ID = "openbot-x-update-progress";
const SKIPPED_VERSION_KEY = "openbot.x.skippedOfficialRelease";
const SKIPPED_CUSTOM_KEY = "openbot.x.skippedCustomRelease";
const INITIAL_CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

export function createOfficialReleaseToast(
  show: (version: string) => void,
  installButton: (version: string) => JSX.Element,
): void {
  const platform = usePlatform();
  const updates = useUpdates();
  if (platform.secondaryWindow || platform.landingPreview) return;

  createEffect(
    () => (isOpenBotXAppName(platform.appInfo()?.name) ? updates.status() : null),
    (status) => {
      if (!status) return;
      const { phase, message } = status;
      const { t } = currentText();
      const options = { id: UPDATE_PROGRESS_ID, duration: Number.POSITIVE_INFINITY, closeButton: true };
      if (phase === "downloading" || phase === "error") {
        toast.dismiss(TOAST_ID);
        if (phase === "error") toast.error(message || t("update.custom.failed"), options);
        else toast(message || t("update.custom.preparing"), options);
      } else if (phase === "ready" && message) {
        toast(message, {
          ...options,
          action: { label: t("update.idleRestart.openSettings"), onClick: () => updates.openUpdateSettings() },
        });
      } else {
        toast.dismiss(UPDATE_PROGRESS_ID);
      }
    },
  );

  createEffect(
    () => isOpenBotXAppName(platform.appInfo()?.name),
    (enabled) => {
      if (!enabled) return;
      let disposed = false;
      let shownVersion: string | null = null;

      const check = async () => {
        let status = await updates.refreshStatus().catch(() => null);
        if (disposed || status?.phase === "downloading" || status?.phase === "installing" || status?.phase === "error")
          return;
        const staged = status?.phase === "ready" ? customUpdateVersion(status) : null;
        const official = staged
          ? null
          : await updatesPort()
              .update.checkOfficialRelease()
              .catch(() => null);
        if (disposed) return;
        if (official) status = await updates.refreshStatus().catch(() => null);
        const custom = status?.phase === "ready" ? customUpdateVersion(status) : null;
        const version = custom ?? official;
        if (disposed || version === shownVersion) return;
        if (!version) {
          shownVersion = null;
          toast.dismiss(TOAST_ID);
          return;
        }
        const skipKey = custom ? SKIPPED_CUSTOM_KEY : SKIPPED_VERSION_KEY;
        const skipped = window.localStorage.getItem(skipKey)?.replace(/^v/u, "");
        if (skipped && isValidSemver(skipped) && !isNewerRelease(version, skipped)) {
          shownVersion = null;
          toast.dismiss(TOAST_ID);
          return;
        }

        shownVersion = version;
        const { t } = currentText();
        toast(t(custom ? "update.custom.ready" : "update.official.available", { version }), {
          id: TOAST_ID,
          description: () => installButton(version),
          duration: Number.POSITIVE_INFINITY,
          closeButton: true,
          cancel: {
            label: t("update.official.skip"),
            onClick: () => window.localStorage.setItem(skipKey, version),
          },
          action: {
            label: t("update.official.viewChangelog"),
            onClick: () => show(version.replace(/-x\.\d+$/u, "")),
          },
        });
      };

      const initial = setTimeout(() => void check(), INITIAL_CHECK_DELAY_MS);
      const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
      return () => {
        disposed = true;
        clearTimeout(initial);
        clearInterval(interval);
        toast.dismiss(UPDATE_PROGRESS_ID);
        toast.dismiss(TOAST_ID);
      };
    },
  );
}
