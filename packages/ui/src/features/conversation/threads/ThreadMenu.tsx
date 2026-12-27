import {
  Archive,
  Button,
  buttonVariants,
  ContextMenu,
  History,
  Input,
  MessageCircle,
  MessageCirclePlus,
  Popover,
  Search,
} from "@openbot/ui";
import { createScrollFades } from "@openbot/ui/components/createScrollFades";
import { sidebarMessageTime } from "@openbot/ui/features/sidebar/sidebar-filtering";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { matchByName, nameRank } from "../../../components/name-match";
import { ThreadArchiveMenu } from "./ThreadArchiveMenu";
import {
  ThreadStatusBadge,
  ThreadStatusMark,
  ThreadStatusText,
  ThreadTabIcon,
  threadAttention,
  threadShowsUnread,
  threadStatusLabel,
} from "./ThreadStatusMark";
import { ThreadTabMenuItems } from "./ThreadTabMenuItems";
import { ThreadTitle } from "./ThreadTitle";
import {
  MAIN_THREAD_ID,
  type ThreadHeaderProps,
  type ThreadItem,
  type ThreadRowMode,
  type ThreadStem,
} from "./thread-types";

type OpenThreadActions = (id: string, clientX: number, clientY: number) => void;

export function ThreadStemMark(props: { stem: ThreadStem }) {
  return (
    <span class="agent-threads-menu-stem" aria-hidden="true">
      <For each={props.stem.through}>
        {(line) => <span class={["agent-threads-stem-rail", line && "agent-threads-stem-line"]} />}
      </For>
      <span class={["agent-threads-stem-elbow", props.stem.last && "agent-threads-stem-last"]} />
    </span>
  );
}

function HistoryRows(props: {
  items: readonly ThreadItem[];
  activeId: string;
  showBranches: boolean;
  preview?: ReadonlySet<string> | null;
  onActions?: OpenThreadActions;
  onOpen: (id: string) => void;
}) {
  const { format } = useText();
  return (
    <For each={props.items}>
      {(thread) => (
        <Button
          variant="ghost"
          size="sm"
          class="agent-threads-menu-item"
          aria-current={thread.id === props.activeId ? "true" : undefined}
          data-stays={props.preview && !props.preview.has(thread.id) ? "" : undefined}
          data-thread-row={props.onActions ? "" : undefined}
          onContextMenu={(event: MouseEvent) => {
            if (!props.onActions) return;
            event.preventDefault();
            props.onActions(thread.id, event.clientX, event.clientY);
          }}
          onKeyDown={(event: KeyboardEvent & { currentTarget: HTMLElement }) => {
            if (!props.onActions || !isContextMenuKey(event)) return;
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            props.onActions(thread.id, bounds.left, bounds.bottom);
          }}
          onClick={() => props.onOpen(thread.id)}
        >
          <Show when={props.showBranches && thread.stem}>{(stem) => <ThreadStemMark stem={stem()} />}</Show>
          <ThreadTitle class="agent-threads-menu-title" title={thread.title} naming={thread.naming} />
          <ThreadStatusMark status={thread.status} unread={thread.unread} />
          <span class="agent-threads-menu-time">{sidebarMessageTime(thread.updatedAt, format)}</span>
        </Button>
      )}
    </For>
  );
}

function isContextMenuKey(event: KeyboardEvent): boolean {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

function ThreadMenuTrigger(
  props: ThreadHeaderProps & { mode: ThreadRowMode; onActions: (clientX: number, clientY: number) => void },
) {
  const { t } = useText();
  const active = () => props.tabs.find((thread) => thread.id === props.activeId);
  const switcher = () => (props.mode === "compact" ? active() : undefined);
  const shownInRow = (id: string) =>
    id === props.activeId ||
    props.besideIds?.includes(id) === true ||
    (props.mode === "tabs" && props.tabs.some((tab) => tab.id === id));
  const unreadInMenu = () =>
    props.threads.some(
      (thread) =>
        threadShowsUnread(thread.status, thread.unread) &&
        thread.id !== props.activeId &&
        (props.mode !== "tabs" || !props.tabs.some((tab) => tab.id === thread.id)),
    );
  const hidden = () => props.threads.filter((thread) => !shownInRow(thread.id));
  const notShown = () => hidden().length;
  const hiddenBusy = () =>
    hidden().find((thread) => thread.status.kind === "waiting") ??
    hidden().find((thread) => thread.status.kind === "working");
  const hiddenBusyText = () => {
    const thread = hiddenBusy();
    return thread
      ? t("conversation.threads.hiddenStatus", { title: thread.title, status: threadStatusLabel(thread.status, t) })
      : undefined;
  };
  const withHiddenBusy = (text: string | undefined) =>
    [text, hiddenBusyText()].filter((line) => line !== undefined).join("\n") || undefined;
  const buttonDescription = () =>
    withHiddenBusy(unreadInMenu() ? t("conversation.threads.allUnread") : notShown() > 0 ? notShownText() : undefined);
  const switcherDescription = () =>
    withHiddenBusy(unreadInMenu() ? t("conversation.threads.allUnread") : notShown() > 0 ? notShownText() : undefined);
  const notShownText = () => t("conversation.threads.notShownCount", { count: notShown() });
  const counted = () => props.mode === "tabs" && notShown() > 0;
  const historyLabel = () => t("conversation.threads.history");
  return (
    <Show
      when={switcher()}
      fallback={
        <Popover.Trigger
          class={buttonVariants({
            variant: "ghost",
            size: counted() ? "sm" : "icon-sm",
            class: `${counted() ? "agent-threads-menu-count" : "agent-threads-icon-button"} agent-threads-menu-button no-drag`,
          })}
          aria-label={historyLabel()}
          aria-description={buttonDescription()}
          title={withHiddenBusy(historyLabel())}
        >
          <Show when={hiddenBusy()} fallback={<History aria-hidden="true" />}>
            {(busy) => <ThreadStatusBadge status={busy().status} />}
          </Show>
          <Show when={counted()}>
            <span>{notShownText()}</span>
          </Show>
          <Show when={unreadInMenu()}>
            <span class="agent-threads-menu-unread" aria-hidden="true" />
          </Show>
        </Popover.Trigger>
      }
    >
      {(thread) => (
        <Popover.Trigger
          class={buttonVariants({ variant: "ghost", size: "sm", class: "agent-threads-switcher no-drag" })}
          data-attention={threadAttention(thread().status)}
          title={withHiddenBusy(thread().title)}
          aria-label={t("conversation.threads.current", { title: thread().title })}
          aria-description={switcherDescription()}
          aria-keyshortcuts="Shift+F10"
          onContextMenu={(event: MouseEvent) => {
            event.preventDefault();
            props.onActions(event.clientX, event.clientY);
          }}
          onKeyDown={(event: KeyboardEvent & { currentTarget: HTMLElement }) => {
            if (!isContextMenuKey(event)) return;
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            props.onActions(bounds.left, bounds.bottom);
          }}
        >
          <span class="agent-threads-switcher-icon" aria-hidden="true">
            <ThreadTabIcon
              status={thread().status}
              idle={() => (thread().kind === "archived" ? <Archive aria-hidden="true" /> : undefined)}
            />
          </span>
          <ThreadTitle class="agent-threads-tab-title" title={thread().title} naming={thread().naming} />
          <ThreadStatusText status={thread().status} />
          <Show when={hiddenBusy()} fallback={<History class="agent-threads-switcher-chevron" aria-hidden="true" />}>
            {(busy) => <ThreadStatusBadge status={busy().status} />}
          </Show>
          <Show when={unreadInMenu()}>
            <span class="agent-threads-menu-unread" aria-hidden="true" />
          </Show>
        </Popover.Trigger>
      )}
    </Show>
  );
}

export function ThreadMenu(props: ThreadHeaderProps & { mode: ThreadRowMode; showNewAction: boolean }) {
  const { t } = useText();
  let actionsAnchor: HTMLElement | undefined;
  let list: HTMLDivElement | undefined;
  const [listOpen, setListOpen] = createSignal(false);
  const [actionsId, setActionsId] = createSignal("");
  const [query, setQuery] = createSignal("");
  const filter = () => query().trim();
  const mainLabel = () => t("chat.pins.mainChat");
  const showMain = () => props.mainChat && nameRank(`${mainLabel()} ${props.mainChat.topic}`, filter()) !== undefined;
  const openThreads = createMemo(() => matchByName(props.threads, (thread) => thread.title, filter()));
  const archived = createMemo(() => matchByName(props.archived, (thread) => thread.title, filter()));
  const fades = createScrollFades();
  onSettled(() => fades.stop);
  const selectChat = (action: () => void) => {
    setListOpen(false);
    action();
  };
  const [preview, setPreview] = createSignal<ReadonlySet<string> | null>(null);
  createEffect(preview, (preview) => {
    if (!preview || !list) return;
    const row =
      list.querySelectorAll<HTMLElement>("[data-thread-row]")[
        untrack(openThreads).findIndex((thread) => preview.has(thread.id))
      ];
    if (!row) return;
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += offset - row.offsetHeight * 2;
  });
  const changeListOpen = (open: boolean) => {
    setListOpen(open);
    if (!open) setPreview(null);
  };
  const openRowActions: OpenThreadActions = (id, clientX, clientY) => {
    if (props.onArchive || props.onDelete || props.chatLinks || props.tabs.some((thread) => thread.id === id))
      openActions(id, clientX, clientY);
  };
  const openActions: OpenThreadActions = (id, clientX, clientY) => {
    changeListOpen(false);
    setActionsId(id);
    actionsAnchor?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }));
  };
  return (
    <>
      <Popover.Root
        modal
        open={listOpen()}
        onOpenChange={(open) => {
          if (open) setQuery("");
          changeListOpen(open);
        }}
        placement="bottom-start"
        gutter={4}
      >
        <ThreadMenuTrigger {...props} onActions={(x, y) => openActions(props.activeId, x, y)} />
        <Popover.Portal>
          <Popover.Content class="ui-popover-menu-surface agent-threads-menu">
            <Popover.Title class="agent-threads-history-title">{t("conversation.threads.history")}</Popover.Title>
            <div class="agent-threads-history-search">
              <Search aria-hidden="true" />
              <Input
                type="search"
                value={query()}
                aria-label={t("conversation.threads.historySearch")}
                placeholder={t("conversation.threads.historySearch")}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  if (list) list.scrollTop = 0;
                }}
              />
            </div>
            <div
              class={["agent-threads-menu-list", fades.classes()]}
              ref={(element) => {
                list = element;
                fades.bind(element);
              }}
              onScroll={fades.measure}
            >
              <Show when={showMain() ? props.mainChat : undefined}>
                {(main) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    class="agent-threads-menu-item"
                    aria-current={props.activeId === MAIN_THREAD_ID ? "true" : undefined}
                    onClick={() => selectChat(() => props.onOpen(MAIN_THREAD_ID))}
                  >
                    <MessageCircle aria-hidden="true" />
                    <span class="agent-threads-menu-title" dir="auto">
                      {main().topic || mainLabel()}
                    </span>
                    <Show when={main().topic}>
                      <span class="agent-threads-menu-time">{mainLabel()}</span>
                    </Show>
                  </Button>
                )}
              </Show>
              <HistoryRows
                items={openThreads()}
                onActions={openRowActions}
                preview={preview()}
                activeId={props.activeId}
                showBranches={!filter()}
                onOpen={(id) => selectChat(() => props.onOpen(id))}
              />
              <Show when={archived().length > 0}>
                <fieldset class="agent-threads-history-group">
                  <legend class="agent-threads-history-section">{t("conversation.threads.archived")}</legend>
                  <HistoryRows
                    items={archived()}
                    activeId={props.activeId}
                    showBranches={false}
                    onOpen={(id) => selectChat(() => props.onRestore(id))}
                  />
                </fieldset>
              </Show>
              <Show when={!showMain() && openThreads().length === 0 && archived().length === 0}>
                <p class="agent-threads-history-section" role="status">
                  {t(filter() ? "conversation.globalSearch.empty" : "conversation.threads.historyEmpty")}
                </p>
              </Show>
              <Show when={props.olderArchived}>
                {(older) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    class="agent-threads-menu-item"
                    disabled={older().loading}
                    onClick={() => props.onShowOlderArchived?.()}
                  >
                    {t("conversation.threads.archivedOlder")}
                  </Button>
                )}
              </Show>
            </div>
            <Show when={!filter() && props.threads.length > 0 && props.archiveFinished}>
              {(archive) => <ThreadArchiveMenu archive={archive()} onPreview={setPreview} />}
            </Show>
            <Show when={props.showNewAction}>
              <Button
                variant="ghost"
                size="sm"
                class="agent-threads-menu-item"
                disabled={!props.canStartNew}
                onClick={() => selectChat(props.onNew)}
              >
                <MessageCirclePlus aria-hidden="true" />
                {t("composer.newChat.action")}
              </Button>
            </Show>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <ContextMenu.Root>
        <ContextMenu.Trigger hidden ref={(element) => (actionsAnchor = element)} />
        <ContextMenu.Portal>
          <ContextMenu.Content
            class="agent-threads-tab-menu"
            aria-label={props.tabText?.actions ?? t("conversation.threads.actions")}
          >
            <ThreadTabMenuItems header={props} threadId={actionsId()} />
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </>
  );
}
