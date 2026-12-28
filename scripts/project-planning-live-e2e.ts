import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { GAME_STUDIO_PROFILE } from "@openbot/contracts/game-studio";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { emptyProjectPrd, type ProjectItem, type ProjectWorkRequest } from "@openbot/contracts/project-work";
import { chromium } from "playwright-core";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

assert.ok(
  process.argv.includes("--live-codex"),
  "Pass --live-codex to use the current Codex login for this isolated run.",
);
const out = resolve(import.meta.dirname, "../.openbot-build/project-planning-live-e2e");
await mkdir(out, { recursive: true });
const recheck = process.argv.find((arg) => arg.startsWith("--recheck="))?.slice("--recheck=".length);
if (recheck !== undefined) assert.match(recheck, /^run-[a-zA-Z0-9]{6}$/u);
const root = await realpath(recheck ? join(out, recheck) : await mkdtemp(join(out, "run-")));
if (recheck) {
  assert.equal(root, join(await realpath(out), recheck));
  assert.equal(JSON.parse(await readFile(join(root, "report.json"), "utf8")).passed, true);
}
const reportName = recheck ? "guarded-report.json" : "report.json";
const home = join(root, "home");
const profile = join(root, "profile");
if (recheck) {
  assert.equal(await realpath(home), home);
  assert.equal(await realpath(profile), profile);
  assert.equal(await realpath(join(profile, "openbot.db")), join(profile, "openbot.db"));
} else await mkdir(home);
process.env.CODEX_HOME ??= join(homedir(), ".codex");
process.env.HOME = home;
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { runCauseEffect: run } = await import("../src/backend/effect-boundary");
const { threeGameHost } = await import("../src/main/three-game-builder");
const database = new OpenBotDatabase(profile);
const store = new AgentStore(profile, home, database);
const mailbox = new MailboxStore(profile, store.sharedRoot, database);
const service = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((p) => p !== "codex"),
  gameBuild: threeGameHost(join(root, "unused.js")),
});
const actor = { id: "local", canView: () => true, canEdit: () => true };
const checks: string[] = [];
const acceptedDigests: string[] = [];
const facts: { model?: string; requirements?: number; proposed?: number; outcomes: string[]; files: string[] } = {
  outcomes: [],
  files: [],
};
let stage = "initializing";
async function record(step: string, passed = false) {
  stage = step;
  const report = JSON.stringify({ stage, passed, checks, facts, acceptedDigests }, null, 2);
  await writeFile(join(root, reportName), report);
  await writeFile(join(out, reportName), report);
  process.stdout.write(`${step}\n`);
}
const browserPath = [
  process.env.BROWSER_EXECUTABLE,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  chromium.executablePath(),
].find((path) => path && existsSync(path));
assert.ok(browserPath);
async function verify(pagePath: string, prefix: string) {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: "block" });
    page.setDefaultTimeout(10000);
    await page.route("**/*", (route) => route.abort());
    await page.setContent(await readFile(pagePath, "utf8"));
    const from = page.getByLabel("From", { exact: true });
    const to = page.getByLabel("To", { exact: true });
    const button = page.getByRole("button", { name: "Export", exact: true });
    await to.fill("2026-01-03");
    async function download(date: string, rows: string[]) {
      await from.fill(date);
      const pending = page.waitForEvent("download");
      await button.click();
      const file = await pending;
      const filename = `${prefix}-${date}-2026-01-03.csv`;
      assert.equal(file.suggestedFilename(), filename);
      const path = join(root, filename);
      await file.saveAs(path);
      const content = (await readFile(path, "utf8")).replace(/^\uFEFF/u, "").trimEnd();
      assert.deepEqual(content.split(/\r?\n/u), ["id,date,customer", ...rows]);
      facts.files.push(filename);
    }
    await download("2026-01-02", ['102,2026-01-02,"Lee, Sam"', "103,2026-01-03,Jo"]);
    await download("2026-01-03", ["103,2026-01-03,Jo"]);
    await to.fill("2026-01-05");
    await from.fill("2026-01-04");
    await page.getByText("No orders", { exact: true }).waitFor({ state: "visible" });
    assert.ok(await button.isDisabled());
  } finally {
    await browser.close();
  }
}
const description =
  'Build one offline self-contained index.html. Use exactly three synthetic orders: 101,2026-01-01,Ada and 102,2026-01-02,"Lee, Sam" and 103,2026-01-03,Jo. Use inclusive input type=date controls labelled exactly From and To, initially 2026-01-02 to 2026-01-03. One button named exactly Export downloads only matching rows as CSV. Header id,date,customer. Quote only fields containing commas. Disable Export and show exact message No orders when empty. No other files, external resources, services or network.';
const nameRule = (prefix: string) =>
  `The download filename is ${prefix}-YYYY-MM-DD-YYYY-MM-DD.csv with the actual From and To dates.`;
try {
  await record("initialize synthetic profile");
  await run(service.initialize());
  if (service.modelListPending("codex")) await run(service.refreshProviders({ automatic: false }));
  const provider = service.getStatus().providers?.find((row) => row.id === "codex");
  facts.outcomes.push(`codex-${provider?.state}`);
  if (provider?.state !== "available") {
    await record("provider unavailable");
    throw new Error("Codex unavailable");
  }
  const agent = recheck
    ? service.listAgents().find((row) => row.description === GAME_STUDIO_PROFILE && row.name === "CSV live pilot")
    : await run(
        service.createAgent({
          operationId: randomUUID(),
          name: "CSV live pilot",
          description: GAME_STUDIO_PROFILE,
          avatarSeed: "pilot",
          avatarHue: null,
          initialMessage: "CSV live pilot",
          quietStart: true,
        }),
      );
  assert.ok(agent);
  assert.equal(agent.provider, "codex");
  assert.ok((await realpath(agent.workspacePath)).startsWith(home + sep));
  facts.model = agent.model;
  const agentId = agent.id;
  const page = join(agent.workspacePath, "index.html");
  const request = (input: ProjectWorkRequest) => run(service.projectWork(input, actor));
  const ok = async (input: ProjectWorkRequest) => {
    const result = await request(input);
    if (result.kind === "error") {
      facts.outcomes.push(`${input.kind}-${result.code}`);
      throw new Error(result.code);
    }
    return result.project;
  };
  const read = () => ok({ kind: "read", agentId });
  const stamp = async () => ({ agentId, requestId: randomUUID(), expectedSequence: (await read()).sequence });
  async function review(prefix: string) {
    const reviewed = await waitFor(
      "build review",
      async () => {
        const mission = (await read()).mission;
        if (!mission || !["failed", "waiting", "stopped"].includes(mission.state)) return false;
        facts.outcomes.push([mission.state, mission.waitReason, mission.buildOutcome].join("/"));
        assert.equal(mission.waitReason, "review");
        assert.equal(mission.buildOutcome, "passed");
        assert.ok(mission.evidence && !mission.evidence.stale && mission.turnId && mission.deliveryId);
        return mission;
      },
      330000,
      1000,
    );
    await record(`check CSV ${prefix}`);
    await verify(page, prefix);
    const digest = createHash("sha256")
      .update(await readFile(page))
      .digest("hex");
    assert.equal(digest, reviewed.evidence?.outputDigest);
    const accepted = await ok({ ...(await stamp()), kind: "review", accept: true });
    assert.equal(accepted.mission?.id, reviewed.id);
    assert.equal(accepted.acceptedOutputs?.at(-1), digest);
    acceptedDigests.push(digest);
    return accepted.mission;
  }

  const countDeliveries = () =>
    database.connection
      .prepare("SELECT delivery_id FROM projection_deliveries WHERE recipient_agent_id=? AND status='completed'")
      .all(agentId).length;
  if (recheck) {
    const prior = await read();
    assert.ok(prior.mission?.evidence);
    assert.equal(prior.mission?.state, "done");
    assert.equal(prior.mission.evidence?.stale, false);
    assert.equal(prior.version, 2);
    const source = prior.items.find((item) => item.taskKind === "build");
    assert.ok(source);
    const before = countDeliveries();
    const revision = `${description} ${nameRule("guarded-orders")}`;
    const prd = {
      ...prior.prd,
      overview: revision,
      requirements: prior.prd.requirements.map((row) => ({ ...row, criteria: revision })),
    };
    await ok({ ...(await stamp()), kind: "save", brief: revision, prd });
    await ok({ ...(await stamp()), kind: "approve" });
    await ok({
      ...(await stamp()),
      kind: "sync",
      items: [
        {
          ...source,
          criteria: revision,
          dependencies: [],
          instructions:
            "Only update index.html. Rename the download prefix from filtered-orders to guarded-orders. Keep the date range, row filtering and all other behavior.",
        },
      ],
    });
    await record("build revised filename");
    const start = { ...(await stamp()), kind: "start" as const, taskIds: [source.id], budgetMinutes: 5 };
    const first = await ok(start);
    assert.equal((await ok(start)).mission?.id, first.mission?.id);
    assert.equal((await review("guarded-orders"))?.state, "done");
    assert.equal(countDeliveries(), before + 1);
    assert.notEqual(acceptedDigests[0], prior.mission.evidence.outputDigest);
    checks.push(
      "Existing project reopened. Duplicate start produced one guarded live delivery and one accepted filename change.",
    );
  } else {
    const initial = `${description} ${nameRule("orders")}`;
    await ok({
      ...(await stamp()),
      kind: "save",
      brief: `${initial} Use only one functional requirement and one build task. No other deliverables.`,
      prd: emptyProjectPrd(),
    });
    await record("generate PRD");
    const draft = await ok({ ...(await stamp()), kind: "generate", target: "prd" });
    facts.requirements = draft.prd.requirements.length;
    assert.ok(draft.prd.requirements.length > 0 && draft.prd.requirements.length <= 4);
    checks.push("Live structured PRD");
    await ok({ ...(await stamp()), kind: "approve" });
    await record("generate backlog");
    const backlog = await ok({ ...(await stamp()), kind: "generate", target: "items" });
    assert.ok(backlog.proposal?.length);
    facts.proposed = backlog.proposal.length;
    assert.equal(mailbox.hasQueuedDelivery(agentId) || mailbox.hasStartedDelivery(agentId), false);
    assert.ok(!existsSync(page));
    checks.push("Live backlog and no execution before approval");
    const generated = backlog.proposal.find((item) => item.taskKind === "build") ?? backlog.proposal[0];
    assert.ok(generated);
    const item: ProjectItem = {
      ...generated,
      manual: true,
      taskKind: "build",
      instructions: initial,
      criteria: initial,
      dependencies: [],
      requirementIds: draft.prd.requirements.map((row) => row.id),
    };
    await ok({ ...(await stamp()), kind: "sync", items: [item] });
    await record("build initial CSV");
    await ok({ ...(await stamp()), kind: "start", taskIds: [item.id], budgetMinutes: 5 });
    assert.equal((await review("orders"))?.state, "done");
    checks.push("V1 filtered rows, quoted comma, filename, empty state and acceptance");
    await record("revise filename and prerequisite");
    const revised = `${description} ${nameRule("filtered-orders")}`;
    const updated = {
      ...draft.prd,
      overview: revised,
      requirements: draft.prd.requirements.map((row) => ({ ...row, criteria: revised })),
    };
    await ok({ ...(await stamp()), kind: "save", brief: revised, prd: updated });
    const next = await ok({ ...(await stamp()), kind: "approve" });
    assert.equal(next.mission?.evidence?.stale, true);
    assert.deepEqual(await request({ ...(await stamp()), kind: "start", taskIds: [item.id] }), {
      kind: "error",
      code: "stale",
    });
    const prerequisite: ProjectItem = {
      ...item,
      id: randomUUID(),
      title: "Check existing CSV export",
      taskKind: "test",
      instructions:
        "Read the current index.html only. Check the date filter and comma quoting. Do not change the page yet. The next task will change the filename.",
      criteria: "The date filter and correct comma quoting remain present.",
    };
    const change: ProjectItem = {
      ...item,
      title: "Change the name of the CSV",
      dependencies: [prerequisite.id],
      instructions: "Keep all existing functionality. Change only the filename prefix from orders to filtered-orders.",
      criteria: revised,
    };
    await ok({ ...(await stamp()), kind: "sync", items: [prerequisite, change] });
    assert.deepEqual(await request({ ...(await stamp()), kind: "start", taskIds: [item.id] }), {
      kind: "error",
      code: "invalid",
    });
    checks.push("Stale evidence, stale launch and missing prerequisite blocked");
    await record("check prerequisite");
    await ok({ ...(await stamp()), kind: "start", taskIds: [item.id, prerequisite.id], budgetMinutes: 5 });
    assert.equal((await review("orders"))?.index, 1);
    await record("build revised filename");
    assert.equal((await review("filtered-orders"))?.state, "done");
    assert.equal(acceptedDigests[0], acceptedDigests[1]);
    assert.notEqual(acceptedDigests[1], acceptedDigests[2]);
    assert.equal(countDeliveries(), 3);
    checks.push("V2 prerequisite review, renamed downloads, same filtered rows and final acceptance");
  }
  await record("complete", true);
} catch (error) {
  const reason = error instanceof assert.AssertionError ? "assertion" : error instanceof Error ? error.name : "failure";
  facts.outcomes.push(reason);
  await record(`Failed at ${stage}`);
  process.exitCode = 1;
} finally {
  await run(service.stop());
  database.close();
}
