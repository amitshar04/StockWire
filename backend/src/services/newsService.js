import { getSentimentLabel, getSentimentScore } from "../utils/sentiment.js";

const GOOGLE_NEWS_RSS = "https://news.google.com/rss/search";
const SOURCE_CONFIDENCE = {
  "economictimes.indiatimes.com": 0.87,
  "moneycontrol.com": 0.86,
  "livemint.com": 0.84,
  "business-standard.com": 0.84,
  "reuters.com": 0.91,
  "bloomberg.com": 0.92
};

const MOCK_NEWS = {
  "RELIANCE.NS": [
    {
      title: "Reliance retail arm posts strong growth in quarterly update",
      source: "Economic Times",
      url: "https://economictimes.indiatimes.com"
    },
    {
      title: "Brokerage warns of margin risk in energy business",
      source: "Moneycontrol",
      url: "https://www.moneycontrol.com"
    }
  ],
  "TCS.NS": [
    {
      title: "TCS wins multi-year cloud transformation deal",
      source: "Business Standard",
      url: "https://www.business-standard.com"
    },
    {
      title: "IT hiring slowdown may impact near-term growth",
      source: "Mint",
      url: "https://www.livemint.com"
    }
  ]
};

function normalizeHoldings(input = []) {
  return input
    .map((item) => (typeof item === "string" ? { symbol: item, name: item } : item))
    .filter((item) => item?.symbol)
    .map((item) => ({ symbol: item.symbol, name: item.name || item.symbol }));
}

function extractTag(xml, tag) {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = xml.match(regex);
  return (match?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
}

function decodeHtml(text = "") {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function getDomain(urlString = "") {
  try {
    return new URL(urlString).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function buildNewsConfidence({ source, url, publishedAt, sentimentScore }) {
  const domain = getDomain(url);
  const sourceScore = SOURCE_CONFIDENCE[domain] ?? SOURCE_CONFIDENCE[source?.toLowerCase()] ?? 0.72;
  const ageHours = Math.max(0, (Date.now() - new Date(publishedAt).getTime()) / 3600000);
  const recencyScore = ageHours < 6 ? 0.95 : ageHours < 24 ? 0.88 : ageHours < 72 ? 0.76 : 0.65;
  const sentimentStrength = Math.min(1, Math.abs(sentimentScore) / 3);
  const confidence = sourceScore * 0.5 + recencyScore * 0.35 + sentimentStrength * 0.15;
  return Number(Math.max(0.5, Math.min(0.99, confidence)).toFixed(2));
}

async function fetchText(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": "StockWire/1.0 (+portfolio-news)" },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function parseGoogleRssItems(xml = "") {
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  const items = [];
  let match;
  while ((match = itemRegex.exec(xml))) {
    const block = match[1];
    const title = decodeHtml(extractTag(block, "title"));
    const link = extractTag(block, "link");
    const pubDate = extractTag(block, "pubDate");
    const sourceTag = extractTag(block, "source");
    if (!title || !link) continue;
    items.push({
      title,
      url: link,
      source: sourceTag || "Google News",
      publishedAt: pubDate ? new Date(pubDate).toISOString() : new Date().toISOString()
    });
  }
  return items;
}

function mapFallbackNews(holding) {
  const fallbackItems = MOCK_NEWS[holding.symbol] || [
    {
      title: `${holding.symbol} sees mixed trend as investors await earnings`,
      source: "MarketWatch India",
      url: "https://www.marketwatch.com"
    }
  ];

  return fallbackItems.map((entry, idx) => {
    const score = getSentimentScore(entry.title);
    const publishedAt = new Date(Date.now() - idx * 60 * 60 * 1000).toISOString();
    return {
      id: `${holding.symbol}-${idx}`,
      symbol: holding.symbol,
      title: entry.title,
      source: entry.source,
      url: entry.url,
      publishedAt,
      sentimentScore: score,
      sentiment: getSentimentLabel(score),
      confidence: buildNewsConfidence({
        source: entry.source,
        url: entry.url,
        publishedAt,
        sentimentScore: score
      }),
      provider: "fallback"
    };
  });
}

async function fetchGoogleNewsForHolding(holding) {
  const symbolBase = holding.symbol.replace(/\.NS$/i, "");
  const query = encodeURIComponent(`${symbolBase} ${holding.name} stock NSE India`);
  const url = `${GOOGLE_NEWS_RSS}?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;
  const xml = await fetchText(url);
  const items = parseGoogleRssItems(xml).slice(0, 7);

  return items.map((entry, idx) => {
    const score = getSentimentScore(entry.title);
    return {
      id: `${holding.symbol}-gnews-${idx}`,
      symbol: holding.symbol,
      title: entry.title,
      source: entry.source,
      url: entry.url,
      publishedAt: entry.publishedAt,
      sentimentScore: score,
      sentiment: getSentimentLabel(score),
      confidence: buildNewsConfidence({
        source: entry.source,
        url: entry.url,
        publishedAt: entry.publishedAt,
        sentimentScore: score
      }),
      provider: "google-news-rss"
    };
  });
}

export async function fetchStockNews(holdingsInput = []) {
  const holdings = normalizeHoldings(holdingsInput);
  if (!holdings.length) return [];

  const results = await Promise.all(
    holdings.map(async (holding) => {
      try {
        const live = await fetchGoogleNewsForHolding(holding);
        return live.length ? live : mapFallbackNews(holding);
      } catch {
        return mapFallbackNews(holding);
      }
    })
  );
  const items = results.flat();

  return items.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

export function summarizeNewsSentiment(newsItems = []) {
  return newsItems.reduce((acc, item) => {
    const current = acc[item.symbol] || { positive: 0, negative: 0, neutral: 0 };
    current[item.sentiment] += 1;
    acc[item.symbol] = current;
    return acc;
  }, {});
}
