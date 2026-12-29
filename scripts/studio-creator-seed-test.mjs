import assert from "node:assert/strict";
import test from "node:test";
import { seedStudioBrief } from "../src/renderer/src/features/game-studio/studio-plan-seed.ts";

const id = "studio-agent";
const brief = "Build a practice dashboard from fabricated data.";
const prd = { overview: "", requirements: [], features: "", flows: "", architecture: "", data: "", stack: "" };
const empty = { agentId: id, brief: "", sequence: 0, operations: ["read", "save"], prd };
const ok = (project) => ({ kind: "ok", project });
const denied = { kind: "error", code: "access" };
const req = "seed-request";

test("new quiet project persists the complete brief but never starts a Mission", async () => {
  const calls = [];
  const success = await seedStudioBrief(
    async (input) => {
      calls.push(input);
      return input.kind === "read" ? ok(empty) : ok({ ...empty, brief, sequence: 1 });
    },
    id,
    brief,
    req,
  );
  assert.equal(success, true);
  assert.deepEqual(calls, [
    { kind: "read", agentId: id },
    { kind: "save", agentId: id, requestId: req, expectedSequence: 0, brief, prd },
  ]);
});

test("same recovered brief is not written again", async () => {
  const calls = [];
  assert.ok(
    await seedStudioBrief(
      async (input) => {
        calls.push(input.kind);
        return ok({ ...empty, brief, sequence: 1 });
      },
      id,
      brief,
      req,
    ),
  );
  assert.deepEqual(calls, ["read"]);
});

for (const [name, result] of [
  ["preexisting brief", ok({ ...empty, brief: "Someone else edited it", sequence: 1 })],
  ["nonempty unversioned brief", ok({ ...empty, brief: "Existing" })],
  ["revised plan", ok({ ...empty, sequence: 2 })],
  ["wrong agent", ok({ ...empty, agentId: "another" })],
  ["read-only agent", ok({ ...empty, operations: ["read"] })],
  ["denied", denied],
]) {
  test(`${name}: no save`, async () => {
    const calls = [];
    const success = await seedStudioBrief(
      async (input) => {
        calls.push(input.kind);
        return result;
      },
      id,
      brief,
      req,
    );
    assert.equal(success, false);
    assert.deepEqual(calls, ["read"]);
  });
}

test("uncertain save does not retry or start a Mission", async () => {
  const calls = [];
  const success = await seedStudioBrief(
    async (input) => {
      calls.push(input.kind);
      if (input.kind === "save") throw new Error("connection lost");
      return ok(empty);
    },
    id,
    brief,
    req,
  );
  assert.equal(success, false);
  assert.deepEqual(calls, ["read", "save"]);
});

test("conflicting response does not count as a saved brief", async () => {
  const calls = [];
  const success = await seedStudioBrief(
    async (input) => {
      calls.push(input.kind);
      if (input.kind === "save") return { kind: "error", code: "conflict" };
      return ok(empty);
    },
    id,
    brief,
    req,
  );
  assert.equal(success, false);
  assert.deepEqual(calls, ["read", "save"]);
});
