import { Button } from "@openbot/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { AgentMessage } from "../../data";
import { useText } from "../../text";
import { CloseIcon } from "./ConversationIcons";
import { silentAgentAnswer } from "./new-message-tally";

export function ComposerFollowUps(props: {
  enabled: boolean;
  messages: readonly AgentMessage[];
  onChoose: (text: string) => void;
}) {
  const { t } = useText();
  const [dismissed, setDismissed] = createSignal<string>();
  const reply = createMemo(() => {
    if (!props.enabled) return;
    const message = props.messages.at(-1);
    if (
      message?.author !== "agent" ||
      message.kind !== "text" ||
      message.streaming ||
      message.status ||
      message.itemType === "commentary" ||
      message.exchange ||
      message.uiBlock ||
      message.id === dismissed() ||
      silentAgentAnswer(message)
    )
      return;
    return message;
  });
  const choices = createMemo(() => {
    const message = reply();
    if (!message) return [];
    const body = message.body;
    if (message.attachments?.length) return [t("composer.followUp.files"), t("composer.followUp.next")];
    if (/^(?:```|~~~)/m.test(body)) return [t("composer.followUp.test"), t("composer.followUp.risks")];
    if (message.citations?.length || /https?:\/\//i.test(body))
      return [t("composer.followUp.sources"), t("composer.followUp.summary")];
    if (/^\|? *:?-{3,}:? *\|/m.test(body)) return [t("composer.followUp.compare"), t("composer.followUp.recommend")];
    if (/[?？؟]\s*$/u.test(body)) return [t("composer.followUp.recommend"), t("composer.followUp.risks")];
    return [
      body.length > 500 ? t("composer.followUp.summary") : t("composer.followUp.example"),
      t("composer.followUp.next"),
    ];
  });
  return (
    <Show when={reply()}>
      <fieldset class="composer-follow-ups" aria-label={t("composer.followUp.label")}>
        <For each={choices()}>
          {(text) => (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (reply()) props.onChoose(text);
              }}
            >
              {text}
            </Button>
          )}
        </For>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("common.close")}
          onClick={() => setDismissed(reply()?.id)}
        >
          <CloseIcon />
        </Button>
      </fieldset>
    </Show>
  );
}
