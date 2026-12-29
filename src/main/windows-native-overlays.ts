import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { type BrowserWindow, type Rectangle, screen } from "electron";

export interface ParkedOverlay {
  dispose(): void;
  restore(window: BrowserWindow): void;
}

export async function parkOverlay(
  window: BrowserWindow,
  wake: () => void,
  inputRects?: readonly Rectangle[],
): Promise<ParkedOverlay | null> {
  if (process.platform !== "win32" || !process.resourcesPath || window.isDestroyed() || !window.isVisible())
    return null;
  const executable = join(process.resourcesPath, "openbot-x", "rakitron-overlays.exe");
  if (!existsSync(executable)) return null;
  const bounds = window.getContentBounds();
  const physical = screen.dipToScreenRect(window, bounds);
  const image = await window.webContents.capturePage().catch(() => null);
  if (!image || image.isEmpty() || window.isDestroyed() || !isDeepStrictEqual(bounds, window.getContentBounds()))
    return null;
  const { width, height, x, y } = physical;
  if (width < 1 || height < 1 || width * height > 4_194_304) return null;
  const scaleFactor = image.getScaleFactors()[0] ?? 1;
  const pixels = image.toBitmap({ scaleFactor });
  if (pixels.length !== width * height * 4) return null;
  const sx = width / bounds.width;
  const sy = height / bounds.height;
  for (const rect of inputRects ?? []) {
    const bottom = Math.min(height, Math.ceil((rect.y + rect.height) * sy));
    const right = Math.min(width, Math.ceil((rect.x + rect.width) * sx));
    for (let row = Math.max(0, Math.floor(rect.y * sy)); row < bottom; row++) {
      for (let col = Math.max(0, Math.floor(rect.x * sx)); col < right; col++) {
        const offset = (row * width + col) * 4 + 3;
        if (pixels[offset] === 0) pixels[offset] = 1;
      }
    }
  }
  if (!pixels.some((value, index) => index % 4 === 3 && value !== 0)) return null;
  return new Promise((resolve) => {
    const helper = spawn(executable, [], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let shown = false;
    let disposed = false;
    let waking = false;
    let click: { button: "left" | "right"; x: number; y: number } | undefined;
    const lines = createInterface({ input: helper.stdout });
    const timer = setTimeout(fail, 3000);
    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      lines.close();
      helper.stdin.end();
    }
    function resume() {
      if (waking || disposed) return;
      waking = true;
      wake();
    }
    function fail() {
      if (disposed) return;
      if (shown) resume();
      else resolve(null);
      dispose();
    }
    function restore(target: BrowserWindow) {
      dispose();
      if (target.isDestroyed()) return;
      const rect = target.getContentBounds();
      const cursor = screen.getCursorScreenPoint();
      const point = click ?? { x: cursor.x - rect.x, y: cursor.y - rect.y };
      if (point.x < 0 || point.y < 0 || point.x >= rect.width || point.y >= rect.height) return;
      target.webContents.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
      if (!click) return;
      target.webContents.sendInputEvent({ type: "mouseDown", ...click, clickCount: 1 });
      target.webContents.sendInputEvent({ type: "mouseUp", ...click, clickCount: 1 });
    }
    helper.once("error", fail);
    helper.once("exit", fail);
    helper.stdin.on("error", fail);
    helper.stdout.on("error", fail);
    lines.on("line", (line) => {
      if (disposed) return;
      const [event, id, px, py] = line.split(" ");
      if (id !== "1") return;
      if (event === "error") return fail();
      if (event === "shown" && !shown) {
        shown = true;
        clearTimeout(timer);
        resolve({ dispose, restore });
        return;
      }
      if (!shown) return;
      if (event === "click" || event === "right") {
        const xx = Number(px),
          yy = Number(py);
        if (!Number.isInteger(xx) || !Number.isInteger(yy) || xx < 0 || xx >= width || yy < 0 || yy >= height) return;
        click = { button: event === "click" ? "left" : "right", x: Math.floor(xx / sx), y: Math.floor(yy / sy) };
      } else if (event !== "hover") return;
      queueMicrotask(resume);
    });
    helper.stdin.write(`show 1 ${x} ${y} ${width} ${height}\n`);
    helper.stdin.write(pixels);
  });
}
