import { toast } from "@openbot/ui";
import { WhatsNewDialog } from "@openbot/ui/features/updates/WhatsNewDialog";
import { useText } from "@openbot/ui/text";
import { createEffect, untrack } from "solid-js";
import { appPort } from "../../app-port";
import { createOfficialReleaseToast } from "./official-release-toast";
import { useWhatsNew } from "./whats-new-context";

export function WhatsNewOverlay(props: { ready: boolean }) {
  const { t, errorMessage } = useText();
  const whatsNew = useWhatsNew();
  createOfficialReleaseToast((version) => void whatsNew.showOfficial(version));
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
