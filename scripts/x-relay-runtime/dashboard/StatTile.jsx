export function StatTile({ label, value, hint, badge, icon }) {
  return (
    <div className="xr-metric">
      <div className="xr-metric-title">
        {icon}
        {label}
      </div>
      <div className="xr-number">
        {value}
        {badge && <small>{badge}</small>}
      </div>
      {hint && <div className="xr-hint">{hint}</div>}
    </div>
  );
}
