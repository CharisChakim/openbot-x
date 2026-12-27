import { isNewerRelease, isValidSemver } from "@openbot/contracts/release-version";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { createEffect } from "solid-js";
import { usePlatform } from "../../platform";
import { updatesPort } from "./updates-port";

const TOAST_ID = "official-openbot-release";
const SKIPPED_VERSION_KEY = "openbot.x.skippedOfficialRelease";
const INITIAL_CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

export function createOfficialReleaseToast(show: (version: string) => void): void {
  const platform = usePlatform();
  if (platform.secondaryWindow || platform.landingPreview) return;

  createEffect(
    () => platform.appInfo()?.name === "OpenBot X",
    (enabled) => {
      if (!enabled) return;
      let disposed = false;
      let shownVersion: string | null = null;

      const check = async () => {
        const version = await updatesPort()
          .update.checkOfficialRelease()
          .catch(() => null);
        if (disposed || version === null || version === shownVersion) return;
        const skipped = window.localStorage.getItem(SKIPPED_VERSION_KEY)?.replace(/^v/u, "");
        if (skipped && isValidSemver(skipped) && !isNewerRelease(version, skipped)) return;

        shownVersion = version;
        const { t } = currentText();
        toast(t("update.official.available", { version }), {
          id: TOAST_ID,
          duration: Number.POSITIVE_INFINITY,
          closeButton: true,
          cancel: {
            label: t("update.official.skip"),
            onClick: () => window.localStorage.setItem(SKIPPED_VERSION_KEY, version),
          },
          action: {
            label: t("update.official.viewChangelog"),
            onClick: () => show(version),
          },
        });
      };

      const initial = setTimeout(() => void check(), INITIAL_CHECK_DELAY_MS);
      const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
      return () => {
        disposed = true;
        clearTimeout(initial);
        clearInterval(interval);
        toast.dismiss(TOAST_ID);
      };
    },
  );
}
