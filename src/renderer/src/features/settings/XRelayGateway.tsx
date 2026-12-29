import { ProviderLogo, type ProviderLogoVariant } from "@openbot/brand";
import type { XRelayGatewayRequest, XRelayGatewayState, XRelayRequest, XRelayResult } from "@openbot/contracts/ipc";
import {
  ArrowUpRight,
  Button,
  ChartNoAxesColumnIncreasing,
  CopyButton,
  Dialog,
  FlaskConical,
  Heading,
  Input,
  KeyRound,
  Label,
  LayoutDashboard,
  NativeSelect,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Server,
  Settings,
  SquareTerminal,
  Text,
  UserRound,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

const gatewayLogos = new Map<string, ProviderLogoVariant>([
  ["codex", "codex"],
  ["antigravity", "antigravity"],
  ["claudecode", "claude"],
  ["copilot", "copilot"],
  ["cursor", "cursor"],
  ["grok", "grok"],
  ["kimi-code", "kimi"],
  ["deepseek", "deepseek"],
  ["openrouter", "openrouter"],
  ["mistral", "mistral"],
]);

function GatewayMark(props: { provider: XRelayGatewayState["providers"][number] }) {
  const logo = () => (props.provider.isCustom ? undefined : gatewayLogos.get(props.provider.id));
  return (
    <span class="x-relay-mark" aria-hidden="true">
      <Show when={logo()} fallback={props.provider.displayName.slice(0, 1).toUpperCase()}>
        {(id) => <ProviderLogo provider={id()} class="provider-picker-logo" />}
      </Show>
    </span>
  );
}

let gatewayStoppedByUser = false;

export function XRelayGateway(props: { run: (input: XRelayRequest) => Promise<XRelayResult> }) {
  const { t } = useText();
  const [state, setState] = createSignal<XRelayGatewayState>();
  const [callback, setCallback] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const current = createMemo(() => state()?.providers.find((p) => p.id === state()?.providerId));
  const status = () => state()?.status;
  const oauth = () => status() === "oauth";
  const inFlow = () => oauth() || status() === "device" || status() === "pending";
  const connected = () => status() === "ready" || inFlow() || (status() === "expired" && !!state()?.providers.length);
  const request = (request: XRelayGatewayRequest) => props.run({ action: "gateway", request });
  let stopped = false;
  let starting = false;
  const run = async (action: XRelayGatewayRequest) => {
    if (busy()) return;
    setBusy(true);
    setError("");
    if (action.op !== "open") setCallback("");
    starting = action.op === "start";
    if (action.op === "logout" || action.op === "refresh") gatewayStoppedByUser = action.op === "logout";
    try {
      let result = await request(action);
      if (stopped) return;
      if ("gateway" in result && result.gateway.status === "ready" && !result.gateway.providerId) {
        const providers = result.gateway.providers;
        const first =
          providers.find((provider) => provider.id === "codex" && !provider.isCustom) ??
          providers.find(
            (provider) => !provider.isCustom && (provider.flow === "oauth-redirect" || provider.flow === "device-code"),
          ) ??
          providers[0];
        if (first) {
          setState(result.gateway);
          result = await request({ op: "accounts", providerId: first.id });
        }
      }
      if (stopped) return;
      if ("gateway" in result) {
        setState(result.gateway);
        if (result.gateway.status === "error") setError(t("customProvider.xRelay.gatewayFailed"));
      } else setError("error" in result ? result.error : t("customProvider.xRelay.gatewayFailed"));
    } catch {
      if (!stopped) setError(t("customProvider.xRelay.gatewayFailed"));
    } finally {
      starting = false;
      if (!stopped) setBusy(false);
    }
  };
  onSettled(() => {
    if (!gatewayStoppedByUser) void run({ op: "refresh" });
    return () => {
      stopped = true;
      if (starting || inFlow()) void request({ op: "cancel" }).catch(() => undefined);
    };
  });
  const menu = [
    ["overview", "customProvider.xRelay.overview", LayoutDashboard],
    ["tokens", "customProvider.xRelay.usageTab", ChartNoAxesColumnIncreasing],
    ["api-keys", "customProvider.xRelay.gatewayKeys", KeyRound],
    ["playground", "customProvider.xRelay.playgroundTab", FlaskConical],
    ["custom-providers", "customProvider.xRelay.gatewayCustom", Plug],
    ["config", "customProvider.xRelay.settingsTab", Settings],
    ["logs", "customProvider.xRelay.gatewayLogs", SquareTerminal],
  ] as const;
  const failure = () => (
    <Show when={error()}>
      <Text role="alert" class="x-relay-warning">
        {error()}
      </Text>
    </Show>
  );
  const disconnect = () => (
    <Button variant="ghost" size="sm" disabled={busy()} onClick={() => void run({ op: "logout" })}>
      <Power aria-hidden="true" />
      {t("customProvider.xRelay.gatewayDisconnect")}
    </Button>
  );
  const refresh = () => void run({ op: "refresh" });
  return (
    <Show
      when={connected()}
      fallback={
        <div class="x-relay-gateway-setup">
          <Show when={!busy()} fallback={<Text role="status">{t("customProvider.xRelay.gatewayStarting")}</Text>}>
            <Heading as="h2">{t("customProvider.xRelay.gatewayLead")}</Heading>
            {failure()}
            <Button disabled={busy()} onClick={refresh}>
              {t(error() ? "common.retry" : "customProvider.xRelay.gatewayRetry")}
            </Button>
          </Show>
        </div>
      }
    >
      <div class="x-relay-workspace x-relay-provider-accounts">
        <aside class="x-relay-nav x-relay-gateway-nav">
          <div class="x-relay-compact">
            <NativeSelect
              aria-label={t("customProvider.xRelay.savedProviders")}
              disabled={busy()}
              value={current()?.id ?? ""}
              onChange={(event) => void run({ op: "accounts", providerId: event.currentTarget.value })}
            >
              <For each={state()?.providers}>
                {(item) => (
                  <option value={item.id} selected={item.id === current()?.id}>
                    {item.displayName} ({item.count})
                  </option>
                )}
              </For>
            </NativeSelect>
            <NativeSelect
              aria-label={t("customProvider.xRelay.gatewayDashboard")}
              disabled={busy()}
              value=""
              onChange={(event) => {
                const item = menu.find((link) => link[0] === event.currentTarget.value);
                event.currentTarget.value = "";
                if (item) void run({ op: "dashboard", page: item[0] });
              }}
            >
              <option value="" disabled>
                {t("customProvider.xRelay.gatewayDashboard")}
              </option>
              <For each={menu}>{(item) => <option value={item[0]}>{t(item[1])}</option>}</For>
            </NativeSelect>
          </div>
          <Heading as="h2" size="sm" class="x-relay-identity">
            {t("customProvider.xRelay.savedProviders")}
          </Heading>
          <nav aria-label={t("customProvider.xRelay.savedProviders")}>
            <For each={state()?.providers}>
              {(provider) => (
                <Button
                  class="x-relay-nav-button"
                  variant="ghost"
                  disabled={busy()}
                  aria-current={provider.id === current()?.id ? "page" : undefined}
                  onClick={() => void run({ op: "accounts", providerId: provider.id })}
                >
                  <GatewayMark provider={provider} />
                  <span class="x-relay-account-name" title={provider.displayName}>
                    {provider.displayName}
                  </span>
                  <span class="x-relay-account-count" data-empty={provider.count === 0 ? "true" : undefined}>
                    {provider.count}
                  </span>
                </Button>
              )}
            </For>
          </nav>
          <nav class="x-relay-gateway-links" aria-label={t("customProvider.xRelay.gatewayDashboard")}>
            <Heading as="h2" size="sm" class="x-relay-identity">
              {t("customProvider.xRelay.gatewayDashboard")}
            </Heading>
            <For each={menu}>
              {([page, label, Icon]) => (
                <Button
                  variant="ghost"
                  class="x-relay-nav-button"
                  disabled={busy()}
                  onClick={() => void run({ op: "dashboard", page })}
                >
                  <Icon aria-hidden="true" />
                  {t(label)}
                </Button>
              )}
            </For>
          </nav>
        </aside>
        <main class="x-relay-main x-relay-gateway-main">
          <Show when={!inFlow()}>{failure()}</Show>
          <Show when={status() === "expired"}>
            <Text role="status">{t("customProvider.xRelay.gatewayExpired")}</Text>
          </Show>
          <Show
            when={current()}
            fallback={
              <Show when={!busy()} fallback={<Text role="status">{t("common.loading")}</Text>}>
                <div class="x-relay-empty">
                  <Text role="status">{t("customProvider.xRelay.gatewayEmpty")}</Text>
                  <Button variant="outline" size="sm" onClick={refresh}>
                    {t("common.retry")}
                  </Button>
                </div>
              </Show>
            }
          >
            {(provider) => {
              const managed = () =>
                provider().isCustom || !(provider().flow === "oauth-redirect" || provider().flow === "device-code");
              const full = () => {
                const p = provider();
                return p.limit !== null && p.count >= p.limit;
              };
              const manage = () => void run({ op: "dashboard", page: "providers", providerId: provider().id });
              return (
                <>
                  <div class="x-relay-page-heading x-relay-provider-title">
                    <div class="x-relay-account-heading">
                      <GatewayMark provider={provider()} />
                      <div class="x-relay-provider-title-text">
                        <Heading as="h2">{provider().displayName}</Heading>
                        <div class="x-relay-provider-meta">
                          <Show when={!managed()}>
                            <span>
                              {t(
                                provider().flow === "device-code"
                                  ? "customProvider.xRelay.gatewayDeviceLabel"
                                  : "customProvider.xRelay.gatewayOAuth",
                              )}
                            </span>
                          </Show>
                          <span>{t("customProvider.xRelay.gatewayModels", { total: provider().modelCount })}</span>
                        </div>
                      </div>
                    </div>
                    <Show when={!managed()}>
                      <Button
                        class="x-relay-add"
                        disabled={busy() || full()}
                        onClick={() => void run({ op: "start", providerId: provider().id })}
                      >
                        <Show when={!full()}>
                          <Plus aria-hidden="true" />
                        </Show>
                        {t(full() ? "customProvider.xRelay.gatewayLimit" : "customProvider.xRelay.configureKey")}
                      </Button>
                    </Show>
                  </div>
                  <article class="x-relay-pool">
                    <div class="x-relay-page-heading">
                      <Heading as="h3" size="sm">
                        {t("customProvider.xRelay.gatewayPool")}{" "}
                        <span class="x-relay-account-count">
                          {provider().count}
                          {provider().limit === null ? "" : " / " + provider().limit}
                        </span>
                      </Heading>
                      <Button variant="ghost" size="sm" disabled={busy()} onClick={manage}>
                        {t("customProvider.xRelay.gatewayManage")}
                        <ArrowUpRight aria-hidden="true" />
                      </Button>
                    </div>
                    <Show when={managed()}>
                      <Text tone="muted">{t("customProvider.xRelay.gatewayCustomLabel")}</Text>
                    </Show>
                    <Show
                      when={state()?.accounts.length}
                      fallback={
                        <div class="x-relay-first-account">
                          <UserRound aria-hidden="true" />
                          <div>
                            <strong>{t("customProvider.xRelay.noKey")}</strong>
                            <Show when={!managed() && !full()}>
                              <Text tone="muted">
                                {t("customProvider.xRelay.gatewayInfo", { provider: provider().displayName })}
                              </Text>
                            </Show>
                          </div>
                        </div>
                      }
                    >
                      <div class="x-relay-table-wrap">
                        <table class="x-relay-table x-relay-gateway-table">
                          <thead>
                            <tr>
                              <th scope="col">{t("customProvider.xRelay.gatewayAccount")}</th>
                              <th scope="col">{t("customProvider.xRelay.gatewayHealth")}</th>
                              <th scope="col">{t("customProvider.xRelay.gatewayActive")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            <For each={state()?.accounts}>
                              {(account, index) => (
                                <tr>
                                  <th scope="row">
                                    <div class="x-relay-person">
                                      <span aria-hidden="true">
                                        {(account.label || provider().displayName).slice(0, 1).toUpperCase()}
                                      </span>
                                      <span>{account.label || `${provider().displayName} ${index() + 1}`}</span>
                                    </div>
                                  </th>
                                  <td data-label={t("customProvider.xRelay.gatewayHealth")}>
                                    <span class="x-relay-health" data-health={account.status}>
                                      {t(
                                        account.status === "connected"
                                          ? "customProvider.xRelay.gatewayConnected"
                                          : account.status === "cooldown"
                                            ? "customProvider.xRelay.gatewayCooldown"
                                            : "customProvider.xRelay.gatewayInactive",
                                      )}
                                    </span>
                                  </td>
                                  <td data-label={t("customProvider.xRelay.gatewayActive")}>
                                    {account.lastActive
                                      ? new Date(account.lastActive).toLocaleString()
                                      : t("customProvider.xRelay.unknown")}
                                  </td>
                                </tr>
                              )}
                            </For>
                          </tbody>
                        </table>
                      </div>
                    </Show>
                  </article>
                </>
              );
            }}
          </Show>
          <section class="x-relay-endpoint">
            <div class="x-relay-host">
              <Server aria-hidden="true" />
              <div>
                <Heading as="h3" size="sm">
                  {t("customProvider.xRelay.localOnly")}
                </Heading>
                <div class="x-relay-address">
                  <code title={t("customProvider.field.baseUrl")}>{state()?.origin}</code>
                  <CopyButton
                    iconOnly
                    size="icon-xs"
                    value={state()?.origin}
                    onCopyError={() => setError(t("app.clipboard.copyFailed"))}
                  />
                </div>
              </div>
            </div>
            <div class="x-relay-actions">
              <Button variant="ghost" size="sm" disabled={busy()} onClick={refresh}>
                <RefreshCw aria-hidden="true" />
                {t("customProvider.xRelay.refresh")}
              </Button>
              {disconnect()}
            </div>
          </section>
        </main>
        <Dialog.Root
          open={inFlow()}
          onOpenChange={(open) => {
            if (!open && !busy()) void run({ op: "cancel" });
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay class="custom-provider-backdrop">
              <Dialog.Content class="x-relay-card x-relay-form x-relay-dialog x-relay-signin">
                <Dialog.Title class="x-relay-signin-title">
                  <Show when={current()}>{(provider) => <GatewayMark provider={provider()} />}</Show>
                  {t("customProvider.xRelay.signIn", { provider: current()?.displayName ?? "" })}
                </Dialog.Title>
                <Dialog.Description class="x-relay-signin-detail">
                  {t(oauth() ? "customProvider.xRelay.gatewayRedirect" : "customProvider.xRelay.gatewayDevice", {
                    provider: current()?.displayName ?? "",
                  })}
                </Dialog.Description>
                <Show when={state()?.userCode}>{(code) => <code class="x-relay-device-code">{code()}</code>}</Show>
                <Button variant="outline" disabled={busy()} onClick={() => void run({ op: "open" })}>
                  {t("customProvider.xRelay.gatewayBrowser")}
                  <ArrowUpRight aria-hidden="true" />
                </Button>
                <Show when={oauth()}>
                  <Label>
                    {t("customProvider.xRelay.gatewayCallback")}
                    <Input
                      type="password"
                      autocomplete="off"
                      disabled={busy()}
                      value={callback()}
                      onInput={(event) => setCallback(event.currentTarget.value)}
                    />
                  </Label>
                </Show>
                <Show when={status() === "pending"}>
                  <Text role="status">{t("customProvider.xRelay.gatewayPending")}</Text>
                </Show>
                {failure()}
                <div class="x-relay-actions">
                  <Button variant="ghost" disabled={busy()} onClick={() => void run({ op: "cancel" })}>
                    {t("common.cancel")}
                  </Button>
                  <Button
                    class="x-relay-add"
                    disabled={busy() || (oauth() && !callback().trim())}
                    onClick={() =>
                      void run(oauth() ? { op: "complete", callback: callback().trim() } : { op: "verify" })
                    }
                  >
                    {t(oauth() ? "customProvider.xRelay.connect" : "customProvider.xRelay.gatewayVerify")}
                  </Button>
                </div>
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </Show>
  );
}
