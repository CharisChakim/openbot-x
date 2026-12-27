import { isNewerRelease, isValidSemver } from "@openbot/contracts/release-version";
import { toast } from "@openbot/ui";
import { readyCustomVersion } from "@openbot/ui/features/updates/update-status";
import { currentText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect } from "solid-js";
import { usePlatform } from "../../platform";
import { useUpdates } from "./updates-context";
import { updatesPort } from "./updates-port";

const TOAST_ID = "official-openbot-release";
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
    () => platform.appInfo()?.name === "OpenBot X",
    (enabled) => {
      if (!enabled) return;
      let disposed = false;
      let shownVersion: string | null = null;

      const check = async () => {
        const status = await updates.refreshStatus().catch(() => null);
        if (disposed) return;
        const custom = status && readyCustomVersion(status);
        const version =
          custom ??
          (await updatesPort()
            .update.checkOfficialRelease()
            .catch(() => null));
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
          description: custom ? () => installButton(custom) : undefined,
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
        toast.dismiss(TOAST_ID);
      };
    },
  );
}
