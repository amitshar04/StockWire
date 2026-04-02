import { useEffect, useMemo, useState } from "react";
import SentimentBadge from "./components/SentimentBadge";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});

function clsPnl(num) {
  if (num > 0) return "positive";
  if (num < 0) return "negative";
  return "neutral";
}

export default function App() {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ symbol: "", name: "", quantity: "", avgPrice: "" });
  const [importing, setImporting] = useState(false);
  const [stockQuery, setStockQuery] = useState("");
  const [stockSuggestions, setStockSuggestions] = useState([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [lastImportInfo, setLastImportInfo] = useState("");

  async function fetchDashboard() {
    try {
      const res = await fetch("/api/dashboard");
      if (!res.ok) throw new Error("Unable to fetch dashboard");
      const data = await res.json();
      setDashboard(data);
      setError("");
    } catch (err) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchDashboard();
    const timer = setInterval(fetchDashboard, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const q = stockQuery.trim();
    if (q.length < 2) {
      setStockSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(q)}&limit=8`);
        if (!res.ok) return;
        const data = await res.json();
        setStockSuggestions(data || []);
      } catch {
        setStockSuggestions([]);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [stockQuery]);

  async function addHolding(e) {
    e.preventDefault();
    let resolved = { ...form };
    if (!resolved.symbol) {
      const q = stockQuery.trim() || resolved.name.trim();
      if (q) {
        try {
          const lookup = await fetch(`/api/stocks/search?q=${encodeURIComponent(q)}&limit=1`);
          if (lookup.ok) {
            const matches = await lookup.json();
            if (matches.length > 0) {
              resolved = {
                ...resolved,
                symbol: matches[0].symbol,
                name: resolved.name || matches[0].name
              };
            }
          }
        } catch {
          // keep original values
        }
      }
    }

    if (!resolved.symbol || !resolved.name || !resolved.quantity || !resolved.avgPrice) {
      alert("Please choose a stock from suggestions and fill quantity + average buy price.");
      return;
    }

    const payload = {
      symbol: resolved.symbol.trim().toUpperCase(),
      name: resolved.name.trim(),
      quantity: Number(resolved.quantity),
      avgPrice: Number(resolved.avgPrice)
    };

    const res = await fetch("/api/portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      let reason = "Failed to save stock to portfolio";
      try {
        const body = await res.json();
        if (body?.error) reason = body.error;
      } catch {
        // ignore
      }
      alert(reason);
      return;
    }

    setForm({ symbol: "", name: "", quantity: "", avgPrice: "" });
    setStockQuery("");
    setStockSuggestions([]);
    fetchDashboard();
  }

  async function removeHolding(symbol) {
    const res = await fetch(`/api/portfolio/${symbol}`, { method: "DELETE" });
    if (!res.ok) {
      alert("Failed to remove stock");
      return;
    }
    fetchDashboard();
  }

  async function clearAllHoldings() {
    const ok = window.confirm("Clear all holdings from portfolio? This cannot be undone.");
    if (!ok) return;

    const res = await fetch("/api/portfolio", { method: "DELETE" });
    if (!res.ok) {
      alert("Failed to clear portfolio");
      return;
    }
    fetchDashboard();
  }

  async function importCsv(file) {
    if (!file) return;
    setImporting(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/portfolio/import-file", {
        method: "POST",
        body: formData
      });
      const payload = await res.json();

      if (!res.ok) {
        alert(payload.error || "CSV import failed");
        return;
      }

      const skipped = (payload.skippedRows || []).length;
      setLastImportInfo(`Imported ${payload.imported}, scanned ${payload.scannedStocks}, skipped ${skipped} row(s).`);
      alert(`Imported ${payload.imported} rows. Scanned ${payload.scannedStocks} stocks.`);
      fetchDashboard();
    } catch (err) {
      alert(err.message || "CSV import failed");
    } finally {
      setImporting(false);
    }
  }

  function applySuggestion(item) {
    setForm((prev) => ({ ...prev, symbol: item.symbol, name: item.name }));
    setStockQuery(`${item.name} (${item.symbol})`);
    setSuggestOpen(false);
  }

  const recommendationsBySymbol = useMemo(() => {
    const map = {};
    for (const row of dashboard?.research || []) {
      if (!map[row.symbol]) map[row.symbol] = [];
      map[row.symbol].push(row);
    }
    return map;
  }, [dashboard]);

  const allocationBySymbol = useMemo(() => {
    const map = {};
    for (const row of dashboard?.portfolioOverview?.allocation || []) {
      map[row.symbol] = row.weightPct;
    }
    return map;
  }, [dashboard]);

  const sortedInsights = useMemo(
    () => [...(dashboard?.stockInsights || [])].sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0)),
    [dashboard]
  );
  const latestNewsBySymbol = useMemo(() => {
    const bySymbol = new Map();
    for (const item of dashboard?.news || []) {
      const prev = bySymbol.get(item.symbol);
      if (!prev || new Date(item.publishedAt).getTime() > new Date(prev.publishedAt).getTime()) {
        bySymbol.set(item.symbol, item);
      }
    }
    return [...bySymbol.values()].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  }, [dashboard]);
  const allocationChart = useMemo(() => {
    const rows = dashboard?.portfolioOverview?.allocation || [];
    if (!rows.length) {
      return { gradient: "conic-gradient(#e5e7eb 0 100%)", top: [] };
    }
    const palette = ["#f97316", "#0ea5e9", "#10b981", "#8b5cf6", "#ef4444", "#14b8a6", "#f59e0b", "#6366f1"];
    let cursor = 0;
    const slices = rows
      .slice()
      .sort((a, b) => b.weightPct - a.weightPct)
      .map((row, idx) => {
        const start = cursor;
        const end = Math.min(100, start + row.weightPct);
        cursor = end;
        return {
          ...row,
          color: palette[idx % palette.length],
          start,
          end
        };
      });
    const gradient = `conic-gradient(${slices.map((s) => `${s.color} ${s.start}% ${s.end}%`).join(", ")})`;
    return { gradient, top: slices.slice(0, 8) };
  }, [dashboard]);
  const gainers = sortedInsights.filter((x) => (x.changePct || 0) >= 0).length;
  const losers = Math.max(0, sortedInsights.length - gainers);

  if (loading) return <div className="shell no-scroll-layout"><p>Loading dashboard...</p></div>;
  if (error) return <div className="shell no-scroll-layout"><p className="error">{error}</p></div>;
  if (!dashboard) return null;

  return (
    <div className="shell no-scroll-layout">
      <header className="broker-header">
        <div className="brand">StockWire</div>
        <nav className="broker-nav">
          <span className="active">Dashboard</span>
          <span>Portfolio</span>
          <span>Research</span>
          <span>News</span>
          <span>Alerts</span>
        </nav>
        <small>{new Date(dashboard.generatedAt).toLocaleString()}</small>
      </header>

      <header className="hero">
        <div>
          <h1>Portfolio Dashboard</h1>
          <p>Holdings: {sortedInsights.length} | Gainers: {gainers} | Losers: {losers}</p>
        </div>
        <small>Last refresh: {new Date(dashboard.generatedAt).toLocaleString()}</small>
      </header>

      <section className="card portfolio-summary combined-widget">
        <h2>Portfolio Dashboard + Allocation & Insights</h2>
        <div className="overview-grid">
          <div>
            <div className="summary-row">
              <span className="sub">Invested</span>
              <strong>{currency.format(dashboard.portfolioOverview.invested)}</strong>
            </div>
            <div className="summary-row">
              <span className="sub">Current Value</span>
              <strong>{currency.format(dashboard.portfolioOverview.current)}</strong>
            </div>
            <div className="summary-row">
              <span className="sub">Total P&amp;L</span>
              <strong className={clsPnl(dashboard.portfolioOverview.pnl)}>
                {currency.format(dashboard.portfolioOverview.pnl)} ({dashboard.portfolioOverview.pnlPct}%)
              </strong>
            </div>
          </div>
          <div className="horizontal-scroll">
            <div className="single-allocation-card">
              <div className="alloc-circle single" style={{ background: allocationChart.gradient }}>
                <div className="alloc-circle-inner">
                  {dashboard.portfolioOverview.allocation.length} Stocks
                </div>
              </div>
              <div className="alloc-legend">
                {allocationChart.top.map((row) => (
                  <div className="alloc-legend-item" key={`alloc-legend-${row.symbol}`}>
                    <span className="dot" style={{ background: row.color }} />
                    <span className="sub">{row.symbol}</span>
                    <strong>{row.weightPct}%</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="grid workspace dashboard-panels">
        <div className="card left-panel">
          <h2>Track Portfolio</h2>
          <form className="form" onSubmit={addHolding}>
            <div className="typeahead">
              <input
                placeholder="Search stock by name/symbol (e.g., infy, reliance)"
                value={stockQuery}
                onFocus={() => setSuggestOpen(true)}
                onChange={(e) => {
                  const value = e.target.value;
                  setStockQuery(value);
                  setSuggestOpen(true);
                  setForm((prev) => ({ ...prev, symbol: value.toUpperCase().includes(".NS") ? value.toUpperCase() : prev.symbol }));
                }}
                onBlur={() => setTimeout(() => setSuggestOpen(false), 100)}
                required
              />
              {suggestOpen && stockSuggestions.length > 0 && (
                <div className="suggestions">
                  {stockSuggestions.map((item) => (
                    <button type="button" key={item.symbol} className="suggestion-item" onClick={() => applySuggestion(item)}>
                      <strong>{item.name}</strong>
                      <span className="sub">{item.symbol}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <input placeholder="Company name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <input placeholder="Quantity" type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} required />
            <input placeholder="Average buy price" type="number" min="0" step="0.01" value={form.avgPrice} onChange={(e) => setForm({ ...form, avgPrice: e.target.value })} required />
            <button type="submit">Add / Update</button>
          </form>
          <div className="import-row">
            <label htmlFor="holding-csv" className="sub">Import holdings file</label>
            <input
              id="holding-csv"
              type="file"
              accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => importCsv(e.target.files?.[0])}
              disabled={importing}
            />
            {importing && <span className="sub">Importing and scanning stocks...</span>}
            {lastImportInfo && !importing && <span className="sub">{lastImportInfo}</span>}
            <button type="button" className="danger clear-btn" onClick={clearAllHoldings}>Clear All Holdings</button>
          </div>
          <div className="table-wrap panel-scroll">
            <table>
              <thead>
                <tr>
                  <th>Instrument</th>
                  <th>Qty.</th>
                  <th>Avg. cost</th>
                  <th>LTP</th>
                  <th>Target price</th>
                  <th>Resistance</th>
                  <th>Invested</th>
                  <th>Cur. val</th>
                  <th>P&amp;L</th>
                  <th>Net chg.</th>
                  <th>Day chg.</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sortedInsights.map((item) => {
                  const bestTarget =
                    (recommendationsBySymbol[item.symbol] || [])
                      .slice()
                      .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))
                      .find((r) => Number.isFinite(Number(r.targetPrice)))?.targetPrice ?? null;
                  const topBrokerTargets = (recommendationsBySymbol[item.symbol] || [])
                    .slice()
                    .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))
                    .map((r) => Number(r.targetPrice))
                    .filter((v) => Number.isFinite(v))
                    .slice(0, 3);
                  const resistance =
                    topBrokerTargets.length > 0
                      ? topBrokerTargets.reduce((acc, v) => acc + v, 0) / topBrokerTargets.length
                      : null;
                  const ltp = item.importSnapshot?.ltp ?? item.livePrice;
                  const invested = item.importSnapshot?.invested ?? item.investedValue;
                  const currentValue = item.importSnapshot?.currentValue ?? item.marketValue;
                  const pnl = item.importSnapshot?.pnl ?? item.pnl;
                  const netChg = item.importSnapshot?.netChange ?? item.pnlPct;
                  const dayChg = item.importSnapshot?.dayChange ?? item.changePct;
                  return (
                    <tr key={item.symbol}>
                      <td>
                        <strong>{item.symbol}</strong>
                        <div className="sub">{item.name}</div>
                      </td>
                      <td>{item.quantity}</td>
                      <td>{currency.format(item.avgPrice)}</td>
                      <td>{currency.format(ltp)}</td>
                      <td>{bestTarget ? currency.format(bestTarget) : "-"}</td>
                      <td>{resistance ? currency.format(resistance) : "-"}</td>
                      <td>{currency.format(invested)}</td>
                      <td>{currency.format(currentValue)}</td>
                      <td className={clsPnl(pnl)}>{currency.format(pnl)}</td>
                      <td className={clsPnl(netChg)}>{netChg}%</td>
                      <td className={clsPnl(dayChg)}>{dayChg}%</td>
                      <td>
                        <button className="danger" onClick={() => removeHolding(item.symbol)}>Remove</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="right-panel">
          <div className="card right-card">
            <h2>Alerts</h2>
            <div className="stack panel-scroll">
              {latestNewsBySymbol.map((n) => (
                <article key={n.id} className="news-item">
                  <div className="row">
                    <strong>{n.symbol}</strong>
                    <SentimentBadge sentiment={n.sentiment} />
                  </div>
                  <a href={n.url} target="_blank" rel="noreferrer">{n.title}</a>
                  <p className="sub">{n.source} | {new Date(n.publishedAt).toLocaleString()}</p>
                </article>
              ))}

              {dashboard.alerts.length === 0 && <p className="sub">No critical alerts right now.</p>}
              {dashboard.alerts.map((alert, idx) => (
                <article key={`${alert.symbol}-${idx}`} className={`alert ${alert.severity}`}>
                  <p className="sub">{alert.type.toUpperCase()} | {alert.symbol}</p>
                  <p>{alert.message}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
