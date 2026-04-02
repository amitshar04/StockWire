import cors from "cors";
import express from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import { NSE_STOCKS } from "./data/nseStocks.js";
import { buildAlerts } from "./services/alertService.js";
import { getIntelligenceSnapshot, startIntelligenceScheduler } from "./services/intelligenceService.js";
import { fetchQuotes } from "./services/marketService.js";
import { summarizeNewsSentiment } from "./services/newsService.js";
import { aggregateAnalystView, fetchResearchSignals } from "./services/researchService.js";
import { readStore, writeStore } from "./services/storeService.js";

const app = express();
const PORT = process.env.PORT || 8081;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

app.use(cors());
app.use(express.json());

function parseCsvLine(line = "", delimiter = ",") {
  const cells = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];

    if (ch === '"') {
      const next = line[i + 1];
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

function normalizeHeader(header = "") {
  return String(header).replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function detectDelimiter(headerLine = "") {
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = -1;
  for (const delim of candidates) {
    const count = headerLine.split(delim).length;
    if (count > bestCount) {
      best = delim;
      bestCount = count;
    }
  }
  return best;
}

function parseNumeric(value) {
  const raw = String(value || "").trim();
  if (!raw) return Number.NaN;
  const negativeByBrackets = raw.startsWith("(") && raw.endsWith(")");
  const cleaned = raw
    .replace(/[₹,\s]/g, "")
    .replace(/rs\.?/gi, "")
    .replace(/[()%]/g, "")
    .trim();
  if (!cleaned) return Number.NaN;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return Number.NaN;
  return negativeByBrackets ? -num : num;
}

function normalizeSymbol(symbolRaw = "", exchangeRaw = "") {
  const symbol = String(symbolRaw || "").trim().toUpperCase();
  if (!symbol) return "";
  if (symbol.endsWith(".NS") || symbol.endsWith(".BO")) return symbol;
  const exchange = String(exchangeRaw || "").trim().toUpperCase();
  if (exchange === "BSE") return `${symbol}.BO`;
  return `${symbol}.NS`;
}

function headerValue(row, headerMap, keys) {
  const hit = keys.find((key) => typeof headerMap[key] === "number");
  if (!hit) return "";
  return row[headerMap[hit]] ?? "";
}

const HEADER_KEYS = {
  exchange: ["exchange", "exch", "segment", "market", "exchangecode"],
  symbol: [
    "symbol",
    "ticker",
    "tradingsymbol",
    "instrument",
    "scrip",
    "stock",
    "security",
    "stockname",
    "nsecode",
    "bsecode"
  ],
  name: ["name", "company", "companyname", "securityname", "stockname", "instrumentname", "particulars"],
  quantity: [
    "quantity",
    "qty",
    "shares",
    "netqty",
    "totalqty",
    "netquantity",
    "holdqty",
    "holdingqty",
    "holdingquantity",
    "quantityavailable",
    "availqty"
  ],
  avgPrice: [
    "avgprice",
    "averageprice",
    "buyprice",
    "avgbuyprice",
    "avgcost",
    "costprice",
    "averagecost",
    "buyavgprice",
    "avgnetprice",
    "averagenetprice",
    "avgrate",
    "netprice",
    "netrate",
    "averageacquisitionprice",
    "avgacquisitionprice"
  ],
  invested: [
    "invested",
    "investedamount",
    "investedvalue",
    "cost",
    "totalcost",
    "purchasevalue",
    "buyvalue",
    "buyamount",
    "totalbuyvalue",
    "totalinvested",
    "acquisitioncost",
    "costbasis",
    "bookvalue"
  ],
  buyQty: ["buyqty", "buyquantity", "purchaseqty", "acquiredqty"],
  buyValue: ["buyvalue", "buyamount", "purchasevalue", "totalbuyvalue", "grossbuyvalue"]
  ,
  ltp: ["ltp", "lasttradedprice", "lastprice", "cmp", "currentprice", "marketprice"],
  currentValue: ["curval", "currentvalue", "marketvalue", "currentval", "currentvaluation"],
  pnl: ["pl", "pnl", "profitloss", "unrealisedpl", "unrealizedpl", "gainloss"],
  netChange: ["netchg", "netchange", "netchgpercent", "netchangepercent", "overallchange", "returnpercent"],
  dayChange: ["daychg", "daychange", "daychgpercent", "daychangepercent", "dailychange", "todaychange"]
};

function findHeaderRowIndex(lines, delimiter) {
  const candidateRows = lines.slice(0, Math.min(12, lines.length));
  let bestIdx = 0;
  let bestScore = -1;

  for (let idx = 0; idx < candidateRows.length; idx += 1) {
    const cells = parseCsvLine(candidateRows[idx], delimiter).map((h) => normalizeHeader(h));
    const hasSymbol = cells.some((c) => HEADER_KEYS.symbol.includes(c));
    const hasQty = cells.some((c) => HEADER_KEYS.quantity.includes(c) || HEADER_KEYS.buyQty.includes(c));
    const hasAvgOrCost = cells.some((c) => HEADER_KEYS.avgPrice.includes(c) || HEADER_KEYS.invested.includes(c) || HEADER_KEYS.buyValue.includes(c));
    const score = Number(hasSymbol) + Number(hasQty) + Number(hasAvgOrCost);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  return bestIdx;
}

function parseHoldingsCsv(csvText = "") {
  const lines = String(csvText)
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line)
    .filter((line) => line.trim().length > 0);

  if (lines.length < 2) {
    throw new Error("CSV must include a header and at least one row");
  }

  const delimiter = detectDelimiter(lines[0]);
  const headerRowIndex = findHeaderRowIndex(lines, delimiter);
  const headerRow = parseCsvLine(lines[headerRowIndex], delimiter).map((h) => normalizeHeader(h));
  const headerMap = headerRow.reduce((acc, h, idx) => {
    acc[h] = idx;
    return acc;
  }, {});

  const diagnostics = [];
  const parsed = [];
  for (let i = headerRowIndex + 1; i < lines.length; i += 1) {
    const row = parseCsvLine(lines[i], delimiter);
    const exchangeRaw = headerValue(row, headerMap, HEADER_KEYS.exchange);
    const symbolRaw = headerValue(row, headerMap, HEADER_KEYS.symbol);
    const symbol = normalizeSymbol(symbolRaw, exchangeRaw);
    const name = headerValue(row, headerMap, HEADER_KEYS.name) || symbol.replace(/\.(NS|BO)$/i, "");
    const quantityRaw = headerValue(row, headerMap, HEADER_KEYS.quantity);
    const avgRaw = headerValue(row, headerMap, HEADER_KEYS.avgPrice);
    const investedRaw = headerValue(row, headerMap, HEADER_KEYS.invested);
    const buyQtyRaw = headerValue(row, headerMap, HEADER_KEYS.buyQty);
    const buyValueRaw = headerValue(row, headerMap, HEADER_KEYS.buyValue);
    const ltpRaw = headerValue(row, headerMap, HEADER_KEYS.ltp);
    const currentValueRaw = headerValue(row, headerMap, HEADER_KEYS.currentValue);
    const pnlRaw = headerValue(row, headerMap, HEADER_KEYS.pnl);
    const netChangeRaw = headerValue(row, headerMap, HEADER_KEYS.netChange);
    const dayChangeRaw = headerValue(row, headerMap, HEADER_KEYS.dayChange);
    const quantity = parseNumeric(quantityRaw);
    let avgPrice = parseNumeric(avgRaw);
    const investedAmount = parseNumeric(investedRaw);
    const buyQty = parseNumeric(buyQtyRaw);
    const buyValue = parseNumeric(buyValueRaw);
    const ltp = parseNumeric(ltpRaw);
    const currentValue = parseNumeric(currentValueRaw);
    const importedPnl = parseNumeric(pnlRaw);
    const netChange = parseNumeric(netChangeRaw);
    const dayChange = parseNumeric(dayChangeRaw);

    // Some broker exports don't provide avg buy price directly; derive from invested amount.
    if ((!Number.isFinite(avgPrice) || avgPrice <= 0) && Number.isFinite(quantity) && quantity > 0 && Number.isFinite(investedAmount) && investedAmount > 0) {
      avgPrice = Number((investedAmount / quantity).toFixed(4));
    }
    if ((!Number.isFinite(avgPrice) || avgPrice <= 0) && Number.isFinite(buyQty) && buyQty > 0 && Number.isFinite(buyValue) && buyValue > 0) {
      avgPrice = Number((buyValue / buyQty).toFixed(4));
    }

    if (!symbol || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(avgPrice) || avgPrice <= 0) {
      diagnostics.push({
        line: i + 1,
        exchangeRaw,
        symbol,
        symbolRaw,
        quantityRaw,
        avgPriceRaw: avgRaw,
        investedRaw,
        buyQtyRaw,
        buyValueRaw
      });
      continue;
    }

    parsed.push({
      symbol,
      name,
      quantity,
      avgPrice,
      importedLtp: Number.isFinite(ltp) ? ltp : null,
      importedInvested: Number.isFinite(investedAmount) ? investedAmount : null,
      importedCurrentValue: Number.isFinite(currentValue) ? currentValue : null,
      importedPnl: Number.isFinite(importedPnl) ? importedPnl : null,
      importedNetChange: Number.isFinite(netChange) ? netChange : null,
      importedDayChange: Number.isFinite(dayChange) ? dayChange : null
    });
  }

  if (!parsed.length) {
    throw new Error(
      `No valid holdings found. Required columns: symbol/ticker/tradingSymbol, quantity/qty/shares, and avg buy price OR invested amount. Headers found: ${headerRow.join(", ")}`
    );
  }

  return {
    parsed,
    diagnostics,
    headers: headerRow,
    headerRowIndex
  };
}

async function applyImportedHoldings(incoming = []) {
  const store = await readStore();
  const bySymbol = new Map(store.portfolio.map((item) => [String(item.symbol).toUpperCase(), item]));

  for (const row of incoming) {
      bySymbol.set(String(row.symbol).toUpperCase(), {
        symbol: String(row.symbol).toUpperCase(),
        name: String(row.name || row.symbol),
        quantity: Number(row.quantity),
        avgPrice: Number(row.avgPrice),
        importedLtp: row.importedLtp,
        importedInvested: row.importedInvested,
        importedCurrentValue: row.importedCurrentValue,
        importedPnl: row.importedPnl,
        importedNetChange: row.importedNetChange,
        importedDayChange: row.importedDayChange
      });
    }

  store.portfolio = [...bySymbol.values()];
  await writeStore(store);
  await getIntelligenceSnapshot(store.portfolio, { force: true });
  const data = await buildDashboardData();

  return {
    totalHoldings: store.portfolio.length,
    scannedStocks: store.portfolio.length,
    scanGeneratedAt: data.generatedAt
  };
}

function toMap(items = [], key = "symbol") {
  return items.reduce((acc, item) => {
    acc[item[key]] = item;
    return acc;
  }, {});
}

function searchStocks(query = "", limit = 8) {
  const q = String(query).trim().toLowerCase();
  if (!q) return [];

  const starts = [];
  const contains = [];

  for (const stock of NSE_STOCKS) {
    const symbol = stock.symbol.toLowerCase();
    const name = stock.name.toLowerCase();
    const scoreStarts = symbol.startsWith(q) || name.startsWith(q);
    const scoreContains = symbol.includes(q) || name.includes(q);
    if (!scoreContains) continue;
    if (scoreStarts) starts.push(stock);
    else contains.push(stock);
  }

  return [...starts, ...contains].slice(0, limit);
}

async function buildDashboardData() {
  const store = await readStore();
  const holdings = store.portfolio || [];
  const symbols = holdings.map((item) => String(item.symbol).toUpperCase());

  const [quotes, intel] = await Promise.all([fetchQuotes(symbols), getIntelligenceSnapshot(holdings)]);
  const news = intel.news;
  const research = intel.research;

  const quotesBySymbol = toMap(quotes);
  const sentimentSummary = summarizeNewsSentiment(news);
  const analystView = aggregateAnalystView(research);

  const stockInsights = holdings.map((holding) => {
    const quote = quotesBySymbol[holding.symbol];
    const livePrice = holding.importedLtp ?? quote?.price ?? 0;
    const investedValue = holding.importedInvested ?? holding.avgPrice * holding.quantity;
    const marketValue = holding.importedCurrentValue ?? livePrice * holding.quantity;
    const pnl = holding.importedPnl ?? marketValue - investedValue;
    const pnlPct =
      investedValue
        ? (holding.importedNetChange ?? (pnl / investedValue) * 100)
        : 0;

    return {
      ...holding,
      livePrice,
      changePct: holding.importedDayChange ?? quote?.changePct ?? 0,
      marketValue: Number(marketValue.toFixed(2)),
      investedValue: Number(investedValue.toFixed(2)),
      pnl: Number(pnl.toFixed(2)),
      pnlPct: Number(pnlPct.toFixed(2)),
      importSnapshot: {
        ltp: holding.importedLtp,
        invested: holding.importedInvested,
        currentValue: holding.importedCurrentValue,
        pnl: holding.importedPnl,
        netChange: holding.importedNetChange,
        dayChange: holding.importedDayChange
      },
      sentiment: sentimentSummary[holding.symbol] || { positive: 0, negative: 0, neutral: 0 },
      analyst: analystView[holding.symbol] || { buyLike: 0, holdLike: 0, sellLike: 0, topFirms: [] }
    };
  });

  const totals = stockInsights.reduce(
    (acc, item) => {
      acc.invested += item.investedValue;
      acc.current += item.marketValue;
      return acc;
    },
    { invested: 0, current: 0 }
  );

  const portfolioOverview = {
    invested: Number(totals.invested.toFixed(2)),
    current: Number(totals.current.toFixed(2)),
    pnl: Number((totals.current - totals.invested).toFixed(2)),
    pnlPct: totals.invested ? Number((((totals.current - totals.invested) / totals.invested) * 100).toFixed(2)) : 0,
    allocation: stockInsights.map((item) => ({
      symbol: item.symbol,
      weightPct: totals.current ? Number(((item.marketValue / totals.current) * 100).toFixed(2)) : 0
    }))
  };

  const alerts = buildAlerts({ holdings, quotesBySymbol, sentimentSummary, analystView });

  return {
    generatedAt: new Date().toISOString(),
    portfolioOverview,
    stockInsights,
    news,
    research,
    alerts
  };
}

app.get("/api/portfolio", async (_req, res) => {
  const store = await readStore();
  res.json(store.portfolio || []);
});

app.get("/api/stocks/search", async (req, res) => {
  const q = String(req.query.q || "");
  const limit = Math.min(20, Math.max(1, Number(req.query.limit || 8)));
  const results = searchStocks(q, limit);
  res.json(results);
});

app.post("/api/portfolio", async (req, res) => {
  const { symbol, name, quantity, avgPrice } = req.body;

  if (!symbol || !name || !quantity || !avgPrice) {
    return res.status(400).json({ error: "symbol, name, quantity, avgPrice are required" });
  }

  const store = await readStore();
  const cleanedSymbol = String(symbol).toUpperCase();
  const existingIdx = store.portfolio.findIndex((item) => item.symbol === cleanedSymbol);

  const payload = {
    symbol: cleanedSymbol,
    name: String(name),
    quantity: Number(quantity),
    avgPrice: Number(avgPrice)
  };

  if (existingIdx >= 0) {
    store.portfolio[existingIdx] = payload;
  } else {
    store.portfolio.push(payload);
  }

  await writeStore(store);
  await getIntelligenceSnapshot(store.portfolio, { force: true });
  return res.status(201).json(payload);
});

app.post("/api/portfolio/import-csv", async (req, res) => {
  const { csv } = req.body || {};
  if (!csv || typeof csv !== "string") {
    return res.status(400).json({ error: "csv text is required" });
  }

  try {
    const parsedCsv = parseHoldingsCsv(csv);
    const incoming = parsedCsv.parsed;
    const result = await applyImportedHoldings(incoming);

    return res.status(201).json({
      imported: incoming.length,
      totalHoldings: result.totalHoldings,
      scannedStocks: result.scannedStocks,
      scanGeneratedAt: result.scanGeneratedAt,
      headers: parsedCsv.headers,
      headerRowIndex: parsedCsv.headerRowIndex,
      skippedRows: parsedCsv.diagnostics.slice(0, 25),
      parsedPreview: incoming.slice(0, 10)
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || "Invalid CSV format" });
  }
});

app.post("/api/portfolio/import-file", upload.single("file"), async (req, res) => {
  if (!req.file?.buffer || !req.file.originalname) {
    return res.status(400).json({ error: "Upload a CSV/XLS/XLSX file" });
  }

  const name = String(req.file.originalname).toLowerCase();
  const isCsv = name.endsWith(".csv");
  const isXls = name.endsWith(".xls") || name.endsWith(".xlsx");
  if (!isCsv && !isXls) {
    return res.status(400).json({ error: "Unsupported file type. Use .csv, .xls, or .xlsx" });
  }

  try {
    let csvText = "";
    let selectedSheet = null;
    if (isCsv) {
      csvText = req.file.buffer.toString("utf-8");
    } else {
      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      if (!workbook.SheetNames?.length) throw new Error("Workbook is empty");

      // Pick the best sheet based on parsed holdings count using the configured header references.
      let best = null;
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;
        const candidateCsv = XLSX.utils.sheet_to_csv(sheet);
        try {
          const parsed = parseHoldingsCsv(candidateCsv);
          if (!best || parsed.parsed.length > best.parsed.parsed.length) {
            best = { sheetName, csv: candidateCsv, parsed };
          }
        } catch {
          // Ignore non-holdings sheets and keep evaluating.
        }
      }

      if (!best) {
        throw new Error("No valid holdings sheet found in workbook. Ensure columns like symbol, quantity, avg price are present.");
      }

      selectedSheet = best.sheetName;
      csvText = best.csv;
    }

    const parsedCsv = parseHoldingsCsv(csvText);
    const incoming = parsedCsv.parsed;
    const result = await applyImportedHoldings(incoming);

    return res.status(201).json({
      imported: incoming.length,
      totalHoldings: result.totalHoldings,
      scannedStocks: result.scannedStocks,
      scanGeneratedAt: result.scanGeneratedAt,
      headers: parsedCsv.headers,
      headerRowIndex: parsedCsv.headerRowIndex,
      skippedRows: parsedCsv.diagnostics.slice(0, 25),
      parsedPreview: incoming.slice(0, 10),
      file: req.file.originalname,
      sheet: selectedSheet
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || "Invalid file format" });
  }
});

app.delete("/api/portfolio", async (_req, res) => {
  const store = await readStore();
  store.portfolio = [];
  await writeStore(store);
  await getIntelligenceSnapshot(store.portfolio, { force: true });
  return res.status(200).json({ cleared: true, totalHoldings: 0 });
});

app.delete("/api/portfolio/:symbol", async (req, res) => {
  const symbol = String(req.params.symbol).toUpperCase();
  const store = await readStore();
  const before = store.portfolio.length;
  store.portfolio = store.portfolio.filter((item) => item.symbol !== symbol);

  if (store.portfolio.length === before) {
    return res.status(404).json({ error: "Stock not found in portfolio" });
  }

  await writeStore(store);
  await getIntelligenceSnapshot(store.portfolio, { force: true });
  return res.status(204).send();
});

app.get("/api/dashboard", async (_req, res) => {
  const data = await buildDashboardData();
  res.json(data);
});

app.get("/api/news", async (_req, res) => {
  const store = await readStore();
  const intel = await getIntelligenceSnapshot(store.portfolio);
  res.json(intel.news);
});

app.get("/api/research", async (req, res) => {
  const store = await readStore();
  const debug = ["1", "true", "yes"].includes(String(req.query.debug || "").toLowerCase());
  if (debug) {
    const research = await fetchResearchSignals(store.portfolio, { debug: true });
    return res.json(research);
  }
  const intel = await getIntelligenceSnapshot(store.portfolio);
  return res.json(intel.research);
});

app.get("/api/alerts", async (_req, res) => {
  const data = await buildDashboardData();
  res.json(data.alerts);
});

app.get("/api/intel-status", async (_req, res) => {
  const store = await readStore();
  const intel = await getIntelligenceSnapshot(store.portfolio);
  res.json({
    updatedAt: intel.updatedAt ? new Date(intel.updatedAt).toISOString() : null,
    newsCount: intel.news.length,
    researchCount: intel.research.length
  });
});

app.get("/api/research/diagnostics", async (_req, res) => {
  const store = await readStore();
  const research = await fetchResearchSignals(store.portfolio, { debug: true });
  const byFirm = research.reduce((acc, row) => {
    const item =
      acc[row.firm] ||
      {
        total: 0,
        webIngestion: 0,
        fallback: 0,
        avgConfidence: 0
      };
    item.total += 1;
    if (row.provider === "web-ingestion") item.webIngestion += 1;
    if (row.provider === "fallback") item.fallback += 1;
    item.avgConfidence += row.confidence || 0;
    acc[row.firm] = item;
    return acc;
  }, {});

  for (const firm of Object.keys(byFirm)) {
    const item = byFirm[firm];
    item.avgConfidence = Number((item.avgConfidence / Math.max(1, item.total)).toFixed(2));
  }

  res.json({
    generatedAt: new Date().toISOString(),
    totalSignals: research.length,
    firms: byFirm,
    sample: research.slice(0, 20)
  });
});

startIntelligenceScheduler(async () => {
  const store = await readStore();
  return store.portfolio || [];
});

app.listen(PORT, () => {
  console.log(`StockWire backend running at http://localhost:${PORT}`);
});
