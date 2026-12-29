export const X_RELAY_ROUTES = ["openai-responses", "groq-openai", "openrouter-free"] as const;
export type XRelayRoute = (typeof X_RELAY_ROUTES)[number];
export type XRelayRange = "24h" | "7d" | "30d";
export type XRelayRequest =
  | { action: "status"; range: XRelayRange }
  | { action: "configure"; range: XRelayRange; route: XRelayRoute; key: string; agentIds: string[] }
  | { action: "authorize"; range: XRelayRange; route: XRelayRoute }
  | { action: "connect"; range: XRelayRange; route: XRelayRoute; key: string }
  | { action: "exchange"; range: XRelayRange; route: "openrouter-free"; code: string }
  | { action: "access"; range: XRelayRange; route: XRelayRoute; agentIds: string[] }
  | { action: "disconnect"; range: XRelayRange; route: XRelayRoute }
  | { action: "playground"; range: XRelayRange; route: XRelayRoute; agentId: string; text: string };

export interface XRelayCount {
  reportedTotal: number | null;
  reportedRequests: number;
  unknownRequests: number;
}
export interface XRelayDashboard {
  accounts: { route: XRelayRoute; model: string; keyConfigured: boolean; allowedAgents: { id: string }[] }[];
  byRoute: {
    route: XRelayRoute;
    requests: number;
    attempted: number;
    failed: number;
    input: XRelayCount;
    output: XRelayCount;
  }[];
  agents: { id: string; name: string }[];
  requests: number;
  attempted: number;
  failed: number;
  input: XRelayCount;
  output: XRelayCount;
  cached: XRelayCount;
  avgLatencyMs: number | null;
  active: number;
  maxConcurrent: number;
  keyringAvailable: boolean;
  persistence: "ready" | "write-failed";
}
export type XRelayResult = { dashboard: XRelayDashboard; reply?: string } | { error: string };
