export function buildAlerts({ holdings, quotesBySymbol, sentimentSummary, analystView }) {
  const alerts = [];

  for (const holding of holdings) {
    const quote = quotesBySymbol[holding.symbol];
    if (!quote) continue;

    const marketValue = quote.price * holding.quantity;
    const investedValue = holding.avgPrice * holding.quantity;
    const pnlPct = investedValue ? ((marketValue - investedValue) / investedValue) * 100 : 0;

    const sentiment = sentimentSummary[holding.symbol] || { positive: 0, negative: 0, neutral: 0 };
    const analyst = analystView[holding.symbol] || { buyLike: 0, holdLike: 0, sellLike: 0 };

    if (pnlPct > 20 && analyst.sellLike >= 2) {
      alerts.push({
        symbol: holding.symbol,
        type: "partial-sell",
        severity: "medium",
        message: `Consider booking partial profits in ${holding.symbol}: +${pnlPct.toFixed(1)}% and rising sell calls.`
      });
    }

    if (pnlPct < -8 && sentiment.negative > sentiment.positive && analyst.sellLike >= analyst.buyLike) {
      alerts.push({
        symbol: holding.symbol,
        type: "full-exit",
        severity: "high",
        message: `Full exit watch for ${holding.symbol}: weak trend, negative news flow, and bearish analyst tilt.`
      });
    }

    if (Math.abs(quote.changePct) >= 4 || sentiment.negative >= 2) {
      alerts.push({
        symbol: holding.symbol,
        type: "risk",
        severity: Math.abs(quote.changePct) >= 6 ? "high" : "medium",
        message: `${holding.symbol} risk alert: ${quote.changePct}% daily move with ${sentiment.negative} negative headlines.`
      });
    }
  }

  return alerts;
}
