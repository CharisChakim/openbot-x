import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export function nouridePort(): OpenBotDesktopApi["nouride"] {
  return window.openbot.nouride;
}
