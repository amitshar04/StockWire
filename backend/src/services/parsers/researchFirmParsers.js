const RECOMMENDATION_BUCKETS = [
  { label: "Buy", tokens: ["strong buy", "buy", "outperform", "overweight"] },
  { label: "Accumulate", tokens: ["accumulate", "add", "positive"] },
  { label: "Hold", tokens: ["hold", "neutral", "market perform"] },
  { label: "Reduce", tokens: ["reduce", "underperform", "underweight"] },
  { label: "Sell", tokens: ["sell", "exit"] }
];

function stripHtml(html = "") {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8377;|&#x20B9;|₹/g, " Rs ")
    .replace(/\s+/g, " ")
    .trim();
}

function safeRegexToken(text = "") {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function makeHoldingTokens(holding) {
  const symbolRoot = String(holding.symbol || "").replace(/\.NS$/i, "").toUpperCase();
  const nameTokens = String(holding.name || "")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
  return [symbolRoot, ...nameTokens];
}

function lineMatchesHolding(line, holding) {
  const tokens = makeHoldingTokens(holding);
  return tokens.some((token) => new RegExp(`\\b${safeRegexToken(token)}\\b`, "i").test(line));
}

function normalizeRecommendation(line, firmConfig) {
  const overrides = firmConfig.recommendationTokens || [];
  const all = [...overrides, ...RECOMMENDATION_BUCKETS];
  for (const entry of all) {
    const match = entry.tokens.some((token) => new RegExp(`\\b${safeRegexToken(token)}\\b`, "i").test(line));
    if (match) return entry.label;
  }
  return "Hold";
}

function parseTargetPrice(line, firmConfig) {
  const regexes = firmConfig.targetRegexes || [
    /\b(?:target(?:\s+price)?|tp)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i
  ];
  for (const regex of regexes) {
    const match = line.match(regex);
    if (match?.[1]) return Number(match[1]);
  }
  return null;
}

function parseReportDate(line) {
  const explicit = line.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (explicit?.[1]) return new Date(explicit[1]).toISOString();
  const dmy = line.match(/\b(\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2})\b/);
  if (dmy?.[1]) {
    const dt = new Date(dmy[1]);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }
  return new Date().toISOString();
}

function toCandidateLines(raw) {
  const text = stripHtml(raw);
  return text
    .split(/[|•\n\r.!?]/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 18);
}

function parseWithFirmConfig(raw, holdings, firmConfig, defaultTargetPicker) {
  const lines = toCandidateLines(raw);
  const rows = [];
  for (const holding of holdings) {
    const mentions = lines.filter((line) => lineMatchesHolding(line, holding)).slice(0, firmConfig.maxLinesPerStock || 5);
    for (const line of mentions) {
      const recommendation = normalizeRecommendation(line, firmConfig);
      const targetPrice = parseTargetPrice(line, firmConfig) ?? defaultTargetPicker(holding.symbol);
      rows.push({
        symbol: holding.symbol,
        firm: firmConfig.name,
        recommendation,
        targetPrice,
        reportDate: parseReportDate(line),
        sourceUrl: firmConfig.url,
        parser: firmConfig.parserId,
        matchedLine: line
      });
    }
  }
  return rows;
}

function parseMotilal(raw, holdings, firmConfig, defaultTargetPicker) {
  const cfg = {
    ...firmConfig,
    parserId: "motilal-v1",
    targetRegexes: [
      /\b(?:target|target\s+price|tp)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i,
      /\b(?:fair\s+value|fv)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i
    ],
    recommendationTokens: [{ label: "Accumulate", tokens: ["accumulate", "add on declines"] }]
  };
  return parseWithFirmConfig(raw, holdings, cfg, defaultTargetPicker);
}

function parseIcici(raw, holdings, firmConfig, defaultTargetPicker) {
  const cfg = {
    ...firmConfig,
    parserId: "icici-v1",
    targetRegexes: [
      /\b(?:target(?:\s+price)?)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i,
      /\b(?:tp)\b[^0-9]{0,10}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i
    ],
    recommendationTokens: [{ label: "Buy", tokens: ["buy", "add"] }]
  };
  return parseWithFirmConfig(raw, holdings, cfg, defaultTargetPicker);
}

function parseZerodha(raw, holdings, firmConfig, defaultTargetPicker) {
  const cfg = {
    ...firmConfig,
    parserId: "zerodha-v1",
    targetRegexes: [/\b(?:target|tp)\b[^0-9]{0,25}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i],
    recommendationTokens: [
      { label: "Hold", tokens: ["watchlist", "hold", "neutral"] },
      { label: "Buy", tokens: ["buy", "long"] }
    ]
  };
  return parseWithFirmConfig(raw, holdings, cfg, defaultTargetPicker);
}

function parseHdfc(raw, holdings, firmConfig, defaultTargetPicker) {
  const cfg = {
    ...firmConfig,
    parserId: "hdfc-v1",
    targetRegexes: [
      /\b(?:target(?:\s+price)?|tp)\b[^0-9]{0,18}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i,
      /\b(?:sotp|valuation)\b[^0-9]{0,18}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i
    ]
  };
  return parseWithFirmConfig(raw, holdings, cfg, defaultTargetPicker);
}

function parseAxis(raw, holdings, firmConfig, defaultTargetPicker) {
  const cfg = {
    ...firmConfig,
    parserId: "axis-v1",
    targetRegexes: [
      /\b(?:target(?:\s+price)?|tp)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i,
      /\b(?:revised\s+target)\b[^0-9]{0,20}(?:rs\.?|inr)?\s*([0-9]{2,6}(?:\.[0-9]{1,2})?)/i
    ],
    recommendationTokens: [{ label: "Reduce", tokens: ["reduce", "lighten"] }]
  };
  return parseWithFirmConfig(raw, holdings, cfg, defaultTargetPicker);
}

const FIRM_PARSER_MAP = {
  "Motilal Oswal": parseMotilal,
  "ICICI Direct": parseIcici,
  Zerodha: parseZerodha,
  "HDFC Securities": parseHdfc,
  "Axis Securities": parseAxis
};

export function parseFirmResearch(raw, holdings, firmConfig, defaultTargetPicker) {
  const parser = FIRM_PARSER_MAP[firmConfig.name] || parseWithFirmConfig;
  return parser(raw, holdings, firmConfig, defaultTargetPicker);
}
