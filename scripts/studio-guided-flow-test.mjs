import assert from "node:assert/strict";
import test from "node:test";
import {
  approvePlanAndPropose,
  mayDraftNewPlan,
  refinePlan,
} from "../packages/ui/src/features/game-studio/project-work-flow.ts";

const prd = { overview: "", requirements: [], features: "", flows: "", architecture: "", data: "", stack: "" };
const initial = {
  agentId: "fixture",
  sequence: 1,
  archived: false,
  brief: "Build a local inventory dashboard from fabricated rows",
  prd,
  version: 0,
  versions: [],
  items: [],
  proposal: null,
  syncedVersion: 0,
  mission: null,
  operations: ["read", "save", "generate", "approve", "sync", "start"],
};
const generated = {
  ...initial,
  sequence: 2,
  prd: {
    ...prd,
    overview: "Inventory dashboard. Assumption: offline. Question: do you need CSV import?",
    requirements: [{ id: "R-1", title: "Show inventory", criteria: "Fixture rows render" }],
  },
};

test("only a fresh, seeded, supported idea may auto-draft", () => {
  assert.equal(mayDraftNewPlan(initial, true), true);
  for (const [project, supported] of [
    [initial, false],
    [{ ...initial, sequence: 2 }, true],
    [generated, true],
    [{ ...initial, archived: true }, true],
    [{ ...initial, brief: "" }, true],
    [{ ...initial, version: 1 }, true],
    [{ ...initial, mission: {} }, true],
  ]) {
    assert.equal(mayDraftNewPlan(project, supported), false);
  }
});
test("refinement saves the original plus answer before generating from it, no mission", async () => {
  const calls = [];
  let saved = false;
  await refinePlan({
    brief: initial.brief + "\n\nYes, CSV import",
    prd: generated.prd,
    dispatch: async (command) => {
      calls.push(command);
      return generated;
    },
    canContinue: () => true,
    onSaved: () => {
      saved = true;
    },
  });
  assert.deepEqual(calls, [
    { kind: "save", brief: initial.brief + "\n\nYes, CSV import", prd: generated.prd },
    { kind: "generate", target: "prd" },
  ]);
  assert.ok(saved);
});
test("failed save stops refinement and retains input", async () => {
  const calls = [];
  await refinePlan({
    brief: initial.brief,
    prd,
    dispatch: async (command) => {
      calls.push(command.kind);
    },
    canContinue: () => true,
    onSaved: () => assert.fail("must retain input"),
  });
  assert.deepEqual(calls, ["save"]);
});
test("navigation after refinement save stops provider generation", async () => {
  const calls = [];
  await refinePlan({
    brief: initial.brief,
    prd,
    dispatch: async (command) => {
      calls.push(command.kind);
      return initial;
    },
    canContinue: () => false,
    onSaved: () => {},
  });
  assert.deepEqual(calls, ["save"]);
});
test("approved edited PRD goes to task proposal only, not apply or start", async () => {
  const calls = [];
  await approvePlanAndPropose({
    edits: { brief: initial.brief, prd: generated.prd },
    dispatch: async (command) => {
      calls.push(command);
      return generated;
    },
    canApprove: () => true,
    canPropose: () => true,
  });
  assert.deepEqual(calls, [
    { kind: "save", brief: initial.brief, prd: generated.prd },
    { kind: "approve" },
    { kind: "generate", target: "items" },
  ]);
});
test("failed approval or unmounted project does not generate tasks", async () => {
  for (const [response, canPropose] of [
    [undefined, true],
    [generated, false],
  ]) {
    const calls = [];
    await approvePlanAndPropose({
      edits: undefined,
      dispatch: async (command) => {
        calls.push(command.kind);
        return response;
      },
      canApprove: () => true,
      canPropose: () => canPropose,
    });
    assert.deepEqual(calls, ["approve"]);
  }
});
test("read-only or failed save never approves", async () => {
  for (const [edits, canApprove] of [
    [undefined, false],
    [{ brief: initial.brief, prd }, true],
  ]) {
    const calls = [];
    await approvePlanAndPropose({
      edits,
      dispatch: async (command) => {
        calls.push(command.kind);
      },
      canApprove: () => canApprove,
      canPropose: () => true,
    });
    assert.deepEqual(calls, edits ? ["save"] : []);
  }
});
