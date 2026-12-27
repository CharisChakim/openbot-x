const { copyFile, lstat, mkdir, readFile, unlink } = require("node:fs/promises");
const { join } = require("node:path");

module.exports = async function keepOneChromiumNotice({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== "win32") return;
  const brandDirectory = join(appOutDir, "resources", "icons", "openbot-x");
  await mkdir(brandDirectory, { recursive: true });
  await copyFile(join(__dirname, "../build/openbot-x/icon.png"), join(brandDirectory, "icon.png"));
  const updateDirectory = join(appOutDir, "resources", "openbot-x");
  await mkdir(updateDirectory, { recursive: true });
  await copyFile(join(__dirname, "../build/openbot-x/install-update.ps1"), join(updateDirectory, "install-update.ps1"));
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
