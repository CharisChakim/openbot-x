import { X_RELAY_GATEWAY_FLOWS, type XRelayGatewayProvider, type XRelayGatewayState } from "@openbot/contracts/ipc";
import { decodeCount, decodeList, decodeOneOf, requiredBoolean, requiredString } from "@openbot/contracts/ipc-decoding";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { redactSecrets } from "@openbot/logging";

export function gatewayProviders(value: unknown): XRelayGatewayProvider[] {
  return decodeList(value, "providers", (p) => {
    const id = requiredString(p, "id");
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error();
    return {
      id,
      displayName: redactSecrets(requiredString(p, "displayName")).slice(0, 128),
      count: decodeCount(p.accountCount, "accountCount"),
      limit: p.accountLimit === null ? null : decodeCount(p.accountLimit, "accountLimit"),
      modelCount: decodeCount(p.modelCount, "modelCount"),
      isCustom: requiredBoolean(p, "isCustom"),
      flow: p.accountFlow == null ? null : decodeOneOf(p.accountFlow, X_RELAY_GATEWAY_FLOWS, "flow"),
    };
  });
}

export function gatewayAccounts(value: unknown): XRelayGatewayState["accounts"] {
  return decodeList(value, "accounts", (a) => {
    const label = typeof a.label === "string" ? a.label : typeof a.email === "string" ? a.email : "";
    const invalid =
      a.invalidatedAt || a.disabled || (isDynamicRecord(a.capabilities) && a.capabilities.invalid === true);
    const cooling =
      isDynamicRecord(a.cooldowns) &&
      Object.values(a.cooldowns).some((until) => typeof until === "number" && until > Date.now());
    return {
      label: redactSecrets(label).slice(0, 160),
      status: invalid ? "expired" : cooling ? "cooldown" : "connected",
      ...(typeof a.lastUsed === "number" && a.lastUsed > 0 ? { lastActive: decodeCount(a.lastUsed, "lastUsed") } : {}),
    };
  });
}

const keyPages = new Set([
  "https://platform.openai.com/api-keys",
  "https://platform.claude.com/settings/keys",
  "https://aistudio.google.com/apikey",
  "https://platform.deepseek.com/api_keys",
  "https://console.x.ai/",
  "https://z.ai/manage-apikey/apikey-list",
  "https://opencode.ai/console",
  "https://commandcode.ai/settings/keys",
]);

export function gatewayProviderPage(pathname: string, target: string) {
  return (
    (pathname === "/frontend/custom-providers" && keyPages.has(target)) ||
    (pathname === "/frontend/providers/antigravity" &&
      target === "https://cloud.google.com/gemini/docs/codeassist/request-license")
  );
}

const issuers = new Map<string, readonly string[]>([
  ["codex", ["auth.openai.com"]],
  ["claudecode", ["claude.ai"]],
  ["antigravity", ["accounts.google.com"]],
  ["copilot", ["github.com"]],
  [
    "kiro",
    [
      "view.awsapps.com",
      "device.sso.us-east-1.amazonaws.com",
      "signin.aws.amazon.com",
      "us-east-1.signin.aws.amazon.com",
    ],
  ],
  ["cursor", ["cursor.com"]],
  ["grok", ["auth.x.ai", "accounts.x.ai", "grok.com"]],
  ["glm", ["chat.z.ai", "zcode.z.ai"]],
  ["kimi-code", ["www.kimi.com", "kimi.com", "auth.kimi.com"]],
  ["minimax-code", ["account.minimax.io", "www.minimax.io", "platform.minimax.io"]],
]);

export function gatewayIssuer(providerId: string, raw: unknown): URL {
  if (typeof raw !== "string" || raw.length > 16384) throw new Error();
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || !issuers.get(providerId)?.includes(url.host))
    throw new Error();
  if (providerId === "codex" || providerId === "claudecode" || providerId === "antigravity") {
    const callback = URL.parse(url.searchParams.get("redirect_uri") ?? "");
    if (callback?.protocol !== "http:" || callback.hostname !== "localhost" || callback.username || callback.password)
      throw new Error();
    if (providerId !== "antigravity" && (!url.searchParams.get("state") || url.pathname !== "/oauth/authorize"))
      throw new Error();
  }
  return url;
}

export function gatewayCallback(raw: string, issuer: URL) {
  const expectedState = issuer.searchParams.get("state");
  if (!raw || /[\s\p{Cc}]/u.test(raw)) throw new Error();
  if (!raw.includes("?") && !raw.includes("://")) {
    return { code: raw, ...(expectedState ? { state: expectedState } : {}) };
  }
  const url = new URL(raw);
  const expected = new URL(issuer.searchParams.get("redirect_uri") ?? "");
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (
    url.origin !== expected.origin ||
    url.pathname !== expected.pathname ||
    url.username ||
    url.password ||
    !code ||
    state !== expectedState
  )
    throw new Error();
  return { code, ...(state ? { state } : {}) };
}
