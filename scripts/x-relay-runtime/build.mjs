import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const pin = "dd3a030a4c0cfcda584ba98f194adc3e6e66fe92";
const source = resolve(process.env.RAKITRON_NOUGATE_SOURCE || join(root, "../nouride/internals/nougate"));
const parent = join(root, ".openbot-build");
const out = join(parent, "x-relay-runtime");
const engine = join(import.meta.dirname, "host.mjs");
const stamp = createHash("sha256")
  .update(pin)
  .update(readFileSync(engine))
  .update(readFileSync(import.meta.filename))
  .digest("hex");
const run = (file, args, cwd) => execFileSync(file, args, { cwd, windowsHide: true, stdio: "inherit" });
const bun = process.env.OPENBOT_X_BUN || "bun";
const git = process.env.OPENBOT_X_GIT || "git";
const node = process.env.OPENBOT_X_NODE || process.execPath;
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
mkdirSync(parent, { recursive: true });
if (!existsSync(join(out, "stamp")) || readFileSync(join(out, "stamp"), "utf8") !== stamp) {
  const work = mkdtempSync(join(parent, "relay-input-"));
  const archive = join(work, "sources.tar");
  const bundle = join(work, "bundle");
  const backend = join(work, "apps/backend");
  const frontend = join(work, "apps/frontend");
  mkdirSync(bundle);
  try {
    run(
      git,
      [
        "archive",
        pin,
        "--format=tar",
        "--output=" + archive,
        "--",
        "NOTICE",
        "bun.lock",
        "package.json",
        "apps/backend/package.json",
        "apps/backend/src",
        "apps/backend/tsconfig.json",
        "apps/frontend/package.json",
        "apps/frontend/index.html",
        "apps/frontend/public",
        "apps/frontend/src",
        "apps/frontend/vite.config.ts",
        "apps/frontend/tsconfig.json",
      ],
      source,
    );
    run("tar.exe", ["-xf", archive], work);
    copyFileSync(engine, join(backend, "src/x-relay-host.mjs"));
    run(bun, ["install", "--frozen-lockfile", "--offline", "--ignore-scripts", "--linker=hoisted"], work);
    run(
      bun,
      [
        "build",
        "--compile",
        "--no-compile-autoload-dotenv",
        "--no-compile-autoload-bunfig",
        "--no-compile-autoload-tsconfig",
        "--no-compile-autoload-package-json",
        "--outfile=" + join(bundle, "x-relay.exe"),
        "src/x-relay-host.mjs",
      ],
      backend,
    );
    run(node, [join(work, "node_modules/vite/bin/vite.js"), "build"], frontend);
    cpSync(join(frontend, "dist"), join(bundle, "frontend"), { recursive: true });
    copyFileSync(join(work, "NOTICE"), join(bundle, "NOTICE"));
    writeFileSync(join(bundle, "source.txt"), "Nougate " + pin + "\nInternal use only — Nouverse.\n");
    writeFileSync(join(bundle, "stamp"), stamp);
    if (existsSync(out)) renameSync(out, join(parent, "x-relay-runtime-" + Date.now()));
    renameSync(bundle, out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
assert(existsSync(join(out, "x-relay.exe")) && existsSync(join(out, "frontend/index.html")));
