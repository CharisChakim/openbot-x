# Connect OpenBot X to Nouride

This connection runs in the Windows desktop app. It uses the Nouride control API. It does not install a second service on the server and does not use Nougate or X Relay.

## Connect

1. Enable chat on your Nouride server. In the Nouride configuration, the `[control]` section must have `chat = true`.
2. Open **Add a server → Connect to Nouride**. Enter an optional name, the server origin and its legacy control token. Use an HTTPS address such as `https://nouride.example` or copy its exact dashboard address `https://nouride.example/dashboard` (a trailing slash is also accepted). The app saves the normalized server origin only. For a service or an SSH tunnel on your own PC, use an HTTP loopback address such as `http://127.0.0.1:8080`. Do not enter other paths, URL user information, query strings, fragments or a token in the address. A remote HTTP address is not accepted.
3. Select **Connect**. Open **Nouride** on the left rail to return to the workspace. Select the server, agent and chat. Start a new chat to write to an agent when a conversation from another app is read-only.

Use a server you trust. The legacy Nouride control token can grant administrative access to the entire server. Enter it only in the control token field and use only a trusted host; this is not a scoped provider API key or a user-login connector. An OpenBot invitation and a Nouride MCP token do not work here. OpenBot X keeps saved tokens under Windows encryption for the signed-in OpenBot account.

The desktop refreshes the selected conversation while it is open. You can attach up to four files of 8 MiB each per message. Select an available file to choose where to save it. The server controls which files are still available.

## Link two agents

1. Open a writable Nouride chat and select **Delegation**. Select the local OpenBot X agent, then **Allow delegation**. Each server and local agent can have one active link.
2. To send a task yourself, enter the task and select **Send to Nouride** or **Send to OpenBot X**. Check the destination and text in the confirmation. The destination agent can use its enabled tools.
3. For an agent to request work, ask it to start its final reply with the command and a space. The local agent writes in its main chat. The Nouride agent writes in the linked conversation.

| Requesting agent | Example reply |
| --- | --- |
| Nouride | `/ask-x Review the proposed test plan.` |
| OpenBot X | `/ask-nouride Check available disk space and report the result.` |

Open **Delegation** to approve or reject each new request. Only the task text goes to the other agent. It runs in a separate task or conversation. Review the result before you select **Send result back**. A task you enter yourself shows its result in the panel. An agent cannot start a second transfer by returning a command.

## Stop access

**Revoke access** removes the link and pending requests. Signing out, quitting OpenBot X, disconnecting the server or replacing its token also ends the link. Work that has already started can continue at its destination.

**Disconnect** removes the saved connection on this computer. It does not delete any remote chat or disable the control token on the server. To connect again, enter the token again. To invalidate the token everywhere, rotate it on Nouride.
