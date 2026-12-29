import { createFileRoute, Link } from "@tanstack/react-router";
import { Box, Cable, ChartNoAxesColumnIncreasing, ChevronRight, KeyRound, Search, Users } from "lucide-react";
import { useState } from "react";
import { StatTile } from "@/components/metrics/StatTile";
import { useApiKeys, useModelCatalog, useProviders } from "@/hooks/useQueries";
import labels from "@/relay/labels.json";
import { ProviderMark } from "@/relay/ProviderMark";

export const Route = createFileRoute("/")({ component: Overview });
const methods = {
  "oauth-redirect": labels.gatewayOAuth,
  "device-code": labels.gatewayDeviceLabel,
  "api-key": labels.apiKey,
  "oauth-token": labels["dashboard.token"],
};
function share(count, total) {
  return (total ? (count / total) * 100 : 0).toFixed(1) + "%";
}
function Overview() {
  const { data: providers, error, isLoading } = useProviders();
  const { data: keys } = useApiKeys();
  const { data: models } = useModelCatalog();
  const [filter, setFilter] = useState("");
  if (isLoading) return <p role="status">{labels.gatewayStarting}</p>;
  if (error || !providers) return <p role="alert">{labels["dashboard.loadError"]}</p>;
  const totalModels = providers.reduce((sum, p) => sum + p.modelCount, 0);
  const accounts = providers.reduce((sum, p) => sum + p.accountCount, 0);
  const connected = providers.filter((p) => p.accountCount > 0).length;
  const custom = providers.filter((p) => p.isCustom).length;
  const now = Date.now();
  const revoked = keys?.keys.filter((k) => k.revoked).length ?? 0;
  const expired = keys?.keys.filter((k) => !k.revoked && k.expiresAt && k.expiresAt <= now).length ?? 0;
  const active = keys ? keys.keys.length - revoked - expired : "—";
  const rows = providers
    .filter((p) => (p.displayName + " " + p.id).toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => b.modelCount - a.modelCount || a.displayName.localeCompare(b.displayName));
  return (
    <div className="xr-overview">
      <div className="xr-heading">
        <h1>{labels.overview}</h1>
        <Link to="/tokens" className="btn btn-sm btn-primary">
          <ChartNoAxesColumnIncreasing size={16} aria-hidden="true" />
          {labels["dashboard.viewUsage"]}
        </Link>
      </div>
      <div className="xr-metrics">
        <StatTile
          label={labels.savedProviders}
          value={providers.length}
          icon={<Cable />}
          hint={`${providers.length - custom} ${labels["dashboard.builtIn"]} · ${custom} ${labels["dashboard.custom"]}`}
        />
        <StatTile
          label={labels.accounts}
          value={accounts}
          icon={<Users />}
          hint={`${connected} ${labels["dashboard.authorized"]}`}
        />
        <StatTile
          label={labels["dashboard.models"]}
          value={totalModels}
          icon={<Box />}
          hint={models ? `${models.filter((m) => m.isThinking).length} ${labels["dashboard.thinking"]}` : "—"}
        />
        <StatTile
          label={labels.gatewayKeys}
          value={active}
          icon={<KeyRound />}
          hint={keys ? `${revoked} ${labels["dashboard.revoked"]} · ${expired} ${labels["dashboard.expired"]}` : "—"}
        />
      </div>
      <div className="xr-list-head">
        <h2>{labels.savedProviders}</h2>
        <label className="xr-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label={labels["dashboard.find"]}
            placeholder={labels["dashboard.find"]}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      </div>
      <div className="xr-directory">
        <div className="xr-row xr-labels">
          <span>{labels.provider}</span>
          <span className="xr-method">{labels["dashboard.connection"]}</span>
          <span>{labels.accounts}</span>
          <span>{labels["dashboard.models"]}</span>
        </div>
        {rows.map((p) => (
          <Link
            key={p.id}
            className="xr-row xr-provider"
            to="/providers/$providerId"
            params={{ providerId: p.id }}
            search={{ tab: "accounts" }}
          >
            <span className="xr-name">
              <ProviderMark provider={p} />
              <span>{p.displayName}</span>
            </span>
            <span className="xr-method">{methods[p.accountFlow] ?? "—"}</span>
            <span className="xr-total" title={labels["dashboard.accountShare"] + " " + share(p.accountCount, accounts)}>
              <i data-connected={p.accountCount > 0} />
              {p.accountCount}
              {p.accountLimit !== null && <span>/ {p.accountLimit}</span>}
            </span>
            <span className="xr-total" title={labels["dashboard.modelShare"] + " " + share(p.modelCount, totalModels)}>
              <span className="xr-track">
                <span style={{ width: share(p.modelCount, totalModels) }} />
              </span>
              {p.modelCount}
            </span>
            <ChevronRight className="xr-next" size={16} aria-hidden="true" />
          </Link>
        ))}
        {rows.length === 0 && (
          <p className="xr-no-match" role="status">
            {providers.length ? labels["dashboard.none"] : labels.gatewayEmpty}
          </p>
        )}
      </div>
    </div>
  );
}
