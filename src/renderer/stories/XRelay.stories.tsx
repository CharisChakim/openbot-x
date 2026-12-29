import type { XRelayDashboard, XRelayRequest, XRelayResult } from "@openbot/contracts/ipc";
import { PageRail } from "@openbot/ui/features/window/PageRail";
import { createSignal, Show } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { XRelayLocalPanel } from "../src/features/settings/XRelayLocalPanel";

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
function GatewayFixture() {
  const [open, setOpen] = createSignal(false);
  let dashboard = structuredClone(fixture);
  async function run(request: XRelayRequest): Promise<XRelayResult> {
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
          <XRelayLocalPanel onClose={() => setOpen(false)} run={run} />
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
