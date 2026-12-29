import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mergeRelease, reviewPaths, schemaReview } from "./openbot-x-update.mjs";

const output = resolve(import.meta.dirname, "../.openbot-build/openbot-x-merge");
mkdirSync(output, { recursive: true });
const run = mkdtempSync(join(output, "run-"));
const original = join(run, "repository");
mkdirSync(original);
function git(cwd, ...args) {
  return execFileSync(process.env.OPENBOT_X_GIT ?? "git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}
function commit(path, data) {
  const file = join(original, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${data}\n`);
  git(original, "add", "--", path);
  git(original, "commit", "--quiet", "-m", `Change ${path}`);
  return git(original, "rev-parse", "HEAD");
}

git(original, "init", "--quiet", "--initial-branch=official");
git(original, "config", "user.name", "OpenBot X fixture");
git(original, "config", "user.email", "fixture@example.invalid");
git(original, "config", "rerere.enabled", "true");
git(original, "config", "core.autocrlf", "false");
const file = "src/title.txt";
const index = "src/main/index.ts";
const indexText = (title, release) => [title, "1", "2", "3", "4", "5", "6", "7", "8", release].join("\n");
commit(index, indexText("OpenBot", "previous"));
commit(file, "OpenBot");
const studio = "src/backend/migrations/0092-project-work.ts";
const registry = "src/backend/migrations/registry.ts";
const history = "src/backend/openbot-database-schema-history.json";
const schema = "src/backend/openbot-database-schema.ts";
commit(registry, "91");
commit(history, "91");
const baseline = commit(schema, "Original schema");
git(original, "switch", "--quiet", "-c", "custom");
commit(index, indexText("OpenBot X", "previous"));
commit(studio, "Studio migration 92");
commit(registry, "91,92");
commit(history, "91,92");
const source = commit(file, "OpenBot X");
git(original, "switch", "--quiet", "-c", "same-base");
const revision = commit(file, "Rakitron");
assert.deepEqual(schemaReview(original, source, baseline, revision), []);
const edited = commit(studio, "Changed Studio migration");
assert.deepEqual(schemaReview(original, source, baseline, edited), [studio]);
git(original, "switch", "--quiet", "official");
commit(index, indexText("OpenBot", "next"));
const clean = commit("release.txt", "New release");
const conflict = commit(file, "Official title");
git(original, "switch", "--quiet", "-c", "schema", clean);
const migration = commit("src/backend/migrations/0092-change.ts", "Unexpected schema");
git(original, "switch", "--quiet", "-c", "drift", clean);
const drift = commit(schema, "Changed upstream schema");
git(original, "switch", "--quiet", "-c", "updater", clean);
const updater = commit("scripts/openbot-x-update.mjs", "Unexpected replacement");
git(original, "switch", "--quiet", "custom");

const merged = join(run, "merged");
assert.deepEqual(mergeRelease(original, merged, source, clean), []);
assert.deepEqual(reviewPaths(merged, source, clean), []);
assert.equal(readFileSync(join(merged, index), "utf8").trim(), indexText("OpenBot X", "next"));
assert.equal(readFileSync(join(merged, file), "utf8").trim(), "OpenBot X");
assert.equal(readFileSync(join(merged, "release.txt"), "utf8").trim(), "New release");
assert.equal(git(merged, "rev-parse", "MERGE_HEAD"), clean);
git(merged, "commit", "--quiet", "-m", "Merge the release");
assert.equal(git(merged, "status", "--porcelain"), "");
assert.equal(git(merged, "show", "-s", "--format=%P", "HEAD"), `${source} ${clean}`);

assert.deepEqual(schemaReview(merged, source, clean, "HEAD"), []);
assert.equal(readFileSync(join(merged, studio), "utf8").trim(), "Studio migration 92");
git(merged, "rm", "--quiet", "--", studio);
assert.deepEqual(reviewPaths(merged, source, clean), [studio]);
assert.deepEqual(schemaReview(merged, source, clean, git(merged, "write-tree")), [studio]);
const upstream = join(run, "drift");
assert.deepEqual(mergeRelease(original, upstream, source, drift), []);
git(upstream, "restore", "--source=HEAD", "--staged", "--worktree", "--", schema);
assert.deepEqual(reviewPaths(upstream, source, drift), [schema]);
assert.deepEqual(schemaReview(upstream, source, drift, git(upstream, "write-tree")), [schema]);

const trained = join(run, "trained");
git(original, "worktree", "add", "--quiet", "--detach", trained, source);
const training = spawnSync(process.env.OPENBOT_X_GIT ?? "git", ["merge", "--no-commit", conflict], {
  cwd: trained,
  windowsHide: true,
});
assert.equal(training.status, 1);
writeFileSync(join(trained, file), "An obsolete resolution\n");
git(trained, "rerere");
git(trained, "add", "--", file);
git(trained, "commit", "--quiet", "-m", "Record a resolution");
const review = join(run, "review");
assert.deepEqual(mergeRelease(original, review, source, conflict), [file]);
assert.equal(git(review, "diff", "--name-only", "--diff-filter=U"), file);
assert(readFileSync(join(review, file), "utf8").includes("<<<<<<<"));
for (const [revision, path] of [
  [migration, "src/backend/migrations/0092-change.ts"],
  [updater, "scripts/openbot-x-update.mjs"],
]) {
  const checkout = join(run, revision.slice(0, 7));
  assert.deepEqual(mergeRelease(original, checkout, source, revision), []);
  assert.deepEqual(reviewPaths(checkout, source, revision), [path]);
}
assert.equal(git(original, "rev-parse", "HEAD"), source);
assert.equal(git(original, "branch", "--show-current"), "custom");
assert.equal(git(original, "status", "--porcelain"), "");
const report = {
  cleanMerge: true,
  sameBasePreserved: true,
  editedMigrationBlocked: true,
  sharedFilePreserved: true,
  cachedResolutionIgnored: true,
  conflict: file,
  migrationBlocked: true,
  studioMigrationPreserved: true,
  deletionBlocked: true,
  upstreamDriftBlocked: true,
  updaterBlocked: true,
  originalUnchanged: true,
};
writeFileSync(join(run, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${join(run, "report.json")}\n`);
