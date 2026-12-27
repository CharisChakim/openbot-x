import type { NourideRequest, NourideResult, NourideServer } from "@openbot/contracts/ipc";
import { ArrowLeft, Button, ConfirmDialog, Field, Heading, Input, NativeSelect, Plus, Text } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createStore, For, onSettled, Show } from "solid-js";
import { NourideChat } from "./NourideChat";
import { nouridePort } from "./nouride-port";

export type RunNouride = (input: NourideRequest) => Promise<NourideResult>;

interface NouridePageState {
  servers: NourideServer[];
  serverId: string;
  name: string;
  url: string;
  token: string;
  loading: boolean;
  pending: boolean;
  disconnecting: boolean;
  error: string;
}

export function NouridePage(props: {
  connecting: boolean;
  onConnectChange: (connecting: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useText();
  const [state, setState] = createStore<NouridePageState>({
    servers: [],
    serverId: "",
    name: "",
    url: "",
    token: "",
    loading: true,
    pending: false,
    disconnecting: false,
    error: "",
  });
  const selected = () => state.servers.find((server) => server.id === state.serverId);
  const connectShown = () => !state.loading && (props.connecting || state.servers.length === 0);
  const canConnect = () => Boolean(state.url.trim() && state.token.trim()) && !state.pending;

  const run: RunNouride = async (input) => {
    try {
      return await nouridePort().run(input);
    } catch {
      return { error: t("error.nouride.failed") };
    }
  };

  async function loadServers(): Promise<void> {
    setState((next) => {
      next.loading = true;
      next.error = "";
    });
    const result = await run({ action: "list" });
    setState((next) => {
      next.loading = false;
      next.error = result.error ?? "";
      if (result.servers) {
        next.servers = result.servers;
        next.serverId = result.servers[0]?.id ?? "";
      }
    });
  }

  onSettled(() => {
    void loadServers();
  });

  async function connect(): Promise<void> {
    if (!canConnect()) return;
    setState((next) => {
      next.pending = true;
      next.error = "";
    });
    const result = await run({
      action: "connect",
      name: state.name.trim(),
      url: state.url.trim(),
      token: state.token.trim(),
    });
    setState((next) => {
      next.pending = false;
      next.error = result.error ?? "";
      if (result.servers && result.serverId) {
        next.servers = result.servers;
        next.serverId = result.serverId;
        next.name = "";
        next.url = "";
        next.token = "";
      }
    });
    if (result.serverId) props.onConnectChange(false);
  }

  function cancelConnect(): void {
    setState((next) => {
      next.name = "";
      next.url = "";
      next.token = "";
      next.error = "";
    });
    props.onConnectChange(false);
  }

  async function disconnect(): Promise<void> {
    setState((next) => {
      next.pending = true;
      next.error = "";
    });
    const result = await run({ action: "disconnect", serverId: state.serverId });
    setState((next) => {
      next.pending = false;
      next.error = result.error ?? "";
      if (result.servers) {
        next.servers = result.servers;
        next.serverId = result.servers[0]?.id ?? "";
        next.disconnecting = false;
      }
    });
  }

  return (
    <section class="nouride-page">
      <header class="nouride-header">
        <Button size="icon-sm" variant="ghost" aria-label={t("common.back")} onClick={props.onClose}>
          <ArrowLeft aria-hidden="true" />
        </Button>
        <Heading size="sm" as="h1">
          {t("server.nouride.title")}
        </Heading>
      </header>
      <Show
        when={!state.loading}
        fallback={
          <Text class="nouride-notice" role="status">
            {t("common.loading")}
          </Text>
        }
      >
        <Show
          when={connectShown()}
          fallback={
            <div class="nouride-workspace">
              <div class="nouride-bar">
                <Field label={t("server.nouride.server")}>
                  <NativeSelect
                    value={state.serverId}
                    onChange={(event) =>
                      setState((next) => {
                        next.serverId = event.currentTarget.value;
                        next.error = "";
                      })
                    }
                  >
                    <For each={state.servers}>
                      {(server) => (
                        <option selected={state.serverId === server.id} value={server.id}>
                          {server.name}
                        </option>
                      )}
                    </For>
                  </NativeSelect>
                </Field>
                <Button variant="outline" size="sm" onClick={() => props.onConnectChange(true)}>
                  <Plus aria-hidden="true" />
                  {t("server.nouride.addServer")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setState((next) => {
                      next.disconnecting = true;
                    })
                  }
                >
                  {t("server.nouride.disconnect")}
                </Button>
              </div>
              <Show when={state.serverId} keyed>
                {(serverId) => <NourideChat serverId={serverId} run={run} />}
              </Show>
            </div>
          }
        >
          <form
            class="nouride-connect"
            onSubmit={(event) => {
              event.preventDefault();
              void connect();
            }}
          >
            <Heading size="sm" as="h2">
              {t("server.nouride.connectTitle")}
            </Heading>
            <Text tone="muted">{t("server.nouride.connectHint")}</Text>
            <Field label={t("server.nouride.name")}>
              <Input
                value={state.name}
                disabled={state.pending}
                maxlength={120}
                onValueChange={(name) =>
                  setState((next) => {
                    next.name = name;
                  })
                }
              />
            </Field>
            <Field label={t("server.nouride.url")} required>
              <Input
                type="url"
                autocomplete="off"
                value={state.url}
                disabled={state.pending}
                onValueChange={(url) =>
                  setState((next) => {
                    next.url = url;
                  })
                }
              />
            </Field>
            <Field label={t("server.nouride.token")} required>
              <Input
                type="password"
                autocomplete="off"
                value={state.token}
                disabled={state.pending}
                onValueChange={(token) =>
                  setState((next) => {
                    next.token = token;
                  })
                }
              />
            </Field>
            <div class="nouride-actions">
              <Show when={state.servers.length > 0}>
                <Button variant="ghost" disabled={state.pending} onClick={cancelConnect}>
                  {t("common.cancel")}
                </Button>
              </Show>
              <Button
                type="submit"
                disabled={!canConnect()}
                loading={state.pending}
                loadingLabel={t("common.connecting")}
              >
                {t("server.join.connect")}
              </Button>
            </div>
          </form>
        </Show>
        <Show when={state.error && !state.disconnecting}>
          <div class="nouride-notice nouride-error" role="alert">
            {state.error}
            <Show when={!state.servers.length}>
              <Button variant="ghost" size="sm" onClick={() => void loadServers()}>
                {t("common.refresh")}
              </Button>
            </Show>
          </div>
        </Show>
      </Show>
      <ConfirmDialog
        open={state.disconnecting}
        title={t("server.nouride.disconnectTitle", { name: selected()?.name ?? "" })}
        description={t("server.nouride.disconnectDescription")}
        confirmLabel={t("server.nouride.disconnect")}
        initialFocus="cancel"
        onCancel={() =>
          setState((next) => {
            next.disconnecting = false;
            next.error = "";
          })
        }
        onConfirm={disconnect}
        error={state.error}
      />
    </section>
  );
}
