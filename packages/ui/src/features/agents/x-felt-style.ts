import type { ExpressionId } from "@norbert_bodziony/bloub";

export { OPENBOT_X_BUILD as X_FELT_ENABLED } from "@openbot/contracts/app-language";
export const X_FELT_STYLES = ["sky", "moss", "ember"] as const;
export type XFeltStyle = (typeof X_FELT_STYLES)[number];
const PREFIX = { sky: "xf1:", moss: "xf2:", ember: "xf3:" } as const;
const MAX_PROFILE_SEED_LENGTH = 128;

export function xFeltSelection(seed: string): { style: XFeltStyle | null; base: string } {
  for (const style of X_FELT_STYLES) {
    const prefix = PREFIX[style];
    if (seed.startsWith(prefix) && seed.length > prefix.length) return { style, base: seed.slice(prefix.length) };
  }
  return { style: null, base: seed };
}

export function xFeltSeed(seed: string, style: XFeltStyle | null): string | null {
  const { base } = xFeltSelection(seed);
  if (style === null) return base;
  return base.length <= MAX_PROFILE_SEED_LENGTH - PREFIX[style].length ? PREFIX[style] + base : null;
}

export const X_FELT_EXPRESSIONS = [
  "neutre",
  "attentif",
  "curieux",
  "heureux",
] as const satisfies readonly ExpressionId[];

export function xFeltBaseExpression(expression: ExpressionId): (typeof X_FELT_EXPRESSIONS)[number] {
  if (expression === "surpris" || expression === "curieux") return "curieux";
  if (expression === "attentif" || expression === "fier") return "attentif";
  if (expression === "heureux" || expression === "excite") return "heureux";
  return "neutre";
}
