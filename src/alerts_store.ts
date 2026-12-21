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

export interface ShareableAlert {
  symbol: string;
  label: string;
  target: number;
  direction: AlertDirection;
  convertToEur?: boolean;
}

export interface WatchlistShareBundle {
  type: "stonks_watchlist";
  version: 1;
  exportedAt: string;
  alerts: ShareableAlert[];
}

export type WatchlistConflictField = "target" | "direction" | "currency" | "label";

export interface WatchlistConflict {
  symbol: string;
  current: ShareableAlert;
  incoming: ShareableAlert;
  changes: WatchlistConflictField[];
}

export interface WatchlistDiffResult {
  added: ShareableAlert[];
  conflicts: WatchlistConflict[];
  identical: ShareableAlert[];
  existingCount: number;
  existingOnlyCount: number;
}

const MAX_SHARED_ALERTS = 500;

export function sanitizeShareableAlert(raw: unknown): ShareableAlert | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const symbol = String(rec.symbol ?? "").trim().toUpperCase();
  if (!symbol || symbol.length > 24) {
    return null;
  }

  const rawTarget =
    typeof rec.target === "number"
      ? rec.target
      : Number(String(rec.target ?? "").replace(/[$€£¥,\s]/g, ""));
  if (!Number.isFinite(rawTarget) || rawTarget <= 0) {
    return null;
  }

  const dirRaw = String(rec.direction ?? "").trim().toLowerCase();
  let direction: AlertDirection;
  if (!dirRaw) {
    direction = "below";
  } else if (dirRaw === "below" || dirRaw === "above") {
    direction = dirRaw;
  } else {
    return null;
  }

  const label = String(rec.label ?? "").trim() || symbol;
  const out: ShareableAlert = {
    symbol,
    label,
    target: rawTarget,
    direction,
  };
  if (Boolean(rec.convertToEur)) {
    out.convertToEur = true;
  }
  return out;
}

export function exportWatchlistBundle(list: PriceAlert[]): WatchlistShareBundle {
  const alerts: ShareableAlert[] = [];
  for (const item of list) {
    const clean = sanitizeShareableAlert(item);
    if (clean) alerts.push(clean);
  }
  return {
    type: "stonks_watchlist",
    version: 1,
    exportedAt: new Date().toISOString(),
    alerts,
  };
}

function tryParseJsonCandidate(cand: string): unknown {
  try {
    return JSON.parse(cand) as unknown;
  } catch {
    try {
      const cleaned = cand.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(cleaned) as unknown;
    } catch {
      return undefined;
    }
  }
}

function parseJsonValueFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Paste a watchlist JSON snippet or choose a .json file first.");
  }

  const candidates: string[] = [];
  const fenceMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const m of fenceMatches) {
    if (m[1]?.trim()) candidates.push(m[1].trim());
  }
  candidates.push(trimmed);

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (
    firstBracket >= 0 &&
    lastBracket > firstBracket &&
    (firstBrace < 0 || firstBracket < firstBrace)
  ) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand);
    if (parsed !== undefined && parsed !== null && typeof parsed === "object") {
      return parsed;
    }
  }

  throw new Error(
    "Could not find valid JSON. Choose a .json watchlist file or paste the full watchlist JSON."
  );
}

function extractRawAlertArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  if (rec.type === "stonks_watchlist" && Array.isArray(rec.alerts)) {
    return rec.alerts;
  }
  if (rec.type === "stonks_backup" && rec.alerts !== undefined) {
    if (Array.isArray(rec.alerts)) return rec.alerts;
    if (rec.alerts && typeof rec.alerts === "object") {
      const inner = rec.alerts as Record<string, unknown>;
      if (Array.isArray(inner.priceAlerts)) return inner.priceAlerts;
      if (Array.isArray(inner.alerts)) return inner.alerts;
    }
  }
  if (Array.isArray(rec.priceAlerts)) {
    return rec.priceAlerts;
  }
  if (Array.isArray(rec.alerts)) {
    return rec.alerts;
  }
  return null;
}

export function parseSharedWatchlistInput(input: {
  rawText?: string;
  bundle?: unknown;
}): { alerts: ShareableAlert[]; skippedInvalid: number } {
  const hasBundle =
    input.bundle !== undefined &&
    input.bundle !== null &&
    typeof input.bundle === "object";
  const parsed = hasBundle
    ? input.bundle
    : parseJsonValueFromText(String(input.rawText ?? ""));

  const rawList = extractRawAlertArray(parsed);
  if (!rawList) {
    throw new Error(
      "Unrecognized watchlist format. Expected a Stonks watchlist JSON file or an array of price alerts."
    );
  }

  const deduped = new Map<string, ShareableAlert>();
  let skippedInvalid = 0;

  for (const item of rawList) {
    const clean = sanitizeShareableAlert(item);
    if (!clean) {
      skippedInvalid++;
      continue;
    }
    if (!deduped.has(clean.symbol) && deduped.size >= MAX_SHARED_ALERTS) {
      skippedInvalid++;
      continue;
    }
    // Last valid entry wins on duplicate symbols
    if (deduped.has(clean.symbol)) {
      deduped.delete(clean.symbol);
    }
    deduped.set(clean.symbol, clean);
  }

  const alerts = [...deduped.values()];
  if (alerts.length === 0) {
    throw new Error(
      "No valid price alerts found in the imported watchlist (each item needs a symbol and a positive target price)."
    );
  }

  return { alerts, skippedInvalid };
}

export function diffWatchlistImport(
  current: PriceAlert[],
  incoming: ShareableAlert[]
): WatchlistDiffResult {
  const currentMap = new Map<string, ShareableAlert>();
  for (const item of current) {
    const clean = sanitizeShareableAlert(item);
    if (clean) currentMap.set(clean.symbol, clean);
  }

  const added: ShareableAlert[] = [];
  const conflicts: WatchlistConflict[] = [];
  const identical: ShareableAlert[] = [];
  const incomingSymbols = new Set<string>();

  for (const inc of incoming) {
    const sym = inc.symbol.toUpperCase();
    incomingSymbols.add(sym);
    const cur = currentMap.get(sym);
    if (!cur) {
      added.push(inc);
      continue;
    }

    const changes: WatchlistConflictField[] = [];
    if (Math.abs(cur.target - inc.target) > 1e-9) changes.push("target");
    if (cur.direction !== inc.direction) changes.push("direction");
    if (Boolean(cur.convertToEur) !== Boolean(inc.convertToEur)) changes.push("currency");
    if ((cur.label || cur.symbol) !== (inc.label || inc.symbol)) changes.push("label");

    if (changes.length > 0) {
      conflicts.push({
        symbol: inc.symbol,
        current: cur,
        incoming: inc,
        changes,
      });
    } else {
      identical.push(inc);
    }
  }

  let existingOnlyCount = 0;
  for (const sym of currentMap.keys()) {
    if (!incomingSymbols.has(sym)) existingOnlyCount++;
  }

  return {
    added,
    conflicts,
    identical,
    existingCount: currentMap.size,
    existingOnlyCount,
  };
}

export function applyWatchlistMerge(
  store: AlertsStore,
  opts: { mode: "merge" | "replace"; items: ShareableAlert[] }
): {
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  totalCount: number;
} {
  let addedCount = 0;
  let updatedCount = 0;
  let removedCount = 0;

  if (opts.mode === "replace") {
    const existingMap = new Map<string, PriceAlert>();
    for (const row of store.list) {
      const sym = String(row.symbol ?? "").trim().toUpperCase();
      if (sym) existingMap.set(sym, row);
    }

    const nextList: PriceAlert[] = [];
    const seen = new Set<string>();
    for (const item of opts.items) {
      const sym = item.symbol.toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      const prev = existingMap.get(sym);
      if (prev) {
        const entry: PriceAlert = {
          ...prev,
          symbol: item.symbol,
          label: item.label || item.symbol,
          target: item.target,
          direction: item.direction,
        };
        if (item.convertToEur) entry.convertToEur = true;
        else delete entry.convertToEur;
        nextList.push(entry);

        const prevClean = sanitizeShareableAlert(prev);
        const changed =
          !prevClean ||
          Math.abs(prevClean.target - item.target) > 1e-9 ||
          prevClean.direction !== item.direction ||
          Boolean(prevClean.convertToEur) !== Boolean(item.convertToEur) ||
          (prevClean.label || prevClean.symbol) !== (item.label || item.symbol);
        if (changed) updatedCount++;
      } else {
        const entry: PriceAlert = {
          symbol: item.symbol,
          label: item.label || item.symbol,
          target: item.target,
          direction: item.direction,
        };
        if (item.convertToEur) entry.convertToEur = true;
        nextList.push(entry);
        addedCount++;
      }
    }

    for (const sym of existingMap.keys()) {
      if (!seen.has(sym)) removedCount++;
    }

    // Mutate store.list in place so object-schema store.root[store.key] stays linked
    store.list.splice(0, store.list.length, ...nextList);
    return {
      addedCount,
      updatedCount,
      removedCount,
      totalCount: store.list.length,
    };
  }

  // Merge mode
  for (const item of opts.items) {
    const sym = item.symbol.toUpperCase();
    const idx = store.list.findIndex(
      (a) => String(a.symbol ?? "").trim().toUpperCase() === sym
    );
    if (idx >= 0) {
      const existing = store.list[idx];
      const entry: PriceAlert = {
        ...existing,
        symbol: item.symbol,
        label: item.label || existing.label || item.symbol,
        target: item.target,
        direction: item.direction,
      };
      if (item.convertToEur) entry.convertToEur = true;
      else delete entry.convertToEur;
      store.list[idx] = entry;
      updatedCount++;
    } else {
      const entry: PriceAlert = {
        symbol: item.symbol,
        label: item.label || item.symbol,
        target: item.target,
        direction: item.direction,
      };
      if (item.convertToEur) entry.convertToEur = true;
      store.list.push(entry);
      addedCount++;
    }
  }

  return {
    addedCount,
    updatedCount,
    removedCount: 0,
    totalCount: store.list.length,
  };
}
