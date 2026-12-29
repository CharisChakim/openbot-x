const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { copyFile, cp, lstat, mkdir, readdir, readFile, unlink, writeFile } = require("node:fs/promises");
const { join, resolve } = require("node:path");

async function writeBuildSource(directory) {
  const root = resolve(__dirname, "..");
  const findTool = (name) => {
    const configured = process.env["OPENBOT_X_" + name.toUpperCase()];
    if (configured) return configured;
    return execFileSync(join(process.env.SystemRoot, "System32", "where.exe"), [name + ".exe"], {
      encoding: "utf8",
      windowsHide: true,
    }).split(/\r?\n/u)[0];
  };
  const git = findTool("git");
  const source = execFileSync(git, ["rev-parse", "--verify", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  const runner = "scripts/openbot-x-update.mjs";
  const bytes = await readFile(join(root, runner));
  execFileSync(git, ["diff", "--quiet", "HEAD", "--", runner], { cwd: root, windowsHide: true });
  const pin = {
    root,
    source,
    git,
    node: findTool("node"),
    bun: findTool("bun"),
    bunx: findTool("bunx"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  await writeFile(join(directory, "builder.json"), JSON.stringify(pin));
}

module.exports = async function keepOneChromiumNotice({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== "win32") return;
  const assets = join(__dirname, "../out/renderer/assets");
  let xEyes = false;
  for (const name of await readdir(assets)) {
    if (name.endsWith(".js") && (await readFile(join(assets, name))).includes("data-openbot-x-eye-ink")) {
      xEyes = true;
      break;
    }
  }
  if (!xEyes) throw new Error("Rebuild the Rakitron renderer with OPENBOT_X_BUILD=1 before packaging.");
  const brandDirectory = join(appOutDir, "resources", "icons", "openbot-x");
  await mkdir(brandDirectory, { recursive: true });
  await copyFile(join(__dirname, "../build/openbot-x/icon.png"), join(brandDirectory, "icon.png"));
  const updateDirectory = join(appOutDir, "resources", "openbot-x");
  await mkdir(updateDirectory, { recursive: true });
  await copyFile(join(__dirname, "../build/openbot-x/install-update.ps1"), join(updateDirectory, "install-update.ps1"));
  await writeBuildSource(updateDirectory);
  const relay = join(__dirname, "../.openbot-build/x-relay-runtime");
  execFileSync(process.env.OPENBOT_X_NODE || process.execPath, [join(__dirname, "x-relay-runtime/build.mjs")], {
    windowsHide: true,
    stdio: "inherit",
  });
  const packedRelay = join(updateDirectory, "relay");
  await mkdir(packedRelay, { recursive: true });
  for (const file of ["frontend", "x-relay.exe", "NOTICE", "source.txt"]) {
    await cp(join(relay, file), join(packedRelay, file), { recursive: true });
  }
  const notice = "LICENSES.chromium.html";
  const kept = join(appOutDir, "resources", "licenses", notice);
  const duplicate = join(appOutDir, notice);
  if (!(await lstat(kept)).isFile()) throw new Error("The required Chromium notice is not a regular file.");
  const keptBytes = await readFile(kept);
  if (keptBytes.length === 0) throw new Error("The required Chromium notice is empty.");
  const duplicateFile = await lstat(duplicate).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!duplicateFile) return;
  if (!duplicateFile.isFile() || !keptBytes.equals(await readFile(duplicate))) {
    throw new Error("The Chromium notices are not identical regular files; keep both and review the package.");
  }
  await unlink(duplicate);
};
