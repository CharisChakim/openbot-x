export const X_RELAY_ROUTES = ["openai-responses", "groq-openai", "openrouter-free"] as const;
export type XRelayRoute = (typeof X_RELAY_ROUTES)[number];
export type XRelayRange = "24h" | "7d" | "30d";
export const X_RELAY_GATEWAY_PAGES = [
  "overview",
  "providers",
  "tokens",
  "api-keys",
  "playground",
  "custom-providers",
  "config",
  "logs",
] as const;
export const X_RELAY_GATEWAY_FLOWS = ["oauth-redirect", "device-code", "api-key", "oauth-token"] as const;
export const X_RELAY_GATEWAY_STATUSES = [
  "offline",
  "login",
  "ready",
  "device",
  "oauth",
  "pending",
  "expired",
  "error",
] as const;
export type XRelayGatewayRequest =
  | { op: "login"; origin: string }
  | { op: "refresh" | "logout" | "cancel" | "open" | "verify" }
  | { op: "dashboard"; page?: (typeof X_RELAY_GATEWAY_PAGES)[number]; providerId?: string }
  | { op: "accounts" | "start"; providerId: string }
  | { op: "complete"; callback: string };
export interface XRelayGatewayProvider {
  id: string;
  displayName: string;
  count: number;
  limit: number | null;
  modelCount: number;
  flow: (typeof X_RELAY_GATEWAY_FLOWS)[number] | null;
  isCustom: boolean;
}
export interface XRelayGatewayState {
  status: (typeof X_RELAY_GATEWAY_STATUSES)[number];
  origin: string;
  providers: XRelayGatewayProvider[];
  accounts: { label: string; status: "connected" | "cooldown" | "expired"; lastActive?: number }[];
  providerId?: string;
  userCode?: string;
}
export type XRelayRequest =
  | { action: "gateway"; request: XRelayGatewayRequest }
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
export type XRelayResult =
  | { gateway: XRelayGatewayState }
  | { dashboard: XRelayDashboard; reply?: string }
  | { error: string };
