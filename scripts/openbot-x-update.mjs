import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const upstream = "https://github.com/openbot-hub/openbot.git";
const build = join(root, ".openbot-build");
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const xVersion = /^ {2}version: (\d+\.\d+\.\d+-x\.[1-9]\d*)$/m;
const env = { ...process.env, OPENBOT_X_BUILD: "1", CSC_IDENTITY_AUTO_DISCOVERY: "false" };
const automated = process.argv[2] === "--auto";
const gitPath = automated ? process.env.OPENBOT_X_GIT : "git";
const bun = automated ? process.env.OPENBOT_X_BUN : "bun";
const stdio = automated ? "ignore" : "inherit";

function progress(step) {
  if (automated) process.stdout.write(`OPENBOT_X:${step}\n`);
}

function run(command, ...args) {
  execFileSync(command, args, { cwd: root, env, stdio, windowsHide: true });
}

function git(...args) {
  return execFileSync(gitPath, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    stdio: ["ignore", "pipe", automated ? "ignore" : "inherit"],
  }).trim();
}

function officialCommit(tag) {
  assert(tag.startsWith("v") && versionPattern.test(tag.slice(1)), "Specify an official tag such as v0.96.7.");
  assert.equal(git("ls-remote", "--get-url", upstream), upstream);
  const ref = `refs/tags/${tag}`;
  const refs = new Map(
    git("ls-remote", "--exit-code", upstream, ref, `${ref}^{}`)
      .split(/\r?\n/)
      .map((line) => line.split("\t").reverse()),
  );
  const commit = refs.get(`${ref}^{}`) ?? refs.get(ref);
  assert.match(commit, /^[0-9a-f]{40}$/);
  git("fetch", "--no-tags", "--no-write-fetch-head", upstream, commit);
  assert.equal(git("rev-parse", "--verify", `${commit}^{commit}`), commit);
  return commit;
}

export function mergeRelease(repository, checkout, source, commit) {
  git("-C", repository, "worktree", "add", "--detach", checkout, source);
  const merge = spawnSync(
    gitPath,
    ["-c", "rerere.enabled=false", "merge", "--no-ff", "--no-commit", "--no-rerere-autoupdate", commit],
    {
      cwd: checkout,
      windowsHide: true,
      stdio,
    },
  );
  if (merge.error) throw merge.error;
  const conflicts = git("-C", checkout, "diff", "--name-only", "--diff-filter=U", "-z").split("\0").filter(Boolean);
  assert(merge.status === 0 || conflicts.length, "The merge failed.");
  return conflicts;
}

function setVersion(checkout, tag) {
  const path = join(checkout, "electron-builder.x.yml");
  const config = readFileSync(path, "utf8");
  const version = `${tag.slice(1)}-x.1`;
  const updated = config.replace(xVersion, `  version: ${version}`);
  assert.equal(xVersion.exec(updated)?.[1], version);
  writeFileSync(path, updated);
}

function prepare(mode, tag, commit) {
  const source = git("rev-parse", "HEAD");
  mkdirSync(build, { recursive: true });
  const work = mkdtempSync(join(build, `openbot-x-${tag}-`));
  const report = { tag, source, commit, conflicts: [] };
  if (mode === "--check") {
    const result = spawnSync(
      "git",
      ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", source, commit],
      {
        cwd: root,
        encoding: "utf8",
      },
    );
    if (result.error) throw result.error;
    assert(result.status === 0 || result.status === 1, result.stderr);
    report.conflicts = result.stdout.split("\0").slice(1).filter(Boolean);
    assert.equal(result.status === 1, report.conflicts.length > 0);
  } else {
    report.checkout = join(work, "checkout");
    report.conflicts = mergeRelease(root, report.checkout, source, commit);
    if (!report.conflicts.length) setVersion(report.checkout, tag);
  }
  const path = join(work, "merge.json");
  writeFileSync(path, JSON.stringify(report, null, 2));
  process.stdout.write(`${path}\n${JSON.stringify(report, null, 2)}\n`);
  if (report.conflicts.length) process.exitCode = 1;
}

const schema = [
  "src/backend/migrations",
  "src/backend/openbot-database-schema.ts",
  "src/backend/openbot-database-schema-history.json",
];
const studioMigration = "src/backend/migrations/0092-project-work.ts";

function changedPaths(checkout, ...args) {
  return git("-C", checkout, "diff", "--no-renames", "--name-only", "-z", ...args)
    .split("\0")
    .filter(Boolean);
}

export function schemaReview(checkout, source, commit, candidate) {
  const shared = git("-C", checkout, "merge-base", source, commit);
  const changes = (...args) => changedPaths(checkout, ...args, "--", ...schema);
  const local = changes(shared, source);
  const blocked = new Set([...changes(shared, commit), ...changes(source, candidate)]);
  if (local.length) {
    const studio = [
      studioMigration,
      "src/backend/migrations/registry.ts",
      "src/backend/openbot-database-schema-history.json",
    ];
    const added = changes("--diff-filter=A", shared, source);
    const modified = changes("--diff-filter=M", shared, source);
    if (
      local.length !== studio.length ||
      added.length !== 1 ||
      added[0] !== studioMigration ||
      !studio.slice(1).every((path) => modified.includes(path))
    ) {
      for (const path of local) blocked.add(path);
    }
  }
  return [...blocked];
}

export function reviewPaths(checkout, source, commit) {
  const shared = git("-C", checkout, "merge-base", source, commit);
  const paths = (...args) => changedPaths(checkout, ...args);
  const customized = new Set(paths(shared, source, "--", "src", "scripts", "packages", "build"));
  const distinct = new Set(paths("--cached", commit));
  const blocked = new Set(schemaReview(checkout, source, commit, "--cached"));
  for (const file of paths("--cached", source)) {
    if (
      file.includes("openbot-x") ||
      file.toLowerCase().includes("nouride") ||
      file === "electron-builder.x.yml" ||
      file.startsWith(".githooks/") ||
      file === "scripts/install-git-hooks.ts" ||
      file === "src/backend/browser-site-logins.ts" ||
      (customized.has(file) && !distinct.has(file))
    )
      blocked.add(file);
  }
  return [...blocked];
}

function review() {
  progress("review");
  process.exitCode = 2;
}

async function automatic(tag, from, source) {
  progress("merge");
  assert.match(source, /^[0-9a-f]{40}$/);
  assert.match(from, /^\d+\.\d+\.\d+-x\.[1-9]\d*$/);
  try {
    if (git("rev-parse", "HEAD") !== source || git("status", "--porcelain")) return review();
  } catch {
    return review();
  }
  if (
    xVersion.exec(readFileSync(join(root, "electron-builder.x.yml"), "utf8"))?.[1] !== from ||
    tag.slice(1).localeCompare(from.split("-x.")[0], "en", { numeric: true }) <= 0
  )
    return review();
  const commit = officialCommit(tag);
  const builds = join(process.env.LOCALAPPDATA, "OpenBot X Builds");
  mkdirSync(builds, { recursive: true });
  assert(lstatSync(builds).isDirectory());
  const work = mkdtempSync(join(builds, "x-"));
  const checkout = join(work, "src");
  const conflicts = mergeRelease(root, checkout, source, commit);
  const blocked = conflicts.length ? [] : reviewPaths(checkout, source, commit);
  writeFileSync(join(work, "merge.json"), JSON.stringify({ tag, source, commit, conflicts, blocked }, null, 2));
  if (
    conflicts.length ||
    blocked.length ||
    JSON.parse(readFileSync(join(checkout, "package.json"), "utf8")).version !== tag.slice(1)
  )
    return review();
  setVersion(checkout, tag);
  git("-C", checkout, "add", "--", "electron-builder.x.yml");
  const tree = git("-C", checkout, "write-tree");
  progress("test");
  execFileSync(bun, ["install", "--frozen-lockfile"], { cwd: checkout, env, stdio, windowsHide: true });
  if (git("-C", checkout, "write-tree") !== tree || git("-C", checkout, "diff", "--name-only")) return review();
  run(gitPath, "-C", checkout, "commit", "-m", `Merge OpenBot ${tag} into Rakitron`);
  const head = git("-C", checkout, "rev-parse", "HEAD");
  if (
    git("-C", checkout, "show", "-s", "--format=%P", head) !== `${source} ${commit}` ||
    git("-C", checkout, "rev-parse", "HEAD^{tree}") !== tree ||
    git("-C", checkout, "status", "--porcelain")
  )
    return review();
  const pipeline = await import(pathToFileURL(join(checkout, "scripts/openbot-x-update.mjs")).href);
  const digest = await pipeline.stage(tag, commit, from, head, source);
  progress(`ready:${digest}`);
}

function candidate(from) {
  assert.equal(process.platform, "win32");
  assert.equal(process.arch, "x64");
  assert.equal(git("status", "--porcelain"), "", "Commit the reviewed changes before staging.");
  const { parse } = createRequire(import.meta.url)("yaml");
  const config = parse(readFileSync(join(root, "electron-builder.x.yml"), "utf8"));
  const base = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const version = config.extraMetadata.version;
  assert.equal(config.productName, "Rakitron");
  assert.equal(config.appId, "app.openbot.desktop.x");
  assert.equal(config.publish, null);
  assert(versionPattern.test(base) && version.startsWith(`${base}-x.`));
  for (const value of [from, version]) {
    const [release, revision, ...rest] = value.split("-x.");
    assert(!rest.length && versionPattern.test(release) && /^[1-9]\d*$/.test(revision));
  }
  assert(version.localeCompare(from, "en", { numeric: true }) > 0, "The X update must be newer.");
  return { format: 1, product: "OpenBot X", from, version, source: git("rev-parse", "HEAD") };
}

async function regular(path) {
  const info = await lstat(path);
  assert(info.isDirectory() || info.isFile(), "A package cannot contain links or special files.");
  return true;
}

async function inventory(directory, prefix = "", files = []) {
  for (const name of (await readdir(directory)).sort()) {
    const full = join(directory, name);
    const path = prefix + name;
    const info = await lstat(full);
    if (info.isDirectory()) {
      await inventory(full, `${path}/`, files);
    } else {
      assert(info.isFile() && name.toLowerCase() !== "app-update.yml", "Unsafe package entry.");
      const hash = createHash("sha256");
      for await (const bytes of createReadStream(full)) hash.update(bytes);
      files.push({ path, sha256: hash.digest("hex") });
    }
  }
  return files;
}

async function publish(updates, incoming) {
  const lock = join(updates, "publish.lock");
  await mkdir(lock);
  try {
    const handle = await open(join(updates, "install.lock"), "a");
    try {
      const existing = ["ready.json", "package"].filter((name) => existsSync(join(updates, name)));
      if (existing.length) {
        const previous = await mkdtemp(join(updates, "previous-"));
        for (const name of existing) await rename(join(updates, name), join(previous, name));
      }
      await rename(join(incoming, "package"), join(updates, "package"));
      await rename(join(incoming, "ready.json"), join(updates, "ready.json"));
    } finally {
      await handle.close();
    }
  } finally {
    await rmdir(lock);
  }
}

export async function stagePackage(folder, from, expected = candidate(from)) {
  assert.deepEqual(candidate(from), expected);
  const updates = join(process.env.LOCALAPPDATA, "Programs", "OpenBot X Updates");
  await mkdir(updates, { recursive: true });
  assert((await lstat(updates)).isDirectory());
  const incoming = await mkdtemp(join(updates, "incoming-"));
  const packagePath = join(incoming, "package");
  await cp(folder, packagePath, { recursive: true, filter: regular, force: false, errorOnExist: true });
  const files = await inventory(packagePath);
  for (const required of [
    "OpenBot X.exe",
    "resources/app.asar",
    "resources/openbot-x/install-update.ps1",
    "resources/openbot-x/builder.json",
  ]) {
    assert(
      files.some((file) => file.path === required),
      `Missing ${required}`,
    );
  }
  const pin = JSON.parse(readFileSync(join(packagePath, "resources/openbot-x/builder.json"), "utf8"));
  assert.equal(pin.source, expected.source);
  assert.equal(resolve(pin.root).toLowerCase(), root.toLowerCase());
  assert.equal(
    pin.sha256,
    createHash("sha256")
      .update(readFileSync(import.meta.filename))
      .digest("hex"),
  );
  for (const key of ["node", "bun", "git", "bunx"]) {
    assert(lstatSync(pin[key]).isFile());
    if (automated) assert.equal(pin[key], process.env[`OPENBOT_X_${key.toUpperCase()}`]);
  }
  run(process.execPath, "scripts/openbot-x-update-smoke.mjs", packagePath);
  assert.deepEqual(await inventory(packagePath), files, "The package changed during the smoke test.");
  assert.deepEqual(candidate(from), expected);
  const base = expected.version.split("-x.")[0];
  const release = (path) =>
    JSON.parse(readFileSync(join(root, "src/renderer/src/features/updates", path), "utf8")).find(
      (entry) => entry.version === base,
    );
  const en = release("whats-new-releases.json");
  assert(en?.groups?.length, "The package needs release notes.");
  const bytes = JSON.stringify({ ...expected, notes: { en, id: release("whats-new/id.json") ?? en }, files });
  const digest = createHash("sha256").update(bytes).digest("hex");
  await writeFile(join(incoming, "ready.json"), bytes, { flag: "wx" });
  await publish(updates, incoming);
  await rmdir(incoming);
  if (!automated) process.stdout.write(`${JSON.stringify({ ...expected, digest })}\n`);
  return digest;
}

export async function stage(tag, commit, from, head, source) {
  const expected = candidate(from);
  if (head) assert.equal(expected.source, head);
  assert(expected.version.startsWith(`${tag.slice(1)}-x.`));
  git("merge-base", "--is-ancestor", commit, expected.source);
  const parents = git("show", "-s", "--format=%P", expected.source).split(" ");
  const local = source ?? parents[0];
  if (source || (parents.length === 2 && parents[1] === commit)) {
    assert.deepEqual(parents, [local, commit]);
    assert.deepEqual(schemaReview(root, local, commit, expected.source), [], "Review the database changes.");
  } else if (from === "0.96.9-x.5" && expected.version === "0.96.9-x.6") {
    const reviewed = "dd33333ea9adc3b706b52b4b7589ea9774d2f9e9";
    git("merge-base", "--is-ancestor", commit, reviewed);
    git("merge-base", "--is-ancestor", reviewed, expected.source);
    assert.deepEqual(schemaReview(root, reviewed, commit, expected.source), [], "Review the database changes.");
  } else {
    git("diff", "--exit-code", "--quiet", commit, expected.source, "--", ...schema);
  }
  run(process.execPath, "scripts/openbot-x-merge-e2e.mjs");
  run(bun, "scripts/openbot-x-one-click-e2e.mjs");
  run(bun, "scripts/openbot-x-vault-e2e.mjs");
  run(bun, "scripts/nouride-client-e2e.ts");
  run(process.execPath, "--import", "tsx", "scripts/nouride-bridge-e2e.ts");
  run(bun, "run", "test:desktop", "--", "src/main/ipc/nouride-inputs.test.ts", "--maxWorkers=1");
  run(bun, "run", "test:desktop", "--", "src/preload/nouride-decoding.test.ts", "--maxWorkers=1");
  run(bun, "scripts/openbot-x-release-notes-e2e.ts");
  run(bun, "scripts/browser-site-logins-e2e.ts");
  run(bun, "run", "test:desktop", "--", "src/backend/thread-context-usage-migration.test.ts", "--maxWorkers=1");
  await mkdir(build, { recursive: true });
  const fixtures = await mkdtemp(join(build, "x-team-"));
  try {
    for (const script of ["team-protocol-v10-e2e", "team-api-legacy-clients-e2e"]) {
      execFileSync(bun, [`scripts/${script}.ts`, "--keep-fixture"], {
        cwd: root,
        env: { ...env, TEMP: fixtures, TMP: fixtures, TMPDIR: fixtures },
        stdio,
        windowsHide: true,
      });
    }
  } finally {
    await rm(fixtures, { recursive: true, force: true, maxRetries: 5 });
  }
  progress("build");
  run(bun, "run", "voice:prepare-runtime");
  run(bun, "scripts/prepare-remote-desktop-runtime.ts", "win32", "x64");
  run(bun, "run", "verify:remote-desktop-runtime", "--windows");
  run(bun, "scripts/install-cua-driver.ts", "win32", "x64");
  run(bun, "run", "build");
  const output = mkdtempSync(join(build, "x-package-"));
  run(
    process.execPath,
    "node_modules/electron-builder/cli.js",
    "--config",
    "electron-builder.x.yml",
    "--win",
    "--x64",
    "--dir",
    "--publish",
    "never",
    `--config.directories.output=${output}`,
    "--config.electronDist=node_modules/electron/dist",
  );
  progress("stage");
  return stagePackage(join(output, "win-unpacked"), from, expected);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode, tag, option, from, ...rest] = process.argv.slice(2);
  if (automated) {
    try {
      assert(option === "--from" && rest.length === 2 && rest[0] === "--source");
      await automatic(tag, from, rest[1]);
    } catch {
      process.exitCode = 1;
    }
  } else {
    assert(["--check", "--prepare", "--stage"].includes(mode) && tag && !rest.length);
    assert(mode === "--stage" ? option === "--from" && from : !option);
    const commit = officialCommit(tag);
    if (mode === "--stage") await stage(tag, commit, from);
    else prepare(mode, tag, commit);
  }
}
