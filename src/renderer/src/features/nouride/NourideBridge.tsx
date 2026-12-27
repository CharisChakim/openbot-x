import type {
  NourideAgent,
  NourideBridgeRequest,
  NouridePair,
  NourideSession,
  NourideTask,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { Badge, Button, Field, Heading, NativeSelect, Text, Textarea } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, createStore, For, Show } from "solid-js";
import { sameData } from "../agents/agent-runtime-snapshot";
import type { RunNouride } from "./NouridePage";

const TASK_STATUS = {
  pending: "server.nouride.taskPending",
  running: "server.nouride.taskRunning",
  done: "server.nouride.taskDone",
  failed: "server.nouride.taskFailed",
  rejected: "server.nouride.taskRejected",
  returned: "server.nouride.taskReturned",
} as const satisfies Record<NourideTask["status"], AppTextKey>;

const DIRECTION = {
  toX: "server.nouride.toX",
  toNouride: "server.nouride.toNouride",
} as const;

interface BridgeState {
  pair: NouridePair | undefined;
  localAgents: NourideAgent[];
  tasks: NourideTask[];
  localAgentId: string;
  text: string;
  pending: boolean;
  loading: boolean;
  pollError: string;
  actionError: string;
}

export function NourideBridge(props: {
  open: boolean;
  run: RunNouride;
  serverId: string;
  agent: NourideAgent | undefined;
  agents: NourideAgent[];
  sessions: NourideSession[];
  sessionId: string;
  chatWritable: boolean;
  onApprovalsChange: (count: number) => void;
}) {
  const { t } = useText();
  const [state, setState] = createStore<BridgeState>({
    pair: undefined,
    localAgents: [],
    tasks: [],
    localAgentId: "",
    text: "",
    pending: false,
    loading: true,
    pollError: "",
    actionError: "",
  });
  const [refresh, setRefresh] = createSignal(0);
  const selectedReady = () => Boolean(props.agent && props.sessionId && props.chatWritable);
  const canLink = () => Boolean(selectedReady() && state.localAgentId && !state.pending && !state.pollError);
  const pairName = () =>
    state.localAgents.find((agent) => agent.id === state.pair?.localAgentId)?.name ?? state.pair?.localAgentId ?? "";
  const contextLabel = () => {
    const agentId = state.pair?.agentId ?? props.agent?.id;
    const sessionId = state.pair?.sessionId ?? props.sessionId;
    return t("server.nouride.linkSelection", {
      agent: props.agents.find(({ id }) => id === agentId)?.name ?? agentId ?? "",
      chat: props.sessions.find(({ id }) => id === sessionId)?.title ?? sessionId,
    });
  };

  createEffect(refresh, () => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read(): Promise<void> {
      if (!state.pending) {
        const result = await props.run({ action: "bridge", serverId: props.serverId });
        if (!active) return;
        if (!state.pending) {
          setState((next) => {
            next.loading = false;
            next.pollError = result.error ?? "";
            if (result.error) return;
            if (!sameData(next.pair, result.pair)) next.pair = result.pair;
            if (result.tasks && !sameData(next.tasks, result.tasks)) next.tasks = result.tasks;
            if (result.localAgents && !sameData(next.localAgents, result.localAgents))
              next.localAgents = result.localAgents;
          });
          if (result.tasks) props.onApprovalsChange(result.tasks.filter((task) => task.status === "pending").length);
        }
      }
      timer = setTimeout(() => void read(), 2_000);
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  async function act(input: NourideBridgeRequest): Promise<void> {
    if (state.pending) return;
    setState((next) => {
      next.pending = true;
      next.actionError = "";
    });
    const result = await props.run(input);
    setState((next) => {
      next.pending = false;
      next.actionError = result.error ?? "";
      if (result.error) return;
      if (input.action === "delegate") next.text = "";
    });
    setRefresh((revision) => revision + 1);
  }

  function pair(): void {
    const agentId = props.agent?.id;
    if (!agentId || !canLink()) return;
    void act({
      action: "pair",
      serverId: props.serverId,
      agentId,
      sessionId: props.sessionId,
      localAgentId: state.localAgentId,
    });
  }

  function delegate(direction: NourideTask["direction"]): void {
    const text = state.text.trim();
    if (text) void act({ action: "delegate", serverId: props.serverId, direction, text });
  }

  const canDelegate = () => Boolean(state.text.trim() && !state.pending);

  return (
    <Show when={props.open}>
      <section class="nouride-bridge" aria-label={t("server.nouride.bridge")}>
        <Heading size="sm" as="h2">
          {t("server.nouride.bridge")}
        </Heading>
        <Show when={state.actionError || state.pollError}>
          <Text class="nouride-error" role="alert">
            {state.actionError || state.pollError}
          </Text>
        </Show>
        <Show
          when={!state.loading}
          fallback={
            <Text tone="muted" role="status">
              {t("common.loading")}
            </Text>
          }
        >
          <Show
            when={state.pair}
            fallback={
              <div class="nouride-bridge-controls">
                <Text tone="muted">{t("server.nouride.linkHelp")}</Text>
                <Show when={selectedReady()} fallback={<Text tone="muted">{t("server.nouride.linkRequired")}</Text>}>
                  <Text>{contextLabel()}</Text>
                </Show>
                <Field label={t("server.nouride.localAgent")}>
                  <NativeSelect
                    value={state.localAgentId}
                    onChange={(event) =>
                      setState((next) => {
                        next.localAgentId = event.currentTarget.value;
                      })
                    }
                  >
                    <option selected={!state.localAgentId} value="">
                      {t("server.nouride.selectAgent")}
                    </option>
                    <For each={state.localAgents}>
                      {(agent) => (
                        <option selected={state.localAgentId === agent.id} value={agent.id}>
                          {agent.name}
                        </option>
                      )}
                    </For>
                  </NativeSelect>
                </Field>
                <div class="nouride-actions">
                  <Button size="sm" disabled={!canLink()} onClick={pair}>
                    {t("server.nouride.link")}
                  </Button>
                </div>
              </div>
            }
          >
            <div class="nouride-bridge-controls">
              <Text>{t("server.nouride.pairedWith", { agent: pairName() })}</Text>
              <Text>{contextLabel()}</Text>
              <Text tone="muted">{t("server.nouride.pairHelp")}</Text>
              <Text tone="muted">{t("server.nouride.pairLifetime")}</Text>
              <div class="nouride-actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={state.pending}
                  onClick={() => void act({ action: "unpair", serverId: props.serverId })}
                >
                  {t("server.nouride.unlink")}
                </Button>
              </div>
              <Field label={t("server.nouride.task")}>
                <Textarea
                  rows={2}
                  maxlength={32_000}
                  value={state.text}
                  disabled={state.pending}
                  onValueChange={(text) =>
                    setState((next) => {
                      next.text = text;
                    })
                  }
                />
              </Field>
              <div class="nouride-actions">
                <Button size="sm" disabled={!canDelegate()} onClick={() => delegate("toNouride")}>
                  {t("server.nouride.toNouride")}
                </Button>
                <Button size="sm" disabled={!canDelegate()} onClick={() => delegate("toX")}>
                  {t("server.nouride.toX")}
                </Button>
              </div>
            </div>
          </Show>
          <For each={state.tasks}>
            {(task) => (
              <article class="nouride-task">
                <div class="nouride-actions">
                  <Text variant="label-sm">{t(DIRECTION[task.direction])}</Text>
                  <Badge>{t(TASK_STATUS[task.status])}</Badge>
                </div>
                <Text class="nouride-message-text">{task.text}</Text>
                <Show when={task.result}>
                  <Text class="nouride-message-text" tone="muted">
                    {task.result}
                  </Text>
                </Show>
                <Show when={task.status === "pending"}>
                  <div class="nouride-actions">
                    <Button
                      size="sm"
                      disabled={state.pending}
                      onClick={() => void act({ action: "approve", serverId: props.serverId, taskId: task.id })}
                    >
                      {t("server.nouride.approve")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={state.pending}
                      onClick={() => void act({ action: "reject", serverId: props.serverId, taskId: task.id })}
                    >
                      {t("server.nouride.reject")}
                    </Button>
                  </div>
                </Show>
                <Show when={task.canReturn && task.status === "done"}>
                  <Button
                    size="sm"
                    disabled={state.pending}
                    onClick={() => void act({ action: "returnResult", serverId: props.serverId, taskId: task.id })}
                  >
                    {t("server.nouride.returnResult")}
                  </Button>
                </Show>
              </article>
            )}
          </For>
        </Show>
      </section>
    </Show>
  );
}
