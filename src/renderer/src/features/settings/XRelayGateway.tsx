import type {
  NourideServer,
  XRelayGatewayRequest,
  XRelayGatewayState,
  XRelayRequest,
  XRelayResult,
} from "@openbot/contracts/ipc";
import { Button, Dialog, Heading, Input, Label, NativeSelect, Plus, Text } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";

export function XRelayGateway(props: { run: (input: XRelayRequest) => Promise<XRelayResult> }) {
  const { t } = useText();
  const [address, setAddress] = createSignal("");
  const [saved, setSaved] = createSignal<NourideServer[]>([]);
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
    setCallback("");
    starting = action.op === "start";
    try {
      let result = await request(action);
      if (stopped) return;
      if ("gateway" in result && result.gateway.status === "ready" && !result.gateway.providerId) {
        const first = result.gateway.providers.find((provider) => !provider.isCustom) ?? result.gateway.providers[0];
        if (first) {
          setState(result.gateway);
          result = await request({ op: "accounts", providerId: first.id });
        }
      }
      if (stopped) return;
      if ("gateway" in result) {
        setState(result.gateway);
        if (result.gateway.origin) setAddress(result.gateway.origin);
      } else setError("error" in result ? result.error : t("customProvider.xRelay.gatewayFailed"));
    } catch {
      if (!stopped) setError(t("customProvider.xRelay.gatewayFailed"));
    } finally {
      starting = false;
      if (!stopped) setBusy(false);
    }
  };
  onSettled(() => {
    void run({ op: "refresh" });
    if (window.openbot?.nouride?.run)
      void window.openbot.nouride
        .run({ action: "list" })
        .then((result) => {
          if (!stopped) setSaved(result.servers ?? []);
        })
        .catch(() => undefined);
  });
  onCleanup(() => {
    stopped = true;
    if (starting || inFlow()) void request({ op: "cancel" }).catch(() => undefined);
  });
  const menu = [
    ["overview", "customProvider.xRelay.overview"],
    ["tokens", "customProvider.xRelay.usageTab"],
    ["api-keys", "customProvider.xRelay.gatewayKeys"],
    ["playground", "customProvider.xRelay.playgroundTab"],
    ["custom-providers", "customProvider.xRelay.gatewayCustom"],
    ["config", "customProvider.xRelay.settingsTab"],
    ["logs", "customProvider.xRelay.gatewayLogs"],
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
      {t("customProvider.xRelay.gatewayDisconnect")}
    </Button>
  );
  const refresh = () => void run({ op: "refresh" });
  return (
    <Show
      when={connected()}
      fallback={
        <div class="x-relay-gateway-setup">
          <Heading as="h2">{t("customProvider.xRelay.gatewayLead")}</Heading>
          <Text tone="muted">{t("customProvider.xRelay.gatewayInfo")}</Text>
          <Show when={saved().length > 0 && status() !== "login"}>
            <div class="x-relay-actions">
              <For each={saved()}>
                {(server) => (
                  <Button variant="outline" disabled={busy()} onClick={() => setAddress(server.url)}>
                    {server.name}
                  </Button>
                )}
              </For>
            </div>
          </Show>
          <Label>
            {t("customProvider.xRelay.gatewayHost")}
            <Input
              type="url"
              autocomplete="off"
              disabled={busy() || status() === "login"}
              value={address()}
              onInput={(e) => setAddress(e.currentTarget.value)}
            />
          </Label>
          {failure()}
          <Show when={status() === "expired"}>
            <Text role="status">{t("customProvider.xRelay.gatewayExpired")}</Text>
          </Show>
          <Show
            when={status() === "login"}
            fallback={
              <div class="x-relay-actions">
                <Button
                  disabled={busy() || !address().trim()}
                  onClick={() => void run({ op: "login", origin: address().trim() })}
                >
                  {t("customProvider.xRelay.gatewayLogin")}
                </Button>
                <Show when={state()?.origin}>{disconnect()}</Show>
              </div>
            }
          >
            <Text role="status">{t("customProvider.xRelay.gatewayWaiting")}</Text>
            <div class="x-relay-actions">
              <Button disabled={busy()} onClick={refresh}>
                {t("customProvider.xRelay.gatewayRetry")}
              </Button>
              <Button variant="outline" disabled={busy()} onClick={() => void run({ op: "dashboard" })}>
                {t("customProvider.xRelay.gatewayDashboard")}
              </Button>
              {disconnect()}
            </div>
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
            {t("customProvider.xRelay.gatewayName")}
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
                  <span class="x-relay-dot" data-ready={provider.count > 0 ? "true" : undefined} />
                  <span class="x-relay-account-name">{provider.displayName}</span>
                  <span class="x-relay-account-count">{provider.count}</span>
                </Button>
              )}
            </For>
          </nav>
          <nav class="x-relay-gateway-links" aria-label={t("customProvider.xRelay.gatewayDashboard")}>
            <For each={menu}>
              {(item) => (
                <Button
                  variant="ghost"
                  class="x-relay-nav-button"
                  disabled={busy()}
                  onClick={() => void run({ op: "dashboard", page: item[0] })}
                >
                  {t(item[1])}
                </Button>
              )}
            </For>
          </nav>
        </aside>
        <main class="x-relay-main">
          <div class="x-relay-page-heading">
            <Text tone="muted" class="x-relay-host">
              {state()?.origin}
            </Text>
            <div class="x-relay-actions">
              <Button variant="outline" size="sm" disabled={busy()} onClick={refresh}>
                {t("customProvider.xRelay.refresh")}
              </Button>
              {disconnect()}
            </div>
          </div>
          <Show when={!inFlow()}>{failure()}</Show>
          <Show when={status() === "expired"}>
            <Text role="status">{t("customProvider.xRelay.gatewayExpired")}</Text>
          </Show>
          <Show
            when={current()}
            fallback={<Text role="status">{t(busy() ? "common.loading" : "customProvider.xRelay.gatewayEmpty")}</Text>}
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
                  <div class="x-relay-page-heading">
                    <div class="x-relay-account-heading">
                      <Heading as="h2">{provider().displayName}</Heading>
                      <Show when={!managed()}>
                        <span class="x-relay-pill">
                          {t(
                            provider().flow === "device-code"
                              ? "customProvider.xRelay.gatewayDeviceLabel"
                              : "customProvider.xRelay.gatewayOAuth",
                          )}
                        </span>
                      </Show>
                      <Text tone="muted">
                        {t("customProvider.xRelay.gatewayModels", { total: provider().modelCount })}
                      </Text>
                    </div>
                    <Button variant="outline" size="sm" disabled={busy()} onClick={manage}>
                      {t("customProvider.xRelay.gatewayManage")}
                    </Button>
                  </div>
                  <article class="x-relay-card">
                    <div class="x-relay-page-heading">
                      <Heading as="h3" size="sm">
                        {t("customProvider.xRelay.gatewayPool")}{" "}
                        <span class="x-relay-account-count">
                          {provider().count}
                          {provider().limit === null ? "" : ` / ${provider().limit}`}
                        </span>
                      </Heading>
                      <Show
                        when={!managed()}
                        fallback={<Text tone="muted">{t("customProvider.xRelay.gatewayCustomLabel")}</Text>}
                      >
                        <Button
                          size="sm"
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
                    <Show
                      when={state()?.accounts.length}
                      fallback={<div class="x-relay-empty">{t("customProvider.xRelay.noKey")}</div>}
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
                                  <th scope="row">{account.label || `${provider().displayName} ${index() + 1}`}</th>
                                  <td data-label={t("customProvider.xRelay.gatewayHealth")}>
                                    {t(
                                      account.status === "connected"
                                        ? "customProvider.xRelay.gatewayConnected"
                                        : account.status === "cooldown"
                                          ? "customProvider.xRelay.gatewayCooldown"
                                          : "customProvider.xRelay.gatewayInactive",
                                    )}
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
        </main>
        <Dialog.Root
          open={inFlow()}
          onOpenChange={(open) => {
            if (!open && !busy()) void run({ op: "cancel" });
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay class="custom-provider-backdrop">
              <Dialog.Content class="x-relay-card x-relay-form x-relay-dialog">
                <Dialog.Title>
                  {t("customProvider.xRelay.signIn", { provider: current()?.displayName ?? "" })}
                </Dialog.Title>
                <Dialog.Description>
                  {t(oauth() ? "customProvider.xRelay.gatewayRedirect" : "customProvider.xRelay.gatewayDevice")}
                </Dialog.Description>
                <Show when={state()?.userCode}>{(code) => <code class="x-relay-device-code">{code()}</code>}</Show>
                <Button variant="outline" disabled={busy()} onClick={() => void run({ op: "open" })}>
                  {t("customProvider.xRelay.gatewayBrowser")}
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
