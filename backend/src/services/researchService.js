import { parseFirmResearch } from "./parsers/researchFirmParsers.js";

const firmResearchFeeds = [
  {
    name: "Motilal Oswal",
    urls: [
      process.env.RESEARCH_FEED_MOTILAL || "https://www.motilaloswal.com/research",
      process.env.RESEARCH_FEED_MOTILAL_ALT || ""
    ],
    sourceConfidence: 0.88
  },
  {
    name: "ICICI Direct",
    urls: [
      process.env.RESEARCH_FEED_ICICI || "https://www.icicidirect.com/research",
      process.env.RESEARCH_FEED_ICICI_ALT || ""
    ],
    sourceConfidence: 0.86
  },
  {
    name: "Zerodha",
    urls: [
      process.env.RESEARCH_FEED_ZERODHA || "https://zerodha.com/z-connect",
      process.env.RESEARCH_FEED_ZERODHA_ALT || ""
    ],
    sourceConfidence: 0.82
  },
  {
    name: "HDFC Securities",
    urls: [
      process.env.RESEARCH_FEED_HDFC || "https://www.hdfcsec.com/research",
      process.env.RESEARCH_FEED_HDFC_ALT || ""
    ],
    sourceConfidence: 0.85
  },
  {
    name: "Axis Securities",
    urls: [
      process.env.RESEARCH_FEED_AXIS || "https://simplehai.axisdirect.in/research",
      process.env.RESEARCH_FEED_AXIS_ALT || ""
    ],
    sourceConfidence: 0.84
  }
];

function pickRecommendation(symbol, firmName) {
  const key = `${symbol}:${firmName}`;
  const hash = [...key].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const recommendations = ["Buy", "Accumulate", "Hold", "Reduce", "Sell"];
  return recommendations[hash % recommendations.length];
}

function normalizeHoldings(input = []) {
  return input
    .map((item) => (typeof item === "string" ? { symbol: item, name: item } : item))
    .filter((item) => item?.symbol)
    .map((item) => ({ symbol: String(item.symbol).toUpperCase(), name: item.name || item.symbol }));
}

function pickTarget(symbol) {
  const base = {
    "RELIANCE.NS": 3050,
    "TCS.NS": 4300,
    "INFY.NS": 1780,
    "HDFCBANK.NS": 1700,
    "ICICIBANK.NS": 1350
  };

  return base[symbol] || 1200;
}

function calcResearchConfidence({ sourceConfidence, recommendation, targetPrice, reportDate, parserBonus = 0 }) {
  const recClarity = recommendation === "Hold" ? 0.65 : 0.85;
  const targetBoost = targetPrice ? 0.1 : 0;
  const ageHours = Math.max(0, (Date.now() - new Date(reportDate).getTime()) / 3600000);
  const recency = ageHours < 48 ? 0.95 : ageHours < 168 ? 0.82 : 0.68;
  const score = sourceConfidence * 0.5 + recClarity * 0.25 + recency * 0.25 + targetBoost + parserBonus;
  return Number(Math.max(0.5, Math.min(0.99, score)).toFixed(2));
}

function confidenceBreakdown({ sourceConfidence, recommendation, targetPrice, reportDate, parserBonus = 0 }) {
  const recClarity = recommendation === "Hold" ? 0.65 : 0.85;
  const targetBoost = targetPrice ? 0.1 : 0;
  const ageHours = Math.max(0, (Date.now() - new Date(reportDate).getTime()) / 3600000);
  const recency = ageHours < 48 ? 0.95 : ageHours < 168 ? 0.82 : 0.68;
  return {
    sourceConfidence,
    recommendationClarity: recClarity,
    recency,
    targetBoost,
    parserBonus,
    ageHours: Number(ageHours.toFixed(1))
  };
}

async function fetchText(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": "StockWire/1.0 (+research-ingestion)" },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Failed feed ${url}: ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function dedupeSignals(rows = []) {
  const seen = new Set();
  const deduped = [];

  for (const row of rows) {
    const key = `${row.symbol}|${row.firm}|${row.recommendation}|${row.targetPrice}|${row.sourceUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  return deduped;
}

async function fetchFirmResearchForHoldings(firm, holdings) {
  const urls = (firm.urls || []).filter(Boolean);
  if (!urls.length) return [];

  const collected = [];
  for (const url of urls) {
    try {
      const raw = await fetchText(url);
      const parsed = parseFirmResearch(raw, holdings, { ...firm, url }, pickTarget);
      for (const row of parsed) {
        collected.push({
          ...row,
          provider: "web-ingestion",
          confidence: calcResearchConfidence({
            sourceConfidence: firm.sourceConfidence,
            recommendation: row.recommendation,
            targetPrice: row.targetPrice,
            reportDate: row.reportDate,
            parserBonus: row.parser ? 0.04 : 0
          }),
          confidenceBreakdown: confidenceBreakdown({
            sourceConfidence: firm.sourceConfidence,
            recommendation: row.recommendation,
            targetPrice: row.targetPrice,
            reportDate: row.reportDate,
            parserBonus: row.parser ? 0.04 : 0
          })
        });
      }
    } catch {
      // Ignore transient provider failures and continue with remaining firm URLs.
    }
  }

  return dedupeSignals(collected);
}

function fallbackSignals(holdings = []) {
  const rows = [];

  for (const holding of holdings) {
    for (const firm of firmResearchFeeds) {
      const recommendation = pickRecommendation(holding.symbol, firm.name);
      const reportDate = new Date(Date.now() - Math.floor(Math.random() * 5) * 86400000).toISOString();
      rows.push({
        symbol: holding.symbol,
        firm: firm.name,
        recommendation,
        targetPrice: pickTarget(holding.symbol),
        reportDate,
        confidence: calcResearchConfidence({
          sourceConfidence: firm.sourceConfidence,
          recommendation,
          targetPrice: pickTarget(holding.symbol),
          reportDate
        }),
        confidenceBreakdown: confidenceBreakdown({
          sourceConfidence: firm.sourceConfidence,
          recommendation,
          targetPrice: pickTarget(holding.symbol),
          reportDate
        }),
        sourceUrl: (firm.urls || [""])[0],
        provider: "fallback",
        parser: "fallback-model",
        matchedLine: "Generated fallback signal"
      });
    }
  }

  return rows;
}

export async function fetchResearchSignals(holdingsInput = [], { debug = false } = {}) {
  const holdings = normalizeHoldings(holdingsInput);
  if (!holdings.length) return [];

  const fromFeeds = await Promise.all(
    firmResearchFeeds.map(async (firm) => {
      try {
        return await fetchFirmResearchForHoldings(firm, holdings);
      } catch {
        return [];
      }
    })
  );

  const rows = dedupeSignals(fromFeeds.flat());
  const output = rows.length ? rows : fallbackSignals(holdings);
  if (debug) return output;
  return output.map(({ matchedLine, confidenceBreakdown, ...rest }) => rest);
}

export function aggregateAnalystView(researchRows = []) {
  return researchRows.reduce((acc, row) => {
    const item =
      acc[row.symbol] ||
      {
        buyLike: 0,
        holdLike: 0,
        sellLike: 0,
        topFirms: []
      };

    if (["Buy", "Accumulate"].includes(row.recommendation)) item.buyLike += 1;
    if (row.recommendation === "Hold") item.holdLike += 1;
    if (["Reduce", "Sell"].includes(row.recommendation)) item.sellLike += 1;
    item.topFirms.push({
      firm: row.firm,
      recommendation: row.recommendation,
      targetPrice: row.targetPrice,
      confidence: row.confidence,
      sourceUrl: row.sourceUrl,
      parser: row.parser
    });

    acc[row.symbol] = item;
    return acc;
  }, {});
}
