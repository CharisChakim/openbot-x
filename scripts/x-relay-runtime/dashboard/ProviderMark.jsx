import { providerLogoShape } from "./provider-logo-shape";

const marks = new Map([
  ["codex", "codex"],
  ["antigravity", "antigravity"],
  ["claudecode", "claude"],
  ["copilot", "copilot"],
  ["cursor", "cursor"],
  ["grok", "grok"],
  ["kimi-code", "kimi"],
]);
export function ProviderMark({ provider }) {
  const variant = !provider.isCustom && marks.get(provider.id);
  const shape = variant && providerLogoShape(variant);
  return (
    <span className="xr-mark" aria-hidden="true">
      {shape ? (
        <svg aria-hidden="true" data-provider={variant} viewBox={shape.viewBox}>
          {shape.paths.map((path) => (
            <path key={path.d} d={path.d} opacity={path.opacity} fillRule={path.evenOdd ? "evenodd" : undefined} />
          ))}
        </svg>
      ) : (
        provider.displayName.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
