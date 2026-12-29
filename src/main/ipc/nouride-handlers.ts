import type { NourideBridgeRequest, NourideRequest, NourideResult } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { dialog, type WebContents } from "electron";
import type { createNourideBridge } from "../nouride-bridge";
import type { NourideClient } from "../nouride-client";
import { authorizedHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { parseNourideRequest } from "./nouride-inputs";

export interface NourideIpcDependencies {
  client: NourideClient;
  bridge: ReturnType<typeof createNourideBridge>;
  getOwner: () => string | null;
  sessionSignal: () => AbortSignal;
  isMain: (sender: WebContents) => boolean;
  translate: AppTranslate;
}

function isBridge(input: NourideRequest): input is NourideBridgeRequest {
  return (
    input.action === "bridge" ||
    input.action === "pair" ||
    input.action === "unpair" ||
    input.action === "delegate" ||
    input.action === "approve" ||
    input.action === "reject" ||
    input.action === "returnResult"
  );
}

function transferDetails(input: NourideBridgeRequest, state: NourideResult) {
  const pair = state.pair;
  if (!pair) return null;
  const task = "taskId" in input ? state.tasks?.find((item) => item.id === input.taskId) : undefined;
  const direction = input.action === "delegate" ? input.direction : task?.direction;
  const text = input.action === "delegate" ? input.text : input.action === "returnResult" ? task?.result : task?.text;
  if (!direction || !text) return null;
  const toX = (direction === "toX") !== (input.action === "returnResult");
  const target = toX ? "Rakitron · " + pair.localAgentId : "Nouride · " + pair.agentId;
  return { pair, text, target };
}

export function nourideIpcHandlers({
  client,
  bridge,
  getOwner,
  sessionSignal,
  isMain,
  translate,
}: NourideIpcDependencies): Pick<IpcGroupHandlers, "nouride"> {
  const denied = () => ({ error: translate("error.nouride.denied") });
  const run = async (input: NourideRequest): Promise<NourideResult> => {
    const owner = getOwner();
    const signal = sessionSignal();
    if (!owner) return denied();
    try {
      if (input.action === "approve" || input.action === "delegate" || input.action === "returnResult") {
        const snapshot = async () =>
          transferDetails(
            input,
            await Effect.runPromise(bridge.run(owner, { action: "bridge", serverId: input.serverId }), { signal }),
          );
        const before = await snapshot();
        if (!before || owner !== getOwner()) return denied();
        const answer = await dialog.showMessageBox({
          type: "question",
          title: "Rakitron",
          message: translate("server.nouride.confirmTransfer"),
          detail: before.target + "\n\n" + before.text,
          buttons: [translate("common.cancel"), translate("common.continue")],
          defaultId: 0,
          cancelId: 0,
        });
        if (answer.response !== 1) return { error: translate("error.nouride.denied") };
        if (
          signal.aborted ||
          owner !== getOwner() ||
          JSON.stringify(before) !== JSON.stringify(await snapshot()) ||
          owner !== getOwner()
        )
          return denied();
      }
      if (input.action === "disconnect") bridge.revoke(owner, input.serverId);
      if (isBridge(input)) {
        const state = await Effect.runPromise(bridge.run(owner, input), { signal });
        return owner === getOwner() ? state : denied();
      }
      const { replacedServerId, ...result } = await Effect.runPromise(client.run(owner, input), { signal });
      if (replacedServerId) bridge.revoke(owner, replacedServerId);
      return owner === getOwner() ? result : denied();
    } catch (error) {
      if (signal.aborted || owner !== getOwner()) return denied();
      const code = error instanceof Error ? error.message : "failed";
      switch (code) {
        case "auth":
          return { error: translate("error.nouride.auth") };
        case "network":
          return { error: translate("error.nouride.network") };
        case "unsupported":
          return { error: translate("error.nouride.unsupported") };
        case "storage":
          return { error: translate("error.nouride.storage") };
        case "invalid-url":
          return { error: translate("error.nouride.invalidUrl") };
        case "invalid-token":
          return { error: translate("error.nouride.invalidToken") };
        case "invalid":
          return { error: translate("error.nouride.invalid") };
        case "attachment":
          return { error: translate("error.nouride.attachment") };
        case "denied":
          return denied();
        default:
          return { error: translate("error.nouride.failed") };
      }
    }
  };
  return {
    nouride: {
      run: authorizedHandler(
        (event) => {
          if (!isMain(event.sender) || !getOwner()) throw new Error(sourceText("error.nouride.denied"));
        },
        parseNourideRequest,
        (_event, input) => run(input),
      ),
    },
  };
}
