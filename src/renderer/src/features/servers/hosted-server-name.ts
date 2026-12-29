import { parseHostedServerName } from "@openbot/contracts/hosted-servers";
import { PRODUCT_NAME } from "@openbot/i18n/message";

export const FALLBACK_SERVER_NAME = PRODUCT_NAME;

export function hostedServerDefaultName(translated: string): string {
  return (
    parseHostedServerName(translated) ??
    parseHostedServerName(`${FALLBACK_SERVER_NAME} ${translated}`) ??
    FALLBACK_SERVER_NAME
  );
}
