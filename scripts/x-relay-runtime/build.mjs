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
const dashboard = join(import.meta.dirname, "dashboard");
const assets = new Map([
  ["src/components/layout/EmbeddedShell.tsx", join(dashboard, "Shell.jsx")],
  ["src/routes/index.tsx", join(dashboard, "Overview.jsx")],
  ["src/components/metrics/StatTile.tsx", join(dashboard, "StatTile.jsx")],
  ["src/relay/ProviderMark.jsx", join(dashboard, "ProviderMark.jsx")],
  ["src/relay/dashboard.css", join(dashboard, "dashboard.css")],
  ["src/relay/tokens.css", join(root, "packages/brand/src/tokens.css")],
  ["src/relay/provider-logo-shape.ts", join(root, "packages/brand/src/provider-logo-shape.ts")],
  ["src/relay/inter.woff2", join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")],
  ["public/inter-license.txt", join(root, "node_modules/@fontsource-variable/inter/LICENSE")],
  ["public/favicon.svg", join(root, "build/openbot-x/icon.svg")],
]);
const catalog = join(root, "packages/i18n/src/messages/en/customProvider.ts");
const fingerprint = createHash("sha256")
  .update(pin)
  .update(readFileSync(engine))
  .update(readFileSync(import.meta.filename));
for (const file of [...assets.values(), catalog]) fingerprint.update(readFileSync(file));
const stamp = fingerprint.digest("hex");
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
    mkdirSync(join(frontend, "src/relay"));
    for (const [relative, file] of assets) copyFileSync(file, join(frontend, relative));
    const labels = execFileSync(
      bun,
      [
        "-e",
        'import { messages } from "./packages/i18n/src/messages/en/customProvider.ts"; const prefix="customProvider.xRelay.";process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(messages).filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),v]))))',
      ],
      { cwd: root, windowsHide: true, encoding: "utf8" },
    );
    writeFileSync(join(frontend, "src/relay/labels.json"), labels);
    const text = JSON.parse(labels);
    const documentPath = join(frontend, "index.html");
    const html = readFileSync(documentPath, "utf8")
      .replace(/<title>[^<]*<\/title>/, "<title>" + text.title + "</title>")
      .replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>/g, "")
      .replace(/<meta name="theme-color"[^>]*>/, "");
    writeFileSync(documentPath, html);
    const customPath = join(frontend, "src/routes/custom-providers.tsx");
    const custom = readFileSync(customPath, "utf8");
    assert(custom.includes("Point Nougate at"));
    writeFileSync(customPath, custom.replace("Point Nougate at", "Point " + text.title + " at"));
    const keysPath = join(frontend, "src/routes/api-keys.tsx");
    const keys = readFileSync(keysPath, "utf8");
    const description =
      /Issue <code className="font-mono">sk-nou-…<\/code> keys so clients can authenticate against\s+the LLM proxy routes\./;
    assert(description.test(keys));
    writeFileSync(
      keysPath,
      keys
        .replace(description, text["dashboard.clientAccess"])
        .replace(">Gateway API Keys<", ">" + text.gatewayKeys + "<"),
    );
    const providerPath = join(frontend, "src/routes/providers/$providerId/index.tsx");
    const detail = readFileSync(providerPath, "utf8");
    assert(detail.includes("{detail.displayName} Portal"));
    writeFileSync(
      providerPath,
      'import { ProviderMark } from "@/relay/ProviderMark";\n' +
        detail
          .replace("label: 'Model Specs'", "label: " + JSON.stringify(text["dashboard.models"]))
          .replace("label: 'Provider Config'", "label: " + JSON.stringify(text.settingsTab))
          .replace("{detail.displayName} Portal", "<ProviderMark provider={detail} />{detail.displayName}"),
    );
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
