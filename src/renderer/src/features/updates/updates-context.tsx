import { isOpenBotXAppName } from "@openbot/contracts/app-language";
import type { UpdateStatus } from "@openbot/contracts/ipc";
import { isUpdateBusyPhase } from "@openbot/contracts/ipc";
import { customUpdateVersion, needsManualDownload } from "@openbot/ui/features/updates/update-status";
import { createSignal, flush, onSettled } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { FALLBACK_UPDATE_STATUS } from "../../app-defaults";
import { appPort } from "../../app-port";
import { usePlatform } from "../../platform";
import { createSimpleContext } from "../../simple-context";
import { useSettings } from "../settings/settings-context";
import { createIdleRestartToast } from "./idle-restart-toast";
import { createScheduledUpdateToast } from "./scheduled-update-toast";
import { idleRestartTarget, updatesPort } from "./updates-port";

const Updates = createSimpleContext({
  name: "Updates",
  init: () => {
    const platform = usePlatform();
    const [status, setStatus] = createSignal<UpdateStatus>(FALLBACK_UPDATE_STATUS);
    const customDesktop = () => isOpenBotXAppName(platform.appInfo()?.name);
    const customVersion = () => (customDesktop() ? customUpdateVersion(status()) : null);
    let installing = false;

    async function refreshStatus() {
      const previous = status();
      const next = await updatesPort().update.getStatus();
      if (installing || status() !== previous) return status();
      setStatus(next);
      return next;
    }

    onSettled(() => {
      const unsubscribe = updatesPort().update.onEvent((next) => {
        flush(() => setStatus(next));
      });
      void refreshStatus().catch(() => undefined);
      return unsubscribe;
    });

    async function runAction(): Promise<void> {
      const analytics = desktopAnalytics.scope();
      const current = status();
      if (current.managedByHost === true) return;
      if (customDesktop()) {
        if (installing || isUpdateBusyPhase(current.phase)) return;
        const expected = customVersion();
        installing = true;
        try {
          const api = updatesPort().update;
          if (!expected) {
            setStatus(await api.check());
            return;
          }
          if (current.phase === "available") {
            const confirmed = await api.getStatus();
            if (customUpdateVersion(confirmed) !== expected || customVersion() !== expected) {
              setStatus(confirmed);
              return;
            }
          }
          setStatus(await api.install());
        } finally {
          installing = false;
        }
        return;
      }
      const phase = current.phase;
      if (needsManualDownload(current)) {
        await appPort().openExternal("download");
        return;
      }
      if (phase === "ready") {
        try {
          idleRestartToast.showAfterNextRequest();
          const next = await updatesPort().update.install();
          setStatus(next);
          analytics.track("update_action", { action: "install", result: "succeeded", phase: next.phase });
        } catch (error) {
          analytics.track("update_action", {
            action: "install",
            result: "failed",
            failure_code: "install_failed",
          });
          throw error;
        }
        return;
      }
      const action =
        phase === "available" || (phase === "error" && current.errorCode === "download_failed")
          ? ("download" as const)
          : ("check" as const);
      try {
        const next = action === "download" ? await updatesPort().update.download() : await updatesPort().update.check();
        setStatus(next);
        const succeeded =
          action === "download"
            ? next.phase === "downloading" || next.phase === "ready"
            : next.phase !== "error" && next.phase !== "unsupported";
        analytics.track("update_action", {
          action,
          result: succeeded ? "succeeded" : "failed",
          phase: next.phase,
          ...(succeeded ? {} : { failure_code: action === "download" ? "download_failed" : "check_failed" }),
        });
      } catch (error) {
        analytics.track("update_action", {
          action,
          result: "failed",
          failure_code: action === "download" ? "download_failed" : "check_failed",
        });
        throw error;
      }
    }

    async function cancelScheduledRestart(): Promise<void> {
      setStatus(await updatesPort().update.cancelScheduledRestart());
    }

    createScheduledUpdateToast({ status, cancel: cancelScheduledRestart });

    async function restartWhenIdle(): Promise<void> {
      idleRestartToast.showAfterNextRequest();
      setStatus(await updatesPort().update.restartWhenIdle(idleRestartTarget(status())));
    }

    async function cancelIdleRestart(): Promise<void> {
      setStatus(await updatesPort().update.cancelIdleRestart());
    }

    async function restartNow(): Promise<void> {
      setStatus(await updatesPort().update.restartNow());
    }

    const { openAppSettings } = useSettings();
    const openUpdateSettings = (trigger?: HTMLElement) => openAppSettings(trigger ?? null, "updates");
    const idleRestartToast = createIdleRestartToast({
      status,
      cancel: cancelIdleRestart,
      openSettings: () => openUpdateSettings(),
    });

    return {
      status,
      customVersion,
      refreshStatus,
      runAction,
      openUpdateSettings,
      cancelScheduledRestart,
      restartWhenIdle,
      cancelIdleRestart,
      restartNow,
    };
  },
});

export const UpdatesProvider = Updates.provider;
export const useUpdates = Updates.use;
