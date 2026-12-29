# OpenBot X for Windows

OpenBot X combines the OpenBot desktop with selected Nouride workflows. Use the official
version as the base for release comparisons. Keep the X suffix in the Windows package.
Build with `OPENBOT_X_BUILD=1` and `electron-builder.x.yml`. The official Windows installer
must never replace the X installation.

## Checks after an upstream update

Use an isolated Windows profile and test accounts. Check these paths in the packaged app.
Use a copy of synthetic data for database migration tests.

| Area | Expected result |
| --- | --- |
| Startup | The progress bar closes when the main window is ready. Its title is OpenBot X. The language menu offers English and Indonesian. |
| Servers | Add a server offers this computer, an invitation, or another computer. Only an explicit hosted order opens the hosted plan form. Leave the order without submitting it. |
| Self-hosted use | Keep paid service terms and authorization checks. Hide credit promotions on self-hosted servers. Show CPU and memory by default and respect a saved choice to hide them. Opening the marketplace loads its catalog on demand. |
| Updates | Select View summary on an official release notice. Check the version and visible bullets without opening a browser. Check Help and Settings. Skip one version and verify that a newer version remains eligible. |
| Vault | Run `bun scripts/openbot-x-vault-e2e.mjs`. Check a disposable agent key in the packaged app. Verify that a locked keyring refuses new writes and that old key files remain intact. |
| Chat | Reopen a saved chat. Restore a draft file after reload and remove it. Select a follow-up, edit it, and dismiss it without sending. |
| Browser | Run `bun scripts/browser-site-logins-e2e.ts`. Grant access to two agents on a test site. Revoke one agent, then both. Verify that only authorized agents can reuse the sign-in. |
| Files | Click a generated picture and a gallery picture. Check that both open in the built-in viewer. Close the viewer and check that the chat stays open. In Dashboard, pick an HTML element and ask for a change. Verify the source labels. |
| Native tools | Check local voice transcription, Remote Desktop readiness and the Computer Use driver. Record live connection and device tests separately. |
| Providers | Open X Relay from the rail. Check the local Gateway, Provider accounts and Custom APIs separately. Run `bun scripts/x-relay-gateway-e2e.ts` for a local gateway with a disposable profile. Use the X Relay story for account changes. Keep routine smoke tests offline. |

Run `bun scripts/openbot-x-release-notes-e2e.ts` to check release matching, translation fallback,
and rejection of malformed notes. Keep the old application and its matching offline profile
backup together when updating an installed copy.

## Standalone X Relay

This private build uses Nougate as a build input. Its source stays in the private checkout.
Set `RAKITRON_NOUGATE_SOURCE` to the checkout containing the pinned commit if it is
outside the default sibling path. Run `node scripts/x-relay-runtime/build.mjs` with
the pinned Bun toolchain and a populated offline cache. The Windows packaging hook
uses the same script. The build contains the executable, dashboard and notices.
Keep it internal. The installed app needs neither a source checkout nor a Nouride server.

Open X Relay to start the gateway. Select a provider and Add account. Approve access
in the provider's browser page. Paste the callback address in X Relay or verify the
device code as shown. Manage in dashboard opens the complete provider page. Select
Client API keys to authorize a local client. Use the displayed local address and
the OpenAI or Anthropic endpoint. Stop gateway closes the listener and preserves
the account pool. If another app takes the port, check the address again after restart.
