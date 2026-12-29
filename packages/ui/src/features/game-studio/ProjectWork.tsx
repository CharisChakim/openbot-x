import { mermaidMayLoadRemoteContent } from "@openbot/contracts/chat-preview";
import type {
  ProjectItem,
  ProjectPrd,
  ProjectWorkKind,
  ProjectWorkRequest,
  ProjectWorkResult,
  ProjectWorkSnapshot,
} from "@openbot/contracts/project-work";
import { PROJECT_BRIEF_LIMIT, PROJECT_TASK_KINDS } from "@openbot/contracts/project-work";
import { Badge, Button, Checkbox, Input, NativeSelect, Textarea } from "@openbot/ui";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";
import { documentColorScheme } from "../../document-color-scheme";
import { useText } from "../../text";
import { DiagramCanvas } from "../conversation/DiagramCanvas";
import { type MermaidDiagram, mermaidDiagram } from "../conversation/mermaid-diagram";
import { ProjectBrief } from "./ProjectBrief";
import { approvePlanAndPropose, mayDraftNewPlan, refinePlan } from "./project-work-flow";

type Command<T> = T extends { kind: "read" } ? never : Omit<T, "agentId" | "requestId" | "expectedSequence">;
type ProjectCommand = Command<ProjectWorkRequest>;
type Tab = "overview" | "prd" | "roadmap" | "tasks" | "run";
const sections = ["overview", "features", "flows", "architecture", "data", "stack"] as const;
const tabs = ["overview", "prd", "roadmap", "tasks", "run"] as const;
const keys = {
  overview: "app.work.overview",
  prd: "app.work.prd",
  roadmap: "app.work.roadmap",
  tasks: "app.work.tasks",
  run: "app.work.run",
  requirements: "app.work.requirements",
  features: "app.work.features",
  flows: "app.work.flows",
  architecture: "app.work.architecture",
  data: "app.work.data",
  stack: "app.work.stack",
  phase: "app.work.phase",
  feature: "app.work.feature",
  subfeature: "app.work.subfeature",
  title: "app.work.name",
  criteria: "app.work.criteria",
  instructions: "app.work.instructions",
} as const;

function PrdDiagram(props: { source: string; title: string }) {
  const { t } = useText();
  const [diagram, setDiagram] = createSignal<MermaidDiagram>();
  createEffect(
    () => ({ source: props.source, scheme: documentColorScheme() }),
    ({ source, scheme }) => {
      if (mermaidMayLoadRemoteContent(source)) {
        setDiagram({ status: "invalid", message: "" });
        return;
      }
      let active = true;
      setDiagram(undefined);
      void mermaidDiagram(source, scheme).then((result) => {
        if (active) setDiagram(result);
      });
      return () => {
        active = false;
      };
    },
  );
  const url = () => {
    const value = diagram();
    return value?.status === "ready" ? value.url : undefined;
  };
  return (
    <div
      class="studio-prd-diagram"
      ref={(element) => {
        element.addEventListener(
          "wheel",
          (event) => {
            if (
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey &&
              Math.abs(event.deltaY) > Math.abs(event.deltaX)
            ) {
              event.stopPropagation();
            }
          },
          { capture: true, passive: true },
        );
      }}
    >
      <Show when={diagram()} fallback={<p role="status">{t("chat.preview.drawing")}</p>}>
        <Show
          when={url()}
          fallback={
            <p>
              {t(
                diagram()?.status === "unavailable" ? "chat.preview.diagramUnavailable" : "chat.preview.diagramInvalid",
              )}
              <br />
              {props.source}
            </p>
          }
        >
          {(image) => <DiagramCanvas url={image()} title={props.title} />}
        </Show>
      </Show>
    </div>
  );
}

const readerSections = ["overview", "requirements", "features", "flows", "architecture", "data", "stack"] as const;

function ProjectPrdReader(props: { prd: ProjectPrd }) {
  const { t } = useText();
  const headings = new Map<keyof ProjectPrd, HTMLHeadingElement>();
  const visible = createMemo(() =>
    readerSections.filter((key) => (key === "requirements" ? props.prd.requirements.length : props.prd[key].trim())),
  );
  const [active, setActive] = createSignal<keyof ProjectPrd>("overview");
  let navigation: HTMLElement | undefined;
  let jumpPosition: number | undefined;
  const jump = (key: keyof ProjectPrd) => {
    const heading = headings.get(key);
    const scroll = navigation?.closest(".studio-plan-scroll");
    if (!heading || !scroll || !navigation) return;
    heading.focus({ preventScroll: true });
    scroll.scrollTop +=
      heading.getBoundingClientRect().top - scroll.getBoundingClientRect().top - navigation.offsetHeight;
    jumpPosition = scroll.scrollTop;
    setActive(key);
  };
  onSettled(() => {
    const nav = navigation;
    const scroll = nav?.closest(".studio-plan-scroll");
    if (!nav || !scroll) return;
    const track = () => {
      if (scroll.scrollTop === jumpPosition) return;
      jumpPosition = undefined;
      const edge = nav.getBoundingClientRect().bottom + 2;
      let current: keyof ProjectPrd = "overview";
      for (const key of readerSections) {
        const heading = headings.get(key);
        if (heading?.isConnected && heading.getBoundingClientRect().top <= edge) current = key;
      }
      setActive(current);
    };
    scroll.addEventListener("scroll", track);
    return () => scroll.removeEventListener("scroll", track);
  });
  return (
    <article class="studio-prd-reader">
      <nav ref={(element) => (navigation = element)} aria-label={t("app.work.prd")}>
        <NativeSelect
          size="sm"
          aria-label={t("app.work.prd")}
          value={active()}
          onChange={(event) => {
            const key = readerSections.find((entry) => entry === event.currentTarget.value);
            if (key) jump(key);
          }}
        >
          <For each={visible()}>{(key) => <option value={key}>{t(keys[key])}</option>}</For>
        </NativeSelect>
        <For each={visible()}>
          {(key) => (
            <Button
              size="sm"
              variant="ghost"
              aria-current={active() === key ? "location" : undefined}
              onClick={() => jump(key)}
            >
              {t(keys[key])}
            </Button>
          )}
        </For>
      </nav>
      <For each={visible()}>
        {(key) => (
          <>
            <h3
              tabindex="-1"
              ref={(heading) => {
                headings.set(key, heading);
              }}
            >
              {t(keys[key])}
            </h3>
            {key === "requirements" ? (
              <For each={props.prd.requirements}>
                {(item) => (
                  <div>
                    <strong>
                      {item.id} · {item.title}
                    </strong>
                    <p>{item.criteria}</p>
                  </div>
                )}
              </For>
            ) : (
              <For each={props.prd[key].split(/^[ \t]*```mermaid[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gimu)}>
                {(part, index) => (
                  <Show
                    when={index() % 2 === 1}
                    fallback={
                      <Show when={part.trim()}>
                        <p>{part}</p>
                      </Show>
                    }
                  >
                    <PrdDiagram source={part.trim()} title={t(keys[key]) + " " + (index() + 1) / 2} />
                  </Show>
                )}
              </For>
            )}
          </>
        )}
      </For>
    </article>
  );
}

export function ProjectWork(props: {
  initial: ProjectWorkSnapshot;
  title: string;
  model: string;
  codex: boolean;
  canGenerate?: boolean;
  autoDraft?: boolean;
  onAutoDraftConsumed?: () => void;
  execute: (request: ProjectWorkRequest) => Promise<ProjectWorkResult>;
  onClose: () => void;
  onHistory?: (() => void) | undefined;
  onChange: (value: ProjectWorkSnapshot) => void;
}) {
  const { t } = useText();
  const initial = untrack(() => props.initial);
  const [snapshot, setSnapshot] = createSignal(initial);
  const [tab, setTab] = createSignal<Tab>(initial.mission ? "run" : "overview");
  const [brief, setBrief] = createSignal(initial.brief);
  const [prd, setPrd] = createSignal(initial.prd);
  const [items, setItems] = createSignal(initial.items);
  const [pending, setPending] = createSignal<ProjectWorkKind>();
  const [error, setError] = createSignal("");
  const [discussion, setDiscussion] = createSignal<{ question: string; answer: string }[]>([]);
  const [message, setMessage] = createSignal(initial.brief);
  const [editPrd, setEditPrd] = createSignal(false);
  const [refinement, setRefinement] = createSignal("");
  let alive = true;
  onCleanup(() => {
    alive = false;
  });
  const [search, setSearch] = createSignal("");
  const [selected, setSelected] = createSignal<string[]>([]);
  const [editing, setEditing] = createSignal<ProjectItem>();
  const [compare, setCompare] = createSignal<number>();
  const [older, setOlder] = createSignal<ProjectWorkSnapshot["versions"]>([]);
  const versions = createMemo(() => [...older(), ...snapshot().versions]);
  async function loadOlder() {
    const beforeVersion = versions()[0]?.version;
    if (!beforeVersion || pending()) return;
    setPending("read");
    try {
      const result = await props.execute({ kind: "read", agentId: snapshot().agentId, beforeVersion });
      if (result.kind === "ok" && result.project.sequence === snapshot().sequence)
        setOlder([...result.project.versions, ...older()]);
      else setError(t("app.work.stale"));
    } catch {
      setError(t("app.work.error"));
    } finally {
      setPending(undefined);
    }
  }
  const [preview, setPreview] = createSignal(false);
  const [confirmed, setConfirmed] = createSignal(false);
  const mission = () => snapshot().mission;
  const [enteredBudget, setEnteredBudget] = createSignal<string>();
  const currentBudget = () => mission()?.budgetMinutes ?? 30;
  const minimumBudget = () => {
    const run = mission();
    if (preview() || !run) return 1;
    const remaining = Math.floor(run.elapsedMs / 60000) + 1;
    return run.waitReason === "limit" ? Math.max(currentBudget() + 1, remaining) : remaining;
  };
  const budgetText = () => {
    const suggested = mission()?.waitReason === "limit" ? minimumBudget() : currentBudget();
    return enteredBudget() ?? String(preview() ? 30 : suggested);
  };
  const budget = () => Number(budgetText());
  const validBudget = () => Number.isInteger(budget()) && budget() >= minimumBudget() && budget() <= 30;
  const editBudget = () => !preview() && (mission()?.waitReason === "paused" || mission()?.waitReason === "limit");
  function budgetField() {
    return (
      <label>
        {t("app.work.budget")}
        <Input
          type="number"
          min={minimumBudget()}
          max={30}
          step={1}
          value={budgetText()}
          invalid={!validBudget()}
          disabled={locked()}
          onValueChange={setEnteredBudget}
        />
      </label>
    );
  }
  const active = () => !!mission() && mission()?.state !== "done" && mission()?.state !== "stopped";
  const allowed = (kind: ProjectWorkKind) => {
    if (!snapshot().operations.includes(kind)) return false;
    const run = mission();
    if (kind === "pause") return !!run && !run.pauseRequested && ["running", "checking", "queued"].includes(run.state);
    if (kind === "resume")
      return (
        run?.state === "waiting" &&
        !!run.waitReason &&
        ["paused", "busy", "access", "limit"].includes(run.waitReason) &&
        (!editBudget() || minimumBudget() <= 30)
      );
    if (kind === "retry")
      return (
        run?.state === "failed" &&
        run.attempt < 2 &&
        !!run.waitReason &&
        ["delivery", "review", "build"].includes(run.waitReason)
      );
    if (kind === "stop") return active() && run?.state !== "stopping";
    if (kind === "review") return run?.state === "waiting" && run.waitReason === "review" && !!run.evidence;
    return !active();
  };
  const dirty = createMemo(
    () => brief() !== snapshot().brief || prd() !== snapshot().prd || items() !== snapshot().items,
  );
  const locked = () => !!pending() || snapshot().archived;
  const canGenerate = () => props.canGenerate !== false && allowed("generate");
  const last = createMemo(() => versions().find((v) => v.version === compare()));
  function replace(next: ProjectWorkSnapshot) {
    if (next.version !== snapshot().version) {
      setOlder([]);
      setCompare(undefined);
    }
    setConfirmed(false);
    setEnteredBudget(undefined);
    setSnapshot(next);
    setBrief(next.brief);
    setPrd(next.prd);
    setItems(next.items);
    setEditing(undefined);
    setPreview(false);
    setSelected((ids) => ids.filter((id) => next.items.some((item) => item.id === id)));
    props.onChange(next);
  }
  async function send(command: ProjectCommand | { kind: "read" }, next?: Tab) {
    if (pending() && command.kind !== "cancel") return;
    const current = snapshot();
    const request: ProjectWorkRequest =
      command.kind === "read"
        ? { kind: "read", agentId: current.agentId }
        : { ...command, agentId: current.agentId, requestId: crypto.randomUUID(), expectedSequence: current.sequence };
    setPending(command.kind);
    setError("");
    try {
      const result = await props.execute(request);
      if (!alive || pending() !== command.kind) return;
      if (result.kind === "ok") {
        if (
          command.kind === "read" ||
          (command.kind === "save" && !refinement().trim() && result.project.brief !== current.brief)
        ) {
          setDiscussion([]);
          setMessage(result.project.brief);
        }
        if (command.kind === "generate" || command.kind === "save") setEditPrd(false);
        replace(result.project);
        if (next) setTab(next);
        return result.project;
      } else {
        const errors = {
          invalid: "app.work.invalid",
          conflict: "app.work.stale",
          stale: "app.work.stale",
          unavailable: "app.work.error",
          busy: "app.work.busy",
          generation: "app.work.generation",
          cancelled: "app.work.cancelled",
          access: "app.work.access",
        } as const;
        setError(t(errors[result.code]));
        if (result.code === "access") props.onClose();
      }
    } catch {
      setError(t("app.work.error"));
    } finally {
      if (pending() === command.kind) setPending(undefined);
    }
  }
  const autoDraftRequested = untrack(() => props.autoDraft === true);
  let autoDraftStarted = false;
  onSettled(() => {
    if (!autoDraftRequested || autoDraftStarted || !alive) return;
    autoDraftStarted = true;
    untrack(() => {
      props.onAutoDraftConsumed?.();
      if (mayDraftNewPlan(initial, canGenerate())) void send({ kind: "generate", target: "prd" }, "prd");
    });
  });
  createEffect(
    () => active() && !pending() && !error() && !dirty() && !editing(),
    (watch) => {
      if (!watch) return;
      let alive = true;
      let reading = false;
      const timer = setInterval(async () => {
        if (reading || !alive) return;
        reading = true;
        try {
          const result = await props.execute({ kind: "read", agentId: snapshot().agentId });
          if (!alive || pending() || dirty()) return;
          if (
            result.kind === "ok" &&
            (result.project.sequence > snapshot().sequence ||
              result.project.mission?.evidence?.stale !== snapshot().mission?.evidence?.stale ||
              result.project.operations.join() !== snapshot().operations.join())
          )
            replace(result.project);
          if (result.kind === "error") setError(t("app.work.error"));
        } catch {
          if (alive) setError(t("app.work.error"));
        } finally {
          reading = false;
        }
      }, 3000);
      return () => {
        alive = false;
        clearInterval(timer);
      };
    },
  );
  const taskDirty = () => items() !== snapshot().items;
  const refinedBrief = () => [brief().trim(), refinement().trim()].filter(Boolean).join("\n\n");
  async function refine() {
    if (
      !alive ||
      locked() ||
      !canGenerate() ||
      taskDirty() ||
      !refinement().trim() ||
      refinedBrief().length > PROJECT_BRIEF_LIMIT
    )
      return;
    const turn = { question: message(), answer: snapshot().prd.overview };
    const change = refinement().trim();
    await refinePlan({
      brief: refinedBrief(),
      prd: prd(),
      dispatch: (command) => send(command, command.kind === "generate" ? "prd" : undefined),
      canContinue: () => alive && canGenerate(),
      onSaved: () => {
        if (alive) {
          setDiscussion((history) => [...history, turn]);
          setMessage(change);
          setRefinement("");
        }
      },
    });
  }
  async function approveAndPropose() {
    if (!alive || locked() || taskDirty() || !allowed("approve")) return;
    await approvePlanAndPropose({
      edits: dirty() ? { brief: brief(), prd: prd() } : undefined,
      dispatch: (command) => send(command, command.kind === "save" ? undefined : "tasks"),
      canApprove: () => alive && allowed("approve"),
      canPropose: () => alive && canGenerate(),
    });
  }
  function save() {
    if (taskDirty()) void send({ kind: syncRequired() ? "sync" : "edit", items: items() });
    else void send({ kind: "save", brief: brief(), prd: prd() });
  }
  const filtered = createMemo(() => {
    const query = search().trim().toLowerCase();
    return items().filter((item) =>
      [
        item.id,
        item.title,
        item.phase,
        item.feature,
        item.subfeature,
        item.priority,
        item.criteria,
        item.instructions,
        ...item.requirementIds,
      ].some((value) => value.toLowerCase().includes(query)),
    );
  });
  const scope = createMemo(() => {
    const byId = new Map(items().map((item) => [item.id, item]));
    const seen = new Set<string>();
    const result: ProjectItem[] = [];
    function include(id: string) {
      const item = byId.get(id);
      if (!item || seen.has(id)) return;
      seen.add(id);
      item.dependencies.forEach(include);
      result.push(item);
    }
    selected().forEach(include);
    return result;
  });
  function pick(ids: string[]) {
    setPreview(false);
    setSelected(ids);
  }
  function move(id: string, by: number) {
    const list = [...items()];
    const index = list.findIndex((item) => item.id === id);
    const target = index + by;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    if (item) list.splice(target, 0, item);
    setItems(list);
  }
  const syncRequired = () => snapshot().version !== snapshot().syncedVersion;
  const canEdit = () =>
    snapshot().version > 0 &&
    matchesApproval() &&
    allowed(syncRequired() ? "sync" : "edit") &&
    !locked() &&
    prd() === snapshot().prd &&
    brief() === snapshot().brief;
  const canDraft = () => allowed("save") && !locked() && !taskDirty();
  const approved = createMemo(() => snapshot().versions.find((row) => row.version === snapshot().version));
  const matchesApproval = createMemo(() => !!approved() && JSON.stringify(approved()?.prd) === JSON.stringify(prd()));
  const validScope = () =>
    !syncRequired() &&
    matchesApproval() &&
    !snapshot().proposal &&
    scope().length > 0 &&
    scope().every(
      (item) =>
        item.requirementIds.length > 0 && (!item.taskKind || item.taskKind === "build" || item.taskKind === "test"),
    );
  const criteriaFor = (item: ProjectItem) =>
    [
      item.criteria,
      ...prd()
        .requirements.filter((row) => item.requirementIds.includes(row.id))
        .map((row) => `${row.id} · ${row.title} · ${row.criteria}`),
    ].join("\n");
  const requirementIds = createMemo(() => prd().requirements.map((r) => r.id));
  const versionText = (value: ProjectPrd) =>
    [
      value.overview,
      ...value.requirements.map((r) => [r.id, r.title, r.criteria].join(" · ")),
      ...sections.slice(1).map((key) => value[key]),
    ].join("\n\n");
  const proposal = () => snapshot().proposal ?? [];
  return (
    <section class="studio-plan" aria-label={t("app.work.open")}>
      <aside class="studio-planning-chat" aria-label={t("app.work.discussion")}>
        <div class="studio-discussion-heading">
          <strong>{t("app.work.discussion")}</strong>
          <span>{props.model}</span>
        </div>
        <div class="studio-turns" role="log">
          <For each={discussion()}>
            {(turn) => (
              <>
                <p class="studio-idea-bubble">{turn.question}</p>
                <p>{turn.answer}</p>
              </>
            )}
          </For>
          <Show when={message()}>
            <p class="studio-idea-bubble">{message()}</p>
          </Show>
          <Show
            when={pending() === "generate"}
            fallback={
              <Show when={snapshot().prd.overview}>
                <p>{snapshot().prd.overview}</p>
              </Show>
            }
          >
            <p role="status">{t("app.work.aiWorking", { model: props.model })}</p>
          </Show>
          <Show when={props.canGenerate === false}>
            <p>{t("app.work.planningModel")}</p>
          </Show>
        </div>
        <Show when={prd().overview.trim() && canGenerate() && !editing()}>
          <div class="studio-refinement">
            <label>
              {t("app.work.refineTitle")}
              <Textarea
                rows={2}
                value={refinement()}
                disabled={locked()}
                placeholder={t("app.work.refinePlaceholder")}
                onValueChange={setRefinement}
              />
            </label>
            <Button
              disabled={locked() || taskDirty() || !refinement().trim() || refinedBrief().length > PROJECT_BRIEF_LIMIT}
              onClick={() => void refine()}
            >
              {t("app.work.refineAction")}
            </Button>
          </div>
        </Show>
      </aside>
      <div class="studio-documents">
        <div class="studio-plan-actions">
          <For each={tabs}>
            {(section) => (
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={tab() === section ? "true" : "false"}
                onClick={() => setTab(section)}
              >
                {t(keys[section])}
              </Button>
            )}
          </For>
          <Button size="sm" variant="outline" disabled={dirty() || !!editing() || !!pending()} onClick={props.onClose}>
            {t("app.work.preview")}
          </Button>
        </div>
        <div class="studio-plan-scroll">
          <div class="studio-plan-content">
            <div class="studio-plan-line">
              <h2>{props.title}</h2>
              <Show when={tab() === "prd" && prd().overview && canDraft()}>
                <Button class="studio-edit-prd" variant="outline" size="sm" onClick={() => setEditPrd(!editPrd())}>
                  {t(editPrd() ? "common.done" : "app.work.edit")}
                </Button>
              </Show>
              <Show when={snapshot().version > 0}>
                <Badge>{t("app.work.version", { number: snapshot().version })}</Badge>
              </Show>
              <Show when={snapshot().archived}>
                <Badge>{t("app.work.archiveInfo")}</Badge>
              </Show>
            </div>
            <Show when={error()}>
              <div role="alert" class="studio-plan-line">
                {error()}
                <Button size="sm" variant="outline" disabled={!!pending()} onClick={() => void send({ kind: "read" })}>
                  {t("app.work.reload")}
                </Button>
              </div>
            </Show>
            <Show when={tab() === "overview"}>
              <div class="studio-summary-grid">
                <For each={["prd", "roadmap", "tasks", "run"] as const}>
                  {(section) => (
                    <Button class="studio-summary-tile" variant="outline" onClick={() => setTab(section)}>
                      <strong>{t(keys[section])}</strong>
                      <span>
                        {section === "prd"
                          ? prd().overview || t("app.work.ideaGuide")
                          : section === "roadmap"
                            ? [...new Set((snapshot().proposal ?? items()).map((item) => item.phase))].join(" · ") ||
                              t("app.work.tasksGuide")
                            : section === "tasks"
                              ? (snapshot().proposal ?? items())
                                  .slice(0, 3)
                                  .map((item) => item.title)
                                  .join("\n") || t("app.work.empty")
                              : t("app.work.missionStepGuide")}
                      </span>
                    </Button>
                  )}
                </For>
              </div>
              <details class="studio-brief" open={!initial.brief.trim()}>
                <summary>{t("app.work.brief")}</summary>
                <ProjectBrief value={brief()} disabled={!canDraft()} onChange={setBrief} />
              </details>
              <div class="studio-plan-line">
                <Button variant="outline" disabled={locked()} onClick={() => setTab("prd")}>
                  {t("app.work.reviewDraft")}
                </Button>
                <Show when={allowed("archive") && !snapshot().archived && snapshot().sequence > 0}>
                  <Button variant="ghost" disabled={locked() || dirty()} onClick={() => void send({ kind: "archive" })}>
                    {t("app.work.archive")}
                  </Button>
                </Show>
                <Show when={allowed("restore") && snapshot().archived}>
                  <Button disabled={!!pending()} onClick={() => void send({ kind: "restore" })}>
                    {t("app.work.restore")}
                  </Button>
                </Show>
              </div>
            </Show>
            <Show when={tab() === "prd"}>
              <Show when={editPrd() || !snapshot().prd.overview} fallback={<ProjectPrdReader prd={prd()} />}>
                <For each={sections}>
                  {(key) => (
                    <>
                      <label>
                        {t(keys[key])}
                        <Textarea
                          rows={key === "overview" ? 9 : 3}
                          disabled={!canDraft()}
                          value={prd()[key]}
                          onValueChange={(value) => setPrd({ ...prd(), [key]: value })}
                        />
                      </label>
                      <Show when={key === "overview"}>
                        <h3>{t("app.work.requirements")}</h3>
                        <For each={requirementIds()}>
                          {(id) => {
                            const entry = () => prd().requirements.find((r) => r.id === id);
                            const change = (patch: { title?: string; criteria?: string }) =>
                              setPrd({
                                ...prd(),
                                requirements: prd().requirements.map((r) => (r.id === id ? { ...r, ...patch } : r)),
                              });
                            return (
                              <div class="studio-plan-card">
                                <div class="studio-plan-line">
                                  <strong>{id}</strong>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={!canDraft()}
                                    onClick={() =>
                                      setPrd({ ...prd(), requirements: prd().requirements.filter((r) => r.id !== id) })
                                    }
                                  >
                                    {t("app.work.remove")}
                                  </Button>
                                </div>
                                <Input
                                  aria-label={t("app.work.requirement")}
                                  placeholder={t("app.work.requirement")}
                                  disabled={!canDraft()}
                                  value={entry()?.title ?? ""}
                                  onValueChange={(title) => change({ title })}
                                />
                                <Textarea
                                  rows={2}
                                  aria-label={t("app.work.criteria")}
                                  placeholder={t("app.work.criteria")}
                                  disabled={!canDraft()}
                                  value={entry()?.criteria ?? ""}
                                  onValueChange={(criteria) => change({ criteria })}
                                />
                              </div>
                            );
                          }}
                        </For>
                        <Button
                          variant="outline"
                          disabled={!canDraft()}
                          onClick={() =>
                            setPrd({
                              ...prd(),
                              requirements: [
                                ...prd().requirements,
                                { id: `R-${crypto.randomUUID().slice(0, 8)}`, title: "", criteria: "" },
                              ],
                            })
                          }
                        >
                          {t("app.work.addRequirement")}
                        </Button>
                      </Show>
                    </>
                  )}
                </For>
              </Show>
              <Show when={snapshot().versions.length}>
                <div class="studio-plan-line">
                  <Show when={(versions()[0]?.version ?? 1) > 1}>
                    <Button size="sm" variant="ghost" disabled={!!pending()} onClick={() => void loadOlder()}>
                      {t("app.work.older")}
                    </Button>
                  </Show>
                  <For each={versions()}>
                    {(version) => (
                      <Button size="sm" variant="outline" onClick={() => setCompare(version.version)}>
                        {t("app.work.compare", { number: version.version })}
                      </Button>
                    )}
                  </For>
                </div>
                <Show when={last()}>
                  {(version) => (
                    <div class="studio-plan-card">
                      <h3>{t("app.work.previous")}</h3>
                      <p>{versionText(version().prd)}</p>
                      <h3>{t("app.work.changes")}</h3>
                      <p>
                        {versionText(prd())
                          .split("\n\n")
                          .filter((line) => !versionText(version().prd).split("\n\n").includes(line))
                          .join("\n\n") || t("app.work.unchanged")}
                      </p>
                    </div>
                  )}
                </Show>
              </Show>
            </Show>
            <Show when={tab() === "roadmap" || tab() === "tasks"}>
              <Show
                when={
                  matchesApproval() && syncRequired() && !snapshot().proposal && allowed("sync") && items().length > 0
                }
              >
                <Button
                  variant="outline"
                  disabled={locked() || dirty()}
                  onClick={() => void send({ kind: "sync", items: items() })}
                >
                  {t("app.work.keep")}
                </Button>
              </Show>
              <Show when={snapshot().version && !matchesApproval()}>
                <p role="alert">{t("app.work.needsSync")}</p>
              </Show>
              <Show when={matchesApproval() && snapshot().proposal && allowed("sync")}>
                <div class="studio-plan-card">
                  <h3>{t("app.work.changes")}</h3>
                  <For each={proposal()}>
                    {(item) => {
                      const before = () => items().find((row) => row.id === item.id);
                      return (
                        <div>
                          <strong>
                            {item.id} ·{" "}
                            {t(
                              !before()
                                ? "app.work.new"
                                : JSON.stringify(item) === JSON.stringify(before())
                                  ? "app.work.unchanged"
                                  : "app.work.changed",
                            )}
                          </strong>
                          <p>
                            {item.phase} / {item.feature} / {item.subfeature} · {item.title}
                          </p>
                          <p>{criteriaFor(item)}</p>
                        </div>
                      );
                    }}
                  </For>
                  <For each={items().filter((item) => !proposal().some((row) => row.id === item.id))}>
                    {(item) => (
                      <p>
                        {t("app.work.removed")} · {item.title}
                      </p>
                    )}
                  </For>
                  <Button
                    disabled={locked() || dirty()}
                    onClick={() => void send({ kind: "sync", items: proposal() }, "tasks")}
                  >
                    {t("app.work.applyReviewTasks")}
                  </Button>
                </div>
              </Show>
              <Input
                type="search"
                aria-label={t("app.work.search")}
                placeholder={t("app.work.search")}
                value={search()}
                onValueChange={setSearch}
              />
              <Show when={tab() === "roadmap"}>
                <For each={[...new Set(filtered().map((item) => item.phase))]} fallback={<p>{t("app.work.empty")}</p>}>
                  {(phase) => {
                    const group = () => filtered().filter((item) => item.phase === phase);
                    return (
                      <div class="studio-plan-card">
                        <div class="studio-plan-line">
                          <h3>{phase}</h3>
                          <Button size="sm" variant="outline" onClick={() => pick(group().map((row) => row.id))}>
                            {t("app.work.addGroup")}
                          </Button>
                        </div>
                        <For each={[...new Set(group().map((item) => item.feature))]}>
                          {(feature) => {
                            const tasks = () => group().filter((item) => item.feature === feature);
                            return (
                              <div>
                                <div class="studio-plan-line">
                                  <strong>{feature}</strong>
                                  <Button size="sm" variant="ghost" onClick={() => pick(tasks().map((row) => row.id))}>
                                    {t("app.work.addFeature")}
                                  </Button>
                                </div>
                                <For each={tasks()}>
                                  {(item) => (
                                    <p>
                                      {item.subfeature} · {item.title}
                                    </p>
                                  )}
                                </For>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                    );
                  }}
                </For>
              </Show>
              <Show when={tab() === "tasks"}>
                <div class="studio-plan-line">
                  <Show when={canEdit() && !editing()}>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setEditing({
                          id: `T-${crypto.randomUUID().slice(0, 8)}`,
                          title: "",
                          phase: "",
                          feature: "",
                          subfeature: "",
                          criteria: "",
                          instructions: "",
                          priority: "P1",
                          dependencies: [],
                          requirementIds:
                            prd().requirements.length === 1 ? prd().requirements.map((row) => row.id) : [],
                          manual: true,
                        })
                      }
                    >
                      {t("app.work.manual")}
                    </Button>
                  </Show>
                  <Button variant="ghost" onClick={() => pick(filtered().map((row) => row.id))}>
                    {t("app.work.all")}
                  </Button>
                </div>
                <Show when={editing()}>
                  <p>
                    {prd()
                      .requirements.map((row) => `${row.id} · ${row.title}`)
                      .join("\n")}
                  </p>
                </Show>
                <Show when={editing()} keyed>
                  {(item) => (
                    <TaskEditor
                      item={item}
                      onCancel={() => setEditing(undefined)}
                      onApply={(value) => {
                        setItems((rows) =>
                          rows.some((row) => row.id === value.id)
                            ? rows.map((row) => (row.id === value.id ? value : row))
                            : [...rows, value],
                        );
                        setEditing(undefined);
                      }}
                    />
                  )}
                </Show>
                <Show when={!editing()}>
                  <For each={filtered()} fallback={<p>{t("app.work.noResults")}</p>}>
                    {(item) => (
                      <article class="studio-plan-card">
                        <div class="studio-plan-line">
                          <Badge>{item.priority}</Badge>
                          <Badge>{t(taskKinds[item.taskKind ?? "build"])}</Badge>
                          {item.id} · {item.phase} / {item.feature} / {item.subfeature}
                        </div>
                        <strong>{item.title}</strong>
                        <p>{item.instructions}</p>
                        <p>{criteriaFor(item)}</p>
                        <p>{item.requirementIds.join(", ")}</p>
                        <Show when={item.dependencies.length}>
                          <p>{t("app.work.blocked", { tasks: item.dependencies.join(", ") })}</p>
                        </Show>
                        <div class="studio-plan-line">
                          <Button
                            size="sm"
                            variant="outline"
                            aria-pressed={selected().includes(item.id) ? "true" : "false"}
                            onClick={() =>
                              pick(
                                selected().includes(item.id)
                                  ? selected().filter((id) => id !== item.id)
                                  : [...selected(), item.id],
                              )
                            }
                          >
                            {t(selected().includes(item.id) ? "app.work.selected" : "app.work.select")}
                          </Button>
                          <Show when={canEdit()}>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(item)}>
                              {t("app.work.edit")}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => move(item.id, -1)}>
                              {t("app.work.up")}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => move(item.id, 1)}>
                              {t("app.work.down")}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setItems(items().filter((row) => row.id !== item.id));
                                pick([]);
                              }}
                            >
                              {t("app.work.remove")}
                            </Button>
                          </Show>
                        </div>
                      </article>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
            <Show when={tab() === "run"}>
              <Show when={preview()}>
                <div class="studio-plan-card">
                  <h3>{t("app.work.scopePreview")}</h3>
                  <p>
                    {t("app.work.target")} · {props.title} · {props.model}
                  </p>
                  <For each={scope()}>
                    {(item) => (
                      <div>
                        <strong>
                          {item.id} · {item.title}
                        </strong>
                        <p>{item.instructions}</p>
                        <p>{criteriaFor(item)}</p>
                      </div>
                    )}
                  </For>
                  <p>{t("app.work.checks")}</p>
                  <Show when={allowed("start") && props.codex}>{budgetField()}</Show>
                  <Show when={!validScope()}>
                    <p role="alert">{t("app.work.needsSync")}</p>
                  </Show>
                  <div class="studio-plan-line">
                    <Show when={!props.codex}>
                      <p>{t("app.work.codex")}</p>
                    </Show>
                    <Show when={allowed("start") && props.codex}>
                      <Button
                        disabled={locked() || dirty() || !validScope() || !validBudget()}
                        onClick={() =>
                          void send({ kind: "start", taskIds: scope().map((item) => item.id), budgetMinutes: budget() })
                        }
                      >
                        {t("app.work.start")}
                      </Button>
                    </Show>
                    <Button variant="ghost" onClick={() => setPreview(false)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                </div>
              </Show>
              <Show
                when={mission()}
                fallback={
                  <Show when={!preview()}>
                    <div class="studio-plan-card">
                      <h3>{t("app.work.none")}</h3>
                      <p>{t("app.work.missionGuide")}</p>
                      <p>
                        {t("app.work.target")} · {props.title} · {props.model}
                      </p>
                      <Show when={!props.codex}>
                        <p>{t("app.work.codex")}</p>
                      </Show>
                      <div class="studio-plan-line">
                        <Button variant="outline" onClick={() => setTab(snapshot().version ? "tasks" : "prd")}>
                          {t(snapshot().version ? "app.work.tasks" : "app.work.prd")}
                        </Button>
                        <Show when={selected().length && allowed("start")}>
                          <Button
                            disabled={locked() || dirty()}
                            onClick={() => {
                              setEnteredBudget(undefined);
                              setPreview(true);
                            }}
                          >
                            {t("app.work.scopePreview")} · {scope().length}
                          </Button>
                        </Show>
                      </div>
                    </div>
                  </Show>
                }
              >
                {(run) => (
                  <>
                    <div class="studio-plan-line">
                      <Badge>{t(states[run().state])}</Badge>
                      <span>{t("app.work.attempt", { number: run().attempt })}</span>
                      <span>
                        {t("app.work.elapsed", {
                          seconds: Math.floor(run().elapsedMs / 1000),
                          minutes: currentBudget(),
                        })}
                      </span>
                    </div>
                    <Show when={run().waitReason}>{(reason) => <strong>{t(reasons[reason()])}</strong>}</Show>
                    <Show when={allowed("resume") && editBudget()}>{budgetField()}</Show>
                    <For each={run().taskIds}>
                      {(id, index) => (
                        <p>
                          <Show when={index() === run().index}>
                            <Badge>{t("app.work.current")}</Badge>
                          </Show>{" "}
                          {id} · {items().find((item) => item.id === id)?.title}
                          <Show when={snapshot().acceptedOutputs?.[index()]}>
                            {(digest) => (
                              <span>
                                <br />
                                {t("app.work.acceptedOutput")} · {digest()}
                              </span>
                            )}
                          </Show>
                          <Show when={items().find((item) => item.id === id)}>
                            {(item) => (
                              <span>
                                <br />
                                {criteriaFor(item())}
                              </span>
                            )}
                          </Show>
                        </p>
                      )}
                    </For>
                    <Show when={run().buildOutcome}>{(outcome) => <p>{t(buildOutcomes[outcome()])}</p>}</Show>
                    <Show when={run().historySaved !== undefined}>
                      <p>{t(run().historySaved ? "app.work.savedHistory" : "app.work.missedHistory")}</p>
                    </Show>
                    <Show when={run().evidence}>
                      {(evidence) => (
                        <div class="studio-plan-card">
                          <h3>{t("app.work.evidence")}</h3>
                          <Show when={evidence().stale}>
                            <p role="alert">{t("app.work.staleEvidence")}</p>
                          </Show>
                          <p>{evidence().files.join(", ")}</p>
                          <p>
                            {t("app.work.result")} · {evidence().outputDigest}
                          </p>
                        </div>
                      )}
                    </Show>
                    <div class="studio-plan-line">
                      <For each={controls}>
                        {(kind) => (
                          <Show when={allowed(kind)}>
                            <Button
                              variant="outline"
                              disabled={locked() || dirty() || (kind === "resume" && editBudget() && !validBudget())}
                              onClick={() => {
                                if (kind === "resume" && editBudget() && budget() !== currentBudget())
                                  void send({ kind: "resume", budgetMinutes: budget() });
                                else void send({ kind });
                              }}
                            >
                              {t(controlKeys[kind])}
                            </Button>
                          </Show>
                        )}
                      </For>
                      <Show when={allowed("review") && run().waitReason === "review"}>
                        <label class="studio-confirm" for={`check-${snapshot().agentId}`}>
                          <Checkbox
                            id={`check-${snapshot().agentId}`}
                            checked={confirmed()}
                            onChange={(event) => setConfirmed(event.currentTarget.checked)}
                          />
                          {t(run().index === run().taskIds.length - 1 ? "app.work.integration" : "app.work.confirm")}
                        </label>
                        <Button
                          disabled={locked() || dirty() || !confirmed() || run().evidence?.stale === true}
                          onClick={() => void send({ kind: "review", accept: true })}
                        >
                          {t("app.work.accept")}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={locked() || dirty()}
                          onClick={() => void send({ kind: "review", accept: false })}
                        >
                          {t("app.work.reject")}
                        </Button>
                      </Show>
                    </div>
                  </>
                )}
              </Show>
              <div class="studio-plan-line">
                <Button variant="outline" disabled={locked() || dirty()} onClick={() => void send({ kind: "read" })}>
                  {t("app.work.reload")}
                </Button>
                <Show when={props.onHistory}>
                  <Button variant="outline" disabled={dirty()} onClick={() => props.onHistory?.()}>
                    {t("app.gameStudio.history")}
                  </Button>
                </Show>
              </div>
            </Show>
          </div>
        </div>
        <div class="studio-plan-actions">
          <Show when={tab() === "prd" && allowed("approve") && !matchesApproval()}>
            <Button
              disabled={
                locked() || taskDirty() || !prd().requirements.length || matchesApproval() || !prd().overview.trim()
              }
              onClick={() => void approveAndPropose()}
            >
              {t(canGenerate() ? "app.work.approveAndPropose" : "app.work.approve")}
            </Button>
          </Show>
          <Show when={dirty() && !editing()}>
            <Button disabled={locked() || !!editing()} onClick={save}>
              {t("common.save")}
            </Button>
          </Show>
          <Show
            when={
              canGenerate() &&
              (!dirty() || pending() === "generate") &&
              tab() !== "run" &&
              (tab() !== "prd" || !prd().overview.trim() || pending() === "generate") &&
              !editing() &&
              !snapshot().archived &&
              snapshot().sequence > 0
            }
          >
            <Show
              when={pending() === "generate" && allowed("cancel")}
              fallback={
                <>
                  <Show
                    when={tab() === "overview" || tab() === "prd"}
                    fallback={
                      <Button
                        disabled={locked() || !matchesApproval()}
                        onClick={() => void send({ kind: "generate", target: "items" })}
                      >
                        {t("app.work.generateTasks")}
                      </Button>
                    }
                  >
                    <Button
                      variant={prd().overview.trim() ? "outline" : "default"}
                      disabled={locked() || !brief().trim()}
                      onClick={() => void send({ kind: "generate", target: "prd" }, "prd")}
                    >
                      {t("app.work.generate")}
                    </Button>
                  </Show>
                  <span>{t("app.work.privacy")}</span>
                </>
              }
            >
              <Button variant="outline" onClick={() => void send({ kind: "cancel" })}>
                {t("common.cancel")}
              </Button>
            </Show>
          </Show>
          <Show when={selected().length && tab() !== "run" && allowed("start") && !editing()}>
            <Button
              disabled={locked() || dirty()}
              onClick={() => {
                setEnteredBudget(undefined);
                setPreview(true);
                setTab("run");
              }}
            >
              {t("app.work.scopePreview")} · {scope().length}
            </Button>
            <Button variant="ghost" onClick={() => pick([])}>
              {t("app.work.clear")}
            </Button>
          </Show>
          <Show when={pending()}>
            <span role="status">{t("app.work.pending")}</span>
          </Show>
        </div>
      </div>
    </section>
  );
}

const buildOutcomes = {
  timeout: "app.work.timeout",
  unavailable: "app.work.unavailable",
  failed: "app.work.build",
  unchanged: "app.work.sameOutput",
  changed: "app.work.staleEvidence",
  passed: "app.work.passed",
} as const;
const states = {
  queued: "app.work.queued",
  running: "app.work.running",
  checking: "app.work.checking",
  waiting: "app.work.waiting",
  failed: "app.work.failed",
  stopping: "app.work.stopping",
  stopped: "app.work.stopped",
  done: "app.work.done",
} as const;
const reasons = {
  paused: "app.work.paused",
  review: "app.work.review",
  unknown_outcome: "app.work.unknown_outcome",
  busy: "app.work.busy",
  limit: "app.work.limit",
  access: "app.work.access",
  build: "app.work.build",
  delivery: "app.work.delivery",
} as const;
const controls = ["pause", "resume", "stop", "retry"] as const;
const controlKeys = {
  pause: "app.work.pause",
  resume: "app.work.resume",
  stop: "app.work.stop",
  retry: "common.retry",
} as const;
const fields = ["title", "phase", "feature", "subfeature", "instructions", "criteria"] as const;
const priorities = ["P0", "P1", "P2"] as const;
const taskKinds = {
  build: "app.work.implement",
  test: "app.work.test",
  research: "app.work.research",
  design: "app.work.design",
  documentation: "app.work.documentation",
} as const;
function TaskEditor(props: { item: ProjectItem; onCancel: () => void; onApply: (value: ProjectItem) => void }) {
  const { t } = useText();
  const initial = untrack(() => props.item);
  const [value, setValue] = createSignal(initial);
  const [dependencies, setDependencies] = createSignal(initial.dependencies.join(", "));
  const [sources, setSources] = createSignal(initial.requirementIds.join(", "));
  const ids = (input: string) =>
    input
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
  return (
    <div class="studio-plan-card">
      <strong>{value().id}</strong>
      <For each={fields}>
        {(field) => (
          <label>
            {t(keys[field])}
            <Input value={value()[field]} onValueChange={(text) => setValue({ ...value(), [field]: text })} />
          </label>
        )}
      </For>
      <label>
        {t("app.work.dependencies")}
        <Input value={dependencies()} onValueChange={setDependencies} />
      </label>
      <label>
        {t("app.work.sources")}
        <Input value={sources()} onValueChange={setSources} />
      </label>
      <div class="studio-plan-line">
        <For each={PROJECT_TASK_KINDS}>
          {(kind) => (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={(value().taskKind ?? "build") === kind ? "true" : "false"}
              onClick={() => setValue({ ...value(), taskKind: kind })}
            >
              {t(taskKinds[kind])}
            </Button>
          )}
        </For>
      </div>
      <div class="studio-plan-line">
        {t("app.work.priority")}
        <For each={priorities}>
          {(priority) => (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={priority === value().priority ? "true" : "false"}
              onClick={() => setValue({ ...value(), priority })}
            >
              {priority}
            </Button>
          )}
        </For>
      </div>
      <div class="studio-plan-line">
        <Button
          disabled={!value().title.trim() || !value().criteria.trim()}
          onClick={() =>
            props.onApply({
              ...value(),
              manual: true,
              dependencies: ids(dependencies()),
              requirementIds: ids(sources()),
            })
          }
        >
          {t("common.done")}
        </Button>
        <Button variant="ghost" onClick={props.onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
