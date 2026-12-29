# App Studio projects and Missions

## Start a project

Open App Studio and describe your idea in the single creator input. If planning is available, Create AI plan opens a quiet project, saves the idea as its initial brief, and makes one explicit planning request to the selected text-capable model. Project creation does not send a build command. The user can refine the generated specification with a single clarification or edit any section; reopening a saved plan does not generate another draft. Quick build appears after input as an explicit shortcut that starts building immediately; existing starter apps still open as before. For planning, remove composer attachments and review a Markdown or text import in the brief editor. Existing Studio apps can still add or reopen a plan. The Mission tab is the existing execution and review view, for the project’s own agent.

Use the section list to open a part of the PRD. The plan can include Mermaid diagrams in fenced code blocks. The editor stores the source in the section text. The reader draws each diagram locally. You can zoom, move and center it. If a diagram cannot render, the reader keeps the source available for correction. Existing text plans need no conversion.

Write the brief and answer the questions that apply. Review text from a UTF-8 Markdown or text file before adding it. The limit for the complete brief is 16,000 characters. Remove sensitive information. Draft the PRD manually or ask the selected provider for a proposal. Approve the PRD when the requirements and acceptance criteria are correct. Approval also requests an AI task proposal if the model supports generation, but does not run the agent.

Review and apply proposed tasks or enter tasks manually. Link each task to a requirement. Check dependencies, then apply the list to the approved version. If you approve a new PRD, reconcile the list again. A cancelled generation leaves the last approved version and saved tasks in place. Save before closing the editor.

Select tasks and review all prerequisites. The first release supports Codex for execution and self-contained HTML output. The agent needs a working Codex connection. Use the project chat to select the model. Other models can still help with planning when they support text generation. An unsupported host or provider cannot start a Mission.

## Execute and review

Approve the selected scope separately. Each task has one initial attempt and at most one repair. Set an active time limit from 1 to 30 minutes. The default is 30 minutes. Pause requests a stop at the next safe boundary. When you resume, you can change the limit to a value above the time already used. Extend a short limit only when the host can continue safely. Stop requests cancellation and keeps files already written. A confirmed failure can be retried within the limit. If the outcome is unknown, inspect the workspace and history before deciding what to do. OpenBot does not replay an uncertain effect.

The host checks the current HTML file and records its digest. History, build outcome and review have separate results. Open the preview, exercise the criteria and confirm the result or request changes. The Run view keeps the accepted file digest for each task in the current Mission. Only the last review accepts the complete selection. A change to the output or the relevant requirements invalidates prior evidence. Sharing remains a separate user action.

The phone shows Mission status in Server Settings. Refresh to check progress. The host returns available controls for each Mission. Use a computer to inspect the preview and approve it. The phone does not receive the PRD, file contents, provider messages, delivery IDs or task instructions.

## Storage and boundaries

The Studio agent ID identifies one project on its host. Quiet creation uses the agent creation operation ID and a durable host receipt. The existing agent, workspace and conversation remain in place. The plan is stored separately from chat. Migration 0092 adds project state, version history, Mission inputs, generation checkpoints and an ordered event log. Each mutation includes an expected sequence and request ID. Reload after a conflict. Archiving preserves the project and its records.

The host enforces Studio availability and agent access. View access permits reads. Chat access is necessary for changes. A remote Mission checks its member session again before dispatch. After a host restart a remote actor needs fresh authority. The runtime uses the mailbox delivery key to reconcile a persisted attempt. It keeps the writer until work stops or finishes. Stop outstanding Missions before disabling App Studio.

## Team API discovery

The host advertises `project-work-v1` in the existing protocol 10 capability list. The host omits `sync-only-reload-v1` from its own list. This marker is a client request to suppress redundant reloads on subscribed connections. Web clients still send it and the host still honors it. The desktop sends 255 names. The web client and the largest host list each fit the released limit of 256. Older protocols and safe mode do not advertise project support.

The desktop and browser use `POST /v1/project-work` with a validated action and agent ID. A read returns the available operations. Native clients use only `POST /v1/project-missions` for a restricted summary and control actions. Every route checks protocol, service availability, membership and access on the host. Desktop IPC also validates the sender before the payload. The preload checks the response.

## Focused checks

Run each check separately from the feature worktree. Reports go under `.openbot-build/`. Use a temporary development profile. Do not run these checks against a personal profile.

- `bun run test:project-planning` checks persistence, conflicts, redaction, revisions, batching, dependency order and the 431-task case.
- `bun run test:project-missions` uses a local Codex protocol fixture and Chromium. Set `BROWSER_EXECUTABLE` if the browser is outside the usual locations. The test exercises CSV downloads, review, recovery and cancellation without a paid model.
- `bun run test:team-protocol-v10` checks desktop HTTP, web transport, mobile summaries, access and Studio operations. `bun run test:team-legacy-clients` checks older peers and capability limits. On Windows, use `--keep-fixture` if a database file stays locked during cleanup.
- Use the individual migration suites for schema parity, version 92 rollback and released upgrades. Keep the old host data intact. Disabling the feature does not remove the tables.
