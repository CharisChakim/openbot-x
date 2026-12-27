import { Button, toast } from "@openbot/ui";
import { WhatsNewDialog } from "@openbot/ui/features/updates/WhatsNewDialog";
import { useText } from "@openbot/ui/text";
import { createEffect, Show, untrack } from "solid-js";
import { appPort } from "../../app-port";
import { createOfficialReleaseToast } from "./official-release-toast";
import { useUpdates } from "./updates-context";
import { useWhatsNew } from "./whats-new-context";

export function WhatsNewOverlay(props: { ready: boolean }) {
  const { t, errorMessage } = useText();
  const whatsNew = useWhatsNew();
  const updates = useUpdates();
  const customVersion = () => {
    const version = updates.customVersion();
    return version?.replace(/-x\.\d+$/u, "") === whatsNew.state.officialVersion ? version : null;
  };
  const installCustom = (version: string | null) => {
    if (!version || updates.customVersion() !== version) return;
    void updates.runAction().catch((error: unknown) => {
      toast.error(errorMessage(error, t("update.custom.failed")), { error });
    });
  };
  createOfficialReleaseToast(
    (version) => void whatsNew.showOfficial(version),
    (version) => (
      <Show when={version === updates.customVersion()}>
        <Button type="button" size="sm" onClick={() => installCustom(version)}>
          {t("update.custom.install")}
        </Button>
      </Show>
    ),
  );
  const openChangelog = () => {
    void appPort()
      .openUrl("https://openbot.run/changelog")
      .catch((error: unknown) => toast.error(errorMessage(error, t("update.whatsNew.changelogFailed")), { error }));
  };
  createEffect(
    () => props.ready && whatsNew.state.version !== "",
    (ready) => {
      if (ready) untrack(whatsNew.start);
    },
  );
  return (
    <WhatsNewDialog
      open={props.ready && whatsNew.state.open}
      version={whatsNew.state.officialVersion || whatsNew.state.version}
      available={!!whatsNew.state.officialVersion}
      customVersion={customVersion()}
      onInstallCustom={() => installCustom(customVersion())}
      previousVersion={whatsNew.state.officialVersion === null ? whatsNew.state.previousVersion : null}
      notes={whatsNew.state.notes}
      onOpenChange={(open) => {
        if (!open) whatsNew.close();
      }}
      onRetry={whatsNew.retry}
      onOpenChangelog={whatsNew.supportsOfficial() ? undefined : openChangelog}
    />
  );
}
