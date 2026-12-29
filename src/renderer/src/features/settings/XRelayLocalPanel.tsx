import type { XRelayDashboard, XRelayRange, XRelayRequest, XRelayRoute } from "@openbot/contracts/ipc";
import { Button, Checkbox, Input, Label, NativeSelect, Text, Textarea } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, Show } from "solid-js";

export function XRelayLocalPanel() {
  const i18n = useText();
  const [open, setOpen] = createSignal(false);
  const [view, setView] = createSignal<XRelayDashboard | null>(null);
  const [range, setRange] = createSignal<XRelayRange>("24h");
  const [route, setRoute] = createSignal<XRelayRoute>("openai-responses");
  const [scope, setScope] = createSignal<string[]>([]);
  const [key, setKey] = createSignal("");
  const [prompt, setPrompt] = createSignal("");
  const [reply, setReply] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const run = async (input: XRelayRequest) => {
    if (busy()) return;
    setBusy(true);
    setError("");
    setReply("");
    try {
      const result = await window.openbot.xRelay.run(input);
      if ("error" in result) setError(result.error);
      else {
        setView(result.dashboard);
        setReply(result.reply ?? "");
      }
    } catch {
      setError(i18n.t("customProvider.xRelay.failed"));
    } finally {
      setBusy(false);
      setKey("");
    }
  };
  const refresh = () => void run({ action: "status", range: range() });
  const count = (value: number | null) => (value === null ? i18n.t("customProvider.xRelay.unknown") : String(value));
  return (
    <section class="settings-provider-section" aria-label={i18n.t("customProvider.xRelay.title")}>
      <Button
        onClick={() => {
          setOpen(!open());
          if (open()) refresh();
          else {
            setKey("");
            setPrompt("");
            setReply("");
          }
        }}
      >
        {i18n.t("customProvider.xRelay.title")}
      </Button>
      <Show when={open()}>
        <Text>{i18n.t("customProvider.xRelay.description")}</Text>
        <Show when={error()}>
          <Text role="alert">{error()}</Text>
        </Show>
        <Button disabled={busy()} onClick={refresh}>
          {i18n.t("customProvider.xRelay.refresh")}
        </Button>
        <Show when={view()} keyed>
          {(data) => (
            <>
              <For each={data.accounts}>
                {(account) => (
                  <Label>
                    <Input
                      type="radio"
                      name="x-relay-route"
                      checked={route() === account.route}
                      onChange={() => {
                        setRoute(account.route);
                        setKey("");
                        setScope([]);
                        setReply("");
                      }}
                    />{" "}
                    {i18n.t("customProvider.xRelay.accountLabel", {
                      route: account.route,
                      model: account.model,
                      status: i18n.t(
                        account.keyConfigured ? "customProvider.xRelay.keySaved" : "customProvider.xRelay.noKey",
                      ),
                    })}
                  </Label>
                )}
              </For>
              <Text>{i18n.t("customProvider.xRelay.usage")}</Text>
              <Label>
                {i18n.t("customProvider.xRelay.range")}{" "}
                <NativeSelect
                  value={range()}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    if (next === "24h" || next === "7d" || next === "30d") {
                      setRange(next);
                      refresh();
                    }
                  }}
                  disabled={busy()}
                >
                  <option value="24h">{i18n.t("customProvider.xRelay.range24h")}</option>
                  <option value="7d">{i18n.t("customProvider.xRelay.range7d")}</option>
                  <option value="30d">{i18n.t("customProvider.xRelay.range30d")}</option>
                </NativeSelect>
              </Label>
              <Text>
                {i18n.t("customProvider.xRelay.metrics", {
                  requests: data.requests,
                  attempted: data.attempted,
                  failed: data.failed,
                  input: count(data.input.reportedTotal),
                  output: count(data.output.reportedTotal),
                  cached: count(data.cached.reportedTotal),
                })}
              </Text>
              <Text>{i18n.t("customProvider.xRelay.capacity", { active: data.active, max: data.maxConcurrent })}</Text>
              <Show when={!data.keyringAvailable || data.persistence === "write-failed"}>
                <Text role="alert">{i18n.t("customProvider.xRelay.storage")}</Text>
              </Show>
              <Text>{i18n.t("customProvider.xRelay.credentials")}</Text>
              <For each={data.agents}>
                {(agent) => (
                  <Label>
                    <Checkbox
                      checked={scope().includes(agent.id)}
                      onChange={(e) =>
                        setScope(
                          e.currentTarget.checked ? [...scope(), agent.id] : scope().filter((id) => id !== agent.id),
                        )
                      }
                    />{" "}
                    {agent.name}
                  </Label>
                )}
              </For>
              <Label>
                {i18n.t("customProvider.xRelay.apiKey")}
                <Input
                  type="password"
                  autocomplete="off"
                  value={key()}
                  onInput={(e) => setKey(e.currentTarget.value)}
                />
              </Label>
              <Button
                disabled={busy() || !data.keyringAvailable || !scope().length || !key()}
                onClick={() =>
                  void run({ action: "configure", range: range(), route: route(), key: key(), agentIds: scope() })
                }
              >
                {i18n.t("customProvider.xRelay.save")}
              </Button>
              <Button
                disabled={busy() || !data.accounts.find((a) => a.route === route())?.keyConfigured}
                onClick={() => void run({ action: "disconnect", range: range(), route: route() })}
              >
                {i18n.t("customProvider.xRelay.disconnect")}
              </Button>
              <Text>{i18n.t("customProvider.xRelay.playground")}</Text>
              <Label>
                {i18n.t("customProvider.xRelay.prompt")}
                <Textarea value={prompt()} maxlength={8192} onInput={(e) => setPrompt(e.currentTarget.value)} />
              </Label>
              <Button
                disabled={
                  busy() ||
                  !data.keyringAvailable ||
                  scope().length !== 1 ||
                  !prompt().trim() ||
                  !data.accounts.find((a) => a.route === route())?.keyConfigured
                }
                onClick={() => {
                  const [agentId] = scope();
                  if (scope().length !== 1 || !agentId) return;
                  void run({ action: "playground", range: range(), route: route(), agentId, text: prompt() });
                }}
              >
                {i18n.t("customProvider.xRelay.send")}
              </Button>
              <Show when={reply()}>
                <Text>{reply()}</Text>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}
