import YahooFinance from "yahoo-finance2";
import { FUNDAMENTALS_CACHE_FILE } from "./config.ts";
import { fetchWithTimeout } from "./platform.ts";
import {
  getCachedFinancials,
  loadFundamentalsCache,
  normalizeCurrencyAndPrice,
} from "./screener_core.ts";
import {
  getQuoteCacheKey,
  loadAlertState,
  type AlertQuoteSnapshot,
  type PriceAlert,
} from "./alerts_store.ts";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

function roundPrice(v: number): number {
  const abs = Math.abs(v);
  if (abs >= 100) return Math.round(v * 100) / 100;
  if (abs >= 1) return Math.round(v * 1000) / 1000;
  return Math.round(v * 10000) / 10000;
}

/**
 * Downsample a numeric price series evenly to at most maxPoints,
 * always preserving the first and last points.
 */
export function downsampleSeries(values: number[], maxPoints = 24): number[] {
  const clean = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length === 0) return [];
  const cap = Math.max(2, Math.floor(maxPoints));
  if (clean.length <= cap) return clean.map(roundPrice);

  const out: number[] = [];
  const step = (clean.length - 1) / (cap - 1);
  for (let i = 0; i < cap; i++) {
    const idx = i === cap - 1 ? clean.length - 1 : Math.round(i * step);
    out.push(roundPrice(clean[idx]));
  }
  return out;
}

export interface LatestPriceResult {
  price: number;
  currency: string;
  sparkline?: number[];
}

/**
 * Fetch the latest daily closing price for a symbol from Yahoo Finance,
 * normalizing subunit currencies (GBp/GBX, ILA, ZAc) to major units.
 * Pass includeSparkline: true to fetch a 3-month series for inline charts.
 */
export async function fetchLatestPrice(
  symbol: string,
  timeoutMs = 12_000,
  opts: { includeSparkline?: boolean } = {}
): Promise<LatestPriceResult | null> {
  try {
    const range = opts.includeSparkline ? "3mo" : "5d";
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?range=${range}&interval=1d`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; PriceAlertBot/1.0)" } },
      timeoutMs
    );
    if (!res.ok) return null;

    const data = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { currency?: string };
          indicators?: { quote?: Array<{ close?: unknown[] }> };
        }>;
      };
    };
    const result = data?.chart?.result?.[0];
    const closes: number[] = (
      result?.indicators?.quote?.[0]?.close ?? []
    ).filter((v: unknown): v is number => typeof v === "number" && Number.isFinite(v));
    if (closes.length === 0) return null;

    const rawPrice = closes[closes.length - 1];
    const rawCurr = result?.meta?.currency ?? "USD";
    const normalized = normalizeCurrencyAndPrice(rawCurr, rawPrice);
    if (normalized.price === null || !Number.isFinite(normalized.price)) return null;

    if (!opts.includeSparkline) {
      return { price: normalized.price, currency: normalized.currency };
    }

    const scaled = closes.map((c) => c / normalized.factor);
    return {
      price: normalized.price,
      currency: normalized.currency,
      sparkline: downsampleSeries(scaled, 24),
    };
  } catch (err) {
    console.warn(
      `Failed to fetch price for ${symbol}:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

/**
 * Refresh latest quotes (and 3M sparklines) for every watchlist item without sending Discord alerts.
 */
export async function refreshWatchlistPrices(
  watchlist: PriceAlert[]
): Promise<{
  updatedQuotes: Record<string, AlertQuoteSnapshot>;
  refreshedCount: number;
}> {
  const updatedQuotes: Record<string, AlertQuoteSnapshot> = {};
  const rawQuotes = new Map<string, LatestPriceResult | null>();
  const fxRates = new Map<string, number>();
  const refreshedSymbols = new Set<string>();

  for (const item of watchlist) {
    const symKey = String(item.symbol ?? "").trim().toUpperCase();
    if (!symKey) continue;

    const convertToEur = Boolean(item.convertToEur);
    const cacheKey = getQuoteCacheKey(symKey, convertToEur);
    if (updatedQuotes[cacheKey]) continue;

    let quote: LatestPriceResult | null;
    if (rawQuotes.has(symKey)) {
      quote = rawQuotes.get(symKey) ?? null;
    } else {
      quote = await fetchLatestPrice(symKey, 12_000, { includeSparkline: true });
      rawQuotes.set(symKey, quote);
    }
    if (!quote) continue;

    let price = quote.price;
    let effectiveCurrency = quote.currency;
    let sparkline = quote.sparkline ? [...quote.sparkline] : undefined;

    if (convertToEur && quote.currency !== "EUR") {
      const pair = `EUR${quote.currency}=X`;
      let rate = fxRates.get(pair) ?? null;
      if (rate === null) {
        const fxQuote = await fetchLatestPrice(pair);
        if (fxQuote && fxQuote.price > 0) {
          rate = fxQuote.price;
          fxRates.set(pair, rate);
        }
      }
      if (!rate || rate <= 0) {
        continue;
      }
      price = price / rate;
      if (sparkline && sparkline.length > 0) {
        sparkline = sparkline.map((v) => roundPrice(v / rate));
      }
      effectiveCurrency = "EUR";
    }

    updatedQuotes[cacheKey] = {
      price,
      currency: effectiveCurrency,
      checkedAt: new Date().toISOString(),
      convertedToEur: convertToEur,
      ...(sparkline && sparkline.length >= 2 ? { sparkline } : {}),
    };
    refreshedSymbols.add(symKey);
  }

  return { updatedQuotes, refreshedCount: refreshedSymbols.size };
}

// ============================================================================
// Local Technicals, Macro & Deep-Dive Pre-Fetch Data Pack
// ============================================================================

export interface DailyPricePoint {
  date: string;
  close: number;
  high?: number;
}

export interface ComputedTechnicals {
  latestClose: number;
  latestDate: string;
  sma50: number | null;
  sma200: number | null;
  smaStatus: "Bullish" | "Bearish" | "Mixed" | null;
  rsi14: number | null;
  ret1mPct: number | null;
  ret3mPct: number | null;
  ret6mPct: number | null;
  ret1yPct: number | null;
  ret3yPct: number | null;
  ret5yPct: number | null;
  momentumStatus: "Accel. Up" | "Decel. Up" | "Decel. Down" | "Accel. Down" | null;
  high5y: number;
  high5yDate: string;
  offHigh5yPct: number;
}

export function computeTechnicalsFromDailyCloses(
  rawPoints: DailyPricePoint[]
): ComputedTechnicals | null {
  const points = rawPoints.filter(
    (p) => p && typeof p.close === "number" && Number.isFinite(p.close) && p.close > 0
  );
  if (points.length < 2) return null;

  const n = points.length;
  const latest = points[n - 1];
  const latestClose = latest.close;

  const avgLast = (k: number): number | null => {
    if (n < k) return null;
    let sum = 0;
    for (let i = n - k; i < n; i++) sum += points[i].close;
    return roundPrice(sum / k);
  };

  const sma50 = avgLast(50);
  const sma200 = avgLast(200);
  let smaStatus: ComputedTechnicals["smaStatus"] = null;
  if (sma50 !== null && sma200 !== null) {
    if (latestClose >= sma50 && latestClose >= sma200 && sma50 >= sma200) {
      smaStatus = "Bullish";
    } else if (latestClose < sma50 && latestClose < sma200) {
      smaStatus = "Bearish";
    } else {
      smaStatus = "Mixed";
    }
  } else if (sma50 !== null) {
    smaStatus = latestClose >= sma50 ? "Bullish" : "Bearish";
  }

  // Wilder's 14-day RSI
  let rsi14: number | null = null;
  if (n >= 15) {
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = 1; i <= 14; i++) {
      const diff = points[i].close - points[i - 1].close;
      if (diff > 0) avgGain += diff;
      else avgLoss += -diff;
    }
    avgGain /= 14;
    avgLoss /= 14;
    for (let i = 15; i < n; i++) {
      const diff = points[i].close - points[i - 1].close;
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * 13 + gain) / 14;
      avgLoss = (avgLoss * 13 + loss) / 14;
    }
    if (avgLoss === 0) {
      rsi14 = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi14 = Math.round((100 - 100 / (1 + rs)) * 10) / 10;
    }
  }

  const retBack = (tradingDaysAgo: number, minBars: number): number | null => {
    if (n <= minBars) return null;
    const idx = Math.max(0, n - 1 - tradingDaysAgo);
    const base = points[idx].close;
    if (base <= 0) return null;
    return Math.round(((latestClose - base) / base) * 1000) / 10;
  };

  const ret1mPct = retBack(21, 18);
  const ret3mPct = retBack(63, 55);
  const ret6mPct = retBack(126, 110);
  const ret1yPct = retBack(252, 220);
  const ret3yPct = retBack(756, 680);
  const ret5yPct =
    n >= 1100
      ? Math.round(((latestClose - points[0].close) / points[0].close) * 1000) / 10
      : null;

  let momentumStatus: ComputedTechnicals["momentumStatus"] = null;
  if (ret1mPct !== null && ret3mPct !== null) {
    const pace3m = ret3mPct / 3;
    if (ret1mPct >= 0) {
      momentumStatus = ret1mPct >= pace3m ? "Accel. Up" : "Decel. Up";
    } else {
      momentumStatus = ret1mPct <= pace3m ? "Accel. Down" : "Decel. Down";
    }
  }

  let high5y =
    points[0].high && points[0].high > points[0].close ? points[0].high : points[0].close;
  let high5yDate = points[0].date;
  for (const pt of points) {
    const val =
      typeof pt.high === "number" && Number.isFinite(pt.high) && pt.high > pt.close
        ? pt.high
        : pt.close;
    if (val >= high5y) {
      high5y = val;
      high5yDate = pt.date;
    }
  }
  const offHigh5yPct =
    high5y > 0 ? Math.round(((latestClose - high5y) / high5y) * 1000) / 10 : 0;

  return {
    latestClose: roundPrice(latestClose),
    latestDate: latest.date,
    sma50,
    sma200,
    smaStatus,
    rsi14,
    ret1mPct,
    ret3mPct,
    ret6mPct,
    ret1yPct,
    ret3yPct,
    ret5yPct,
    momentumStatus,
    high5y: roundPrice(high5y),
    high5yDate,
    offHigh5yPct,
  };
}

export async function fetchFearAndGreedIndex(
  timeoutMs = 5_000
): Promise<{ score: number; rating: string; source: "live" | "cached" } | null> {
  try {
    const url = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata";
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Referer: "https://edition.cnn.com/",
          Accept: "application/json",
        },
      },
      timeoutMs
    );
    if (res.ok) {
      const data = (await res.json()) as any;
      const fg = data?.fear_and_greed;
      if (typeof fg?.score === "number" && typeof fg?.rating === "string") {
        return { score: fg.score, rating: fg.rating, source: "live" };
      }
    }
  } catch {
    // fall through to cached alert state
  }

  try {
    const st = loadAlertState();
    if (
      typeof st.lastFearScore === "number" &&
      Number.isFinite(st.lastFearScore) &&
      st.lastFearRating
    ) {
      return {
        score: st.lastFearScore,
        rating: st.lastFearRating,
        source: "cached",
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function fetchTenYearTreasuryYield(
  timeoutMs = 5_000
): Promise<number | null> {
  try {
    const quote = await fetchLatestPrice("^TNX", timeoutMs);
    if (quote && Number.isFinite(quote.price) && quote.price > 0) {
      return Math.round(quote.price * 100) / 100;
    }
  } catch {
    // ignore
  }
  return null;
}

async function fetchDailyChart5y(
  symbol: string,
  timeoutMs = 6_000
): Promise<{
  currency: string;
  exchange?: string;
  company?: string;
  low52w?: number;
  high52w?: number;
  technicals: ComputedTechnicals;
} | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?range=5y&interval=1d`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; StonksResearch/1.0)" } },
      timeoutMs
    );
    if (!res.ok) return null;

    const data = (await res.json()) as any;
    const result = data?.chart?.result?.[0];
    const meta = result?.meta ?? {};
    const timestamps: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
    const closes: Array<number | null> = result?.indicators?.quote?.[0]?.close ?? [];
    const highs: Array<number | null> = result?.indicators?.quote?.[0]?.high ?? [];
    const rawCurr = meta.currency ?? "USD";
    const { currency, factor } = normalizeCurrencyAndPrice(rawCurr, null);

    const points: DailyPricePoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c !== "number" || !Number.isFinite(c) || c <= 0) continue;
      const h = highs[i];
      const date = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      points.push({
        date,
        close: c / factor,
        ...(typeof h === "number" && Number.isFinite(h) && h > 0 ? { high: h / factor } : {}),
      });
    }

    const technicals = computeTechnicalsFromDailyCloses(points);
    if (!technicals) return null;
    const rawLow52 = finiteNum(meta.fiftyTwoWeekLow);
    const rawHigh52 = finiteNum(meta.fiftyTwoWeekHigh);
    return {
      currency,
      exchange: meta.fullExchangeName || meta.exchangeName || undefined,
      company: meta.longName || meta.shortName || undefined,
      low52w: rawLow52 !== undefined ? roundPrice(rawLow52 / factor) : undefined,
      high52w: rawHigh52 !== undefined ? roundPrice(rawHigh52 / factor) : undefined,
      technicals,
    };
  } catch {
    return null;
  }
}

export interface TickerLocalSnapshot {
  symbol: string;
  company?: string;
  exchange?: string;
  currency?: string;
  hq?: string;
  sector?: string;
  currentPrice?: number;
  low52w?: number;
  high52w?: number;
  marketCap?: number;
  enterpriseValue?: number;
  avgVolume?: number;
  beta5y?: number;
  ttmPe?: number;
  fwdPe?: number;
  priceToSales?: number;
  evToEbitda?: number;
  cashPerShare?: number;
  bookValuePerShare?: number;
  totalCash?: number;
  totalDebt?: number;
  currentRatio?: number;
  grossMarginPct?: number;
  operatingMarginPct?: number;
  revenueGrowthPct?: number;
  insiderPct?: number;
  institutionPct?: number;
  shortPctOfFloat?: number;
  shortRatioDtc?: number;
  targetMeanPrice?: number;
  targetLowPrice?: number;
  targetHighPrice?: number;
  analystRecSummary?: string;
  nextEarningsDate?: string;
  dividendYieldPct?: number;
  technicals?: ComputedTechnicals;
  cachedFundamentals?: {
    periodLabel: string;
    asOf: string;
    roicPct?: number;
    oeYieldPct?: number;
    netDebtToOe?: number;
    revGrowthPct: number;
    shareChgPct: number;
    sbcToOcfPct: number;
  };
}

export interface DeepDiveLocalDataPack {
  asOfDate: string;
  fearAndGreed?: { score: number; rating: string; source: "live" | "cached" } | null;
  tenYearTreasuryYieldPct?: number | null;
  tickers: Record<string, TickerLocalSnapshot>;
}

function finiteNum(val: unknown): number | undefined {
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function formatBillions(val: number | undefined, curr = ""): string {
  if (val === undefined || !Number.isFinite(val)) return "";
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  const unit = curr ? ` ${curr}` : "";
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}T${unit}`;
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B${unit}`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M${unit}`;
  return `${sign}${abs.toFixed(0)}${unit}`;
}

function formatVol(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return "";
  if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return String(Math.round(val));
}

function formatSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`;
}

function withPromiseTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolveP) => {
    const timer = setTimeout(() => resolveP(null), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolveP(val);
      },
      () => {
        clearTimeout(timer);
        resolveP(null);
      }
    );
  });
}

async function fetchSingleTickerSnapshot(
  symbol: string,
  cache: ReturnType<typeof loadFundamentalsCache>,
  timeoutMs: number
): Promise<TickerLocalSnapshot | null> {
  const [summary, chartRes] = await Promise.all([
    withPromiseTimeout(
      yahooFinance.quoteSummary(
        symbol,
        {
          modules: [
            "price",
            "summaryDetail",
            "defaultKeyStatistics",
            "financialData",
            "assetProfile",
            "calendarEvents",
            "recommendationTrend",
          ],
        },
        { validateResult: false }
      ) as Promise<Record<string, any>>,
      timeoutMs
    ),
    fetchDailyChart5y(symbol, timeoutMs),
  ]);

  if (!summary && !chartRes) return null;

  const p = summary?.price ?? {};
  const sd = summary?.summaryDetail ?? {};
  const ks = summary?.defaultKeyStatistics ?? {};
  const fd = summary?.financialData ?? {};
  const ap = summary?.assetProfile ?? {};
  const cal = summary?.calendarEvents ?? {};
  const recList = Array.isArray(summary?.recommendationTrend?.trend)
    ? summary.recommendationTrend.trend
    : [];

  const rawCurr = p.currency ?? chartRes?.currency ?? "USD";
  const normPrice = normalizeCurrencyAndPrice(rawCurr, finiteNum(p.regularMarketPrice) ?? null);
  const currency = normPrice.currency;
  const factor = normPrice.factor;
  const scalePrice = (v: unknown): number | undefined => {
    const n = finiteNum(v);
    return n !== undefined ? roundPrice(n / factor) : undefined;
  };

  const currentPrice = normPrice.price ?? chartRes?.technicals.latestClose;
  const marketCap = finiteNum(p.marketCap);
  const hqParts = [ap.city, ap.state, ap.country].filter(Boolean);
  const sectorParts = [ap.country, ap.sector, ap.industry].filter(Boolean);

  let analystRecSummary: string | undefined;
  const rec0 = recList[0];
  if (rec0 && typeof rec0 === "object") {
    const buy = Number(rec0.strongBuy || 0) + Number(rec0.buy || 0);
    const hold = Number(rec0.hold || 0);
    const sell = Number(rec0.sell || 0) + Number(rec0.strongSell || 0);
    if (buy + hold + sell > 0) {
      analystRecSummary = `${buy} Buy / ${hold} Hold / ${sell} Sell`;
    }
  }

  let nextEarningsDate: string | undefined;
  const earnDates = cal?.earnings?.earningsDate;
  if (Array.isArray(earnDates) && earnDates.length > 0 && earnDates[0]) {
    const dt = new Date(earnDates[0]);
    if (Number.isFinite(dt.getTime())) {
      nextEarningsDate = dt.toISOString().slice(0, 10);
    }
  }

  const snap: TickerLocalSnapshot = {
    symbol,
    company: p.longName || p.shortName || chartRes?.company || undefined,
    exchange: p.exchangeName || p.exchange || chartRes?.exchange || undefined,
    currency,
    hq: hqParts.length ? hqParts.join(", ") : undefined,
    sector: sectorParts.length ? sectorParts.join(" · ") : undefined,
    currentPrice,
    low52w: scalePrice(sd.fiftyTwoWeekLow) ?? chartRes?.low52w,
    high52w: scalePrice(sd.fiftyTwoWeekHigh) ?? chartRes?.high52w,
    marketCap,
    enterpriseValue: finiteNum(ks.enterpriseValue),
    avgVolume: finiteNum(sd.averageVolume ?? p.averageDailyVolume3Month),
    beta5y: finiteNum(sd.beta ?? ks.beta),
    ttmPe: finiteNum(sd.trailingPE),
    fwdPe: finiteNum(sd.forwardPE ?? ks.forwardPE),
    priceToSales: finiteNum(sd.priceToSalesTrailing12Months),
    evToEbitda: finiteNum(ks.enterpriseToEbitda),
    cashPerShare: scalePrice(fd.totalCashPerShare),
    bookValuePerShare: scalePrice(ks.bookValue),
    totalCash: finiteNum(fd.totalCash),
    totalDebt: finiteNum(fd.totalDebt),
    currentRatio: finiteNum(fd.currentRatio),
    grossMarginPct:
      finiteNum(fd.grossMargins) !== undefined ? Math.round(fd.grossMargins * 1000) / 10 : undefined,
    operatingMarginPct:
      finiteNum(fd.operatingMargins) !== undefined
        ? Math.round(fd.operatingMargins * 1000) / 10
        : undefined,
    revenueGrowthPct:
      finiteNum(fd.revenueGrowth) !== undefined
        ? Math.round(fd.revenueGrowth * 1000) / 10
        : undefined,
    insiderPct:
      finiteNum(ks.heldPercentInsiders) !== undefined
        ? Math.round(ks.heldPercentInsiders * 1000) / 10
        : undefined,
    institutionPct:
      finiteNum(ks.heldPercentInstitutions) !== undefined
        ? Math.round(ks.heldPercentInstitutions * 1000) / 10
        : undefined,
    shortPctOfFloat:
      finiteNum(ks.shortPercentOfFloat) !== undefined
        ? Math.round(ks.shortPercentOfFloat * 1000) / 10
        : undefined,
    shortRatioDtc: finiteNum(ks.shortRatio),
    targetMeanPrice: scalePrice(fd.targetMeanPrice),
    targetLowPrice: scalePrice(fd.targetLowPrice),
    targetHighPrice: scalePrice(fd.targetHighPrice),
    analystRecSummary,
    nextEarningsDate,
    dividendYieldPct:
      finiteNum(sd.dividendYield) !== undefined
        ? Math.round(sd.dividendYield * 10000) / 100
        : undefined,
    technicals: chartRes?.technicals,
  };

  // Attach cached Stage 1 TTM/FY fundamentals if available on disk
  const cached = getCachedFinancials(cache, symbol, currency, 30);
  if (cached) {
    const f = cached.financials;
    const oe = f.ocf - f.capex - f.sbc;
    const ic = f.equity + f.debt - f.cash;
    const taxRate = f.effectiveTaxRate ?? 0.21;
    const roicPct = ic > 0 ? Math.round(((f.opInc * (1 - taxRate)) / ic) * 1000) / 10 : undefined;
    const oeYieldPct =
      marketCap && marketCap > 0 && oe > 0
        ? Math.round((oe / marketCap) * 10000) / 100
        : undefined;
    const netDebtToOe =
      oe > 0 ? Math.round(((f.debt - f.cash) / oe) * 100) / 100 : undefined;
    const shareChgPct =
      f.prevShares > 0
        ? Math.round(((f.shares - f.prevShares) / f.prevShares) * 1000) / 10
        : 0;
    const sbcToOcfPct =
      f.ocf > 0 ? Math.round((f.sbc / f.ocf) * 1000) / 10 : 0;
    snap.cachedFundamentals = {
      periodLabel: f.periodLabel,
      asOf: f.asOf,
      roicPct,
      oeYieldPct,
      netDebtToOe,
      revGrowthPct: Math.round(f.revGrowthPct * 10) / 10,
      shareChgPct,
      sbcToOcfPct,
    };
  }

  return snap;
}

export async function fetchDeepDiveMarketPack(
  tickers: string[],
  opts: { timeoutMs?: number; skipLiveFetch?: boolean } = {}
): Promise<DeepDiveLocalDataPack | null> {
  if (opts.skipLiveFetch || process.env.STONKS_SKIP_LIVE_FETCH === "1") {
    return null;
  }
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const cache = loadFundamentalsCache(FUNDAMENTALS_CACHE_FILE);
  const asOfDate = new Date().toISOString().slice(0, 10);

  const [fg, tnx, ...snapshots] = await Promise.all([
    fetchFearAndGreedIndex(Math.min(timeoutMs, 5_000)),
    fetchTenYearTreasuryYield(Math.min(timeoutMs, 5_000)),
    ...tickers.map((sym) => fetchSingleTickerSnapshot(sym, cache, timeoutMs)),
  ]);

  const map: Record<string, TickerLocalSnapshot> = {};
  for (let i = 0; i < tickers.length; i++) {
    const snap = snapshots[i];
    if (snap) map[tickers[i].toUpperCase()] = snap;
  }

  if (Object.keys(map).length === 0 && !fg && tnx === null) {
    return null;
  }

  return {
    asOfDate,
    fearAndGreed: fg,
    tenYearTreasuryYieldPct: tnx,
    tickers: map,
  };
}

export function formatLocalMarketDataPack(
  pack: DeepDiveLocalDataPack | null | undefined
): string {
  if (!pack) return "";
  const lines: string[] = [];

  const macroBits: string[] = [];
  if (pack.fearAndGreed) {
    macroBits.push(
      `CNN Fear & Greed (${pack.asOfDate}${pack.fearAndGreed.source === "cached" ? ", cached" : ""}): ${Math.round(
        pack.fearAndGreed.score
      )} / 100 (${pack.fearAndGreed.rating})`
    );
  }
  if (
    typeof pack.tenYearTreasuryYieldPct === "number" &&
    Number.isFinite(pack.tenYearTreasuryYieldPct)
  ) {
    macroBits.push(`US 10Y Treasury Yield (^TNX): ${pack.tenYearTreasuryYieldPct.toFixed(2)}%`);
  }
  if (macroBits.length > 0) {
    lines.push(`Macro: ${macroBits.join(" | ")}`);
  }

  for (const snap of Object.values(pack.tickers)) {
    const curr = snap.currency || "";
    lines.push(`\n--- ${snap.symbol}${snap.company ? ` (${snap.company})` : ""} ---`);

    const profBits = [
      snap.exchange ? `Exchange: ${snap.exchange}` : "",
      curr ? `Currency: ${curr}` : "",
      snap.hq ? `HQ: ${snap.hq}` : "",
      snap.sector ? `Sector: ${snap.sector}` : "",
    ].filter(Boolean);
    if (profBits.length) lines.push(`Profile: ${profBits.join(" | ")}`);

    const priceBits = [
      snap.currentPrice !== undefined ? `Price: ${snap.currentPrice} ${curr}`.trim() : "",
      snap.low52w !== undefined && snap.high52w !== undefined
        ? `52W: ${snap.low52w}–${snap.high52w} ${curr}`.trim()
        : "",
      snap.marketCap !== undefined ? `MktCap: ${formatBillions(snap.marketCap, curr)}` : "",
      snap.enterpriseValue !== undefined ? `EV: ${formatBillions(snap.enterpriseValue, curr)}` : "",
      snap.avgVolume !== undefined ? `AvgVol: ${formatVol(snap.avgVolume)}` : "",
    ].filter(Boolean);
    if (priceBits.length) lines.push(`Market: ${priceBits.join(" | ")}`);

    const valBits = [
      snap.beta5y !== undefined ? `5Y Beta: ${snap.beta5y.toFixed(2)}` : "",
      snap.ttmPe !== undefined ? `TTM P/E: ${snap.ttmPe.toFixed(1)}x` : "",
      snap.fwdPe !== undefined ? `Fwd P/E: ${snap.fwdPe.toFixed(1)}x` : "",
      snap.priceToSales !== undefined ? `P/S: ${snap.priceToSales.toFixed(2)}x` : "",
      snap.evToEbitda !== undefined ? `EV/EBITDA: ${snap.evToEbitda.toFixed(1)}x` : "",
      snap.cashPerShare !== undefined ? `Cash/sh: ${snap.cashPerShare} ${curr}`.trim() : "",
      snap.bookValuePerShare !== undefined ? `BVPS: ${snap.bookValuePerShare} ${curr}`.trim() : "",
      snap.dividendYieldPct !== undefined ? `DivYield: ${snap.dividendYieldPct.toFixed(2)}%` : "",
    ].filter(Boolean);
    if (valBits.length) lines.push(`Valuation: ${valBits.join(" | ")}`);

    if (snap.technicals) {
      const t = snap.technicals;
      const techBits = [
        t.sma50 !== null ? `50-DMA: ${t.sma50}` : "",
        t.sma200 !== null ? `200-DMA: ${t.sma200}` : "",
        t.smaStatus ? `SMA: ${t.smaStatus}` : "",
        t.rsi14 !== null ? `RSI(14): ${t.rsi14}` : "",
        `1M/3M/6M: ${formatSignedPct(t.ret1mPct)} / ${formatSignedPct(t.ret3mPct)} / ${formatSignedPct(t.ret6mPct)}`,
        t.momentumStatus ? `Mom: ${t.momentumStatus}` : "",
        `1Y/3Y/5Y: ${formatSignedPct(t.ret1yPct)} / ${formatSignedPct(t.ret3yPct)} / ${formatSignedPct(t.ret5yPct)}`,
        `5Y High: ${t.high5y} (${t.high5yDate}, ${formatSignedPct(t.offHigh5yPct)} off 5Y high)`,
      ].filter(Boolean);
      lines.push(`Technicals (computed locally as of ${t.latestDate}): ${techBits.join(" | ")}`);
    }

    const finBits = [
      snap.grossMarginPct !== undefined ? `GM: ${snap.grossMarginPct}%` : "",
      snap.operatingMarginPct !== undefined ? `OM: ${snap.operatingMarginPct}%` : "",
      snap.revenueGrowthPct !== undefined ? `RevYoY: ${formatSignedPct(snap.revenueGrowthPct)}` : "",
      snap.totalCash !== undefined ? `Cash: ${formatBillions(snap.totalCash, curr)}` : "",
      snap.totalDebt !== undefined ? `Debt: ${formatBillions(snap.totalDebt, curr)}` : "",
      snap.currentRatio !== undefined ? `CR: ${snap.currentRatio.toFixed(2)}x` : "",
      snap.nextEarningsDate ? `NextEarnings: ${snap.nextEarningsDate}` : "",
    ].filter(Boolean);
    if (finBits.length) lines.push(`Balance/Margins: ${finBits.join(" | ")}`);

    if (snap.cachedFundamentals) {
      const cf = snap.cachedFundamentals;
      const cfBits = [
        `${cf.periodLabel} (${cf.asOf})`,
        cf.roicPct !== undefined ? `ROIC: ${cf.roicPct}%` : "",
        cf.oeYieldPct !== undefined ? `OE Yield: ${cf.oeYieldPct}%` : "",
        cf.netDebtToOe !== undefined ? `NetDebt/OE: ${cf.netDebtToOe}x` : "",
        `1Y Rev: ${formatSignedPct(cf.revGrowthPct)}`,
        `1Y ShareChg: ${formatSignedPct(cf.shareChgPct)}`,
        `SBC/OCF: ${cf.sbcToOcfPct}%`,
      ].filter(Boolean);
      lines.push(`Cached Stage-1 Fundamentals: ${cfBits.join(" | ")}`);
    }

    const streetBits = [
      snap.insiderPct !== undefined ? `Insiders: ${snap.insiderPct}%` : "",
      snap.institutionPct !== undefined ? `Institutions: ${snap.institutionPct}%` : "",
      snap.shortPctOfFloat !== undefined ? `Short%Float: ${snap.shortPctOfFloat}%` : "",
      snap.shortRatioDtc !== undefined ? `DTC: ${snap.shortRatioDtc.toFixed(1)}d` : "",
      snap.analystRecSummary ? `Street: ${snap.analystRecSummary}` : "",
      snap.targetMeanPrice !== undefined
        ? `12M Target: ${snap.targetMeanPrice}${
            snap.targetLowPrice !== undefined && snap.targetHighPrice !== undefined
              ? ` (${snap.targetLowPrice}–${snap.targetHighPrice})`
              : ""
          } ${curr}`.trim()
        : "",
    ].filter(Boolean);
    if (streetBits.length) lines.push(`Street/Ownership/Shorts: ${streetBits.join(" | ")}`);
  }

  return lines.join("\n").trim();
}
