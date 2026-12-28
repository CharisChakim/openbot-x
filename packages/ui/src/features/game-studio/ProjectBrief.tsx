import { PROJECT_BRIEF_LIMIT } from "@openbot/contracts/project-work";
import { Button, Textarea } from "@openbot/ui";
import { createSignal, For, Show } from "solid-js";
import { useText } from "../../text";
import { StudioFileButton } from "./StudioFiles";

const questions = [
  "app.work.audience",
  "app.work.problem",
  "app.work.release",
  "app.work.exclusions",
  "app.work.verify",
  "app.work.assumptions",
  "app.work.unresolved",
] as const;

export function ProjectBrief(props: { value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const [reading, setReading] = createSignal(false);
  const [invalid, setInvalid] = createSignal(false);
  const [label, setLabel] = createSignal("");
  const [answer, setAnswer] = createSignal("");
  const [file, setFile] = createSignal(false);
  const next = () => [props.value.trim(), label(), answer().trim()].filter(Boolean).join("\n\n");
  function clear() {
    setLabel("");
    setAnswer("");
    setFile(false);
    setInvalid(false);
  }
  async function review(files: File[]) {
    clear();
    const input = files[0];
    if (!input || files.length !== 1 || input.size > 16384 || !/[.](?:txt|md)$/iu.test(input.name)) {
      setInvalid(true);
      return;
    }
    setReading(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await input.arrayBuffer());
      if (text.includes("\0") || !text.trim()) {
        setInvalid(true);
        return;
      }
      setLabel(input.name);
      setFile(true);
      setAnswer(text);
    } catch {
      setInvalid(true);
    } finally {
      setReading(false);
    }
  }
  return (
    <>
      <label>
        {t("app.work.brief")}
        <Textarea
          rows={8}
          maxlength={PROJECT_BRIEF_LIMIT}
          value={props.value}
          disabled={props.disabled}
          placeholder={t("app.work.scope")}
          onValueChange={props.onChange}
        />
      </label>
      <Show when={!props.disabled}>
        <div class="studio-plan-line">
          <Button
            variant="outline"
            size="sm"
            disabled={reading() || !!label()}
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen(!open())}
          >
            {t("app.work.clarify")}
          </Button>
          <StudioFileButton disabled={reading() || !!label()} onAdd={(files) => void review(files)} />
        </div>
        <Show when={open() && !label()}>
          <div class="studio-plan-line">
            <For each={questions}>
              {(key) => (
                <Show when={!props.value.includes(t(key))}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      clear();
                      setLabel(t(key));
                    }}
                  >
                    {t(key)}
                  </Button>
                </Show>
              )}
            </For>
          </div>
        </Show>
        <Show when={label()}>
          <div class="studio-plan-card">
            <Show when={file()}>
              <strong>{t("app.work.reviewFile")}</strong>
            </Show>
            <label>
              {label()}
              <Textarea rows={5} value={answer()} placeholder={t("app.work.answer")} onValueChange={setAnswer} />
            </label>
            <div class="studio-plan-line">
              <Button
                disabled={!answer().trim() || next().length > PROJECT_BRIEF_LIMIT}
                onClick={() => {
                  props.onChange(next());
                  clear();
                }}
              >
                {t("app.work.append")}
              </Button>
              <Button variant="ghost" onClick={clear}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        </Show>
        <Show when={invalid() || next().length > PROJECT_BRIEF_LIMIT}>
          <p role="alert">{t("app.work.invalidFile")}</p>
        </Show>
      </Show>
    </>
  );
}
