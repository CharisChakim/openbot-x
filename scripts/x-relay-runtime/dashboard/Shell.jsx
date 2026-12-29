import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ChartNoAxesColumnIncreasing,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  Plug,
  Server,
  Settings,
  SquareTerminal,
  UserRound,
  Waypoints,
} from "lucide-react";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/shared/CopyButton";
import { useConfig, useProviders } from "@/hooks/useQueries";
import { useSSE } from "@/hooks/useSSE";
import { api } from "@/lib/api";
import { apiOrigin } from "@/lib/host";
import labels from "@/relay/labels.json";
import { ProviderMark } from "@/relay/ProviderMark";
import "@/relay/dashboard.css";

const sections = [
  ["/", labels.overview, LayoutDashboard],
  ["/providers", labels.accounts, UserRound],
  ["/tokens", labels.usageTab, ChartNoAxesColumnIncreasing],
  ["/api-keys", labels.gatewayKeys, KeyRound],
  ["/playground", labels.playgroundTab, FlaskConical],
  ["/custom-providers", labels.gatewayCustom, Plug],
  ["/config", labels.settingsTab, Settings],
  ["/logs", labels.gatewayLogs, SquareTerminal],
];
const strategies = [
  ["round-robin", labels["dashboard.roundRobin"]],
  ["sticky", labels["dashboard.sticky"]],
  ["least-used", labels["dashboard.leastUsed"]],
  ["random", labels["dashboard.random"]],
  ["hybrid", labels["dashboard.hybrid"]],
];

export function EmbeddedShell({ children }) {
  useSSE();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data: providers } = useProviders();
  const { data: config } = useConfig();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const provider = providers?.find((p) => path === "/providers/" + p.id || path === "/providers/" + p.id + "/");
  const [notice, setNotice] = useState(null);
  const strategy = useMutation({
    mutationFn: (value) => api.post("/api/strategy", { strategy: value }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["config"] });
      setNotice({ text: labels["dashboard.strategyUpdated"] });
    },
    onError: () => setNotice({ error: true, text: labels["dashboard.strategyFailed"] }),
  });
  useEffect(() => {
    const flash = (event) => {
      const success = event.detail?.status === "success";
      setNotice({ text: labels[success ? "dashboard.signInSuccess" : "dashboard.signInFailure"], error: !success });
    };
    window.addEventListener("nougate:flash", flash);
    return () => window.removeEventListener("nougate:flash", flash);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const origin = apiOrigin();
  return (
    <div className="xr-shell">
      <aside className="xr-sidebar">
        <Link className="xr-brand" to="/" aria-label={labels.title}>
          <img src="/frontend/favicon.svg" width="26" height="26" alt="" />
          <span>{labels.title}</span>
        </Link>
        <select
          className="xr-section-picker"
          value={path.startsWith("/providers") ? "/providers" : path}
          aria-label={labels.gatewayDashboard}
          onChange={(event) => void navigate({ to: event.target.value })}
        >
          {sections.map(([to, label]) => (
            <option value={to} key={to}>
              {label}
            </option>
          ))}
        </select>
        <nav className="xr-menu" aria-label={labels.title}>
          {sections.map(([to, label, Icon]) => {
            const active = path === to || (to !== "/" && path.startsWith(to + "/"));
            return (
              <Link key={to} className="xr-link" to={to} aria-current={active ? "page" : undefined} title={label}>
                <Icon aria-hidden="true" size={17} />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="xr-routing">
          <label htmlFor="xr-strategy">
            <Waypoints size={15} aria-hidden="true" />
            {labels["dashboard.routing"]}
          </label>
          <select
            id="xr-strategy"
            value={config?.rotation?.strategy ?? ""}
            disabled={!config || strategy.isPending}
            onChange={(e) => strategy.mutate(e.target.value)}
          >
            {!config?.rotation?.strategy && <option value="">—</option>}
            {strategies.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </aside>
      <div className="xr-stage">
        <div className="xr-toolbar">
          <div className="xr-host">
            <Server size={16} aria-hidden="true" />
            <span>{labels.localOnly}</span>
            <code>{origin}</code>
            <CopyButton value={origin} title={labels["dashboard.copyUrl"]} />
          </div>
          {provider && (
            <label className="xr-picker">
              <ProviderMark provider={provider} />
              <select
                aria-label={labels.provider}
                value={provider.id}
                onChange={(event) => {
                  const selected = providers.find((p) => p.id === event.target.value);
                  if (selected) void navigate({ to: "/providers/$providerId", params: { providerId: selected.id } });
                }}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} ({p.accountCount}
                    {p.accountLimit !== null ? "/" + p.accountLimit : ""})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <main className="xr-main" data-page={path.split("/")[1] || "overview"}>
          {children}
        </main>
      </div>
      {notice && (
        <div className="xr-notice" role="status" data-error={Boolean(notice.error)}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
