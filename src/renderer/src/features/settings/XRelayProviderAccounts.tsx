import { ProviderLogo } from "@openbot/brand";
import { isKeyOnlyProvider } from "@openbot/contracts/agent-providers";
import type { AgentProviderId } from "@openbot/contracts/ipc";
import { Button, Heading, Text } from "@openbot/ui";
import type { ProviderPickerOption } from "@openbot/ui/components/ProviderPicker";
import { isAgentAccount } from "@openbot/ui/components/provider-accounts";
import { createProviderRow, providerStatusLabel } from "@openbot/ui/components/provider-row";
import { AccountUsageProviderPace } from "@openbot/ui/features/account/AccountUsageDetails";
import {
  AccountsSection,
  ModelsSection,
  type ProviderSettingsPageProps,
  RuntimeSection,
  SignInSection,
  UseSection,
} from "@openbot/ui/features/settings/ProviderSettingsPage";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { ProviderSignInDialogs } from "../../components/ProviderSignInDialogs";
import { useLayout } from "../../layout";
import { useProviders } from "../../providers";
import { useAgents } from "../agents/agents-context";
import { useServers } from "../servers/servers-context";
import { usePlanLimitRows } from "../usage/plan-limit-rows";
import { createProviderModelVisibility } from "./provider-model-visibility";
import { createSettingsGeneralStore, endpointWaitAgentNames } from "./stores/general-store";
import "./x-relay-provider-accounts.css";

export function XRelayProviderAccounts() {
  const { activeServer } = useServers();
  const { t } = useText();
  return (
    <Show
      when={activeServer()?.kind === "local"}
      fallback={<div class="x-relay-empty">{t("customProvider.xRelay.unavailable")}</div>}
    >
      <LocalProviderAccounts />
    </Show>
  );
}

function LocalProviderAccounts() {
  const { agentList, agentStatus } = useAgents();
  const { activeServerId } = useServers();
  const providers = useProviders();
  const layout = useLayout();
  const usage = usePlanLimitRows();
  const { t, errorMessage } = useText();
  const [error, setError] = createSignal("");
  const downloads = providers.providerRuntimeDownloadsAvailable;
  const models = createProviderModelVisibility(() => ({ serverId: activeServerId() }), agentStatus);
  const store = createSettingsGeneralStore({
    get agentStatus() {
      return agentStatus();
    },
    get providerRuntimeStatuses() {
      return downloads() ? providers.providerRuntimeStatuses() : undefined;
    },
    get providerAvailableVersions() {
      return downloads() ? providers.providerAvailableVersions() : undefined;
    },
    get providerEndpointWaits() {
      return endpointWaitAgentNames(agentStatus(), agentList());
    },
  });
  const options = createMemo(() =>
    store
      .providerOptions()
      .filter(
        ({ id }) =>
          !isKeyOnlyProvider(id) && id !== "opencode" && id !== "pi" && providers.connection.connectKind(id) !== null,
      )
      .map((option) => {
        const agents = agentList().filter((agent) => agent.provider === option.id);
        return {
          ...option,
          usedBy: agents.map((agent) => agent.name),
          accounts: option.accounts?.map((account) => ({
            ...account,
            usedBy: agents
              .filter((agent) => isAgentAccount(agent.providerAccountId, account.id))
              .map((agent) => agent.name),
          })),
        };
      }),
  );
  const actions = () => {
    const accounts = providers.providerAccounts();
    return accounts?.local ? accounts : undefined;
  };
  const refresh = () => {
    setError("");
    void providers
      .refreshAgentProviders()
      .catch((failure: unknown) => setError(errorMessage(failure, t("onboarding.error.refresh"))));
  };
  const download = async (id: AgentProviderId) => {
    setError("");
    try {
      await providers.downloadProviderRuntime(id);
    } catch (failure) {
      setError(
        errorMessage(
          failure,
          t("onboarding.error.download", { provider: options().find((item) => item.id === id)?.name ?? id }),
        ),
      );
    }
  };
  const downloadAction = () => (downloads() ? download : undefined);
  return (
    <>
      <Show when={error()}>
        <div role="alert" class="x-relay-warning">
          {error()}
        </div>
      </Show>
      <XRelayProviderAccountsView
        options={options()}
        connection={providers.connection}
        accountActions={actions()}
        onRefresh={refresh}
        refreshing={providers.refreshingProviders()}
        onDownloadProvider={downloadAction()}
        onCancelProviderDownload={providers.cancelProviderRuntimeDownload}
        onUpdateProvider={providers.startProviderUpdate}
        onRestartProvider={providers.restartProvider}
        onCancelProviderRestart={providers.cancelProviderRestart}
        onChooseInstalledCli={providers.chooseInstalledCli}
        onInstallProvider={providers.openProviderInstallGuide}
        onCancelProviderSignIn={providers.cancelProviderSignIn}
        onSetProviderOn={providers.setProviderOn}
        usage={usage()}
        usagePace={{ shown: layout.usagePaceShown(), onChange: layout.setUsagePaceShown }}
        modelVisibility={models()}
      />
      <ProviderSignInDialogs api={providers.connection} />
    </>
  );
}

type ViewProps = ProviderSettingsPageProps & { onRefresh?: () => void; refreshing?: boolean };

function accountCount(option: ProviderPickerOption) {
  return option.accounts?.length ?? (option.state === "available" ? 1 : 0);
}

export function XRelayProviderAccountsView(props: ViewProps) {
  const { t } = useText();
  const [selected, setSelected] = createSignal<AgentProviderId | null>(null);
  const signInActions = createMemo(() => {
    const accounts = props.accountActions;
    return accounts ? { ...accounts, connectKey: undefined, apiKeyAccounts: false } : undefined;
  });
  const current = createMemo(() => props.options.find((option) => option.id === selected()) ?? props.options[0]);
  return (
    <div class="x-relay-workspace x-relay-provider-accounts">
      <aside class="x-relay-nav">
        <Heading as="h2" size="sm" class="x-relay-identity">
          {t("customProvider.xRelay.savedProviders")}
        </Heading>
        <nav aria-label={t("customProvider.xRelay.savedProviders")}>
          <For each={props.options} keyed={(option) => option.id}>
            {(option) => (
              <Button
                type="button"
                variant="ghost"
                class="x-relay-nav-button"
                aria-current={current()?.id === option().id ? "page" : undefined}
                onClick={() => setSelected(option().id)}
              >
                <ProviderLogo provider={option().id} class="provider-picker-logo" />
                <span class="x-relay-account-name">{option().name}</span>
                <span
                  class="x-relay-account-count"
                  title={t("provider.account.count", { count: accountCount(option()) })}
                >
                  {accountCount(option())}
                </span>
              </Button>
            )}
          </For>
        </nav>
      </aside>
      <For each={props.options.filter((option) => option.id === current()?.id)} keyed={(option) => option.id}>
        {(option) => (
          <ProviderDetail
            {...props}
            accountActions={signInActions()}
            onSignInProvider={undefined}
            option={option()}
            provider={option().id}
          />
        )}
      </For>
    </div>
  );
}

type Tab = "overview" | "quota" | "accounts" | "models" | "configuration";

function ProviderDetail(props: ViewProps & { option: ProviderPickerOption; provider: AgentProviderId }) {
  const { t, format } = useText();
  const row = createProviderRow(() => props.option, props);
  const [tab, setTab] = createSignal<Tab>("accounts");
  const quota = createMemo(
    () =>
      props.usage?.filter(
        (item) => item.provider === props.provider && (item.windows.length > 0 || item.money.length > 0),
      ) ?? [],
  );
  const status = () =>
    row.off()
      ? t("provider.status.off")
      : providerStatusLabel(t, format, row.state(), row.connecting(), row.runtimeStatus());
  const tabs = () =>
    [
      { id: "overview", label: t("customProvider.xRelay.overview") },
      { id: "quota", label: t("customProvider.xRelay.providerQuota"), hidden: quota().length === 0 },
      { id: "accounts", label: t("customProvider.xRelay.accounts") },
      { id: "models", label: t("provider.settings.models"), hidden: row.off() || !props.modelVisibility },
      {
        id: "configuration",
        label: t("customProvider.xRelay.providerConfiguration"),
        hidden: !props.onSetProviderOn && !props.option.runtimeStatus && !props.defaultProvider,
      },
    ] as const;
  const shown = createMemo(() => tabs().filter((item) => !("hidden" in item && item.hidden)));
  const active = () => (shown().some((item) => item.id === tab()) ? tab() : "accounts");
  const runtimeMissing = () => {
    const runtime = row.runtimeStatus();
    return runtime?.version === null && runtime.phase !== "ready" && !row.available() && row.state() !== "outdated";
  };
  const accountList = () => Boolean(props.accountActions && props.option.accounts?.length && row.available());
  return (
    <main class="x-relay-main">
      <div class="x-relay-page-heading">
        <div class="x-relay-account-heading">
          <ProviderLogo provider={props.provider} class="provider-picker-logo" />
          <Heading as="h2">{props.option.name}</Heading>
          <span class="x-relay-pill" data-ready={row.available() && !row.off()}>
            {status()}
          </span>
        </div>
        <Show when={props.onRefresh}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.refreshing}
            onClick={() => props.onRefresh?.()}
          >
            {t("customProvider.xRelay.refresh")}
          </Button>
        </Show>
      </div>
      <nav class="x-relay-account-tabs" aria-label={props.option.name}>
        <For each={shown()} keyed={(item) => item.id}>
          {(item) => (
            <Button
              type="button"
              variant={active() === item().id ? "outline" : "ghost"}
              size="sm"
              aria-pressed={active() === item().id ? "true" : "false"}
              onClick={() => setTab(item().id)}
            >
              {item().label}
            </Button>
          )}
        </For>
      </nav>
      <div class="provider-settings-stack">
        <Switch>
          <Match when={active() === "accounts"}>
            <Show when={!row.off()} fallback={<UseSection {...props} row={row} />}>
              <Show
                when={accountList()}
                fallback={<SignInSection {...props} row={row} keyShown={false} runtimeMissing={runtimeMissing()} />}
              >
                <AccountsSection {...props} row={row} />
              </Show>
            </Show>
          </Match>
          <Match when={active() === "overview"}>
            <section class="x-relay-card">
              <Heading as="h3" size="sm">
                {t("provider.account.count", { count: accountCount(props.option) })}
              </Heading>
              <Text>{props.option.email}</Text>
              <Text tone="muted">
                {props.option.usedBy?.length
                  ? t("provider.settings.usedByCount", { count: props.option.usedBy.length })
                  : t("provider.settings.unused")}
              </Text>
              <Show when={props.option.usedBy?.length}>
                <Text>{format.list(props.option.usedBy ?? [])}</Text>
              </Show>
              <Show when={props.option.accountPool}>
                <Text>
                  {t(
                    props.option.accountPool?.strategy === "spread"
                      ? "provider.account.poolSpreadDescription"
                      : "provider.account.poolDescription",
                  )}
                </Text>
              </Show>
            </section>
          </Match>
          <Match when={active() === "quota"}>
            <For each={quota()}>
              {(item) => (
                <section class="x-relay-card">
                  <AccountUsageProviderPace
                    row={item}
                    name={item.accountName ?? item.name}
                    now={Date.now()}
                    pace={props.usagePace}
                  />
                  <For each={item.money}>
                    {(money) => (
                      <div class="x-relay-card-top">
                        <Text>{money.label}</Text>
                        <Text>{money.amount}</Text>
                      </div>
                    )}
                  </For>
                </section>
              )}
            </For>
          </Match>
          <Match when={active() === "models"}>
            <Show when={props.modelVisibility?.(props.provider)}>
              {(control) => <ModelsSection control={control()} />}
            </Show>
          </Match>
          <Match when={active() === "configuration"}>
            <UseSection {...props} row={row} />
            <Show when={!row.off()}>
              <RuntimeSection {...props} row={row} />
            </Show>
          </Match>
        </Switch>
      </div>
    </main>
  );
}
