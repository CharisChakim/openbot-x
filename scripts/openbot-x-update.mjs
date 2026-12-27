import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

const root = resolve(import.meta.dirname, "..");
const upstream = "https://github.com/openbot-hub/openbot.git";
const build = join(root, ".openbot-build");
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const env = { ...process.env, OPENBOT_X_BUILD: "1", CSC_IDENTITY_AUTO_DISCOVERY: "false" };

function run(command, ...args) {
  execFileSync(command, args, { cwd: root, env, stdio: "inherit" });
}

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function officialCommit(tag) {
  assert(tag.startsWith("v") && versionPattern.test(tag.slice(1)), "Specify an official tag such as v0.96.7.");
  const ref = "refs/tags/" + tag;
  const refs = new Map(
    git("ls-remote", "--exit-code", upstream, ref, ref + "^{}")
      .split(/\r?\n/)
      .map((line) => line.split("\t").reverse()),
  );
  const commit = refs.get(ref + "^{}") ?? refs.get(ref);
  assert.match(commit, /^[0-9a-f]{40}$/);
  git("fetch", "--no-tags", "--no-write-fetch-head", upstream, ref);
  assert.equal(git("rev-parse", "--verify", commit + "^{commit}"), commit);
  return commit;
}

function prepare(mode, tag, commit) {
  const source = git("rev-parse", "HEAD");
  mkdirSync(build, { recursive: true });
  const work = mkdtempSync(join(build, "openbot-x-" + tag + "-"));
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
    git("worktree", "add", "--detach", report.checkout, source);
    const merge = spawnSync("git", ["merge", "--no-ff", "--no-commit", commit], {
      cwd: report.checkout,
      stdio: "inherit",
    });
    if (merge.error) throw merge.error;
    report.conflicts = git("-C", report.checkout, "diff", "--name-only", "--diff-filter=U", "-z")
      .split("\0")
      .filter(Boolean);
    assert(merge.status === 0 || report.conflicts.length, "The merge failed.");
    if (!report.conflicts.length) {
      const path = join(report.checkout, "electron-builder.x.yml");
      const config = readFileSync(path, "utf8");
      const version = tag.slice(1) + "-x.1";
      const updated = config.replace(/^ {2}version: \d+\.\d+\.\d+-x\.\d+\r?$/m, "  version: " + version);
      assert.equal(parse(updated).extraMetadata.version, version);
      writeFileSync(path, updated);
    }
  }
  const path = join(work, "merge.json");
  writeFileSync(path, JSON.stringify(report, null, 2));
  process.stdout.write(path + "\n" + JSON.stringify(report, null, 2) + "\n");
  if (report.conflicts.length) process.exitCode = 1;
}

function candidate(from) {
  assert.equal(process.platform, "win32");
  assert.equal(process.arch, "x64");
  assert.equal(git("status", "--porcelain"), "", "Commit the reviewed changes before staging.");
  const config = parse(readFileSync(join(root, "electron-builder.x.yml"), "utf8"));
  const base = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const version = config.extraMetadata.version;
  assert.equal(config.productName, "OpenBot X");
  assert.equal(config.appId, "app.openbot.desktop.x");
  assert.equal(config.publish, null);
  assert(versionPattern.test(base) && version.startsWith(base + "-x."));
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
      await inventory(full, path + "/", files);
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
  for (const required of ["OpenBot X.exe", "resources/app.asar", "resources/openbot-x/install-update.ps1"]) {
    assert(
      files.some((file) => file.path === required),
      "Missing " + required,
    );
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
  process.stdout.write(JSON.stringify({ ...expected, digest }) + "\n");
  return digest;
}

async function stage(tag, commit, from) {
  const expected = candidate(from);
  assert(expected.version.startsWith(tag.slice(1) + "-x."));
  git("merge-base", "--is-ancestor", commit, expected.source);
  run("bun", "scripts/openbot-x-vault-e2e.mjs");
  run("bun", "scripts/openbot-x-release-notes-e2e.ts");
  run("bun", "scripts/browser-site-logins-e2e.ts");
  run("bun", "run", "test:desktop", "--", "src/backend/thread-context-usage-migration.test.ts", "--maxWorkers=1");
  await mkdir(build, { recursive: true });
  const fixtures = await mkdtemp(join(build, "x-team-"));
  try {
    for (const script of ["team-protocol-v10-e2e", "team-api-legacy-clients-e2e"]) {
      execFileSync("bun", ["scripts/" + script + ".ts", "--keep-fixture"], {
        cwd: root,
        env: { ...env, TEMP: fixtures, TMP: fixtures, TMPDIR: fixtures },
        stdio: "inherit",
      });
    }
  } finally {
    await rm(fixtures, { recursive: true, force: true, maxRetries: 5 });
  }
  run("bun", "run", "voice:prepare-runtime");
  run("bun", "scripts/prepare-remote-desktop-runtime.ts", "win32", "x64");
  run("bun", "run", "verify:remote-desktop-runtime", "--windows");
  run("bun", "scripts/install-cua-driver.ts", "win32", "x64");
  run("bun", "run", "build");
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
    "--config.directories.output=" + output,
    "--config.electronDist=node_modules/electron/dist",
  );
  await stagePackage(join(output, "win-unpacked"), from, expected);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode, tag, option, from, ...rest] = process.argv.slice(2);
  assert(["--check", "--prepare", "--stage"].includes(mode) && tag && !rest.length);
  assert(mode === "--stage" ? option === "--from" && from : !option);
  const commit = officialCommit(tag);
  if (mode === "--stage") await stage(tag, commit, from);
  else prepare(mode, tag, commit);
}
