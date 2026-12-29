import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "..");
const output = join(root, ".openbot-build", "native-overlays");
const executable = process.argv[2]
  ? join(resolve(process.argv[2]), "resources", "openbot-x", "rakitron-overlays.exe")
  : join(output, "release", "rakitron-overlays.exe");

async function checkFrame(header, pixels, expected) {
  const helper = spawn(executable, [], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(helper, "exit");
  const timeout = setTimeout(() => helper.kill(), 5000);
  const lines = createInterface({ input: helper.stdout });
  try {
    const reader = lines[Symbol.asyncIterator]();
    assert.equal((await reader.next()).value, "ready");
    helper.stdin.write(`show 1 -30000 -30000 ${header}\n`);
    if (pixels) helper.stdin.write(pixels);
    else helper.stdin.end();
    assert.equal((await reader.next()).value, expected);
    if (pixels) helper.stdin.end();
    const [code] = await closed;
    assert.equal(code, expected === "shown 1" ? 0 : 1);
    return { header, expected, code };
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (helper.exitCode === null) helper.kill();
  }
}

const frame = Buffer.alloc(128 * 32 * 4);
frame[3] = 255;
const shown = await checkFrame("128 32", frame, "shown 1");
const oversized = await checkFrame("8192 8192", null, "error 1");
const truncated = await checkFrame("128 32", null, "error 1");
await mkdir(output, { recursive: true });
await writeFile(join(output, "smoke.json"), JSON.stringify({ shown, oversized, truncated }, null, 2));
