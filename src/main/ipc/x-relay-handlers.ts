import { createHash, randomBytes } from "node:crypto";
import type { XRelayRequest, XRelayResult } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { AppTranslate } from "@openbot/i18n";
import { redactSecrets, registerSecretValue } from "@openbot/logging";
import { Effect } from "effect";
import { dialog, type WebContents } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import { ROUTES } from "../../backend/x-relay/relay-core.ts";
import { createXRelayGateway } from "../x-relay-gateway";
import type { createXRelayLocalHost } from "../x-relay-local-host";
import { authorizedHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { parseXRelayRequest } from "./x-relay-inputs";

export interface XRelayDependencies {
  openExternal: (url: string) => Promise<void>;
  getHost: ReturnType<typeof createXRelayLocalHost>;
  getOwner: () => string | null;
  sessionSignal: () => AbortSignal;
  isMain: (sender: WebContents) => boolean;
  agents: () => { id: string; name: string }[];
  translate: AppTranslate;
}
const rangeMs = { "24h": 86400000, "7d": 604800000, "30d": 2592000000 };
export function xRelayIpcHandlers(d: XRelayDependencies): Pick<IpcGroupHandlers, "xRelay"> {
  const gateway = createXRelayGateway(d);
  let pending: { owner: string; signal: AbortSignal; verifier: string; expires: number } | undefined;
  const denied = () => ({ error: d.translate("customProvider.xRelay.denied") });
  return {
    xRelay: {
      run: authorizedHandler(
        (event) => {
          if (!d.isMain(event.sender) || !d.getOwner()) throw new Error(d.translate("customProvider.xRelay.denied"));
        },
        parseXRelayRequest,
        async (_event, input: XRelayRequest): Promise<XRelayResult> => {
          const owner = d.getOwner(),
            signal = d.sessionSignal();
          if (!owner || signal.aborted) return denied();
          const valid = () => owner === d.getOwner() && !signal.aborted;
          const canUse = (ids: readonly string[]) => ids.every((id) => d.agents().some((a) => a.id === id));
          try {
            if (input.action === "gateway") {
              const result = await gateway(input.request, owner, signal);
              return valid() ? result : denied();
            }
            const host = await d.getHost(owner);
            if (!valid()) return denied();
            let reply: string | undefined;
            if (input.action === "authorize") {
              const pages = {
                "openai-responses": "https://platform.openai.com/api-keys",
                "groq-openai": "https://console.groq.com/keys",
                "openrouter-free": "https://openrouter.ai/auth",
              };
              const url = new URL(pages[input.route]);
              if (input.route === "openrouter-free") {
                const verifier = randomBytes(32).toString("base64url");
                pending = { owner, signal, verifier, expires: Date.now() + 600000 };
                url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
                url.searchParams.set("code_challenge_method", "S256");
                url.searchParams.set("key_label", "Rakitron X Relay");
              }
              await d.openExternal(url.href);
            } else if (input.action !== "status") {
              const agentIds =
                input.action === "configure" || input.action === "access"
                  ? input.agentIds
                  : input.action === "playground"
                    ? [input.agentId]
                    : [];
              if (!canUse(agentIds)) return denied();
              const detail =
                input.action === "playground"
                  ? input.text
                  : agentIds.map((id) => d.agents().find((a) => a.id === id)?.name ?? id).join(", ");
              const result = await dialog.showMessageBox({
                type: "question",
                title: d.translate("customProvider.xRelay.title"),
                message: d.translate(
                  input.action === "playground"
                    ? "customProvider.xRelay.confirmSend"
                    : input.action === "configure"
                      ? "customProvider.xRelay.confirmConfigure"
                      : input.action === "access"
                        ? "customProvider.xRelay.confirmAccess"
                        : input.action === "disconnect"
                          ? "customProvider.xRelay.confirmDisconnect"
                          : "customProvider.xRelay.confirmConnect",
                  { provider: ROUTES[input.route].provider },
                ),
                detail,
                buttons: [d.translate("common.cancel"), d.translate("common.continue")],
                defaultId: 0,
                cancelId: 0,
              });
              if (result.response !== 1 || !valid() || !canUse(agentIds)) return denied();
              if (input.action === "exchange") {
                const login = pending;
                pending = undefined;
                if (
                  !login ||
                  login.owner !== owner ||
                  login.signal !== signal ||
                  login.signal.aborted ||
                  login.expires <= Date.now()
                )
                  return denied();
                registerSecretValue(input.code);
                const key = await runCauseEffect(
                  Effect.tryPromise({
                    try: async () => {
                      const response = await fetch("https://openrouter.ai/api/v1/auth/keys", {
                        method: "POST",
                        redirect: "error",
                        headers: { "Content-Type": "application/json" },
                        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
                        body: JSON.stringify({
                          code: input.code,
                          code_verifier: login.verifier,
                          code_challenge_method: "S256",
                        }),
                      });
                      if (!response.ok) throw new Error();
                      const result = await response.json();
                      if (!isDynamicRecord(result) || typeof result.key !== "string" || !result.key.trim())
                        throw new Error();
                      return result.key;
                    },
                    catch: () => ({ cause: new Error("openrouter-authorization-failed") }),
                  }),
                );
                if (!valid()) return denied();
                registerSecretValue(key);
                await host.configure({ route: input.route, apiKey: key, allowedAgentIds: [] });
              } else if (input.action === "access") {
                await host.setAccess(input.route, input.agentIds);
              } else if (input.action === "configure" || input.action === "connect") {
                registerSecretValue(input.key);
                await host.configure({ route: input.route, apiKey: input.key, allowedAgentIds: agentIds });
              } else if (input.action === "disconnect") await host.disconnect(input.route);
              else {
                const result = await host.send({
                  route: input.route,
                  agentId: input.agentId,
                  clientId: "local-x-relay-playground",
                  messages: [{ role: "user", content: input.text }],
                  maxOutputTokens: 512,
                  signal,
                });
                reply = redactSecrets(result.text);
              }
            }
            if (!valid()) return denied();
            const now = Date.now(),
              view = host.dashboard({ fromMs: now - rangeMs[input.range], toMs: now + 1 });
            return {
              dashboard: {
                accounts: view.accounts.map(({ route, model, keyConfigured, allowedAgents }) => ({
                  route,
                  model,
                  keyConfigured,
                  allowedAgents: allowedAgents.filter((agent) => canUse([agent.id])),
                })),
                byRoute: view.accounts.map(({ route }) => {
                  const row = view.usage.byProvider.find((entry) => entry.id === route);
                  const empty = { reportedTotal: null, reportedRequests: 0, unknownRequests: 0 };
                  return {
                    route,
                    requests: row?.requests ?? 0,
                    attempted: row?.attempted ?? 0,
                    failed: row ? row.outcome.failed + row.outcome["rate-limited"] : 0,
                    input: row?.inputTokens ?? empty,
                    output: row?.outputTokens ?? empty,
                  };
                }),
                agents: d.agents(),
                requests: view.usage.requests,
                attempted: view.usage.attempted,
                failed: view.usage.outcome.failed + view.usage.outcome["rate-limited"],
                input: view.usage.inputTokens,
                output: view.usage.outputTokens,
                cached: view.usage.cachedInputTokens,
                avgLatencyMs: view.usage.completedAvgLatencyMs,
                active: view.capacity.active,
                maxConcurrent: view.capacity.maxConcurrent,
                keyringAvailable: view.keyringAvailable,
                persistence: view.persistence.health,
              },
              ...(reply === undefined ? {} : { reply }),
            };
          } catch {
            return { error: d.translate("customProvider.xRelay.failed") };
          }
        },
      ),
    },
  };
}
