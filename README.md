# StockWire (Web + Mobile-ready)

StockWire is a full-stack stock market app for Indian portfolios with:

- Portfolio tracking (add/remove holdings, live price, P&L)
- Latest stock news with sentiment labels (positive/negative/neutral)
- Research recommendations modeled across top Indian firms:
  - Motilal Oswal
  - ICICI Direct
  - Zerodha
  - HDFC Securities
  - Axis Securities
- Smart alerts:
  - Partial sell suggestion
  - Full exit suggestion
  - Risk alerts from price/news/analyst signals
- Dashboard sections:
  - Portfolio overview
  - Stock-wise insights
  - News feed
  - Alerts

## Architecture

- `backend`: Node.js + Express REST API
- `frontend`: React + Vite responsive dashboard (works well on mobile browsers)

## Run

### 1) Backend

```bash
cd backend
npm install
npm run dev
```

Backend URL: `http://localhost:8081`

### 2) Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend URL: `http://localhost:3001`

Frontend proxies `/api/*` to backend.

## API Endpoints

- `GET /api/dashboard` full dashboard payload
- `GET /api/portfolio` list holdings
- `GET /api/stocks/search?q=<text>&limit=8` search NSE stocks by name/symbol for autocomplete
- `POST /api/portfolio` add/update holding
- `POST /api/portfolio/import-csv` import holdings CSV and scan all imported stocks
- `POST /api/portfolio/import-file` import holdings from `.csv`, `.xls`, `.xlsx` and scan all imported stocks
- `DELETE /api/portfolio/:symbol` remove holding
- `GET /api/news` portfolio news + sentiment
- `GET /api/research` research recommendations
- `GET /api/research?debug=1` research recommendations with parser/debug fields
- `GET /api/alerts` generated smart alerts

## Data Notes

- Portfolio is persisted in `backend/src/data/store.json`.
- Live quotes use Yahoo Finance quote endpoint with fallback pricing if unavailable.
- News ingestion now uses Google News RSS queries per holding and falls back to local samples on provider failures.
- Research ingestion now uses firm-specific parsers for Motilal Oswal, ICICI Direct, Zerodha, HDFC Securities, and Axis Securities.
- Broker parsers extract stock mentions, recommendation labels, target prices, and report dates from each provider's content format.
- If provider pages are unavailable, research falls back to deterministic signals so dashboards and alerts remain available.
- Scheduled intelligence refresh runs in backend memory cache.
- Add/Update form supports auto-search by a few letters of company name or symbol.
- CSV/Excel import supports headers like: `symbol`/`ticker`/`tradingSymbol`, `name`, `quantity`/`qty`/`shares`, and `avgPrice`/`averagePrice`/`buyPrice` (or invested amount for derived average).

## Environment Variables (Backend)

- `INTEL_TTL_MS`: cache freshness window for news/research (default `600000`)
- `INTEL_REFRESH_MS`: background refresh interval (default `900000`)
- `RESEARCH_FEED_MOTILAL`: override Motilal Oswal research URL
- `RESEARCH_FEED_MOTILAL_ALT`: optional second Motilal source URL
- `RESEARCH_FEED_ICICI`: override ICICI Direct research URL
- `RESEARCH_FEED_ICICI_ALT`: optional second ICICI source URL
- `RESEARCH_FEED_ZERODHA`: override Zerodha research URL
- `RESEARCH_FEED_ZERODHA_ALT`: optional second Zerodha source URL
- `RESEARCH_FEED_HDFC`: override HDFC Securities research URL
- `RESEARCH_FEED_HDFC_ALT`: optional second HDFC source URL
- `RESEARCH_FEED_AXIS`: override Axis Securities research URL
- `RESEARCH_FEED_AXIS_ALT`: optional second Axis source URL

## Extra Endpoint

- `GET /api/intel-status` cache status (`updatedAt`, news/research counts)
- `GET /api/research/diagnostics` firm-wise parser and confidence summary with sample extracted rows

## Production Upgrade Path

1. Replace demo news provider in `backend/src/services/newsService.js` with licensed real-time providers.
2. Replace demo research provider in `backend/src/services/researchService.js` with broker APIs/RSS/feeds and timestamped reports.
3. Add user auth and per-user portfolio storage (PostgreSQL).
4. Add push notifications (FCM/APNs) for smart alerts.
5. Add backtesting and alert-threshold tuning UI.

## Important

This app is for informational use and not financial advice.
