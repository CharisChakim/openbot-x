import { tintRamp } from "@norbert_bodziony/bloub/plush";
import { OPENBOT_X_BUILD } from "@openbot/contracts/app-language";
import type { BloubAvatarProfile } from "@openbot/ui/bloub-avatar";
import openBotMark from "../../assets/felt-card/openbot-mark.svg?url";
import openBotXMark from "../../assets/felt-card/openbot-x-mark.svg?url";
import { CARD_PLACEMENTS, type CardArt, cardShadowColor, loadCardImage } from "./card-art";

const WORLDS = import.meta.glob<string>("../../assets/felt-card/world/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const BODIES = import.meta.glob<string>("../../assets/felt-card/felt/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const EYES = import.meta.glob<string>("../../assets/felt-card/eyes/*.webp", {
  query: "?url",
  import: "default",
});

export async function loadFeltCardArt(profile: BloubAvatarProfile): Promise<CardArt> {
  const worldUrl = WORLDS[`../../assets/felt-card/world/${profile.shape}.webp`];
  const bodyUrl = BODIES[`../../assets/felt-card/felt/${profile.shape}.webp`];
  const loadEyesUrl = EYES[`../../assets/felt-card/eyes/${profile.shape}-${profile.expression}.webp`];
  if (!worldUrl || !bodyUrl || !loadEyesUrl) throw new Error(`The share card has no felt for ${profile.shape}.`);
  const [world, grey, eyes, mark] = await Promise.all([
    loadCardImage(worldUrl),
    loadCardImage(bodyUrl),
    loadEyesUrl().then(loadCardImage),
    loadCardImage(OPENBOT_X_BUILD ? openBotXMark : openBotMark),
  ]);
  return {
    world,
    layers: [tinted(grey, profile.color), OPENBOT_X_BUILD ? crossStitchShareEyes(eyes) : eyes],
    mark,
    placement: CARD_PLACEMENTS[profile.shape],
    shadowColor: cardShadowColor(profile.color),
  };
}

function tinted(grey: HTMLImageElement, color: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = grey.naturalWidth;
  canvas.height = grey.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The share card cannot be drawn.");
  context.drawImage(grey, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const ramp = tintRamp(color);
  const data = pixels.data;
  for (let index = 0; index < data.length; index += 4) {
    const level = (data[index] ?? 0) * 3;
    data[index] = ramp[level] ?? 0;
    data[index + 1] = ramp[level + 1] ?? 0;
    data[index + 2] = ramp[level + 2] ?? 0;
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

function crossStitchShareEyes(original: HTMLImageElement): HTMLCanvasElement | HTMLImageElement {
  const canvas = document.createElement("canvas");
  const width = original.naturalWidth;
  const height = original.naturalHeight;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return original;
  ctx.drawImage(original, 0, 0);
  const alpha = ctx.getImageData(0, 0, width, height).data;
  const columns = new Uint16Array(width);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if ((alpha[(y * width + x) * 4 + 3] ?? 0) > 100) columns[x] = (columns[x] ?? 0) + 1;
    }
  const spans: { left: number; right: number }[] = [];
  for (let left = 0, right = 0; left < width; left = right + 1) {
    if ((columns[left] ?? 0) < 2) {
      right = left;
      continue;
    }
    right = left + 1;
    while (right < width && (columns[right] ?? 0) >= 2) right++;
    if (right - left > 7) spans.push({ left, right });
  }
  if (spans.length !== 2) return original;
  for (const { left, right } of spans) {
    let top = height,
      bottom = 0,
      count = 0,
      sumX = 0,
      sumY = 0,
      sumXY = 0,
      sumY2 = 0;
    for (let y = 0; y < height; y++)
      for (let x = left; x < right; x++) {
        if ((alpha[(y * width + x) * 4 + 3] ?? 0) <= 100) continue;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        count++;
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumY2 += y * y;
      }
    if (!count || bottom - top < (right - left) * 0.34) continue;
    const x = sumX / count,
      y = sumY / count;
    const slope = (sumXY / count - x * y) / Math.max(1, sumY2 / count - y * y);
    const angle = Math.atan(Math.max(-0.36, Math.min(0.36, slope)));
    const dx = Math.min((right - left) * 0.37, (bottom - top) * 0.45);
    const dy = Math.min((bottom - top) * 0.39, (right - left) * 0.54);
    ctx.clearRect(Math.max(0, left - 3), 0, right - left + 6, height);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-angle);
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.quadraticCurveTo(0, 0, dx, dy);
    ctx.moveTo(dx, -dy);
    ctx.quadraticCurveTo(0, 0, -dx, dy);
    ctx.lineWidth = Math.max(3, dx * 0.53);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#634721";
    ctx.stroke();
    ctx.lineWidth *= 0.74;
    ctx.strokeStyle = "#f6e2ad";
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}
