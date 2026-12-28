import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { GAME_STUDIO_PROFILE } from "@openbot/contracts/game-studio";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { emptyProjectPrd, type ProjectItem, type ProjectWorkRequest } from "@openbot/contracts/project-work";
import { chromium } from "playwright-core";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const out = resolve(import.meta.dirname, "../.openbot-build/project-missions-e2e");
await mkdir(out, { recursive: true });
const root = await realpath(await mkdtemp(join(out, "run-")));
const home = join(root, "home");
const data = join(root, "profile");
await mkdir(home);
const log = join(root, "turns.jsonl");
const fake = join(root, "codex.cjs");
const gate = join(root, "release-turn");
const examplePage = String.raw`<!doctype html>
<html lang="en"><body><h1>Mission orders</h1>
<label>From <input type="date" id="from" value="2026-01-02"></label>
<label>To <input type="date" id="to" value="2026-01-03"></label>
<button id="download">Export</button><output></output>
<script>
const orders=[["101","2026-01-01","Ada"],["102","2026-01-02","Lee, Sam"],["103","2026-01-03","Jo"]];
const start=document.querySelector("#from"), end=document.querySelector("#to"), button=document.querySelector("button");
const selected=()=>orders.filter(row=>row[1]>=start.value && row[1]<=end.value);
function update(){button.disabled=selected().length===0;document.querySelector("output").textContent=button.disabled?"No orders":selected().length+" orders";}
start.oninput=end.oninput=update;
update();
button.onclick=()=>{
 const rows=[["id","date","customer"],...selected()];
 const csv=rows.map(row=>row.map(value=>value.includes(",")?'"'+value+'"':value).join(",")).join("\r\n");
 const link=document.createElement("a");
 link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));
 link.download="orders-"+start.value+"-"+end.value+".csv";
 link.click();
};
</script></body></html>`;

async function verifyCsv(source: string) {
  const executablePath = [
    process.env.BROWSER_EXECUTABLE,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    chromium.executablePath(),
  ].find((path) => path && existsSync(path));
  assert.ok(executablePath, "Set BROWSER_EXECUTABLE to the Chromium binary.");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(source);
    const download = async (expected: string, rows: string[]) => {
      const pending = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export" }).click();
      const file = await pending;
      assert.equal(file.suggestedFilename(), expected);
      await file.saveAs(join(out, expected));
      assert.deepEqual((await readFile(join(out, expected), "utf8")).split("\r\n"), ["id,date,customer", ...rows]);
    };
    await download("orders-2026-01-02-2026-01-03.csv", ['102,2026-01-02,"Lee, Sam"', "103,2026-01-03,Jo"]);
    await page.getByLabel("From").fill("2026-01-03");
    await download("orders-2026-01-03-2026-01-03.csv", ["103,2026-01-03,Jo"]);
    await page.getByLabel("From").fill("2026-01-04");
    assert.equal(await page.getByRole("button", { name: "Export" }).isDisabled(), true);
    assert.equal(await page.getByRole("status").textContent(), "No orders");
  } finally {
    await browser.close();
  }
}
await writeFile(
  fake,
  fakeCodexProgram({
    logPath: log,
    setup:
      'config.config.mcp_servers.external={command:"unused"};config.config.plugins={"demo@example":{enabled:true}};',
    onMessage: `if(message.method==="thread/start" || message.method==="thread/resume"){
      const p=message.params,c=p.config;
      require("node:fs").appendFileSync(${JSON.stringify(join(root, "threads.jsonl"))},JSON.stringify({sandbox:p.sandbox,approval:p.approvalPolicy,tools:p.dynamicTools?.length,mcp:c.mcp_servers?.external?.enabled,web:c.web_search,plugin:c["plugins.demo@example.enabled"],network:c.sandbox_workspace_write?.network_access})+"\\n");
    }`,
    cases: `
case "thread/start":return reply(message,{thread:{id:require("node:crypto").randomUUID(),turns:[]}});
case "thread/archive":
case "thread/name/set":return reply(message,{});
case "turn/start": {
 const turnId=startTurn(message,require("node:crypto").randomUUID());
 const input=inputText(message);
 const text=input.slice(input.lastIndexOf("App Studio Mission item"));
 if(params.approvalPolicy==="never" && text.includes("App Studio Mission item")) {
   log({turnId,sandbox:params.sandboxPolicy,approval:params.approvalPolicy});
   if (text.includes("hold turn")) return;
   if (text.includes("omit output")) return callTool(params.threadId,turnId,"list_agents",{});
   const fs=require("node:fs");
   const page=require("node:path").join(params.cwd,"index.html");
   fs.writeFileSync(page,${JSON.stringify(examplePage)});
   if(text.includes("pause point")){
     fs.appendFileSync(page,"\\n");
     const gate=${JSON.stringify(gate)};
     const resume=()=>{if(!fs.existsSync(gate))return;watcher.close();finish(params.threadId,turnId,"Done.");};
     const watcher=fs.watch(require("node:path").dirname(gate),resume);
     resume();
     return;
   }
 }
 return setImmediate(()=>finish(params.threadId,turnId,"Done."));
}`,
  }),
  { mode: 0o755 },
);
const executable = process.platform === "win32" ? join(root, "codex.cmd") : fake;
if (process.platform === "win32") await writeFile(executable, '@node "%~dp0codex.cjs" %*\r\n');
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = executable;
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { runCauseEffect: run } = await import("../src/backend/effect-boundary");
const { threeGameHost } = await import("../src/main/three-game-builder");
function openService() {
  const database = new OpenBotDatabase(data);
  const store = new AgentStore(data, home, database);
  const mailbox = new MailboxStore(data, store.sharedRoot, database);
  const service = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    gameBuild: threeGameHost(join(root, "unused.js")),
  });
  return { service, database, mailbox, store };
}
let current = openService();
const actor = { id: "local", canView: () => true, canEdit: () => true };
const checks: string[] = [];
try {
  await run(current.service.initialize());
  const creation = {
    operationId: randomUUID(),
    name: "Pilot",
    description: GAME_STUDIO_PROFILE,
    avatarSeed: "pilot",
    avatarHue: null,
    initialMessage: "Pilot",
    quietStart: true as const,
  };
  const agent = await run(current.service.createAgent(creation));
  const agentId = agent.id;
  const page = join(agent.workspacePath, "index.html");
  const request = (input: ProjectWorkRequest) => run(current.service.projectWork(input, actor));
  const read = async () => {
    const value = await request({ kind: "read", agentId });
    assert.equal(value.kind, "ok");
    return value.project;
  };
  const stamp = async () => ({ agentId, requestId: randomUUID(), expectedSequence: (await read()).sequence });
  const ok = async (input: ProjectWorkRequest) => {
    const value = await request(input);
    assert.equal(value.kind, "ok", JSON.stringify(value.kind === "error" ? value.code : null));
    return value.project;
  };
  const prd = {
    ...emptyProjectPrd(),
    overview: "Export visible orders as CSV by date range.",
    requirements: [
      {
        id: "r1",
        title: "Export visible orders",
        criteria: "Quote commas, name the file by date, disable export for empty results.",
      },
    ],
  };
  const first: ProjectItem = {
    id: "a",
    title: "Export orders",
    criteria: "Download only the selected orders.",
    requirementIds: ["r1"],
    dependencies: [],
    manual: false,
    phase: "First",
    feature: "Orders",
    subfeature: "",
    instructions: "Create a small HTML app",
    priority: "P0",
  };
  const second: ProjectItem = { ...first, id: "b", title: "hold turn", dependencies: ["a"] };
  await ok({ kind: "save", ...(await stamp()), brief: prd.overview, prd });
  await ok({ kind: "approve", ...(await stamp()) });
  await ok({ kind: "sync", ...(await stamp()), items: [first, second] });
  const start = { kind: "start" as const, ...(await stamp()), taskIds: ["a", "b"], budgetMinutes: 1 };
  assert.equal(current.mailbox.hasQueuedDelivery(agentId), false);
  assert.equal(current.mailbox.hasStartedDelivery(agentId), false);
  assert.equal(existsSync(log), false);
  checks.push("Quiet start and planning created no provider turn.");
  for (const budgetMinutes of [0, 1.5, 31])
    assert.deepEqual(await request({ ...start, budgetMinutes }), { kind: "error", code: "invalid" });
  const initial = await ok(start);
  assert.equal(initial.mission?.budgetMinutes, 1);
  assert.equal((await ok(start)).mission?.id, initial.mission?.id);
  assert.deepEqual(
    await run(current.service.projectWork({ kind: "read", agentId }, { ...actor, canView: () => false })),
    {
      kind: "error",
      code: "access",
    },
  );
  checks.push("Duplicate approval returns the same run and a denied read returns no snapshot.");
  const reviewed = await waitFor(
    "current HTML evidence",
    async () => {
      const mission = (await read()).mission;
      assert.notEqual(mission?.state, "failed", JSON.stringify(mission));
      return mission?.waitReason === "review" && mission;
    },
    45000,
  );
  assert.ok(reviewed.turnId && reviewed.deliveryId && reviewed.evidence);
  assert.equal(current.mailbox.getDelivery(reviewed.deliveryId)?.delivery.status, "completed");
  assert.equal(reviewed.index, 0);
  const original = await readFile(page, "utf8");
  assert.match(original, /Mission/);
  const turns = (await readFile(log, "utf8")).trim().split("\n");
  assert.equal(turns.length, 1);
  assert.deepEqual(JSON.parse(turns[0] ?? ""), {
    turnId: reviewed.turnId,
    sandbox: {
      type: "workspaceWrite",
      writableRoots: [agent.workspacePath],
      networkAccess: false,
      excludeTmpdirEnvVar: true,
      excludeSlashTmp: true,
    },
    approval: "never",
  });
  const sessions = async () =>
    (await readFile(join(root, "threads.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  assert.deepEqual((await sessions()).at(-1), {
    sandbox: "workspace-write",
    approval: "never",
    tools: 0,
    mcp: false,
    web: "disabled",
    plugin: false,
    network: false,
  });
  checks.push("Mission threads start without external MCP, plugins, hosted search, network or dynamic tools.");
  await verifyCsv(original);
  checks.push(
    "Chromium downloads contain only selected rows, quoted commas and date-specific names. Empty results disable export.",
  );
  checks.push("A real mailbox turn produces one verified candidate and waits for review before its dependent task.");
  const { ProjectWorkStore } = await import("../src/backend/project-work");
  const { Effect } = await import("effect");
  const recovery = new ProjectWorkStore({
    database: current.database,
    workspace: () => agent.workspacePath,
    generate: () => Effect.fail("unused"),
  });
  const snapshot = await read();
  assert.ok(
    recovery.transition(agentId, snapshot.sequence, {
      ...reviewed,
      elapsedMs: 60_001,
      state: "running",
      startedAt: Date.now(),
      waitReason: null,
      deliveryId: null,
      turnId: null,
      evidence: null,
    }),
  );
  await run(current.service.stop());
  current.database.close();
  current = openService();
  await run(current.service.initialize());
  assert.equal((await run(current.service.createAgent(creation))).id, agentId);
  checks.push("Quiet project creation reuses its persisted operation after restart.");
  await waitFor("persisted active time limit", async () => (await read()).mission?.waitReason === "limit");
  assert.deepEqual(await request({ kind: "resume", ...(await stamp()) }), { kind: "error", code: "invalid" });
  assert.deepEqual(await request({ kind: "resume", ...(await stamp()), budgetMinutes: 1 }), {
    kind: "error",
    code: "invalid",
  });
  const extended = await ok({ kind: "resume", ...(await stamp()), budgetMinutes: 5 });
  assert.equal(extended.mission?.budgetMinutes, 5);
  assert.ok((extended.mission?.elapsedMs ?? 0) >= 60_001);
  checks.push("A persisted time limit needs a higher approved budget. Resume preserves consumed time.");
  const recovered = await waitFor("recovered candidate", async () => {
    const m = (await read()).mission;
    return m?.waitReason === "review" && m;
  });
  assert.equal(recovered.deliveryId, reviewed.deliveryId);
  assert.equal(recovered.turnId, reviewed.turnId);
  assert.equal(recovered.evidence?.outputDigest, reviewed.evidence.outputDigest);
  assert.equal((await readFile(log, "utf8")).trim().split("\n").length, 1);
  checks.push("Reopening SQLite after a missing delivery attachment reconnects the same attempt without another turn.");
  await writeFile(page, "<html>Changed</html>");
  assert.equal((await read()).mission?.evidence?.stale, true);
  assert.deepEqual(await request({ kind: "review", ...(await stamp()), accept: true }), {
    kind: "error",
    code: "stale",
  });
  await assert.rejects(run(current.service.sendMessage({ agentId, text: "competing edit", attachmentDraftIds: [] })));
  await writeFile(page, original);
  checks.push("Stale evidence and competing chat edits are refused.");
  const nextTask = await ok({ kind: "review", ...(await stamp()), accept: true });
  assert.deepEqual(nextTask.acceptedOutputs, [reviewed.evidence.outputDigest]);
  assert.deepEqual((await read()).acceptedOutputs, nextTask.acceptedOutputs);
  await waitFor("dependent turn", async () => {
    const m = (await read()).mission;
    return m?.index === 1 && m.turnId;
  });
  await ok({ kind: "stop", ...(await stamp()) });
  await waitFor("confirmed stop", async () => (await read()).mission?.state === "stopped");
  checks.push("The second item starts after approval and stops through the provider.");
  const omit = { ...first, title: "omit output" };
  await ok({ kind: "edit", ...(await stamp()), items: [omit] });
  await ok({ kind: "start", ...(await stamp()), taskIds: ["a"] });
  await waitFor("rejected unchanged preview", async () => {
    const m = (await read()).mission;
    return m?.state === "failed" && m.buildOutcome === "unchanged";
  });
  assert.match(await readFile(log, "utf8"), /A Mission is using this project/);
  checks.push("The provider received a restricted sandbox and OpenBot refused a dynamic tool call.");
  await ok({ kind: "retry", ...(await stamp()) });
  await waitFor("single repair", async () => {
    const m = (await read()).mission;
    return m?.state === "failed" && m.attempt === 2;
  });
  assert.deepEqual(await request({ kind: "retry", ...(await stamp()) }), { kind: "error", code: "invalid" });
  await ok({ kind: "stop", ...(await stamp()) });
  await waitFor("released writer", async () => (await read()).mission?.state === "stopped");
  assert.equal(current.service.hasActiveProjectMission(), false);
  checks.push(
    "A previous preview cannot satisfy a new build. The repair limit survives failure and stop releases the writer.",
  );
  await ok({ kind: "edit", ...(await stamp()), items: [{ ...first, title: "pause point" }] });
  await ok({ kind: "start", ...(await stamp()), taskIds: ["a"] });
  const pauseTurn = await waitFor("running item", async () => (await read()).mission?.turnId);
  await ok({ kind: "pause", ...(await stamp()) });
  await writeFile(gate, "release");
  await waitFor("safe pause", async () => (await read()).mission?.waitReason === "paused");
  assert.equal((await read()).mission?.budgetMinutes, 30);
  const revised = await ok({ kind: "resume", ...(await stamp()), budgetMinutes: 10 });
  assert.equal(revised.mission?.budgetMinutes, 10);
  await waitFor("resumed verification", async () => (await read()).mission?.waitReason === "review");
  const accepted = await ok({ kind: "review", ...(await stamp()), accept: true });
  assert.equal(accepted.mission?.state, "done");
  assert.equal(accepted.mission?.turnId, pauseTurn);
  assert.equal(accepted.mission?.buildOutcome, "passed");
  assert.ok(accepted.mission?.evidence?.outputDigest);
  await writeFile(page, "<html>Edited after approval</html>");
  assert.equal((await read()).mission?.evidence?.stale, true);
  checks.push(
    "Pause finishes the current turn. Resume checks the same delivery. Later edits invalidate accepted evidence.",
  );
  const ordinary = await run(
    current.service.sendMessage({ agentId, text: "An ordinary chat after acceptance", attachmentDraftIds: [] }),
  );
  await waitFor(
    "ordinary delivery",
    () => current.mailbox.getDelivery(ordinary.deliveries[0]?.id ?? "")?.delivery.status === "completed",
  );
  assert.ok((await sessions()).at(-1)?.tools > 0);
  checks.push("Normal chat restores its tools after the Mission releases its writer.");
  await ok({ kind: "edit", ...(await stamp()), items: [{ ...first, title: "hold turn" }] });
  let allowed = true;
  const remote = { id: "member", canView: () => allowed, canEdit: () => allowed };
  const remoteRun = await run(
    current.service.projectWork({ kind: "start", ...(await stamp()), taskIds: ["a"] }, remote),
  );
  assert.equal(remoteRun.kind, "ok");
  await waitFor("remote authority", async () => (await read()).mission?.turnId);
  allowed = false;
  await waitFor("revoked turn interrupted", async () => (await read()).mission?.waitReason === "access");
  await ok({ kind: "stop", ...(await stamp()) });
  await waitFor("revoked writer released", async () => (await read()).mission?.state === "stopped");
  checks.push("Revocation interrupts active work and prevents the next dispatch.");
  const orphan = new ProjectWorkStore({
    database: current.database,
    workspace: () => agent.workspacePath,
    generate: () => Effect.fail("unused"),
  });
  const unsent = await run(orphan.handle({ kind: "start", ...(await stamp()), taskIds: ["a"] }, actor));
  assert.equal(unsent.kind, "ok");
  assert.ok(unsent.project.mission);
  assert.ok(
    orphan.transition(agentId, unsent.project.sequence, {
      ...unsent.project.mission,
      state: "running",
      startedAt: Date.now(),
    }),
  );
  const beforeRestart = await readFile(log, "utf8");
  await run(current.service.stop());
  current.database.close();
  current = openService();
  await run(current.service.initialize());
  await waitFor("unconfirmed dispatch", async () => (await read()).mission?.waitReason === "unknown_outcome");
  assert.deepEqual(await request({ kind: "resume", ...(await stamp()), budgetMinutes: 30 }), {
    kind: "error",
    code: "invalid",
  });
  assert.equal(await readFile(log, "utf8"), beforeRestart);
  assert.deepEqual(await request({ kind: "resume", ...(await stamp()) }), { kind: "error", code: "invalid" });
  await ok({ kind: "stop", ...(await stamp()) });
  await waitFor("unknown writer released", async () => (await read()).mission?.state === "stopped");
  checks.push("An unresolved dispatch intent after restart requires inspection and cannot be replayed.");
  await writeFile(join(out, "report.json"), JSON.stringify({ passed: true, checks }, null, 2));
  process.stdout.write(`${JSON.stringify(checks)}\n`);
} finally {
  await run(current.service.stop());
  current.database.close();
}
