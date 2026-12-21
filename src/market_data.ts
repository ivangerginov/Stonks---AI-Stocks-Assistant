import { fetchWithTimeout } from "./platform.ts";
import { normalizeCurrencyAndPrice } from "./screener_core.ts";
import {
  getQuoteCacheKey,
  type AlertQuoteSnapshot,
  type PriceAlert,
} from "./alerts_store.ts";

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
