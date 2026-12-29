import type {
  XRelayDashboard,
  XRelayGatewayRequest,
  XRelayGatewayState,
  XRelayRequest,
  XRelayResult,
} from "@openbot/contracts/ipc";
import { PageRail } from "@openbot/ui/features/window/PageRail";
import { createSignal, Show } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { XRelayLocalPanel } from "../src/features/settings/XRelayLocalPanel";
import { XRelayProviderFixture } from "./XRelayProviderFixture";

const tokens = (reportedTotal: number | null, reportedRequests: number, unknownRequests: number) => ({
  reportedTotal,
  reportedRequests,
  unknownRequests,
});
const fixture: XRelayDashboard = {
  accounts: [
    { route: "openai-responses", model: "gpt-5-mini", keyConfigured: true, allowedAgents: [{ id: "fixture-agent" }] },
    { route: "groq-openai", model: "openai/gpt-oss-20b", keyConfigured: false, allowedAgents: [] },
    { route: "openrouter-free", model: "openrouter/free", keyConfigured: false, allowedAgents: [] },
  ],
  byRoute: [
    {
      route: "openai-responses",
      requests: 12,
      attempted: 12,
      failed: 1,
      input: tokens(14000, 11, 1),
      output: tokens(2000, 11, 1),
    },
    {
      route: "groq-openai",
      requests: 0,
      attempted: 0,
      failed: 0,
      input: tokens(null, 0, 0),
      output: tokens(null, 0, 0),
    },
    {
      route: "openrouter-free",
      requests: 0,
      attempted: 0,
      failed: 0,
      input: tokens(null, 0, 0),
      output: tokens(null, 0, 0),
    },
  ],
  agents: [{ id: "fixture-agent", name: "Fixture Builder" }],
  requests: 12,
  attempted: 12,
  failed: 1,
  input: tokens(14000, 11, 1),
  output: tokens(2000, 11, 1),
  cached: tokens(null, 0, 12),
  avgLatencyMs: 420,
  active: 0,
  maxConcurrent: 2,
  keyringAvailable: true,
  persistence: "ready",
};
function createGatewayFixture() {
  const providers: XRelayGatewayState["providers"] = [
    {
      id: "codex",
      displayName: "OpenAI Codex",
      count: 1,
      limit: 3,
      modelCount: 4,
      flow: "oauth-redirect",
      isCustom: false,
    },
    {
      id: "antigravity",
      displayName: "Google Antigravity",
      count: 0,
      limit: 3,
      modelCount: 3,
      flow: "oauth-redirect",
      isCustom: false,
    },
    {
      id: "claudecode",
      displayName: "Claude Code",
      count: 0,
      limit: 3,
      modelCount: 2,
      flow: "oauth-redirect",
      isCustom: false,
    },
    {
      id: "copilot",
      displayName: "GitHub Copilot",
      count: 0,
      limit: 1,
      modelCount: 3,
      flow: "device-code",
      isCustom: false,
    },
    { id: "kiro", displayName: "Kiro AI", count: 0, limit: 3, modelCount: 2, flow: "device-code", isCustom: false },
  ];
  let gateway: XRelayGatewayState = { origin: "", status: "offline", providers: [], accounts: [] };
  return (input: XRelayGatewayRequest): XRelayResult => {
    const selected = providers.find((p) => p.id === gateway.providerId);
    if (input.op === "login")
      gateway = { origin: new URL(input.origin).origin, status: "login", providers: [], accounts: [] };
    if (input.op === "refresh" && gateway.status === "login") gateway = { ...gateway, status: "ready", providers };
    if (input.op === "accounts") {
      gateway.providerId = input.providerId;
      gateway.accounts = Array.from(
        { length: providers.find((p) => p.id === input.providerId)?.count ?? 0 },
        (_, i) => ({ label: `ada+${i + 1}@example.com`, status: "connected" as const }),
      );
    }
    if (input.op === "start") {
      if (!selected || selected.id !== input.providerId || selected.limit === selected.count) throw new Error();
      gateway.status = selected.flow === "device-code" ? "device" : "oauth";
      if (gateway.status === "device") gateway.userCode = "DEMO-1234";
    }
    if (input.op === "verify" && gateway.status === "device") gateway.status = "pending";
    else if (
      (input.op === "complete" && gateway.status === "oauth" && input.callback === "demo-callback") ||
      (input.op === "verify" && gateway.status === "pending")
    ) {
      if (!selected) throw new Error();
      selected.count += 1;
      gateway.accounts.push({ label: `ada+${selected.count}@example.com`, status: "connected" });
      gateway.status = "ready";
      delete gateway.userCode;
    } else if (input.op === "complete") return { error: "Fixture rejected an unexpected sign-in code." };
    if (input.op === "cancel") {
      gateway.status = "ready";
      delete gateway.userCode;
    }
    if (input.op === "logout") gateway = { origin: "", status: "offline", providers: [], accounts: [] };
    return { gateway: structuredClone(gateway) };
  };
}

function GatewayFixture() {
  const gateway = createGatewayFixture();
  const [open, setOpen] = createSignal(false);
  let dashboard = structuredClone(fixture);
  async function run(request: XRelayRequest): Promise<XRelayResult> {
    if (request.action === "gateway") return gateway(request.request);
    if (
      request.action === "configure" ||
      request.action === "connect" ||
      request.action === "exchange" ||
      request.action === "access"
    )
      dashboard = {
        ...dashboard,
        accounts: dashboard.accounts.map((a) =>
          a.route === request.route
            ? {
                ...a,
                keyConfigured: true,
                allowedAgents: "agentIds" in request ? request.agentIds.map((id) => ({ id })) : [],
              }
            : a,
        ),
      };
    if (request.action === "disconnect")
      dashboard = {
        ...dashboard,
        accounts: dashboard.accounts.map((a) =>
          a.route === request.route
            ? {
                ...a,
                keyConfigured: false,
                allowedAgents: [],
              }
            : a,
        ),
      };
    if (request.action === "playground") {
      if (
        !dashboard.accounts.some(
          (a) =>
            a.route === request.route &&
            a.keyConfigured &&
            a.allowedAgents.some((agent) => agent.id === request.agentId),
        )
      )
        return { error: "Fixture rejected an unauthorized agent." };
      return { dashboard, reply: "Synthetic gateway response." };
    }
    return { dashboard };
  }
  return (
    <div style={{ display: "flex", height: "90vh" }}>
      <PageRail
        hidden={false}
        pinned={[]}
        current={open() ? "x-relay" : "agents"}
        onAgents={() => setOpen(false)}
        onXRelay={() => setOpen(true)}
        onPinChange={() => undefined}
        usageRows={[]}
        onUsage={() => undefined}
        onSettings={() => undefined}
        help={null}
      />
      <div style={{ flex: 1, "min-width": 0 }}>
        <Show when={open()} fallback={<p>Fixture: open X Relay directly from the navigation rail.</p>}>
          <XRelayLocalPanel accounts={<XRelayProviderFixture />} onClose={() => setOpen(false)} run={run} />
        </Show>
      </div>
    </div>
  );
}
const meta = {
  title: "Rakitron/X Relay",
  component: GatewayFixture,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GatewayFixture>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Gateway: Story = {};
