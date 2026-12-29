import { defineMessages } from "../../../message";

const app = defineMessages("error.app", {
  "error.app.externalLinkProtocol": "Only HTTP(S) links can open in the external browser.",
  "error.app.notificationsUnsupported": "This system does not support desktop notifications.",
  "error.app.notificationSettingsMissing": "This system has no notification settings page.",
  "error.app.notReady": "OpenBot is not ready.",
  "error.app.macSecureStorageUnavailable": "macOS secure storage is unavailable.",
  "error.app.secretStorageUnavailable": "System secret storage is unavailable.",
  "error.app.remoteIdentityUnavailable": "The remote host identity is unavailable.",
  "error.app.iceServersMissing": "Remote Signal has not supplied ICE servers yet.",
  "error.app.finishLocalTest": "Finish the local test before switching displays.",
  "error.app.windowBlockedBySecuritySoftware":
    "Security software on this computer probably stopped the OpenBot window. In your security software, for example Kaspersky, add OpenBot.exe as a trusted application. Then start OpenBot again.",
  "error.app.fileWindowUnavailable":
    "OpenBot cannot open a file window, because this Linux desktop cannot load pictures for it. Install or repair bubblewrap, and install a desktop portal with a file chooser, for example xdg-desktop-portal-gtk. Then restart OpenBot.",
});

const nouride = defineMessages("error.nouride", {
  "error.nouride.auth": "Nouride refused the control token. Check the token and connect again.",
  "error.nouride.network": "Could not reach the Nouride server. Check its URL and connection.",
  "error.nouride.invalid": "Invalid Nouride request. Check the input and try again.",
  "error.nouride.invalidUrl":
    "Enter the Nouride server origin or its exact /dashboard address. Use HTTPS, or HTTP on this computer only. Do not include credentials, queries, fragments or other paths.",
  "error.nouride.invalidToken":
    "Enter a valid legacy Nouride control token in the token field. Do not include the token in the server URL or name.",
  "error.nouride.unsupported": "This server does not support the Nouride controls required by Rakitron.",
  "error.nouride.storage": "Could not save the Nouride connection in this computer’s secure storage.",
  "error.nouride.attachment": "Attach up to 4 files of 8 MiB each.",
  "error.nouride.denied": "This Nouride action is not permitted.",
  "error.nouride.failed": "Could not complete the Nouride action. Try again.",
});

export const messages = { ...app, ...nouride };
