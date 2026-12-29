import type { XRelayDashboard, XRelayRange, XRelayRequest, XRelayResult, XRelayRoute } from "@openbot/contracts/ipc";
import {
  ArrowLeft,
  Button,
  Checkbox,
  Code,
  Dialog,
  Heading,
  Input,
  Label,
  NativeSelect,
  Plus,
  Server,
  Text,
  Textarea,
  UsersRound,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import { XRelayGateway } from "./XRelayGateway";
import "./x-relay-page.css";

type Tab = "overview" | "accounts" | "usage" | "keys" | "playground" | "settings";
const routes: Record<XRelayRoute, { name: string; detail: string }> = {
  "openai-responses": { name: "OpenAI", detail: "Responses API" },
  "groq-openai": { name: "Groq", detail: "OpenAI-compatible API" },
  "openrouter-free": { name: "OpenRouter", detail: "Free model pool" },
};

type RelayProps = {
  onClose: () => void;
  accounts: JSX.Element;
  run?: (input: XRelayRequest) => Promise<XRelayResult>;
};
export function XRelayLocalPanel(props: RelayProps) {
  const { t } = useText();
  const [source, setSource] = createSignal<"gateway" | "native" | "custom">("gateway");
  const sources = [
    { id: "gateway", label: "customProvider.xRelay.gatewayName", icon: Server },
    { id: "native", label: "customProvider.xRelay.nativeAccounts", icon: UsersRound },
    { id: "custom", label: "customProvider.xRelay.customApis", icon: Code },
  ] as const;
  const invoke = (input: XRelayRequest) => (props.run ?? window.openbot.xRelay.run)(input);
  return (
    <section class="x-relay-page" aria-label={t("customProvider.xRelay.title")}>
      <header class="x-relay-header">
        <Button size="icon-sm" variant="ghost" aria-label={t("common.back")} onClick={props.onClose}>
          <ArrowLeft aria-hidden="true" />
        </Button>
        <Heading as="h1" size="sm">
          {t("customProvider.xRelay.title")}
        </Heading>
        <div class="x-relay-compact">
          <NativeSelect
            aria-label={t("customProvider.xRelay.accountSource")}
            value={source()}
            onChange={(event) => {
              const item = sources.find((entry) => entry.id === event.currentTarget.value);
              if (item) setSource(item.id);
            }}
          >
            <For each={sources}>{(item) => <option value={item.id}>{t(item.label)}</option>}</For>
          </NativeSelect>
        </div>
        <nav class="x-relay-sources" aria-label={t("customProvider.xRelay.accountSource")}>
          <For each={sources}>
            {(item) => (
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={source() === item.id ? "true" : "false"}
                onClick={() => setSource(item.id)}
              >
                <item.icon aria-hidden="true" />
                {t(item.label)}
              </Button>
            )}
          </For>
        </nav>
      </header>
      <Switch>
        <Match when={source() === "native"}>{props.accounts}</Match>
        <Match when={source() === "gateway"}>
          <XRelayGateway run={invoke} />
        </Match>
        <Match when={source() === "custom"}>
          <CustomApiPanel run={invoke} />
        </Match>
      </Switch>
    </section>
  );
}

function CustomApiPanel(props: { run: (input: XRelayRequest) => Promise<XRelayResult> }) {
  const { t } = useText();
  const [tab, setTab] = createSignal<Tab>("overview");
  const [view, setView] = createSignal<XRelayDashboard | null>(null);
  const [range, setRange] = createSignal<XRelayRange>("24h");
  const [route, setRoute] = createSignal<XRelayRoute>("openai-responses");
  const [scope, setScope] = createSignal<string[]>([]);
  const [agentId, setAgentId] = createSignal("");
  const [adding, setAdding] = createSignal(false);
  const [codeMode, setCodeMode] = createSignal(false);
  function closeAccount() {
    setAdding(false);
    setCodeMode(false);
    setKey("");
    setError("");
  }
  const [key, setKey] = createSignal("");
  const [prompt, setPrompt] = createSignal("");
  const [reply, setReply] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const account = createMemo(() => view()?.accounts.find((a) => a.route === route()));
  const eligible = createMemo(
    () => view()?.agents.filter((agent) => account()?.allowedAgents.some((allowed) => allowed.id === agent.id)) ?? [],
  );
  const selectRoute = (next: XRelayRoute, nextView = view()) => {
    setRoute(next);
    setScope(nextView?.accounts.find((a) => a.route === next)?.allowedAgents.map((a) => a.id) ?? []);
    setAgentId("");
    setKey("");
    setReply("");
  };
  const run = async (input: XRelayRequest) => {
    if (busy()) return;
    setBusy(true);
    setError("");
    if (input.action !== "status") setReply("");
    try {
      const result = await props.run(input);
      if ("gateway" in result) throw new Error();
      if ("error" in result) {
        if (input.action === "exchange") setCodeMode(false);
        setError(result.error);
        if (input.action === "status") setView(null);
      } else {
        setView(result.dashboard);
        if (input.action === "authorize") setCodeMode(input.route === "openrouter-free");
        if (input.action === "connect" || input.action === "exchange") closeAccount();
        if (input.action !== "playground") selectRoute(route(), result.dashboard);
        if (result.reply !== undefined) setReply(result.reply);
      }
    } catch {
      if (input.action === "exchange") setCodeMode(false);
      setError(t("customProvider.xRelay.failed"));
      if (input.action === "status") setView(null);
    } finally {
      setBusy(false);
      setKey("");
    }
  };
  const refresh = () => void run({ action: "status", range: range() });
  onSettled(refresh);
  const count = (value: number | null) =>
    value === null ? t("customProvider.xRelay.unknown") : value.toLocaleString();
  const tabs: { id: Tab; label: () => string }[] = [
    { id: "overview", label: () => t("customProvider.xRelay.overview") },
    { id: "accounts", label: () => t("customProvider.xRelay.accounts") },
    { id: "usage", label: () => t("customProvider.xRelay.usageTab") },
    { id: "keys", label: () => t("customProvider.xRelay.keysTab") },
    { id: "playground", label: () => t("customProvider.xRelay.playgroundTab") },
    { id: "settings", label: () => t("customProvider.xRelay.settingsTab") },
  ];
  const selectTab = (next: Tab) => {
    selectRoute(route());
    setError("");
    setTab(next);
    setKey("");
    if (next !== "playground") setReply("");
  };
  const metric = (label: string, value: string | number, hint?: string) => (
    <div class="x-relay-metric">
      <Text tone="muted">{label}</Text>
      <div class="x-relay-metric-value">{value}</div>
      <Show when={hint}>
        <Text tone="muted">{hint}</Text>
      </Show>
    </div>
  );
  const routeSelect = () => (
    <Label>
      {t("customProvider.xRelay.provider")}
      <NativeSelect
        value={route()}
        disabled={busy()}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next === "openai-responses" || next === "groq-openai" || next === "openrouter-free") selectRoute(next);
        }}
      >
        <For each={view()?.accounts}>
          {(a) => (
            <option value={a.route}>
              {routes[a.route].name} · {a.model}
            </option>
          )}
        </For>
      </NativeSelect>
    </Label>
  );
  const accountCards = () => (
    <div class="x-relay-provider-grid">
      <For each={view()?.accounts}>
        {(a) => (
          <article class="x-relay-card x-relay-provider-card">
            <div class="x-relay-card-top">
              <span class="x-relay-provider-mark" aria-hidden="true">
                {routes[a.route].name.slice(0, 1)}
              </span>
              <span class="x-relay-pill" data-ready={a.keyConfigured ? "true" : undefined}>
                {a.keyConfigured ? t("customProvider.xRelay.keySaved") : t("customProvider.xRelay.noKey")}
              </span>
            </div>
            <Heading as="h3" size="sm">
              {routes[a.route].name}
            </Heading>
            <Text tone="muted">{routes[a.route].detail}</Text>
            <code>{a.model}</code>
            <Text>{t("customProvider.xRelay.scopeCount", { count: a.allowedAgents.length })}</Text>
            <Button
              variant="outline"
              disabled={busy()}
              onClick={() => {
                selectTab("accounts");
                selectRoute(a.route);
              }}
            >
              {t("customProvider.xRelay.manageKey")}
            </Button>
          </article>
        )}
      </For>
    </div>
  );
  const usageCards = (data: XRelayDashboard) => (
    <div class="x-relay-metrics">
      {metric(t("customProvider.xRelay.requests"), data.requests)}
      {metric(t("customProvider.xRelay.networkAttempts"), data.attempted)}
      {metric(
        t("customProvider.xRelay.inputTokens"),
        count(data.input.reportedTotal),
        t("customProvider.xRelay.unknownCount", { count: data.input.unknownRequests }),
      )}
      {metric(
        t("customProvider.xRelay.outputTokens"),
        count(data.output.reportedTotal),
        t("customProvider.xRelay.unknownCount", { count: data.output.unknownRequests }),
      )}
    </div>
  );
  const providerBreakdown = (data: XRelayDashboard) => (
    <article class="x-relay-card">
      <Heading as="h3" size="sm">
        {t("customProvider.xRelay.providerUsage")}
      </Heading>
      <Text tone="muted">{t("customProvider.xRelay.usage")}</Text>
      <div class="x-relay-table-wrap">
        <table class="x-relay-table">
          <thead>
            <tr>
              <th scope="col">{t("customProvider.xRelay.provider")}</th>
              <th scope="col">{t("customProvider.xRelay.requests")}</th>
              <th scope="col">{t("customProvider.xRelay.networkAttempts")}</th>
              <th scope="col">{t("customProvider.xRelay.errors")}</th>
              <th scope="col">{t("customProvider.xRelay.inputTokens")}</th>
              <th scope="col">{t("customProvider.xRelay.outputTokens")}</th>
            </tr>
          </thead>
          <tbody>
            <For each={data.byRoute}>
              {(row) => (
                <tr>
                  <th scope="row">
                    {routes[row.route].name}
                    <span class="x-relay-route-bar" aria-hidden="true">
                      <span style={{ width: `${data.requests ? (row.requests / data.requests) * 100 : 0}%` }} />
                    </span>
                  </th>
                  <td>{row.requests}</td>
                  <td>{row.attempted}</td>
                  <td>{row.failed}</td>
                  <td>{count(row.input.reportedTotal)}</td>
                  <td>{count(row.output.reportedTotal)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <Show when={!data.requests}>
        <Text tone="muted">{t("customProvider.xRelay.noUsage")}</Text>
      </Show>
    </article>
  );
  const capacity = (data: XRelayDashboard) => (
    <article class="x-relay-card">
      <Heading as="h3" size="sm">
        {t("customProvider.xRelay.capacityTitle")}
      </Heading>
      <div class="x-relay-metric-value">
        {data.active} / {data.maxConcurrent}
      </div>
      <div class="x-relay-route-bar" aria-hidden="true">
        <span style={{ width: `${(data.active / data.maxConcurrent) * 100}%` }} />
      </div>
      <Text tone="muted">{t("customProvider.xRelay.capacity", { active: data.active, max: data.maxConcurrent })}</Text>
    </article>
  );
  return (
    <>
      <div class="x-relay-workspace">
        <aside class="x-relay-nav">
          <div class="x-relay-identity">
            <span class="x-relay-brand" aria-hidden="true">
              {t("customProvider.xRelay.mark")}
            </span>
            <div>
              <Heading as="h2" size="sm">
                {t("customProvider.xRelay.title")}
              </Heading>
              <Text tone="muted">{t("customProvider.xRelay.gatewayLabel")}</Text>
            </div>
          </div>
          <nav aria-label={t("customProvider.xRelay.customApis")}>
            <For each={tabs}>
              {(item) => (
                <Button
                  variant="ghost"
                  class="x-relay-nav-button"
                  aria-current={tab() === item.id ? "page" : undefined}
                  disabled={busy()}
                  onClick={() => selectTab(item.id)}
                >
                  {item.label()}
                </Button>
              )}
            </For>
          </nav>
          <Show when={view()}>
            {(data) => (
              <div class="x-relay-sidebar-providers">
                <Text tone="muted">{t("customProvider.xRelay.savedProviders")}</Text>
                <For each={data().accounts}>
                  {(a) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      class="x-relay-provider-row"
                      disabled={busy()}
                      aria-pressed={tab() === "accounts" && route() === a.route ? "true" : "false"}
                      onClick={() => {
                        selectTab("accounts");
                        selectRoute(a.route);
                      }}
                    >
                      <span class="x-relay-dot" data-ready={a.keyConfigured ? "true" : undefined} />
                      <span>{routes[a.route].name}</span>
                      <Text tone="muted">{a.keyConfigured ? "1" : "0"}</Text>
                    </Button>
                  )}
                </For>
              </div>
            )}
          </Show>
        </aside>
        <main class="x-relay-main">
          <Show when={error() && !adding()}>
            <div class="x-relay-card" role="alert">
              <Text>{error()}</Text>
            </div>
          </Show>
          <Show
            when={view()}
            fallback={
              <article class="x-relay-card">
                <Text role="status">{busy() ? t("common.loading") : t("customProvider.xRelay.unavailable")}</Text>
              </article>
            }
            keyed
          >
            {(data) => (
              <>
                <Show when={!data.keyringAvailable || data.persistence === "write-failed"}>
                  <Text role="alert" class="x-relay-warning">
                    {t("customProvider.xRelay.storage")}
                  </Text>
                </Show>
                <div class="x-relay-page-heading">
                  <Heading as="h2">{tabs.find((item) => item.id === tab())?.label()}</Heading>
                  <Button size="sm" variant="outline" disabled={busy()} onClick={refresh}>
                    {t("customProvider.xRelay.refresh")}
                  </Button>
                  <Show when={tab() === "overview" || tab() === "usage"}>
                    <Label>
                      {t("customProvider.xRelay.range")}
                      <NativeSelect
                        value={range()}
                        disabled={busy()}
                        onChange={(event) => {
                          const next = event.currentTarget.value;
                          if (next === "24h" || next === "7d" || next === "30d") {
                            setRange(next);
                            refresh();
                          }
                        }}
                      >
                        <option value="24h">{t("customProvider.xRelay.range24h")}</option>
                        <option value="7d">{t("customProvider.xRelay.range7d")}</option>
                        <option value="30d">{t("customProvider.xRelay.range30d")}</option>
                      </NativeSelect>
                    </Label>
                  </Show>
                </div>
                <Switch>
                  <Match when={tab() === "overview"}>
                    <Text tone="muted">{t("customProvider.xRelay.description")}</Text>
                    {usageCards(data)}
                    <div class="x-relay-two-column">
                      {capacity(data)}
                      <article class="x-relay-card">
                        <Heading as="h3" size="sm">
                          {t("customProvider.xRelay.accounts")}
                        </Heading>
                        <div class="x-relay-metric-value">
                          {data.accounts.filter((a) => a.keyConfigured).length} / {data.accounts.length}
                        </div>
                        <Text tone="muted">{t("customProvider.xRelay.keySaved")}</Text>
                        <Button variant="outline" onClick={() => selectTab("accounts")}>
                          {t("customProvider.xRelay.accounts")}
                        </Button>
                      </article>
                    </div>
                    {accountCards()}
                    {providerBreakdown(data)}
                  </Match>
                  <Match when={tab() === "accounts"}>
                    <div class="x-relay-actions">
                      <For each={data.accounts}>
                        {(a) => (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-pressed={route() === a.route ? "true" : "false"}
                            disabled={busy()}
                            onClick={() => selectRoute(a.route)}
                          >
                            {routes[a.route].name} · {a.keyConfigured ? "1" : "0"}
                          </Button>
                        )}
                      </For>
                    </div>
                    <article class="x-relay-card">
                      <div class="x-relay-page-heading">
                        <Heading as="h3">{routes[route()].name}</Heading>
                        <Text tone="muted">
                          {routes[route()].detail} · {account()?.model}
                        </Text>
                      </div>
                      <div class="x-relay-page-heading">
                        <Heading as="h3" size="sm">
                          {t("customProvider.xRelay.pool")}
                        </Heading>
                        <Button
                          size="sm"
                          disabled={busy() || !data.keyringAvailable}
                          onClick={() => {
                            setError("");
                            setAdding(true);
                          }}
                        >
                          <Plus aria-hidden="true" />
                          {t(
                            account()?.keyConfigured
                              ? "customProvider.xRelay.replaceAccount"
                              : "customProvider.xRelay.configureKey",
                          )}
                        </Button>
                      </div>
                      <Show
                        when={account()?.keyConfigured}
                        fallback={<div class="x-relay-empty">{t("customProvider.xRelay.noKey")}</div>}
                      >
                        <div class="x-relay-page-heading">
                          <Text>{t("customProvider.xRelay.keySaved")}</Text>
                          <Text tone="muted">
                            {t("customProvider.xRelay.scopeCount", { count: account()?.allowedAgents.length ?? 0 })}
                          </Text>
                          <div class="x-relay-actions">
                            <Button variant="outline" disabled={busy()} onClick={() => selectTab("keys")}>
                              {t("customProvider.xRelay.keysTab")}
                            </Button>
                            <Button
                              variant="ghost"
                              disabled={busy()}
                              onClick={() => void run({ action: "disconnect", range: range(), route: route() })}
                            >
                              {t("customProvider.xRelay.disconnect")}
                            </Button>
                          </div>
                        </div>
                      </Show>
                    </article>
                  </Match>
                  <Match when={tab() === "usage"}>
                    {usageCards(data)}
                    <div class="x-relay-metrics">
                      {metric(
                        t("customProvider.xRelay.cachedTokens"),
                        count(data.cached.reportedTotal),
                        t("customProvider.xRelay.unknownCount", { count: data.cached.unknownRequests }),
                      )}
                      {metric(t("customProvider.xRelay.errors"), data.failed)}
                      {metric(
                        t("customProvider.xRelay.latency"),
                        data.avgLatencyMs === null ? t("customProvider.xRelay.unknown") : `${data.avgLatencyMs} ms`,
                      )}
                    </div>
                    {providerBreakdown(data)}
                  </Match>
                  <Match when={tab() === "keys"}>
                    <Text tone="muted">{t("customProvider.xRelay.credentials")}</Text>
                    <article class="x-relay-card x-relay-form">
                      {routeSelect()}
                      <Show
                        when={account()?.keyConfigured}
                        fallback={
                          <Button variant="outline" disabled={busy()} onClick={() => selectTab("accounts")}>
                            {t("customProvider.xRelay.configureKey")}
                          </Button>
                        }
                      >
                        <Heading as="h3" size="sm">
                          {t("customProvider.xRelay.agentScope")}
                        </Heading>
                        <Show
                          when={data.agents.length}
                          fallback={<Text tone="muted">{t("customProvider.xRelay.noAgents")}</Text>}
                        >
                          <div class="x-relay-agent-list">
                            <For each={data.agents}>
                              {(agent) => (
                                <Label>
                                  <Checkbox
                                    checked={scope().includes(agent.id)}
                                    disabled={busy()}
                                    onChange={(e) =>
                                      setScope(
                                        e.currentTarget.checked
                                          ? [...scope(), agent.id]
                                          : scope().filter((id) => id !== agent.id),
                                      )
                                    }
                                  />{" "}
                                  {agent.name}
                                </Label>
                              )}
                            </For>
                          </div>
                        </Show>
                        <Button
                          disabled={
                            busy() ||
                            scope().length > 64 ||
                            (scope().length === account()?.allowedAgents.length &&
                              account()?.allowedAgents.every((agent) => scope().includes(agent.id)))
                          }
                          onClick={() =>
                            void run({ action: "access", range: range(), route: route(), agentIds: scope() })
                          }
                        >
                          {t("customProvider.xRelay.save")}
                        </Button>
                      </Show>
                    </article>
                  </Match>
                  <Match when={tab() === "playground"}>
                    <Text tone="muted">{t("customProvider.xRelay.playground")}</Text>
                    <div class="x-relay-two-column">
                      <article class="x-relay-card x-relay-form">
                        {routeSelect()}
                        <Label>
                          {t("customProvider.xRelay.agent")}
                          <NativeSelect
                            value={agentId()}
                            disabled={busy()}
                            onChange={(event) => setAgentId(event.currentTarget.value)}
                          >
                            <option value="">{t("customProvider.xRelay.selectAgent")}</option>
                            <For each={eligible()}>{(agent) => <option value={agent.id}>{agent.name}</option>}</For>
                          </NativeSelect>
                        </Label>
                        <Show when={!eligible().length}>
                          <Text tone="muted">{t("customProvider.xRelay.configureFirst")}</Text>
                          <Button variant="outline" onClick={() => selectTab("keys")}>
                            {t("customProvider.xRelay.keysTab")}
                          </Button>
                        </Show>
                        <Label>
                          {t("customProvider.xRelay.prompt")}
                          <Textarea
                            rows={6}
                            value={prompt()}
                            maxlength={8192}
                            disabled={busy()}
                            onInput={(e) => setPrompt(e.currentTarget.value)}
                          />
                        </Label>
                        <Button
                          disabled={
                            busy() ||
                            !data.keyringAvailable ||
                            !account()?.keyConfigured ||
                            !eligible().some((agent) => agent.id === agentId()) ||
                            !prompt().trim()
                          }
                          onClick={() =>
                            void run({
                              action: "playground",
                              range: range(),
                              route: route(),
                              agentId: agentId(),
                              text: prompt(),
                            })
                          }
                        >
                          {t("customProvider.xRelay.send")}
                        </Button>
                      </article>
                      <article class="x-relay-card x-relay-result">
                        <Heading as="h3" size="sm">
                          {t("customProvider.xRelay.response")}
                        </Heading>
                        <Show
                          when={reply()}
                          fallback={
                            <Text tone="muted">
                              {busy() ? t("common.loading") : t("customProvider.xRelay.noResponse")}
                            </Text>
                          }
                        >
                          <Text class="x-relay-reply">{reply()}</Text>
                        </Show>
                      </article>
                    </div>
                  </Match>
                  <Match when={tab() === "settings"}>
                    {capacity(data)}
                    <article class="x-relay-card">
                      <Heading as="h3" size="sm">
                        {t("customProvider.xRelay.securityTitle")}
                      </Heading>
                      <Text>
                        {t(
                          data.keyringAvailable
                            ? "customProvider.xRelay.keyringReady"
                            : "customProvider.xRelay.storage",
                        )}
                      </Text>
                      <Text>
                        {t(
                          data.persistence === "ready"
                            ? "customProvider.xRelay.persistenceReady"
                            : "customProvider.xRelay.storage",
                        )}
                      </Text>
                      <Text tone="muted">{t("customProvider.xRelay.description")}</Text>
                      <Text tone="muted">{t("customProvider.xRelay.fixedLimits")}</Text>
                    </article>
                  </Match>
                </Switch>
              </>
            )}
          </Show>
        </main>
      </div>
      <Dialog.Root
        open={adding()}
        onOpenChange={(open) => {
          if (!open && !busy()) closeAccount();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="custom-provider-backdrop">
            <Dialog.Content class="x-relay-card x-relay-form x-relay-dialog">
              <Dialog.Title>
                {t(
                  account()?.keyConfigured
                    ? "customProvider.xRelay.replaceAccount"
                    : "customProvider.xRelay.configureKey",
                )}{" "}
                · {routes[route()].name}
              </Dialog.Title>
              <Dialog.Description>{t("customProvider.xRelay.replacement")}</Dialog.Description>
              <Button
                variant="outline"
                disabled={busy()}
                onClick={() => void run({ action: "authorize", route: route(), range: range() })}
              >
                {t(route() === "openrouter-free" ? "customProvider.xRelay.signIn" : "customProvider.xRelay.openKeys", {
                  provider: routes[route()].name,
                })}
              </Button>
              <Label>
                {t(codeMode() ? "customProvider.xRelay.code" : "customProvider.xRelay.apiKey")}
                <Input
                  type="password"
                  autocomplete="off"
                  value={key()}
                  disabled={busy()}
                  onInput={(e) => setKey(e.currentTarget.value)}
                />
              </Label>
              <Show when={codeMode()}>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy()}
                  onClick={() => {
                    setCodeMode(false);
                    setKey("");
                  }}
                >
                  {t("customProvider.xRelay.useKey")}
                </Button>
              </Show>
              <Show when={error()}>
                <Text role="alert">{error()}</Text>
              </Show>
              <div class="x-relay-actions">
                <Button variant="ghost" disabled={busy()} onClick={closeAccount}>
                  {t("common.cancel")}
                </Button>
                <Button
                  disabled={busy() || !key().trim()}
                  onClick={() => {
                    if (codeMode())
                      void run({ action: "exchange", route: "openrouter-free", range: range(), code: key() });
                    else void run({ action: "connect", route: route(), range: range(), key: key() });
                  }}
                >
                  {t("customProvider.xRelay.connect")}
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
