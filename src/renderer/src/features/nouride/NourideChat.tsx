import type { NourideAgent, NourideFile, NourideMessage, NourideSession } from "@openbot/contracts/ipc";
import {
  Badge,
  Bubble,
  BubbleContent,
  Button,
  Download,
  Field,
  Input,
  NativeSelect,
  Paperclip,
  Plus,
  Text,
  Textarea,
  X,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, createStore, For, onSettled, Show } from "solid-js";
import { sameData } from "../agents/agent-runtime-snapshot";
import { NourideBridge } from "./NourideBridge";
import type { RunNouride } from "./NouridePage";

const HISTORY_POLL_MS = 1_200;
const MAX_FILES = 4;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_LENGTH = 32_000;

type Draft = { text: string; files: File[] };
interface ChatState {
  agents: NourideAgent[];
  agentId: string;
  sessions: NourideSession[];
  sessionId: string | null;
  noAgents: boolean;
  loading: boolean;
  sending: boolean;
  error: string;
}

type History = {
  sessionId: string;
  loaded: boolean;
  writable: boolean;
  messages: NourideMessage[];
  busy: boolean;
  live: string;
  error: string;
};

const EMPTY_DRAFT: Draft = { text: "", files: [] };
const EMPTY_HISTORY: History = {
  sessionId: "",
  loaded: false,
  writable: true,
  messages: [],
  busy: false,
  live: "",
  error: "",
};

export function NourideChat(props: { serverId: string; run: RunNouride }) {
  const { t } = useText();
  const [chat, setChat] = createStore<ChatState>({
    agents: [],
    agentId: "",
    sessions: [],
    sessionId: null,
    noAgents: false,
    loading: true,
    sending: false,
    error: "",
  });
  const [history, setHistory] = createSignal(EMPTY_HISTORY);
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({});
  const [historyRevision, refreshHistory] = createSignal(0);
  const [agentRevision, refreshAgents] = createSignal(0);
  const [sessionRevision, refreshSessions] = createSignal(0);
  const [bridgeOpen, setBridgeOpen] = createSignal(false);
  const [approvals, setApprovals] = createSignal(0);
  let upload: HTMLInputElement | undefined;
  let transcript: HTMLElement | undefined;
  let followLatest = true;
  const agent = () => chat.agents.find(({ id }) => id === chat.agentId);
  const draftKey = () => JSON.stringify([chat.agentId, chat.sessionId]);
  const draft = () => drafts()[draftKey()] ?? EMPTY_DRAFT;
  const canWrite = () =>
    chat.sessionId === "" || (history().loaded && history().sessionId === chat.sessionId && history().writable);
  const canSend = () =>
    Boolean(canWrite() && !chat.sending && !history().busy && (draft().text.trim() || draft().files.length));

  function writeDraft(value: Draft): void {
    const key = draftKey();
    setDrafts((all) => ({ ...all, [key]: value }));
  }

  function selectSession(sessionId: string): void {
    if (chat.sessionId === sessionId) return;
    followLatest = true;
    setHistory(EMPTY_HISTORY);
    setChat((next) => {
      next.sessionId = sessionId;
      next.error = "";
    });
  }

  function selectAgent(agentId: string): void {
    if (chat.agentId === agentId) return;
    setHistory(EMPTY_HISTORY);
    setChat((next) => {
      next.agentId = agentId;
      next.sessions = [];
      next.sessionId = null;
      next.error = "";
    });
  }

  createEffect(agentRevision, () => {
    let active = true;
    setChat((next) => {
      next.loading = true;
      next.error = "";
    });
    void props.run({ action: "agents", serverId: props.serverId }).then((result) => {
      if (!active) return;
      const agents = result.agents ?? [];
      setChat((next) => {
        next.loading = false;
        next.agents = agents;
        next.noAgents = !result.error && agents.length === 0;
        next.error = result.error ?? "";
      });
      selectAgent(agents[0]?.id ?? "");
    });
    return () => {
      active = false;
    };
  });

  createEffect(
    () => [chat.agentId, sessionRevision()] as const,
    ([agentId]) => {
      if (!agentId) return;
      let active = true;
      void props.run({ action: "sessions", serverId: props.serverId, agentId }).then((result) => {
        if (!active || chat.agentId !== agentId) return;
        if (result.error) {
          setChat((next) => {
            next.error = result.error ?? "";
          });
          return;
        }
        const sessions = result.sessions ?? [];
        setChat((next) => {
          next.sessions = sessions;
        });
        if (chat.sessionId === null) selectSession(sessions[0]?.id ?? "");
      });
      return () => {
        active = false;
      };
    },
  );

  createEffect(
    () => [chat.agentId, chat.sessionId, historyRevision()] as const,
    ([agentId, sessionId]) => {
      if (!agentId || !sessionId) return;
      const request = { action: "history", serverId: props.serverId, agentId, sessionId } as const;
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      async function read(): Promise<void> {
        const result = await props.run(request);
        if (!active) return;
        setHistory((last) => {
          const next = result.error
            ? { ...last, error: result.error }
            : {
                sessionId: request.sessionId,
                loaded: true,
                writable: result.writable !== false,
                messages: result.messages ?? [],
                busy: result.busy === true,
                live: result.live ?? "",
                error: "",
              };
          return sameData(last, next) ? last : next;
        });
        timer = setTimeout(() => void read(), HISTORY_POLL_MS);
      }
      void read();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    },
  );

  createEffect(history, () => {
    const frame = requestAnimationFrame(() => {
      if (transcript && followLatest) transcript.scrollTop = transcript.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  });

  onSettled(() => {
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  });

  function attach(input: HTMLInputElement): void {
    const files = [...draft().files, ...Array.from(input.files ?? [])];
    input.value = "";
    if (files.length > MAX_FILES || files.some((file) => file.size > MAX_FILE_BYTES)) {
      setChat((next) => {
        next.error = t("error.nouride.attachment");
      });
      return;
    }
    setChat((next) => {
      next.error = "";
    });
    writeDraft({ ...draft(), files });
  }

  async function send(): Promise<void> {
    if (!canSend()) return;
    const { agentId, sessionId } = chat;
    const key = draftKey();
    const { text, files } = draft();
    setChat((next) => {
      next.sending = true;
      next.error = "";
    });
    const attachments = await Promise.all(
      files.map(async (file) => ({
        name: file.name,
        data: new Uint8Array(await file.arrayBuffer()),
      })),
    ).catch(() => null);
    const result = attachments
      ? await props.run({
          action: "send",
          serverId: props.serverId,
          agentId,
          ...(sessionId ? { sessionId } : {}),
          text: text.trim(),
          attachments,
        })
      : { error: t("error.nouride.attachment") };
    setChat((next) => {
      next.sending = false;
      next.error = result.error ?? "";
    });
    if (!result.sessionId) return;
    setDrafts((all) => {
      const remaining = { ...all };
      delete remaining[key];
      return remaining;
    });
    if (result.sessionId !== sessionId) {
      const id = result.sessionId;
      setChat((next) => {
        next.sessions = [{ id, title: t("composer.newChat.action") }, ...next.sessions];
      });
      selectSession(id);
    }
    followLatest = true;
    refreshHistory((revision) => revision + 1);
    refreshSessions((revision) => revision + 1);
  }

  async function download(file: NourideFile): Promise<void> {
    const result = await props.run({
      action: "download",
      serverId: props.serverId,
      agentId: chat.agentId,
      sessionId: file.sessionId,
      turnId: file.turnId,
      index: file.index,
      name: file.name,
    });
    if (result.error)
      setChat((next) => {
        next.error = result.error ?? "";
      });
  }

  const messageName = (role: NourideMessage["role"]) =>
    role === "user" ? t("server.nouride.you") : (agent()?.name ?? "");
  const composerLabel = () => t("composer.placeholder.message", { name: agent()?.name ?? t("server.nouride.agent") });
  const loadError = () => chat.sessionId === null && !chat.noAgents && chat.error;

  return (
    <div class="nouride-chat">
      <div class="nouride-bar">
        <Field label={t("server.nouride.agent")}>
          <NativeSelect
            value={chat.agentId}
            disabled={chat.loading || chat.sending || chat.noAgents}
            onChange={(event) => selectAgent(event.currentTarget.value)}
          >
            <Show when={!chat.agentId}>
              <option value="">{t("server.nouride.selectAgent")}</option>
            </Show>
            <For each={chat.agents}>
              {(item) => (
                <option selected={chat.agentId === item.id} value={item.id}>
                  {item.name}
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Field label={t("server.nouride.chat")}>
          <NativeSelect
            value={chat.sessionId ?? ""}
            disabled={!chat.agentId || chat.sending}
            onChange={(event) => selectSession(event.currentTarget.value)}
          >
            <option selected={!chat.sessionId} value="">
              {t("composer.newChat.action")}
            </option>
            <For each={chat.sessions}>
              {(session) => (
                <option selected={chat.sessionId === session.id} value={session.id}>
                  {session.title}
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Button
          variant="outline"
          size="sm"
          disabled={!chat.agentId || chat.sessionId === "" || chat.sending}
          onClick={() => selectSession("")}
        >
          <Plus aria-hidden="true" />
          {t("composer.newChat.action")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setBridgeOpen(!bridgeOpen())}>
          {bridgeOpen() ? t("server.nouride.closeBridge") : t("server.nouride.openBridge")}
          <Show when={approvals() > 0}>
            <Badge>{approvals()}</Badge>
          </Show>
        </Button>
      </div>
      <NourideBridge
        open={bridgeOpen()}
        run={props.run}
        serverId={props.serverId}
        agent={agent()}
        sessions={chat.sessions}
        agents={chat.agents}
        sessionId={chat.sessionId ?? ""}
        chatWritable={canWrite()}
        onApprovalsChange={setApprovals}
      />
      <Show when={!bridgeOpen()}>
        <section
          class="nouride-history"
          aria-label={t("server.nouride.history")}
          ref={transcript}
          onScroll={(event) => {
            const box = event.currentTarget;
            followLatest = box.scrollHeight - box.clientHeight - box.scrollTop < 48;
          }}
        >
          <Show when={chat.loading || (chat.agentId && chat.sessionId === null && !loadError())}>
            <Text tone="muted" role="status">
              {t("common.loading")}
            </Text>
          </Show>
          <Show when={chat.noAgents}>
            <Text tone="muted">{t("server.nouride.noAgents")}</Text>
            <Button variant="ghost" size="sm" onClick={() => refreshAgents((revision) => revision + 1)}>
              {t("common.refresh")}
            </Button>
          </Show>
          <Show when={chat.sessionId === ""}>
            <Text tone="muted">{t("server.nouride.emptyChat")}</Text>
          </Show>
          <For each={history().messages}>
            {(message) => (
              <Bubble class="nouride-message" align={message.role === "user" ? "end" : "start"} variant="secondary">
                <Text variant="label-sm">{messageName(message.role)}</Text>
                <BubbleContent class="nouride-message-text">{message.text}</BubbleContent>
                <For each={message.files}>
                  {(file) => (
                    <Show
                      when={file.available}
                      fallback={
                        <Text variant="body-sm" tone="muted">
                          {t("server.nouride.unavailableFile", { name: file.name })}
                        </Text>
                      }
                    >
                      <Button class="nouride-file" variant="ghost" size="sm" onClick={() => void download(file)}>
                        <Download aria-hidden="true" />
                        <span>{file.name}</span>
                      </Button>
                    </Show>
                  )}
                </For>
              </Bubble>
            )}
          </For>
          <Show when={history().live}>
            <Bubble class="nouride-message" variant="secondary">
              <Text variant="label-sm">{agent()?.name}</Text>
              <BubbleContent class="nouride-message-text">{history().live}</BubbleContent>
            </Bubble>
          </Show>
          <Show when={history().busy}>
            <Text tone="muted" role="status">
              {t("server.nouride.replying")}
            </Text>
          </Show>
        </section>
        <Show when={chat.error || history().error}>
          <div class="nouride-notice nouride-error" role="alert">
            {chat.error || history().error}
            <Show when={loadError()}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (chat.agentId) refreshSessions((revision) => revision + 1);
                  else refreshAgents((revision) => revision + 1);
                }}
              >
                {t("common.retry")}
              </Button>
            </Show>
          </div>
        </Show>
        <Show when={history().loaded && !history().writable}>
          <Text class="nouride-notice" tone="muted">
            {t("server.nouride.readOnly")}
          </Text>
        </Show>
        <Show when={canWrite()}>
          <form
            class="nouride-composer"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <Textarea
              rows={2}
              aria-label={composerLabel()}
              placeholder={composerLabel()}
              maxlength={MAX_TEXT_LENGTH}
              value={draft().text}
              disabled={chat.sending}
              onValueChange={(text) => writeDraft({ ...draft(), text })}
            />
            <div class="nouride-actions">
              <Input type="file" multiple hidden ref={upload} onChange={(event) => attach(event.currentTarget)} />
              <Button variant="ghost" size="sm" disabled={chat.sending} onClick={() => upload?.click()}>
                <Paperclip aria-hidden="true" />
                {t("composer.add.files")}
              </Button>
              <Button type="submit" size="sm" loading={chat.sending} disabled={!canSend()}>
                {t("composer.send.message")}
              </Button>
            </div>
            <Show when={draft().files.length > 0}>
              <div class="nouride-actions">
                <For each={draft().files}>
                  {(file, index) => (
                    <Button
                      class="nouride-file"
                      variant="outline"
                      size="sm"
                      aria-label={t("composer.attachment.remove", { name: file.name })}
                      disabled={chat.sending}
                      onClick={() =>
                        writeDraft({ ...draft(), files: draft().files.filter((_, position) => position !== index()) })
                      }
                    >
                      <span>{file.name}</span>
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </For>
              </div>
            </Show>
          </form>
        </Show>
      </Show>
    </div>
  );
}
