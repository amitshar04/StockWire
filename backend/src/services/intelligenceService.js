import { fetchStockNews } from "./newsService.js";
import { fetchResearchSignals } from "./researchService.js";

const cache = {
  key: "",
  updatedAt: 0,
  news: [],
  research: [],
  refreshPromise: null
};

const DEFAULT_TTL_MS = Number(process.env.INTEL_TTL_MS || 10 * 60 * 1000);
const DEFAULT_REFRESH_MS = Number(process.env.INTEL_REFRESH_MS || 15 * 60 * 1000);

function normalizeHoldings(holdings = []) {
  return holdings
    .filter((item) => item?.symbol)
    .map((item) => ({ symbol: String(item.symbol).toUpperCase(), name: item.name || item.symbol }));
}

function holdingsKey(holdings = []) {
  return normalizeHoldings(holdings)
    .map((item) => item.symbol)
    .sort()
    .join("|");
}

async function refreshCache(holdings = []) {
  const normalized = normalizeHoldings(holdings);
  const [news, research] = await Promise.all([fetchStockNews(normalized), fetchResearchSignals(normalized)]);
  cache.news = news;
  cache.research = research;
  cache.updatedAt = Date.now();
  cache.key = holdingsKey(normalized);
  return { news, research, updatedAt: cache.updatedAt };
}

export async function getIntelligenceSnapshot(holdings = [], { force = false } = {}) {
  const key = holdingsKey(holdings);
  const stale = Date.now() - cache.updatedAt > DEFAULT_TTL_MS;
  const keyChanged = key !== cache.key;

  if (!force && !stale && !keyChanged && cache.news.length + cache.research.length > 0) {
    return { news: cache.news, research: cache.research, updatedAt: cache.updatedAt };
  }

  if (!cache.refreshPromise) {
    cache.refreshPromise = refreshCache(holdings).finally(() => {
      cache.refreshPromise = null;
    });
  }

  return cache.refreshPromise;
}

export function startIntelligenceScheduler(getHoldings) {
  const tick = async () => {
    try {
      const holdings = await getHoldings();
      await getIntelligenceSnapshot(holdings, { force: true });
    } catch {
      // Keep API responsive even when providers fail or are temporarily unavailable.
    }
  };

  tick();
  return setInterval(tick, DEFAULT_REFRESH_MS);
}
