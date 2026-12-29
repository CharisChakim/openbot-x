import type { XRelayRequest, XRelayResult } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import { redactSecrets, registerSecretValue } from "@openbot/logging";
import { dialog, type WebContents } from "electron";
import { ROUTES } from "../../backend/x-relay/relay-core.ts";
import type { createXRelayLocalHost } from "../x-relay-local-host";
import { authorizedHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { parseXRelayRequest } from "./x-relay-inputs";

export interface XRelayDependencies {
  getHost: ReturnType<typeof createXRelayLocalHost>;
  getOwner: () => string | null;
  sessionSignal: () => AbortSignal;
  isMain: (sender: WebContents) => boolean;
  agents: () => { id: string; name: string }[];
  translate: AppTranslate;
}
const rangeMs = { "24h": 86400000, "7d": 604800000, "30d": 2592000000 };
export function xRelayIpcHandlers(d: XRelayDependencies): Pick<IpcGroupHandlers, "xRelay"> {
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
            const host = await d.getHost(owner);
            if (!valid()) return denied();
            let reply: string | undefined;
            if (input.action !== "status") {
              const agentIds =
                input.action === "configure" ? input.agentIds : input.action === "playground" ? [input.agentId] : [];
              if (!canUse(agentIds)) return denied();
              const detail =
                input.action === "playground"
                  ? input.text
                  : agentIds.map((id) => d.agents().find((a) => a.id === id)?.name ?? id).join(", ");
              const result = await dialog.showMessageBox({
                type: "question",
                title: "X Relay",
                message: d.translate(
                  input.action === "playground"
                    ? "customProvider.xRelay.confirmSend"
                    : input.action === "configure"
                      ? "customProvider.xRelay.confirmConfigure"
                      : "customProvider.xRelay.confirmDisconnect",
                  { provider: ROUTES[input.route].provider },
                ),
                detail,
                buttons: [d.translate("common.cancel"), d.translate("common.continue")],
                defaultId: 0,
                cancelId: 0,
              });
              if (result.response !== 1 || !valid() || !canUse(agentIds)) return denied();
              if (input.action === "configure") {
                registerSecretValue(input.key);
                await host.configure({ route: input.route, apiKey: input.key, allowedAgentIds: input.agentIds });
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
                accounts: view.accounts.map(({ route, model, keyConfigured }) => ({ route, model, keyConfigured })),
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
