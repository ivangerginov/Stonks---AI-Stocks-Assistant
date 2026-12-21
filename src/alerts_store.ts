import { existsSync, readFileSync } from "node:fs";
import { ALERTS_FILE, STATE_FILE } from "./config.ts";
import { writeFileAtomic } from "./platform.ts";

export type AlertDirection = "below" | "above";

export interface PriceAlert {
  label?: string;
  symbol: string;
  convertToEur?: boolean;
  target: number;
  direction: AlertDirection;
  [key: string]: unknown;
}

export type AlertsStore =
  | { format: "array"; list: PriceAlert[] }
  | {
      format: "object";
      key: "priceAlerts" | "alerts";
      root: Record<string, unknown>;
      list: PriceAlert[];
    };

export interface AlertQuoteSnapshot {
  price: number;
  currency: string;
  checkedAt: string;
  convertedToEur?: boolean;
  sparkline?: number[];
}

export interface MarketPulseSnapshot {
  checkedAt: string;
  sp500: {
    latest: number;
    change1dPct: number;
    change1wPct: number | null;
    change1mPct: number | null;
  } | null;
  fearAndGreed: {
    score: number;
    rating: string;
  } | null;
}

export interface AlertState {
  inFearZone: boolean;
  lastFearRating: string;
  lastFearScore: number | null;
  lastRunDate: string;
  lastAutoScanDate?: string;
  lastMonthlyScanDate?: string;
  lastSp5001wAlertDate?: string;
  lastSp5001mAlertDate?: string;
  priceAlertDates?: Record<string, string>;
  lastQuotes?: Record<string, AlertQuoteSnapshot>;
  lastMarketPulse?: MarketPulseSnapshot;
}

export function loadAlerts(opts: { throwOnCorrupt?: boolean } = {}): AlertsStore {
  if (!existsSync(ALERTS_FILE)) {
    return { format: "array", list: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(ALERTS_FILE, "utf-8")) as unknown;
  } catch (err) {
    if (opts.throwOnCorrupt) {
      throw new Error(`Could not parse ${ALERTS_FILE}: ${err instanceof Error ? err.message : String(err)}`);
    }
    console.warn(`Warning: ${ALERTS_FILE} is corrupted; skipping price alerts.`);
    return { format: "array", list: [] };
  }

  if (Array.isArray(parsed)) {
    return { format: "array", list: parsed as PriceAlert[] };
  }

  if (parsed && typeof parsed === "object") {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root.priceAlerts)) {
      return {
        format: "object",
        key: "priceAlerts",
        root,
        list: root.priceAlerts as PriceAlert[],
      };
    }
    if (Array.isArray(root.alerts)) {
      return {
        format: "object",
        key: "alerts",
        root,
        list: root.alerts as PriceAlert[],
      };
    }
    root.priceAlerts = [];
    return {
      format: "object",
      key: "priceAlerts",
      root,
      list: root.priceAlerts as PriceAlert[],
    };
  }

  if (opts.throwOnCorrupt) {
    throw new Error(`Unsupported JSON structure in ${ALERTS_FILE}`);
  }
  console.warn(`Warning: unsupported JSON structure in ${ALERTS_FILE}; skipping price alerts.`);
  return { format: "array", list: [] };
}

export function saveAlerts(store: AlertsStore): void {
  const payload = store.format === "array" ? store.list : store.root;
  writeFileAtomic(ALERTS_FILE, JSON.stringify(payload, null, 2) + "\n");
}

export function normalizeAlertResponse(
  list: PriceAlert[],
  lastQuotes?: Record<string, AlertQuoteSnapshot>
): Array<PriceAlert & { lastQuote?: AlertQuoteSnapshot | null }> {
  return list.map((item) => {
    const sym = String(item.symbol ?? "").trim().toUpperCase();
    const quote = lastQuotes?.[sym] ?? null;
    return {
      ...item,
      symbol: String(item.symbol ?? "").trim(),
      label: item.label ?? "",
      direction: item.direction === "above" ? "above" : "below",
      target: Number(item.target),
      convertToEur: Boolean(item.convertToEur),
      ...(quote ? { lastQuote: quote } : {}),
    };
  });
}

export function loadAlertState(): AlertState {
  if (existsSync(STATE_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(STATE_FILE, "utf-8")) as AlertState;
      if (parsed && typeof parsed === "object") {
        return {
          inFearZone: Boolean(parsed.inFearZone),
          lastFearRating: typeof parsed.lastFearRating === "string" ? parsed.lastFearRating : "Neutral",
          lastFearScore: typeof parsed.lastFearScore === "number" ? parsed.lastFearScore : null,
          lastRunDate: typeof parsed.lastRunDate === "string" ? parsed.lastRunDate : "",
          lastAutoScanDate: parsed.lastAutoScanDate,
          lastMonthlyScanDate: parsed.lastMonthlyScanDate,
          lastSp5001wAlertDate: parsed.lastSp5001wAlertDate,
          lastSp5001mAlertDate: parsed.lastSp5001mAlertDate,
          priceAlertDates:
            parsed.priceAlertDates && typeof parsed.priceAlertDates === "object"
              ? parsed.priceAlertDates
              : {},
          lastQuotes:
            parsed.lastQuotes && typeof parsed.lastQuotes === "object"
              ? parsed.lastQuotes
              : {},
          lastMarketPulse: parsed.lastMarketPulse,
        };
      }
    } catch {
      // fall through to default
    }
  }
  return {
    inFearZone: false,
    lastFearRating: "Neutral",
    lastFearScore: null,
    lastRunDate: "",
    priceAlertDates: {},
    lastQuotes: {},
  };
}

export function saveAlertState(state: AlertState): void {
  writeFileAtomic(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}
