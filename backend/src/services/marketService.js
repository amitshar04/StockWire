function randomWalk(base) {
  const drift = (Math.random() - 0.5) * 0.04;
  return Number((base * (1 + drift)).toFixed(2));
}

function fallbackQuote(symbol) {
  const seedMap = {
    "RELIANCE.NS": 2842,
    "TCS.NS": 4078,
    "INFY.NS": 1670,
    "HDFCBANK.NS": 1554,
    "ICICIBANK.NS": 1220
  };

  const base = seedMap[symbol] || 1000;
  const price = randomWalk(base);
  const previousClose = Number((base * 0.995).toFixed(2));
  const change = Number((price - previousClose).toFixed(2));
  const changePct = Number(((change / previousClose) * 100).toFixed(2));

  return {
    symbol,
    price,
    previousClose,
    change,
    changePct,
    source: "fallback"
  };
}

export async function fetchQuotes(symbols = []) {
  if (!symbols.length) return [];

  try {
    const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(","))}`;
    const res = await fetch(url, { method: "GET" });

    if (!res.ok) throw new Error(`Quote API error: ${res.status}`);

    const data = await res.json();
    const results = data?.quoteResponse?.result || [];

    if (!results.length) throw new Error("No quotes returned");

    return symbols.map((symbol) => {
      const quote = results.find((item) => item.symbol === symbol);
      if (!quote) return fallbackQuote(symbol);

      const price = Number((quote.regularMarketPrice ?? 0).toFixed(2));
      const previousClose = Number((quote.regularMarketPreviousClose ?? price).toFixed(2));
      const change = Number((price - previousClose).toFixed(2));
      const changePct = previousClose ? Number(((change / previousClose) * 100).toFixed(2)) : 0;

      return {
        symbol,
        price,
        previousClose,
        change,
        changePct,
        source: "yahoo"
      };
    });
  } catch {
    return symbols.map((symbol) => fallbackQuote(symbol));
  }
}
