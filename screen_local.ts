import { existsSync, readFileSync, unlinkSync } from "node:fs";
import YahooFinance from "yahoo-finance2";
import {
  CHECKPOINT_FILE,
  FUNDAMENTALS_CACHE_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  SKIPPED_REPORT_FILE,
  getStage2OutputPath,
  loadSettings,
  parseRegionSelection,
  regionShortLabel,
} from "./src/config.ts";
import {
  fetchWithTimeout,
  writeClipboardUtf8,
  writeFileAtomic,
} from "./src/platform.ts";
import {
  getKnownStage1Symbols,
  recordScanHistory,
  saveLastScanResultsReport,
} from "./src/reports.ts";
import {
  ASIA_TICKERS,
  EUROPE_TICKERS,
  SOUTH_AMERICA_TICKERS,
  buildStage2Prompt,
  buildTickerVariants,
  cleanCompanyNameForSearch,
  evaluateFinancialMetrics,
  extractFromAnnual,
  extractSecFinancialsFromCompanyFacts,
  extractTtmFromQuarterly,
  filterAcwiByRegion,
  formatRankedRow,
  formatSkippedLine,
  getCachedFinancials,
  getOpInc,
  getRev,
  isExcludedSector,
  isThrottleOrNetworkError,
  isoDate,
  loadFundamentalsCache,
  locationToRegion,
  mapAcwiToYahooSymbol,
  mergeByDate,
  mergeUniverse,
  normalizeCurrencyAndPrice,
  parseCsvLine,
  saveFundamentalsCache,
  setCachedFinancials,
  summarizeSkipReason,
  type ExtractedFinancials,
  type FundamentalsCache,
  type RankedStock,
  type RegionCode,
  type ScanCheckpoint,
  type SkippedTicker,
  type UniverseItem,
} from "./src/screener_core.ts";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const ACWI_CSV_URL =
  "https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf/latest-holdings.csv";
const SP500_CSV_URL =
  "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv";
const NIKKEI_WIKI_URL = "https://en.wikipedia.org/wiki/Nikkei_225";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_USER_AGENT = "StonksScreener/1.0 (local-research-tool)";

const REQUEST_TIMEOUT_MS = 12_000;
const COOLDOWN_STEPS_SEC = [20, 45, 90, 150];
const CONSECUTIVE_ERROR_THRESHOLD = 5;
const JSON_EVENTS = process.argv.includes("--json-events");
const EVENT_PREFIX = "@@STONKS_EVENT@@";

const APP_SETTINGS = loadSettings();
const THRESHOLDS = {
  minRoicPct: APP_SETTINGS.scanner.minRoicPct,
  minOeYieldPct: APP_SETTINGS.scanner.minOeYieldPct,
  maxNetDebtToOe: APP_SETTINGS.scanner.maxNetDebtToOe,
  min1yRevGrowthPct: APP_SETTINGS.scanner.min1yRevGrowthPct,
  max1yShareChgPct: APP_SETTINGS.scanner.max1yShareChgPct,
  maxSbcToOcfPct: APP_SETTINGS.scanner.maxSbcToOcfPct,
};
const CACHE_TTL_DAYS = process.argv.includes("--no-cache")
  ? 0
  : APP_SETTINGS.scanner.cacheTtlDays;
const EXCLUDE_FINANCIALS_REITS = process.argv.includes("--include-financials")
  ? false
  : APP_SETTINGS.scanner.excludeFinancialsAndReits;

const stats: Record<string, number> = {
  passed: 0,
  ttmUsed: 0,
  fyFallback: 0,
  secFallback: 0,
  cacheHits: 0,
  fallbackResolved: 0,
  dividendPayer: 0,
  excludedSector: 0,
  currencyMismatch: 0,
  missingFields: 0,
  negOwnerEarnings: 0,
  failedThresholds: 0,
  errors: 0,
};
let firstErrorSample = "";
let cancelRequested = false;
const sleepAbortControllers = new Set<AbortController>();

function emitEvent(type: string, payload: Record<string, unknown>): void {
  if (!JSON_EVENTS) return;
  console.error(`${EVENT_PREFIX}${JSON.stringify({ type, ...payload })}`);
}

function sleepCancellable(ms: number): Promise<void> {
  if (cancelRequested || ms <= 0) return Promise.resolve();
  return new Promise((resolveP) => {
    const ctrl = new AbortController();
    sleepAbortControllers.add(ctrl);
    const timer = setTimeout(() => {
      sleepAbortControllers.delete(ctrl);
      resolveP();
    }, ms);
    ctrl.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        sleepAbortControllers.delete(ctrl);
        resolveP();
      },
      { once: true }
    );
  });
}

function requestCancel(): void {
  if (cancelRequested) return;
  cancelRequested = true;
  for (const ctrl of sleepAbortControllers) {
    ctrl.abort();
  }
}

async function fetchSeriesWithFinancials(
  symbol: string,
  period1: string,
  type: "quarterly" | "annual"
): Promise<Array<Record<string, any>>> {
  const base = (await yahooFinance.fundamentalsTimeSeries(
    symbol,
    { period1, type, module: "all" },
    { validateResult: false }
  )) as Array<Record<string, any>>;

  if (!Array.isArray(base) || base.length === 0) return [];

  const sorted = [...base]
    .filter((r) => r?.date)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const checkCount = Math.min(type === "quarterly" ? 4 : 2, sorted.length);
  const missingIncome = sorted
    .slice(0, checkCount)
    .some((r) => getRev(r) === null || getOpInc(r) === null);

  if (!missingIncome) return sorted;

  try {
    const finOnly = (await yahooFinance.fundamentalsTimeSeries(
      symbol,
      { period1, type, module: "financials" },
      { validateResult: false }
    )) as Array<Record<string, any>>;
    if (Array.isArray(finOnly) && finOnly.length > 0) {
      return mergeByDate(sorted, finOnly).sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
    }
  } catch {
    // Proceed with base rows if supplemental fetch fails
  }

  return sorted;
}

async function fetchSp500Tickers(): Promise<UniverseItem[]> {
  try {
    const res = await fetchWithTimeout(
      SP500_CSV_URL,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; LocalScreener/1.0)" } },
      12_000
    );
    if (!res.ok) return [];
    const csv = await res.text();
    const seen = new Set<string>();
    const out: UniverseItem[] = [];
    for (const line of csv.split(/\r?\n/).slice(1)) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      const raw = cols[0]?.trim().replace(/^"|"$/g, "");
      if (!raw) continue;
      const sym = raw.replace(/\./g, "-").toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      const name = cols[1]?.trim().replace(/^"|"$/g, "") || undefined;
      out.push(name ? { symbol: sym, region: "US", name } : { symbol: sym, region: "US" });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchNikkei225Tickers(): Promise<UniverseItem[]> {
  try {
    const res = await fetchWithTimeout(
      NIKKEI_WIKI_URL,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; LocalScreener/1.0)" } },
      12_000
    );
    if (!res.ok) return [];
    const html = await res.text();
    const matches = [...html.matchAll(/TYO:\s*(?:<[^>]+>)*(\d{4})/g)];
    return [...new Set(matches.map((m) => `${m[1]}.T`))].map((symbol) => ({
      symbol,
      region: "JP" as const,
    }));
  } catch {
    return [];
  }
}

async function fetchWorldEtfTickers(): Promise<UniverseItem[]> {
  try {
    const res = await fetchWithTimeout(
      ACWI_CSV_URL,
      { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } },
      15_000
    );
    if (!res.ok) return [];

    const text = await res.text();
    const lines = text.split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => l.startsWith("Ticker,Name,"));
    if (headerIdx < 0) return [];

    const seen = new Set<string>();
    const items: UniverseItem[] = [];

    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = parseCsvLine(line);
      if (cols.length < 11) continue;
      if (cols[3]?.trim() !== "Equity") continue;

      const symbol = mapAcwiToYahooSymbol(cols[0] ?? "", cols[10] ?? "");
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      const name = (cols[1] ?? "").trim() || undefined;
      items.push({ symbol, region: locationToRegion(cols[9] ?? ""), name });
    }

    return items;
  } catch {
    return [];
  }
}

async function buildGlobalUniverse(regionFilter: string): Promise<UniverseItem[]> {
  const parsed = parseRegionSelection(regionFilter);
  const canonical = parsed.ok ? parsed.canonical : "all";
  const selected = new Set(parsed.ok ? parsed.regions : ["all"]);

  // Single US scan fetches S&P 500 first and only downloads the large ACWI CSV if needed
  if (canonical === "us") {
    const sp500 = await fetchSp500Tickers();
    if (sp500.length >= 300) return sp500;
    const worldEtf = await fetchWorldEtfTickers();
    const acwiUs = filterAcwiByRegion(worldEtf, "us");
    return mergeUniverse(sp500, acwiUs);
  }

  const worldEtf = await fetchWorldEtfTickers();

  if (canonical === "all") {
    if (worldEtf.length >= 500) {
      return worldEtf;
    }
    console.error("World ETF CSV unavailable — falling back to combined regional lists.");
    const [us, jp] = await Promise.all([fetchSp500Tickers(), fetchNikkei225Tickers()]);
    return mergeUniverse(
      mergeUniverse(
        us,
        EUROPE_TICKERS.map((symbol) => ({ symbol, region: "EU" as const }))
      ),
      mergeUniverse(
        mergeUniverse(
          jp,
          ASIA_TICKERS.map((symbol) => ({ symbol, region: "ASIA" as const }))
        ),
        SOUTH_AMERICA_TICKERS.map((symbol) => ({ symbol, region: "SA" as const }))
      )
    );
  }

  let combined = filterAcwiByRegion(worldEtf, canonical);

  // Merge regional supplements ONLY for the selected regions
  const needSp500 = selected.has("us");
  const needNikkei = selected.has("asia") || selected.has("jp");
  const [sp500, nikkei] = await Promise.all([
    needSp500 ? fetchSp500Tickers() : Promise.resolve([]),
    needNikkei ? fetchNikkei225Tickers() : Promise.resolve([]),
  ]);

  if (needSp500 && sp500.length > 0) {
    combined = mergeUniverse(combined, sp500);
  }
  if (selected.has("eu")) {
    combined = mergeUniverse(
      combined,
      EUROPE_TICKERS.map((symbol) => ({ symbol, region: "EU" as const }))
    );
  }
  if (needNikkei && nikkei.length > 0) {
    combined = mergeUniverse(combined, nikkei);
  }
  if (selected.has("asia")) {
    combined = mergeUniverse(
      combined,
      ASIA_TICKERS.map((symbol) => ({ symbol, region: "ASIA" as const }))
    );
  }
  if (selected.has("sa")) {
    combined = mergeUniverse(
      combined,
      SOUTH_AMERICA_TICKERS.map((symbol) => ({ symbol, region: "SA" as const }))
    );
  }

  return combined;
}

async function resolveYahooSymbolFallback(
  symbol: string,
  region: RegionCode,
  companyName?: string
): Promise<string | null> {
  const dotIdx = symbol.lastIndexOf(".");
  const expectedSuffix = dotIdx >= 0 ? symbol.slice(dotIdx).toUpperCase() : "";

  for (const variant of buildTickerVariants(symbol)) {
    try {
      const probe = (await yahooFinance.quoteSummary(
        variant,
        { modules: ["price"] },
        { validateResult: false }
      )) as any;
      if (probe?.price?.regularMarketPrice > 0) {
        return variant;
      }
    } catch {
      // try next
    }
  }

  if (!companyName) return null;
  const cleaned = cleanCompanyNameForSearch(companyName);
  const queries = [cleaned];
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length > 2) {
    queries.push(words.slice(0, 2).join(" "));
  }

  for (const q of queries) {
    if (q.length < 3) continue;
    try {
      const searchRes = (await yahooFinance.search(q, {
        quotesCount: 6,
        newsCount: 0,
      })) as any;
      const equities = (
        Array.isArray(searchRes?.quotes) ? searchRes.quotes : []
      ).filter(
        (item: any) =>
          item &&
          typeof item.symbol === "string" &&
          item.symbol.toUpperCase() !== symbol.toUpperCase() &&
          (item.quoteType === "EQUITY" || !item.quoteType)
      );
      if (equities.length === 0) continue;

      if (expectedSuffix) {
        const sameExchange = equities.find((e: any) =>
          String(e.symbol).toUpperCase().endsWith(expectedSuffix)
        );
        if (sameExchange) return String(sameExchange.symbol).toUpperCase();
      } else if (region === "US") {
        const usMatch = equities.find((e: any) => !String(e.symbol).includes("."));
        if (usMatch) return String(usMatch.symbol).toUpperCase();
      }
      const nonOtc = equities.find((e: any) => {
        const ex = String(e.exchange || "").toUpperCase();
        return ex !== "PNK" && ex !== "OQX" && ex !== "OBB";
      });
      if (nonOtc) return String(nonOtc.symbol).toUpperCase();
    } catch {
      // ignore search failure
    }
  }
  return null;
}

let secTickerMapPromise: Promise<Map<string, string>> | null = null;

async function getSecTickerMap(): Promise<Map<string, string>> {
  if (!secTickerMapPromise) {
    secTickerMapPromise = (async () => {
      const map = new Map<string, string>();
      try {
        const res = await fetchWithTimeout(
          SEC_TICKERS_URL,
          { headers: { "User-Agent": SEC_USER_AGENT } },
          10_000
        );
        if (!res.ok) return map;
        const data = (await res.json()) as Record<
          string,
          { cik_str?: number | string; ticker?: string }
        >;
        for (const entry of Object.values(data)) {
          if (!entry?.ticker || entry.cik_str === undefined) continue;
          const cik = String(entry.cik_str).padStart(10, "0");
          const t = String(entry.ticker).trim().toUpperCase();
          map.set(t, cik);
          if (t.includes("-")) map.set(t.replace(/-/g, "."), cik);
          if (t.includes(".")) map.set(t.replace(/\./g, "-"), cik);
        }
      } catch {
        // SEC unavailable
      }
      return map;
    })();
  }
  return secTickerMapPromise;
}

async function fetchSecEdgarFinancials(
  symbol: string,
  summaryRevGrowthPct: number | null
): Promise<ExtractedFinancials | null> {
  try {
    const tickerMap = await getSecTickerMap();
    const cik =
      tickerMap.get(symbol.toUpperCase()) ??
      tickerMap.get(symbol.toUpperCase().replace(/\./g, "-"));
    if (!cik) return null;

    await sleepCancellable(120);
    const res = await fetchWithTimeout(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`,
      { headers: { "User-Agent": SEC_USER_AGENT } },
      10_000
    );
    if (!res.ok) return null;

    const data = (await res.json()) as {
      facts?: Record<string, Record<string, any>>;
    };
    return extractSecFinancialsFromCompanyFacts(data, summaryRevGrowthPct);
  } catch {
    return null;
  }
}

type EvalSource = "yahoo_ttm" | "yahoo_fy" | "sec_edgar";

type EvalFilterReason =
  | "dividendPayer"
  | "excludedSector"
  | "currencyMismatch"
  | "missingFields"
  | "negOwnerEarnings"
  | "failedThresholds";

type EvalOutcome =
  | {
      kind: "passed";
      stock: RankedStock;
      source: EvalSource;
      cacheHit: boolean;
      fallbackResolved: boolean;
    }
  | {
      kind: "skipped_filter";
      reason: EvalFilterReason;
      source?: EvalSource;
      cacheHit: boolean;
      fallbackResolved: boolean;
    };

async function evaluateCompany(
  symbol: string,
  region: RegionCode,
  includeDividends: boolean,
  cache: FundamentalsCache,
  onCacheDirty: () => void,
  companyName?: string,
  allowSymbolFallback = true,
  fallbackResolved = false
): Promise<EvalOutcome> {
  let summary: any;
  try {
    summary = (await yahooFinance.quoteSummary(
      symbol,
      { modules: ["price", "summaryDetail", "financialData", "assetProfile"] },
      { validateResult: false }
    )) as any;
  } catch (err) {
    if (allowSymbolFallback && !isThrottleOrNetworkError(err)) {
      const resolved = await resolveYahooSymbolFallback(symbol, region, companyName);
      if (resolved) {
        return evaluateCompany(
          resolved,
          region,
          includeDividends,
          cache,
          onCacheDirty,
          companyName,
          false,
          true
        );
      }
    }
    throw err;
  }

  if (EXCLUDE_FINANCIALS_REITS && isExcludedSector(summary?.assetProfile?.sector)) {
    return { kind: "skipped_filter", reason: "excludedSector", cacheHit: false, fallbackResolved };
  }

  const divRate =
    summary?.summaryDetail?.dividendRate ??
    summary?.summaryDetail?.trailingAnnualDividendRate ??
    0;
  const divYield = summary?.summaryDetail?.dividendYield ?? 0;
  if (!includeDividends && (divRate > 0 || divYield > 0)) {
    return { kind: "skipped_filter", reason: "dividendPayer", cacheHit: false, fallbackResolved };
  }

  const rawPrice = summary?.price?.regularMarketPrice;
  const marketCap = summary?.price?.marketCap;
  const rawPriceCurr = summary?.price?.currency ?? "USD";
  const normalizedPrice = normalizeCurrencyAndPrice(rawPriceCurr, rawPrice);
  const priceCurrency = normalizedPrice.currency;
  const price = normalizedPrice.price;
  const finCurrency = normalizeCurrencyAndPrice(
    summary?.financialData?.financialCurrency ?? priceCurrency,
    null
  ).currency;
  const name =
    summary?.price?.shortName || summary?.price?.longName || companyName || symbol;
  const rawRevGrowth = summary?.financialData?.revenueGrowth;
  const summaryRevGrowthPct =
    typeof rawRevGrowth === "number" && Number.isFinite(rawRevGrowth)
      ? rawRevGrowth * 100
      : null;

  if (!price || price <= 0 || !marketCap || marketCap <= 0) {
    if (allowSymbolFallback) {
      const resolved = await resolveYahooSymbolFallback(symbol, region, companyName);
      if (resolved) {
        return evaluateCompany(
          resolved,
          region,
          includeDividends,
          cache,
          onCacheDirty,
          companyName,
          false,
          true
        );
      }
    }
    throw new Error("No price or market cap");
  }
  if (finCurrency !== priceCurrency) {
    return { kind: "skipped_filter", reason: "currencyMismatch", cacheHit: false, fallbackResolved };
  }

  let fin: ExtractedFinancials | null = null;
  let source: EvalSource | undefined;
  let cacheHit = false;

  const cached = getCachedFinancials(cache, symbol, priceCurrency, CACHE_TTL_DAYS);
  if (cached) {
    fin = cached.financials;
    source = cached.source;
    cacheHit = true;
  } else {
    const threeYearsAgo = new Date();
    threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);
    const period1Q = threeYearsAgo.toISOString().slice(0, 10);

    try {
      const qSeries = await fetchSeriesWithFinancials(symbol, period1Q, "quarterly");
      fin = extractTtmFromQuarterly(qSeries, summaryRevGrowthPct);
      if (fin) {
        source = "yahoo_ttm";
        setCachedFinancials(cache, symbol, priceCurrency, "yahoo_ttm", fin);
        onCacheDirty();
      }
    } catch {
      // Fall back to annual below
    }

    if (!fin) {
      try {
        const fourYearsAgo = new Date();
        fourYearsAgo.setFullYear(fourYearsAgo.getFullYear() - 4);
        const aSeries = await fetchSeriesWithFinancials(
          symbol,
          fourYearsAgo.toISOString().slice(0, 10),
          "annual"
        );
        fin = extractFromAnnual(aSeries, summaryRevGrowthPct);
        if (fin) {
          source = "yahoo_fy";
          setCachedFinancials(cache, symbol, priceCurrency, "yahoo_fy", fin);
          onCacheDirty();
        }
      } catch (annErr) {
        if (isThrottleOrNetworkError(annErr)) throw annErr;
      }
    }

    if (!fin && (region === "US" || !symbol.includes("."))) {
      fin = await fetchSecEdgarFinancials(symbol, summaryRevGrowthPct);
      if (fin) {
        source = "sec_edgar";
        setCachedFinancials(cache, symbol, priceCurrency, "sec_edgar", fin);
        onCacheDirty();
      }
    }
  }

  if (!fin || !source) {
    return { kind: "skipped_filter", reason: "missingFields", cacheHit, fallbackResolved };
  }

  const evaluated = evaluateFinancialMetrics(fin, marketCap, THRESHOLDS);
  if (!evaluated.ok) {
    return {
      kind: "skipped_filter",
      reason: evaluated.reason,
      source,
      cacheHit,
      fallbackResolved,
    };
  }

  return {
    kind: "passed",
    source,
    cacheHit,
    fallbackResolved,
    stock: {
      symbol,
      region,
      name,
      currency: priceCurrency,
      price,
      marketCapB: marketCap / 1e9,
      periodLabel: fin.periodLabel,
      asOf: fin.asOf,
      roicPct: evaluated.metrics.roicPct,
      roicAssetLight: evaluated.metrics.roicAssetLight || undefined,
      oeYieldPct: evaluated.metrics.oeYieldPct,
      netDebtToOe: evaluated.metrics.netDebtToOe,
      revGrowthPct: evaluated.metrics.revGrowthPct,
      shareChgPct: evaluated.metrics.shareChgPct,
      sbcToOcfPct: evaluated.metrics.sbcToOcfPct,
      capexToOcfPct: evaluated.metrics.capexToOcfPct,
      preCapexYieldPct: evaluated.metrics.preCapexYieldPct,
      ...(evaluated.metrics.reinvestor
        ? {
            reinvestor: true,
            reinvestorNote: evaluated.metrics.reinvestorNote,
          }
        : {}),
    },
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolveP, rejectP) => {
    const timer = setTimeout(() => {
      rejectP(new Error(`Request timed out after ${Math.round(ms / 1000)}s (${label})`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolveP(val);
      },
      (err) => {
        clearTimeout(timer);
        rejectP(err);
      }
    );
  });
}

function saveCheckpoint(cp: ScanCheckpoint): void {
  try {
    writeFileAtomic(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
  } catch {
    // ignore disk save failure
  }
}

function loadCheckpoint(): ScanCheckpoint | null {
  if (!existsSync(CHECKPOINT_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(CHECKPOINT_FILE, "utf-8")) as ScanCheckpoint;
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.universe) &&
      parsed.universe.length > 0 &&
      typeof parsed.nextIndex === "number" &&
      parsed.nextIndex < parsed.universe.length
    ) {
      return parsed;
    }
  } catch {
    // corrupt checkpoint
  }
  return null;
}

function clearCheckpoint(): void {
  try {
    if (existsSync(CHECKPOINT_FILE)) unlinkSync(CHECKPOINT_FILE);
  } catch {
    // ignore
  }
}

function saveSkippedReport(payload: {
  date: string;
  scannedAt: string;
  region: string;
  regionLabel: string;
  totalScanned: number;
  passedCount: number;
  fallbackResolvedCount: number;
  secFallbackCount: number;
  skipped: SkippedTicker[];
}): void {
  try {
    writeFileAtomic(SKIPPED_REPORT_FILE, JSON.stringify(payload, null, 2) + "\n");
  } catch {
    // ignore disk save failure
  }
}

function toPassedEventPayload(c: RankedStock): Record<string, unknown> {
  const roicTxt = c.roicAssetLight
    ? `>${c.roicPct.toFixed(1)}% (Asset-Light)`
    : `${c.roicPct.toFixed(1)}%`;
  return {
    symbol: c.symbol,
    region: c.region,
    name: c.name,
    price: `${c.price.toFixed(2)} ${c.currency}`,
    roic: roicTxt,
    oeYield: `${c.oeYieldPct.toFixed(2)}%`,
    netDebtToOe: `${c.netDebtToOe.toFixed(2)}x`,
    ...(c.isNew ? { isNew: true } : {}),
  };
}

async function main() {
  const modeArg =
    process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] ?? "file";
  let regionArg =
    process.argv.find((a) => a.startsWith("--region="))?.split("=")[1] ?? "all";
  let includeDividends =
    process.argv.includes("--include-dividends") ||
    process.argv.includes("--dividends=true");
  const resumeFlag = process.argv.includes("--resume");
  const today = isoDate(new Date());
  const priorHistory = getKnownStage1Symbols();

  const cache = loadFundamentalsCache(FUNDAMENTALS_CACHE_FILE);
  let cacheDirty = false;
  const markCacheDirty = () => {
    cacheDirty = true;
  };
  const flushCache = () => {
    if (cacheDirty) {
      saveFundamentalsCache(FUNDAMENTALS_CACHE_FILE, cache);
      cacheDirty = false;
    }
  };

  let universe: UniverseItem[] = [];
  let passed: RankedStock[] = [];
  let skippedTickers: SkippedTicker[] = [];
  let startIndex = 0;
  let startedAt = new Date().toISOString();

  const existingCp = resumeFlag ? loadCheckpoint() : null;
  if (existingCp) {
    regionArg = existingCp.region;
    includeDividends = existingCp.includeDividends;
    universe = existingCp.universe;
    passed = Array.isArray(existingCp.passed) ? existingCp.passed : [];
    skippedTickers = Array.isArray(existingCp.skippedTickers)
      ? existingCp.skippedTickers
      : [];
    startIndex = Math.max(0, Math.min(existingCp.nextIndex, universe.length));
    startedAt = existingCp.startedAt || startedAt;
    for (const k of Object.keys(stats)) {
      if (typeof existingCp.stats?.[k] === "number") {
        stats[k] = existingCp.stats[k];
      }
    }
    firstErrorSample = existingCp.firstErrorSample || "";

    emitEvent("loaded", {
      total: universe.length,
      region: regionArg,
      includeDividends,
      resumedFrom: startIndex,
    });
    console.error(
      `Loaded ${universe.length} global tickers (region=${regionArg}, dividends=${includeDividends ? "included" : "excluded"}). Resuming from ${startIndex}/${universe.length}...`
    );
    for (const prev of passed) {
      emitEvent("passed", { company: toPassedEventPayload(prev) });
      console.error(formatRankedRow(prev));
    }
    for (const sk of skippedTickers) {
      emitEvent("skipped", { item: sk });
      console.error(formatSkippedLine(sk));
    }
    emitEvent("progress", {
      current: startIndex,
      total: universe.length,
      passed: passed.length,
      errors: stats.errors,
    });
    console.error(
      `Progress: ${startIndex}/${universe.length} (${passed.length} passed, ${stats.errors} errors)`
    );
  } else {
    clearCheckpoint();
    universe = await buildGlobalUniverse(regionArg.toLowerCase());
    emitEvent("loaded", {
      total: universe.length,
      region: regionArg,
      includeDividends,
      resumedFrom: 0,
    });
    console.error(
      `Loaded ${universe.length} global tickers (region=${regionArg}, dividends=${includeDividends ? "included" : "excluded"}, cache=${CACHE_TTL_DAYS}d). Scanning...`
    );
  }

  let currentIdx = startIndex;
  const persistNow = () => {
    flushCache();
    if (universe.length > 0 && currentIdx < universe.length) {
      saveCheckpoint({
        version: 1,
        region: regionArg,
        includeDividends,
        startedAt,
        updatedAt: new Date().toISOString(),
        universe,
        nextIndex: currentIdx,
        passed,
        skippedTickers,
        stats: { ...stats },
        firstErrorSample,
      });
    }
  };

  process.on("SIGINT", () => {
    requestCancel();
    persistNow();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    requestCancel();
    persistNow();
    process.exit(143);
  });

  // Listen for graceful cancel command from GUI parent over stdin
  if (!process.stdin.isTTY) {
    let stdinBuf = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk: string) => {
      stdinBuf += chunk;
      if (/\bcancel\b/i.test(stdinBuf)) {
        requestCancel();
      }
    });
    process.stdin.on("end", () => {
      // ignore EOF when stdin is unused
    });
    process.stdin.resume();
    process.stdin.unref();
  }

  let delayMs = universe.length > 800 ? 180 : 140;
  let concurrency = universe.length > 10 ? 2 : 1;
  let consecutiveErrors = 0;
  let cooldownLevel = 0;

  let i = startIndex;
  while (i < universe.length) {
    if (cancelRequested) {
      currentIdx = i;
      persistNow();
      process.exit(130);
    }

    const batchSize = Math.min(concurrency, universe.length - i);
    const batch = universe.slice(i, i + batchSize);
    await sleepCancellable(delayMs);
    if (cancelRequested) {
      currentIdx = i;
      persistNow();
      process.exit(130);
    }

    const settled = await Promise.all(
      batch.map(async (item, offset) => {
        if (offset > 0) await sleepCancellable(Math.round(delayMs / 2));
        try {
          const result = await withTimeout(
            evaluateCompany(
              item.symbol,
              item.region,
              includeDividends,
              cache,
              markCacheDirty,
              item.name
            ),
            REQUEST_TIMEOUT_MS,
            item.symbol
          );
          return { ok: true as const, item, result };
        } catch (err) {
          return { ok: false as const, item, err };
        }
      })
    );

    let hitTransient = false;
    let transientIndex = -1;
    let transientErrMsg = "";

    for (let bIdx = 0; bIdx < settled.length; bIdx++) {
      const outcome = settled[bIdx];
      const { item } = outcome;
      if (outcome.ok) {
        consecutiveErrors = 0;
        cooldownLevel = 0;
        const ev = outcome.result;
        // Tally stats strictly in the sequential loop so discarded retry entries are never double-counted
        if (ev.fallbackResolved) stats.fallbackResolved++;
        if (ev.cacheHit) stats.cacheHits++;
        if (ev.source === "yahoo_ttm") stats.ttmUsed++;
        else if (ev.source === "yahoo_fy") stats.fyFallback++;
        else if (ev.source === "sec_edgar") stats.secFallback++;

        if (ev.kind === "passed") {
          stats.passed++;
          const isNew =
            priorHistory.hasPriorHistory &&
            !priorHistory.seen.has(ev.stock.symbol.toUpperCase());
          const stockWithFlag: RankedStock = isNew
            ? { ...ev.stock, isNew: true }
            : ev.stock;
          passed.push(stockWithFlag);
          emitEvent("passed", { company: toPassedEventPayload(stockWithFlag) });
          console.error(formatRankedRow(stockWithFlag));
          currentIdx = i + bIdx + 1;
          persistNow();
        } else {
          stats[ev.reason] = (stats[ev.reason] ?? 0) + 1;
        }
      } else {
        const errMsg =
          outcome.err instanceof Error ? outcome.err.message : String(outcome.err);
        const isTransient = isThrottleOrNetworkError(outcome.err);
        consecutiveErrors++;

        if (isTransient || consecutiveErrors >= CONSECUTIVE_ERROR_THRESHOLD) {
          hitTransient = true;
          transientIndex = bIdx;
          transientErrMsg = errMsg;
          break;
        }

        stats.errors++;
        const reason = summarizeSkipReason(errMsg);
        const skEntry: SkippedTicker = item.name
          ? { symbol: item.symbol, name: item.name, region: item.region, reason }
          : { symbol: item.symbol, region: item.region, reason };
        skippedTickers.push(skEntry);
        emitEvent("skipped", { item: skEntry });
        console.error(formatSkippedLine(skEntry));
        if (!firstErrorSample) {
          firstErrorSample = `${item.symbol}: ${errMsg}`;
        }
      }
    }

    if (hitTransient) {
      // Save progress right at the ticker that hit the transient error
      const retryIdx = i + transientIndex;
      currentIdx = retryIdx;
      persistNow();

      if (cooldownLevel >= COOLDOWN_STEPS_SEC.length) {
        const msg = `Paused: Yahoo Finance unavailable after multiple retries (${transientErrMsg}). Saved progress at ${retryIdx}/${universe.length} (${passed.length} passed) — resume anytime.`;
        emitEvent("paused", { message: msg });
        console.error(msg);
        process.exit(2);
      }

      const waitSec = COOLDOWN_STEPS_SEC[cooldownLevel];
      cooldownLevel++;
      concurrency = 1; // back off cleanly under rate limiting
      delayMs = Math.min(600, Math.round(delayMs * 1.45));
      consecutiveErrors = 0;

      emitEvent("cooldown", {
        waitSec,
        reason: "rate limit / timeout",
        current: retryIdx,
        total: universe.length,
        passed: passed.length,
      });
      console.error(
        `Cooldown: ${waitSec}s (rate limit / timeout) — saved ${retryIdx}/${universe.length} (${passed.length} passed), auto-resuming...`
      );
      await sleepCancellable(waitSec * 1000);
      if (cancelRequested) {
        currentIdx = retryIdx;
        persistNow();
        process.exit(130);
      }
      const resumedMsg = `Resumed: continuing from ${retryIdx + 1}/${universe.length} (${passed.length} passed)`;
      emitEvent("resumed", { message: resumedMsg });
      console.error(resumedMsg);
      i = retryIdx;
      continue;
    }

    const prevBucket = Math.floor(i / 10);
    i += batchSize;
    currentIdx = i;
    const newBucket = Math.floor(i / 10);

    if (i % 25 < batchSize) {
      flushCache();
    }

    if (newBucket > prevBucket || i >= universe.length) {
      emitEvent("progress", {
        current: i,
        total: universe.length,
        passed: passed.length,
        errors: stats.errors,
      });
      console.error(
        `Progress: ${i}/${universe.length} (${passed.length} passed, ${stats.errors} errors)`
      );
      persistNow();
    }
  }

  if (!process.stdin.isTTY) {
    process.stdin.pause();
    process.stdin.unref();
  }

  flushCache();
  clearCheckpoint();

  const scannedAt = new Date().toISOString();
  const historyUpdate = recordScanHistory(
    passed.map((c) => c.symbol),
    scannedAt
  );
  const sortedPassed = [...passed]
    .map((c) => ({
      ...c,
      isNew: historyUpdate.newSymbols.has(c.symbol.toUpperCase()),
    }))
    .sort((a, b) => b.oeYieldPct - a.oeYieldPct);
  const newCount = sortedPassed.filter((c) => Boolean(c.isNew)).length;
  const promptText =
    sortedPassed.length > 0
      ? buildStage2Prompt(sortedPassed, today, includeDividends)
      : "";

  saveSkippedReport({
    date: today,
    scannedAt,
    region: regionArg.toLowerCase(),
    regionLabel: regionShortLabel(regionArg),
    totalScanned: universe.length,
    passedCount: sortedPassed.length,
    fallbackResolvedCount: stats.fallbackResolved,
    secFallbackCount: stats.secFallback,
    skipped: skippedTickers,
  });

  try {
    saveLastScanResultsReport({
      date: today,
      scannedAt,
      region: regionArg.toLowerCase(),
      regionLabel: regionShortLabel(regionArg),
      includeDividends,
      totalScanned: universe.length,
      passedCount: sortedPassed.length,
      newCount,
      hasPriorHistory: historyUpdate.hasPriorHistory,
      skippedCount: skippedTickers.length,
      passedCompanies: sortedPassed.map((c) => {
        const p = toPassedEventPayload(c);
        return {
          symbol: String(p.symbol),
          region: String(p.region),
          name: String(p.name),
          price: String(p.price),
          roic: String(p.roic),
          oeYield: String(p.oeYield),
          netDebtToOe: String(p.netDebtToOe),
          ...(c.isNew ? { isNew: true } : {}),
        };
      }),
      promptText,
    });
  } catch {
    // ignore disk save failure
  }

  emitEvent("breakdown", {
    passed: stats.passed,
    ttmUsed: stats.ttmUsed,
    fyFallback: stats.fyFallback,
    secFallback: stats.secFallback,
    cacheHits: stats.cacheHits,
    fallbackResolved: stats.fallbackResolved,
    errors: stats.errors,
  });
  console.error("\n--- Scan Breakdown ---");
  console.error(
    `Passed: ${stats.passed} (TTM: ${stats.ttmUsed}, FY fallback: ${stats.fyFallback}, SEC EDGAR fallback: ${stats.secFallback}, Cache hits: ${stats.cacheHits}, Symbol auto-resolved: ${stats.fallbackResolved}) | Dividends: ${stats.dividendPayer} | Excluded sector: ${stats.excludedSector} | Failed thresholds: ${stats.failedThresholds} | Missing fields: ${stats.missingFields} | Neg OE: ${stats.negOwnerEarnings} | Currency mismatch: ${stats.currencyMismatch} | Skipped: ${stats.errors}`
  );
  if (firstErrorSample) {
    console.error(`First error sample -> ${firstErrorSample}`);
  }

  if (sortedPassed.length === 0) {
    console.log(
      `\nDone! 0 companies passed Stage 1 — nothing was copied to clipboard or saved to file.`
    );
    return;
  }

  // Always persist latest prompt so the GUI never races the OS clipboard
  writeFileAtomic(LATEST_STAGE2_PROMPT_FILE, promptText);

  if (modeArg === "clipboard") {
    try {
      writeClipboardUtf8(promptText);
      console.log(
        `\nDone! Copied ${passed.length} global Stage 1 survivors + Stage 2 prompt to your clipboard.`
      );
    } catch (err) {
      console.error(
        "Warning: could not copy prompt to clipboard automatically:",
        err instanceof Error ? err.message : String(err)
      );
      console.log(
        `\nDone! ${passed.length} global Stage 1 survivors ready in Stonks (click Copy prompt & survivors).`
      );
    }
    return;
  }

  const outPath = getStage2OutputPath(today);
  writeFileAtomic(outPath, promptText);
  console.log(
    `\nDone! Saved ${passed.length} global Stage 1 survivors to:\n${outPath}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
