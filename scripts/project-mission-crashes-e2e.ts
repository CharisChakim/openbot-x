import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { GAME_STUDIO_PROFILE } from "@openbot/contracts/game-studio";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { emptyProjectPrd, type ProjectWorkRequest } from "@openbot/contracts/project-work";
import { Clock, Deferred, Duration, Effect } from "effect";
import { GameBuildFailed, type GameBuildHost } from "../src/backend/agent/game-build";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const out = resolve(import.meta.dirname, "../.openbot-build/project-mission-crashes-e2e");
const cuts = ["before-enqueue", "after-enqueue", "after-write", "checking"] as const;
type Cut = (typeof cuts)[number];
type Scenario = Cut | "refused" | "failed" | "timeout" | "history" | "reopen";
const actor = { id: "local", canView: () => true, canEdit: () => true };
const html = "<!doctype html><html><body>Saved by the first turn</body></html>";
const checkpoint = (root: string) => join(root, "checkpoint");
const dispatches = (root: string) => join(root, "dispatches.jsonl");

async function createProfile(root: string, scenario: Scenario) {
  await mkdir(join(root, "home"));
  await writeFile(
    join(root, "codex.cjs"),
    fakeCodexProgram({
      logPath: dispatches(root),
      setup: 'process.stdin.once("end",()=>process.exit(0));',
      cases: `
      case "thread/name/set":return reply(message,{});
      case "turn/start":{
        const turnId=startTurn(message,require("node:crypto").randomUUID());
        log({turnId});
        if(${scenario === "refused"}) return setImmediate(()=>{
          const error={message:"Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",codexErrorInfo:"contextWindowExceeded",additionalDetails:null};
          write({method:"error",params:{threadId:params.threadId,turnId,error,willRetry:false}});
          write({method:"turn/completed",params:{threadId:params.threadId,turn:{id:turnId,status:"failed",error}}});
        });
        require("node:fs").writeFileSync(require("node:path").join(params.cwd,"index.html"),${JSON.stringify(html)});
        if(${scenario === "after-write"}) return;
        return setImmediate(()=>finish(params.threadId,turnId));
      }`,
    }),
    { mode: 0o755 },
  );
  if (process.platform === "win32") await writeFile(join(root, "codex.cmd"), '@node "%~dp0codex.cjs" %*\r\n');
}

async function openHost(root: string, scenario: Scenario) {
  const data = join(root, "profile");
  const home = join(root, "home");
  process.env.HOME = home;
  process.env.CODEX_HOME = join(home, ".codex");
  process.env.OPENBOT_CODEX_PATH = join(root, process.platform === "win32" ? "codex.cmd" : "codex.cjs");
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");
  const { runCauseEffect: run } = await import("../src/backend/effect-boundary");
  const { threeGameHost } = await import("../src/main/three-game-builder");
  const database = new OpenBotDatabase(data);
  const store = new AgentStore(data, home, database);
  const mailbox = new MailboxStore(data, store.sharedRoot, database);
  const hold = Effect.andThen(
    Effect.sync(() => writeFileSync(checkpoint(root), scenario)),
    Effect.never,
  );
  if (scenario === "before-enqueue" || scenario === "after-enqueue") {
    const enqueue = mailbox.enqueue.bind(mailbox);
    mailbox.enqueue = (input) => {
      if (!input.idempotencyKey?.startsWith("mission:")) return enqueue(input);
      return scenario === "before-enqueue" ? hold : Effect.andThen(enqueue(input), hold);
    };
  }
  const gameBuild: GameBuildHost = threeGameHost(join(root, "unused.js"));
  if (scenario === "checking") gameBuild.build = () => hold;
  if (scenario === "failed")
    gameBuild.build = () => Effect.fail(new GameBuildFailed({ problem: "broken", reason: "Fixture build failed." }));
  if (scenario === "timeout") {
    const started = Deferred.makeUnsafe<void>();
    gameBuild.build = () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never);
    const save = store.studioHistory.saveResult.bind(store.studioHistory);
    store.studioHistory.saveResult = (id, when, messageId, build = Effect.void) =>
      save(
        id,
        when,
        messageId,
        Effect.clockWith((clock) =>
          build.pipe(
            Effect.provideService(Clock.Clock, {
              currentTimeMillis: clock.currentTimeMillis,
              currentTimeNanos: clock.currentTimeNanos,
              monotonicTimeNanos: clock.monotonicTimeNanos,
              currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
              currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
              monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
              sleep: (duration) =>
                Duration.toMillis(duration) === 240_000 ? Deferred.await(started) : clock.sleep(duration),
            }),
          ),
        ),
      );
  }
  const service = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((id) => id !== "codex"),
    gameBuild,
  });
  await run(service.initialize());
  const request = async (input: ProjectWorkRequest) => {
    const result = await run(service.projectWork(input, actor));
    assert.equal(result.kind, "ok");
    return result.project;
  };
  const close = async () => {
    await run(service.stop());
    database.close();
  };
  const idFile = join(root, "agent");
  if (scenario !== "reopen") {
    const agent = await run(
      service.createAgent({
        name: "Recovery",
        description: GAME_STUDIO_PROFILE,
        avatarSeed: "recovery",
        avatarHue: null,
        initialMessage: "Recovery",
        quietStart: true,
        operationId: randomUUID(),
      }),
    );
    const agentId = agent.id;
    await writeFile(idFile, agentId);
    if (scenario === "history") {
      const path = store.studioHistory.folder(agentId);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "Not a directory");
    }
    const stamp = (expectedSequence: number) => ({ agentId, expectedSequence, requestId: randomUUID() });
    const item = { id: "feature", title: "Write a page", criteria: "A single HTML file exists." };
    const draft = await request({
      kind: "save",
      ...stamp(0),
      brief: item.title,
      prd: { ...emptyProjectPrd(), overview: item.title, requirements: [item] },
    });
    const approved = await request({ kind: "approve", ...stamp(draft.sequence) });
    const synced = await request({
      kind: "sync",
      ...stamp(approved.sequence),
      items: [
        {
          ...item,
          id: "write",
          priority: "P0",
          manual: false,
          phase: "First",
          feature: "Page",
          subfeature: "",
          instructions: item.title,
          dependencies: [],
          requirementIds: [item.id],
        },
      ],
    });
    await request({ kind: "start", ...stamp(synced.sequence), taskIds: ["write"] });
  }
  const agentId = await readFile(idFile, "utf8");
  const agent = store.get(agentId);
  assert.ok(agent);
  const snapshot = async () => (await request({ kind: "read", agentId })).mission;
  return { snapshot, close, page: join(agent.workspacePath, "index.html"), request, agentId };
}

async function reachCut(root: string, scenario: Cut) {
  const host = await openHost(root, scenario);
  if (scenario === "after-write") {
    await waitFor("persisted active turn", async () => (await host.snapshot())?.turnId && existsSync(host.page));
    assert.equal(await readFile(host.page, "utf8"), html);
    await writeFile(checkpoint(root), scenario);
  }
  await new Promise<void>(() => {});
}

async function crash(root: string, scenario: Cut) {
  const child = spawn(process.execPath, [import.meta.filename, scenario, root], {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  const exit = once(child, "exit");
  let stderr = "";
  child.stderr?.on("data", (chunk) => {
    stderr = (stderr + String(chunk)).slice(-2000);
  });
  try {
    await waitFor(
      scenario,
      () => {
        assert.equal(child.exitCode, null, stderr);
        return existsSync(checkpoint(root));
      },
      60000,
    );
    assert.equal(await readFile(checkpoint(root), "utf8"), scenario);
  } finally {
    if (child.exitCode === null && child.signalCode === null) assert.ok(child.kill("SIGKILL"));
    await exit;
  }
  assert.ok(child.signalCode === "SIGKILL" || child.exitCode !== 0);
}

async function runScenario(scenario: Exclude<Scenario, "reopen">) {
  const root = await realpath(await mkdtemp(join(out, `${scenario}-`)));
  await createProfile(root, scenario);
  const cut = cuts.find((name) => name === scenario);
  if (cut) await crash(root, cut);
  const host = await openHost(root, cut ? "reopen" : scenario);
  try {
    const mission = await waitFor(
      scenario,
      async () => {
        const m = await host.snapshot();
        return m && (m.state === "waiting" || m.state === "failed") && m;
      },
      30000,
    );
    const calls = existsSync(dispatches(root))
      ? (await readFile(dispatches(root), "utf8")).trim().split("\n").length
      : 0;
    assert.equal(calls, scenario === "before-enqueue" ? 0 : 1);
    if (scenario !== "before-enqueue" && scenario !== "refused") assert.equal(await readFile(host.page, "utf8"), html);
    if (scenario === "before-enqueue" || scenario === "after-write") {
      assert.equal(mission.waitReason, "unknown_outcome");
      assert.equal(mission.evidence, null);
    } else if (scenario === "refused") {
      assert.equal(mission.state, "failed");
      assert.equal(mission.waitReason, "delivery");
      assert.equal(mission.attempt, 1);
      assert.equal(mission.evidence, null);
    } else if (scenario === "failed" || scenario === "timeout") {
      assert.equal(mission.state, "failed");
      assert.equal(mission.buildOutcome, scenario);
      assert.equal(mission.evidence, null);
    } else {
      assert.equal(mission.waitReason, "review");
      assert.equal(mission.buildOutcome, "passed");
      assert.ok(mission.evidence && !mission.evidence.stale);
      if (scenario === "history") assert.equal(mission.historySaved, false);
    }
    return {
      scenario,
      forcedExit: !!cut,
      calls,
      state: mission.state,
      waitReason: mission.waitReason,
      build: mission.buildOutcome,
      history: mission.historySaved,
    };
  } finally {
    await host.close();
  }
}

await mkdir(out, { recursive: true });
const cut = cuts.find((name) => name === process.argv[2]);
if (cut) {
  const root = process.argv[3];
  assert.ok(root && dirname(root) === (await realpath(out)));
  await reachCut(root, cut);
} else {
  const results = [];
  for (const scenario of [...cuts, "failed", "timeout", "history", "refused"] as const) {
    const result = await runScenario(scenario);
    results.push(result);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
  await writeFile(join(out, "report.json"), JSON.stringify({ passed: true, results }, null, 2));
}
