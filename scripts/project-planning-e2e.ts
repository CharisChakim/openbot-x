import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  decodeProjectWorkResult,
  emptyProjectPrd,
  isProjectWorkRequest,
  type ProjectItem,
  type ProjectWorkRequest,
  type ProjectWorkResult,
} from "@openbot/contracts/project-work";
import { Effect } from "effect";
import { migrateOpenBotDatabase } from "../src/backend/openbot-database-schema";
import { ProjectWorkStore } from "../src/backend/project-work";

const output = resolve(import.meta.dirname, "../.openbot-build/project-planning-e2e");
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "run-"));
const path = join(root, "openbot.db");
function open() {
  const db = new DatabaseSync(path);
  migrateOpenBotDatabase(db);
  return db;
}
let db = open();
const agentId = "studio";
const savedSecret = 'fixture"key\\private';
let access = true;
const actor = { id: "editor", canView: () => access, canEdit: () => access };
const reader = { id: "viewer", canView: () => true, canEdit: () => false };
const prd = {
  ...emptyProjectPrd(),
  overview: "Order management",
  requirements: [{ id: "R1", title: "Save a draft", criteria: "A draft survives restart." }],
};
const task = (n: number): ProjectItem => ({
  id: `T${n}`,
  phase: `Phase ${Math.ceil(n / 50)}`,
  feature: "Orders",
  subfeature: "Drafts",
  title: `Task ${n}`,
  criteria: `Reopen ${n}`,
  instructions: "Save a draft",
  priority: "P1",
  dependencies: n === 1 ? [] : [`T${n - 1}`],
  requirementIds: ["R1"],
  manual: false,
  taskKind: "build",
});
let generate = (_prompt: string): Effect.Effect<string, unknown> => Effect.succeed(JSON.stringify(prd));
function create() {
  return new ProjectWorkStore({
    database: { connection: db },
    redact: (text) => text.replaceAll(savedSecret, "[redacted]"),
    workspace: () => root,
    generate: (_, prompt) => generate(prompt),
  });
}
let store = create();
const base = (id = agentId) => ({ agentId: id, expectedSequence: store.read(id).sequence, requestId: randomUUID() });
async function run(input: ProjectWorkRequest, user = actor) {
  return decodeProjectWorkResult(await Effect.runPromise(store.handle(input, user)));
}
function ok(result: ProjectWorkResult) {
  assert.equal(result.kind, "ok", JSON.stringify(result.kind === "error" ? result.code : null));
  return result.project;
}
const checks: string[] = [];
try {
  const request = { ...base(), kind: "save" as const, brief: "Build an order form", prd: emptyProjectPrd() };
  assert.equal(ok(await run(request)).sequence, 1);
  assert.equal(ok(await run(request)).sequence, 1);
  assert.deepEqual(await run({ ...request, brief: "Different" }), { kind: "error", code: "conflict" });
  assert.deepEqual(await run({ ...request, requestId: "stale" }), { kind: "error", code: "conflict" });
  assert.deepEqual(await run({ ...request, ...base() }, reader), { kind: "error", code: "access" });
  assert.deepEqual(ok(await run({ agentId, kind: "read" }, reader)).operations, ["read"]);
  db.close();
  db = open();
  store = create();
  assert.equal(ok(await run(request)).brief, request.brief);
  checks.push("create, retry, conflict, read-only actor, restart");
  const fakeSecret = `sk-proj-${"a".repeat(88)}`;
  const redacted = ok(
    await run({ ...base(), kind: "save", brief: `Example ${fakeSecret} ${savedSecret}`, prd: emptyProjectPrd() }),
  );
  assert.ok(!redacted.brief.includes(savedSecret) && !redacted.brief.includes(fakeSecret));
  generate = (prompt) => {
    assert.ok(!prompt.includes(fakeSecret));
    assert.ok(!prompt.includes(JSON.stringify(savedSecret).slice(1, -1)));
    return Effect.succeed(JSON.stringify({ ...prd, stack: savedSecret }));
  };
  assert.equal(ok(await run({ ...base(), kind: "generate", target: "prd" })).prd.stack, "[redacted]");
  assert.equal(store.read(agentId).prd.stack, "[redacted]");
  generate = () => Effect.succeed(JSON.stringify(prd));
  const generated = ok(await run({ ...base(), kind: "generate", target: "prd" }));
  assert.deepEqual(generated.prd, prd);
  assert.equal(generated.version, 0);
  generate = () => Effect.succeed("{}");
  assert.deepEqual(await run({ ...base(), kind: "generate", target: "prd" }), { kind: "error", code: "generation" });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<string>();
  generate = () =>
    Effect.promise(() => {
      started.resolve();
      return release.promise;
    });
  const inflight = run({ ...base(), kind: "generate", target: "prd" });
  await started.promise;
  ok(await run({ ...base(), kind: "cancel" }));
  release.resolve(JSON.stringify({ ...prd, overview: "cancelled" }));
  assert.deepEqual(await inflight, { kind: "error", code: "cancelled" });
  assert.deepEqual(store.read(agentId).prd, prd);
  generate = () =>
    Effect.sync(() => {
      access = false;
      return JSON.stringify(prd);
    });
  assert.deepEqual(await run({ ...base(), kind: "generate", target: "prd" }), { kind: "error", code: "access" });
  assert.deepEqual(await run({ agentId, kind: "read" }), { kind: "error", code: "access" });
  access = true;
  checks.push("structured PRD, redaction, malformed response, cancellation, revoked access");
  const requirements = Array.from({ length: 5 }, (_, i) => ({
    id: `R${i + 1}`,
    title: `Item ${i}`,
    criteria: `Verify ${i}`,
  }));
  ok(await run({ ...base("batch"), kind: "save", brief: "Large", prd: { ...prd, requirements } }));
  ok(await run({ ...base("batch"), kind: "approve" }));
  let calls = 0;
  generate = () => {
    calls++;
    return calls === 1 ? Effect.succeed(JSON.stringify({ items: [task(1)] })) : Effect.fail("offline");
  };
  assert.deepEqual(await run({ ...base("batch"), kind: "generate", target: "items" }), {
    kind: "error",
    code: "generation",
  });
  assert.equal(calls, 2);
  assert.equal(store.read("batch").proposal, null);
  db.close();
  db = open();
  store = create();
  generate = (prompt) => {
    assert.ok(prompt.includes("B4-"));
    return Effect.succeed(JSON.stringify({ items: [{ ...task(2), requirementIds: ["R5"] }] }));
  };
  const resumed = ok(await run({ ...base("batch"), kind: "generate", target: "items" }));
  assert.deepEqual(
    resumed.proposal?.map((item) => item.id),
    ["T1", "T2"],
  );
  checks.push("resume after interruption without replacing the previous batch");
  ok(await run({ ...base(), kind: "approve" }));
  for (const count of [65, 111, 431]) {
    const items = Array.from({ length: count }, (_, i) => task(i + 1));
    generate = () => Effect.succeed(JSON.stringify({ items }));
    const proposed = ok(await run({ ...base(), kind: "generate", target: "items" }));
    assert.deepEqual(proposed.proposal, items);
    const synced = ok(await run({ ...base(), kind: "sync", items }));
    assert.equal(synced.items.length, count);
  }
  const mailbox = db
    .prepare(
      "SELECT (SELECT COUNT(*) FROM projection_deliveries) AS deliveries,(SELECT COUNT(*) FROM projection_threads) AS threads",
    )
    .get();
  assert.deepEqual({ ...mailbox }, { deliveries: 0, threads: 0 });
  assert.equal(
    isProjectWorkRequest({
      ...base(),
      kind: "edit",
      items: Array.from({ length: 128 }, (_, index) => ({ ...task(index + 1), instructions: "界".repeat(1500) })),
    }),
    false,
  );
  assert.deepEqual(await run({ ...base(), kind: "edit", items: [{ ...task(1), dependencies: ["T2"] }, task(2)] }), {
    kind: "error",
    code: "invalid",
  });
  assert.deepEqual(await run({ ...base(), kind: "edit", items: [task(2)] }), { kind: "error", code: "invalid" });
  assert.equal(
    isProjectWorkRequest({ ...base(), kind: "edit", items: Array.from({ length: 513 }, (_, i) => task(i + 1)) }),
    false,
  );
  const manual = { ...task(1), manual: true, title: "My draft" };
  ok(await run({ ...base(), kind: "edit", items: [manual, task(2)] }));
  generate = () => Effect.succeed(JSON.stringify({ items: [task(1), task(2)] }));
  const result = ok(await run({ ...base(), kind: "generate", target: "items" }));
  assert.equal(result.proposal?.[0]?.title, manual.title);
  checks.push("65, 111, 431 tasks, malformed dependencies, cycles, bounds, manual changes");
  const revisedCriteria = {
    ...prd,
    requirements: prd.requirements.map((r) => ({ ...r, criteria: "Keep saved stock on restart" })),
  };
  const revised = ok(await run({ ...base(), kind: "save", brief: result.brief, prd: revisedCriteria }));
  assert.equal(revised.proposal, null);
  assert.deepEqual(await run({ ...base(), kind: "sync", items: result.proposal ?? [] }), {
    kind: "error",
    code: "stale",
  });
  assert.deepEqual(await run({ ...base(), kind: "start", taskIds: ["T1"] }), { kind: "error", code: "stale" });
  assert.equal(store.read(agentId).mission, null);
  checks.push("Editing acceptance criteria clears the proposal and blocks stale sync and Mission start");
  for (let revision = 2; revision <= 34; revision++) {
    ok(await run({ ...base(), kind: "save", brief: "Updated", prd: { ...prd, overview: `Revision ${revision}` } }));
    ok(await run({ ...base(), kind: "approve" }));
  }
  const latest = ok(await run({ kind: "read", agentId }));
  assert.equal(latest.versions.length, 32);
  const older = ok(await run({ kind: "read", agentId, beforeVersion: 3 }));
  assert.deepEqual(
    older.versions.map((v) => v.version),
    [1, 2],
  );
  assert.deepEqual(older.versions[0]?.prd, prd);
  assert.deepEqual(await run({ ...base(), kind: "start", taskIds: ["T1"] }), { kind: "error", code: "stale" });
  ok(await run({ ...base(), kind: "sync", items: latest.items }));
  assert.deepEqual(await run({ ...base(), kind: "start", taskIds: ["T2"] }), { kind: "error", code: "invalid" });
  checks.push("immutable paged revisions, stale backlog, missing prerequisite");
  const requestStart = { ...base(), kind: "start" as const, taskIds: ["T2", "T1"] };
  const start = ok(await run(requestStart));
  assert.equal(ok(await run(requestStart)).mission?.id, start.mission?.id);
  assert.deepEqual(await run({ ...requestStart, requestId: randomUUID() }), { kind: "error", code: "conflict" });
  ok(await run({ ...base("batch"), kind: "sync", items: [task(1)] }));
  assert.deepEqual(await run({ ...base("batch"), kind: "start", taskIds: ["T1"] }), { kind: "error", code: "busy" });
  assert.deepEqual(start.mission?.taskIds, ["T1", "T2"]);
  assert.ok(start.mission);
  assert.deepEqual(await run({ ...base(), kind: "review", accept: true }), { kind: "error", code: "invalid" });
  assert.deepEqual(await run({ ...base(), kind: "retry" }), { kind: "error", code: "invalid" });
  assert.deepEqual(await run({ ...base(), kind: "edit", items: [] }), { kind: "error", code: "busy" });
  const evidence = {
    inputDigest: "a".repeat(64),
    outputDigest: "a".repeat(64),
    files: ["index.html"],
    completedAt: Date.now(),
  };
  assert.equal(
    store.transition(agentId, start.sequence, { ...start.mission, state: "waiting", waitReason: "review", evidence }),
    true,
  );
  assert.equal(store.transition(agentId, start.sequence, start.mission), false);
  const review = { ...base(), kind: "review" as const, accept: true };
  const next = ok(await run(review));
  assert.equal(next.mission?.index, 1);
  assert.equal(ok(await run(review)).mission?.index, 1);
  assert.equal(next.mission?.evidence, null);
  assert.ok(next.mission);
  assert.equal(
    store.transition(agentId, next.sequence, { ...next.mission, state: "waiting", waitReason: "review", evidence }),
    true,
  );
  assert.equal(ok(await run({ ...base(), kind: "review", accept: true })).mission?.state, "done");
  assert.equal(db.prepare("SELECT * FROM studio_project_events WHERE operation='accepted'").all().length, 2);
  assert.equal(db.prepare("SELECT * FROM studio_mission_inputs").all().length, 1);
  assert.deepEqual(store.activeAgentIds(), []);
  const unrelated = ok(await run({ ...base(), kind: "edit", items: [manual, task(2), task(3)] }));
  assert.ok(!unrelated.mission?.evidence?.stale);
  const changed = {
    ...latest.prd,
    requirements: [{ id: "R1", title: "Save a draft", criteria: "Save a dated copy." }],
  };
  ok(await run({ ...base(), kind: "save", brief: "Revise", prd: changed }));
  assert.equal(ok(await run({ ...base(), kind: "approve" })).mission?.evidence?.stale, true);
  assert.equal(ok(await run({ kind: "read", agentId })).mission?.evidence?.stale, true);
  checks.push("evidence remains valid for unrelated work and becomes stale on changed criteria");
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM studio_project_events").all()).includes(fakeSecret), false);
  ok(await run({ ...base(), kind: "archive" }));
  assert.deepEqual(await run({ ...base(), kind: "approve" }), { kind: "error", code: "access" });
  assert.equal(ok(await run({ ...base(), kind: "restore" })).items[0]?.title, manual.title);
  checks.push("scope order, approval, immutable inputs, review receipts, archive and restore");
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(
      { checks, mailbox, taskCounts: [65, 111, 431], versions: latest.version, reviewed: next.mission.index + 1 },
      null,
      2,
    ),
  );
  process.stdout.write(checks.join("\n"));
} finally {
  db.close();
}
