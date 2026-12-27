import {
  Button,
  ChevronRight,
  Cloud,
  Dialog,
  Heading,
  History,
  Link2,
  Monitor,
  Plug,
  Server,
  ServerPlushLogo,
  Settings,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

interface ServerChoicesProps {
  onCreate: () => void;
  onJoin: () => void;
  hostedAvailable: boolean;
  onHosted: () => void;
  onNouride?: (() => void) | undefined;
}

interface EmptyWorkspaceProps extends ServerChoicesProps {
  onSettings: () => void;
  recovery?: JSX.Element;
}

function ServerChoice(props: { icon: JSX.Element; label: string; onClick: () => void }) {
  return (
    <Button class="workspace-server-choice" variant="ghost" onClick={props.onClick}>
      {props.icon}
      <span>{props.label}</span>
      <ChevronRight class="workspace-server-chevron" aria-hidden="true" />
    </Button>
  );
}

function ServerChoices(props: ServerChoicesProps & { onInstall?: () => void }) {
  const { t } = useText();
  return (
    <div class="workspace-server-choices">
      <ServerChoice
        icon={<Monitor aria-hidden="true" />}
        label={t("server.local.createTitle")}
        onClick={props.onCreate}
      />
      <ServerChoice icon={<Link2 aria-hidden="true" />} label={t("server.join.title")} onClick={props.onJoin} />
      <Show when={props.onInstall}>
        {(install) => (
          <ServerChoice icon={<Server aria-hidden="true" />} label={t("server.install.title")} onClick={install()} />
        )}
      </Show>
      <Show when={props.onNouride}>
        {(connect) => (
          <ServerChoice
            icon={<Plug aria-hidden="true" />}
            label={t("server.nouride.connectTitle")}
            onClick={connect()}
          />
        )}
      </Show>
      <Show when={props.hostedAvailable}>
        <ServerChoice
          icon={<Cloud aria-hidden="true" />}
          label={t("settings.tab.hostedServers.title")}
          onClick={props.onHosted}
        />
      </Show>
    </div>
  );
}

export function ServerAddChoices(props: ServerChoicesProps & { onInstall: () => void; onClose: () => void }) {
  const { t } = useText();
  return (
    <Dialog.Root
      open={true}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay>
          <Dialog.Content class="create-local-server-dialog" as="section">
            <header class="create-local-server-header">
              <Dialog.Title class="create-local-server-title">{t("server.rail.add")}</Dialog.Title>
            </header>
            <ServerChoices {...props} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function RestoreServerButton(props: { onRestore: () => void }) {
  const { t } = useText();
  return (
    <Button variant="ghost" size="sm" onClick={props.onRestore}>
      <History aria-hidden="true" />
      {t("server.local.restore")}
    </Button>
  );
}

export function EmptyWorkspace(props: EmptyWorkspaceProps) {
  const { t } = useText();
  return (
    <div class="workspace-no-servers">
      <div class="workspace-server-start">
        <div class="workspace-server-logos" aria-hidden="true" dir="ltr">
          <ServerPlushLogo seed="start" />
          <ServerPlushLogo seed="local" />
          <ServerPlushLogo seed="join" />
        </div>
        <Heading as="h1" size="lg" class="workspace-server-title">
          {t("server.rail.add")}
        </Heading>
        <ServerChoices {...props} />
        <div class="workspace-server-utilities">
          {props.recovery}
          <Button variant="ghost" size="sm" onClick={props.onSettings}>
            <Settings aria-hidden="true" />
            {t("app.settingsPage.title")}
          </Button>
        </div>
      </div>
    </div>
  );
}
