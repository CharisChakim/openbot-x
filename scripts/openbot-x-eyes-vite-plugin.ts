import type { Plugin } from "vite";

function replaceOnce(code: string, anchor: string, insert: string): string {
  const first = code.indexOf(anchor);
  if (first < 0 || code.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error(
      "OpenBot X eye renderer no longer matches Bloub 0.9.0; review the renderer instead of losing the eye treatment silently.",
    );
  }
  return code.replace(anchor, () => insert);
}

const geometry = `
function openBotXExpression(state, expression) {
  if (state === "thinking") return "focus";
  if (state === "wide" || state === "notify") return "alert";
  if (expression === "attentif" || expression === "fier") return "focus";
  if (expression === "surpris" || expression === "curieux") return "alert";
  if (expression === "heureux" || expression === "excite") return "bright";
  return "rest";
}
function openBotXEye(w, h, pose) {
  const width = Math.min(w, 25);
  const x = width * .57, y = Math.min(h * .37, width * .64);
  const preset = pose === "focus" ? [1.17, .91, .2, -.075]
    : pose === "alert" ? [1.14, 1.38, .12, .055]
    : pose === "bright" ? [1.15, 1.17, .18, .08]
    : [1.16, 1.2, .16, 0];
  const [growX, growY, curvature, tilt] = preset;
  const halfX = pose ? x * growX : x;
  const halfY = pose === "bright" ? Math.max(y * growY, halfX * .72) : pose ? y * growY : y;
  const r = Math.max(.55, Math.min(width * (pose ? .18 : .155), halfY * .52));
  const p = (u,v) => u.toFixed(2) + "," + v.toFixed(2);
  const arm = (sign) => {
    const slope = sign * halfY + halfY * tilt;
    const length = Math.max(1, Math.hypot(halfX, slope)), u = -slope * r / length, v = halfX * r / length;
    const cap = "A" + p(r,r) + " 0 0 0 ";
    const bend = Math.max(-halfY, Math.min(halfY, sign * halfY * curvature));
    const first = p(-halfX+u,-slope+v);
    return "M" + first + (pose ? "Q" + p(u,bend+v) + " " : "L") + p(halfX+u,slope+v)
      + cap + p(halfX-u,slope-v) + (pose ? "Q" + p(-u,bend-v) + " " : "L") + p(-halfX-u,-slope-v)
      + cap + first + "Z";
  };
  return arm(1) + arm(-1);
}
`;

export function openBotXEyes(): Plugin {
  const browserModules = new Set<string>();
  return {
    name: "openbot-x-eyes",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      const path = id.replaceAll("\\", "/");
      if (!path.includes("/@norbert_bodziony/bloub/dist/package/")) return;
      if (path.includes("/chunks/BloubBot-") && !path.includes("BloubBot-server-")) {
        browserModules.add("flat");
        let patched = replaceOnce(
          code,
          "e: e().d,\n\t\t\t\t\t\tt: e().matrix,",
          "e: e().rest > .46 ? openBotXEye(e().w, e().h) : e().d,\n\t\t\t\t\t\tt: e().matrix,",
        );
        patched = replaceOnce(patched, "var t = Fe();", 'var t = Fe(); p(t, "data-openbot-x-eye", "flat");');
        return { code: geometry + patched, map: null };
      }
      if (path.endsWith("/plush.js")) {
        browserModules.add("plush");
        const patched = replaceOnce(
          code,
          "context: e,\n\t\t\tget passage()",
          "context: e,\n\t\t\tget openBotXState() { return k(); },\n\t\t\tget openBotXExpression() { return s.expression; },\n\t\t\tget passage()",
        );
        return { code: patched, map: null };
      }
      if (path.includes("/chunks/tint-image-") && !path.includes("tint-image-server-")) {
        browserModules.add("eyes");
        const serial = "\nlet openBotXEyeSerial = 0;\n";
        let patched = replaceOnce(
          code,
          "b = () => r().dy * 100 + (y()?.[n]?.y ?? 0), S =",
          'b = () => r().dy * 100 + (y()?.[n]?.y ?? 0), crossEye = () => e.openBotXState !== "asleep" && e.openBotXState !== "failed" && t().rest > .46 && h() < .55, S =',
        );
        patched = replaceOnce(
          patched,
          "var a = vt();\n\t\t\t\treturn v(a, g(w, {",
          `var a = vt(), art = vt();
            const ns = "http://www.w3.org/2000/svg";
            const stencil = document.createElementNS(ns, "clipPath");
            const cut = document.createElementNS(ns, "path");
            const fill = document.createElementNS(ns, "path");
            const id = "openbot-x-plush-eye-" + ++openBotXEyeSerial;
            stencil.id = id;
            stencil.append(cut);
            a.append(stencil, fill, art);
            fill.setAttribute("data-openbot-x-eye-ink", "");
            fill.setAttribute("fill", "#fff7e4");
            fill.setAttribute("stroke", "#2a1c31");
            fill.setAttribute("stroke-width", "1.7");
            fill.setAttribute("stroke-linejoin", "round");
            fill.setAttribute("paint-order", "stroke fill");
            fill.setAttribute("vector-effect", "non-scaling-stroke");
            E(() => {
              const pose = openBotXExpression(e.openBotXState, e.openBotXExpression);
              return { enabled: crossEye(), pose, shape: openBotXEye(o().w, o().h, pose) };
            }, ({enabled,pose,shape}) => {
              x(a, "data-openbot-x-eye", enabled ? "plush" : "closed");
              x(a, "data-openbot-x-eye-pose", enabled ? pose : void 0);
              x(fill, "d", enabled ? shape : void 0);
              x(cut, "d", shape);
              x(art, "clip-path", enabled ? "url(#" + id + ")" : void 0);
              x(art, "opacity", enabled ? .22 : void 0);
            });
            return v(art, g(w, {`,
        );
        return { code: serial + geometry + patched, map: null };
      }
    },
    buildEnd(error) {
      if (!error && (!browserModules.has("flat") || !browserModules.has("plush") || !browserModules.has("eyes"))) {
        this.error("OpenBot X did not build both Bloub eye renderers.");
      }
    },
  };
}
