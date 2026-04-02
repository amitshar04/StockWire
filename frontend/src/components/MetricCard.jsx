export default function MetricCard({ label, value, tone = "neutral" }) {
  return (
    <div className={`card metric-card ${tone}`}>
      <p className="metric-label">{label}</p>
      <p className="metric-value">{value}</p>
    </div>
  );
}
