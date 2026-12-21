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

export function getAlertKey(item: {
  symbol?: unknown;
  direction?: unknown;
  target?: unknown;
  convertToEur?: unknown;
}): string {
  const sym = String(item.symbol ?? "").trim().toUpperCase();
  const dir: AlertDirection = item.direction === "above" ? "above" : "below";
  const tgt = Number(item.target);
  const tgtStr = Number.isFinite(tgt) ? String(tgt) : String(item.target ?? "").trim();
  const cur = Boolean(item.convertToEur) ? "EUR" : "NATIVE";
  return `${sym}|${dir}|${tgtStr}|${cur}`;
}

export function getQuoteCacheKey(symbol: string, convertToEur?: boolean): string {
  const sym = String(symbol ?? "").trim().toUpperCase();
  return Boolean(convertToEur) ? `${sym}|EUR` : sym;
}

export function normalizeAlertResponse(
  list: PriceAlert[],
  lastQuotes?: Record<string, AlertQuoteSnapshot>
): Array<PriceAlert & { alertKey: string; lastQuote?: AlertQuoteSnapshot | null }> {
  return list.map((item) => {
    const sym = String(item.symbol ?? "").trim().toUpperCase();
    const convertToEur = Boolean(item.convertToEur);
    const cacheKey = getQuoteCacheKey(sym, convertToEur);
    let quote = lastQuotes?.[cacheKey] ?? null;
    if (!quote && lastQuotes?.[sym]) {
      const legacy = lastQuotes[sym];
      if (Boolean(legacy.convertedToEur) === convertToEur) {
        quote = legacy;
      }
    } else if (quote && Boolean(quote.convertedToEur) !== convertToEur) {
      // Guard against legacy sym-keyed EUR quotes colliding with a native-currency alert
      quote = null;
    }
    return {
      ...item,
      alertKey: getAlertKey(item),
      symbol: String(item.symbol ?? "").trim(),
      label: item.label ?? "",
      direction: item.direction === "above" ? "above" : "below",
      target: Number(item.target),
      convertToEur,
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
  key: string;
  currentKey: string;
  symbol: string;
  current: ShareableAlert;
  incoming: ShareableAlert;
  changes: WatchlistConflictField[];
}

export interface WatchlistMergeItem extends ShareableAlert {
  originalKey?: string;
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
    const key = getAlertKey(clean);
    if (!deduped.has(key) && deduped.size >= MAX_SHARED_ALERTS) {
      skippedInvalid++;
      continue;
    }
    // Last valid entry wins only on exact identical alerts (same symbol, direction, target, currency)
    if (deduped.has(key)) {
      deduped.delete(key);
    }
    deduped.set(key, clean);
  }

  const alerts = [...deduped.values()];
  if (alerts.length === 0) {
    throw new Error(
      "No valid price alerts found in the imported watchlist (each item needs a symbol and a positive target price)."
    );
  }

  return { alerts, skippedInvalid };
}

function getSymbolDirectionBucket(item: { symbol: string; direction: AlertDirection }): string {
  return `${item.symbol.toUpperCase()}|${item.direction}`;
}

export function diffWatchlistImport(
  current: PriceAlert[],
  incoming: ShareableAlert[]
): WatchlistDiffResult {
  const currentEntries: Array<{ key: string; alert: ShareableAlert }> = [];
  const currentByKey = new Map<string, { idx: number; alert: ShareableAlert }>();
  for (const item of current) {
    const clean = sanitizeShareableAlert(item);
    if (!clean) continue;
    const key = getAlertKey(clean);
    if (!currentByKey.has(key)) {
      const idx = currentEntries.length;
      currentEntries.push({ key, alert: clean });
      currentByKey.set(key, { idx, alert: clean });
    }
  }

  const matchedCurrentIdx = new Set<number>();
  const matchedIncomingIdx = new Set<number>();

  const added: ShareableAlert[] = [];
  const conflicts: WatchlistConflict[] = [];
  const identical: ShareableAlert[] = [];

  // Pass 1: exact alertKey matches (same symbol + direction + target + currency)
  for (let i = 0; i < incoming.length; i++) {
    const inc = incoming[i];
    const incKey = getAlertKey(inc);
    const hit = currentByKey.get(incKey);
    if (!hit || matchedCurrentIdx.has(hit.idx)) continue;

    matchedCurrentIdx.add(hit.idx);
    matchedIncomingIdx.add(i);

    const cur = hit.alert;
    if ((cur.label || cur.symbol) !== (inc.label || inc.symbol)) {
      conflicts.push({
        key: incKey,
        currentKey: incKey,
        symbol: inc.symbol,
        current: cur,
        incoming: inc,
        changes: ["label"],
      });
    } else {
      identical.push(inc);
    }
  }

  // Pass 2: 1-to-1 same (symbol, direction) unmatched entries become conflicts;
  // different direction on the same symbol or additional targets become new alerts.
  const unmatchedCurrentByBucket = new Map<string, number[]>();
  for (let cIdx = 0; cIdx < currentEntries.length; cIdx++) {
    if (matchedCurrentIdx.has(cIdx)) continue;
    const bucket = getSymbolDirectionBucket(currentEntries[cIdx].alert);
    const arr = unmatchedCurrentByBucket.get(bucket) ?? [];
    arr.push(cIdx);
    unmatchedCurrentByBucket.set(bucket, arr);
  }

  const unmatchedIncomingByBucket = new Map<string, number[]>();
  for (let i = 0; i < incoming.length; i++) {
    if (matchedIncomingIdx.has(i)) continue;
    const bucket = getSymbolDirectionBucket(incoming[i]);
    const arr = unmatchedIncomingByBucket.get(bucket) ?? [];
    arr.push(i);
    unmatchedIncomingByBucket.set(bucket, arr);
  }

  for (let i = 0; i < incoming.length; i++) {
    if (matchedIncomingIdx.has(i)) continue;
    const inc = incoming[i];
    const bucket = getSymbolDirectionBucket(inc);
    const curIndices = unmatchedCurrentByBucket.get(bucket) ?? [];
    const incIndices = unmatchedIncomingByBucket.get(bucket) ?? [];

    if (curIndices.length === 1 && incIndices.length === 1) {
      const cIdx = curIndices[0];
      const curEntry = currentEntries[cIdx];
      const cur = curEntry.alert;
      matchedCurrentIdx.add(cIdx);
      matchedIncomingIdx.add(i);

      const changes: WatchlistConflictField[] = [];
      if (Math.abs(cur.target - inc.target) > 1e-9) changes.push("target");
      if (cur.direction !== inc.direction) changes.push("direction");
      if (Boolean(cur.convertToEur) !== Boolean(inc.convertToEur)) changes.push("currency");
      if ((cur.label || cur.symbol) !== (inc.label || inc.symbol)) changes.push("label");

      conflicts.push({
        key: getAlertKey(inc),
        currentKey: curEntry.key,
        symbol: inc.symbol,
        current: cur,
        incoming: inc,
        changes,
      });
    } else {
      added.push(inc);
    }
  }

  const existingOnlyCount = currentEntries.length - matchedCurrentIdx.size;

  return {
    added,
    conflicts,
    identical,
    existingCount: currentEntries.length,
    existingOnlyCount,
  };
}

export function applyWatchlistMerge(
  store: AlertsStore,
  opts: { mode: "merge" | "replace"; items: WatchlistMergeItem[] }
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
    const existingRows = store.list.map((row, idx) => ({
      idx,
      row,
      clean: sanitizeShareableAlert(row),
      key: getAlertKey(row),
    }));
    const claimedExisting = new Set<number>();

    const nextList: PriceAlert[] = [];
    const seenKeys = new Set<string>();
    for (const item of opts.items) {
      const itemKey = getAlertKey(item);
      if (seenKeys.has(itemKey)) continue;
      seenKeys.add(itemKey);

      // Match existing row: exact key -> explicit originalKey -> unique unclaimed (symbol, direction)
      let match = existingRows.find(
        (e) => !claimedExisting.has(e.idx) && e.key === itemKey
      );
      if (!match && item.originalKey) {
        match = existingRows.find(
          (e) => !claimedExisting.has(e.idx) && e.key === item.originalKey
        );
      }
      if (!match) {
        const bucket = getSymbolDirectionBucket(item);
        const bucketMatches = existingRows.filter(
          (e) =>
            !claimedExisting.has(e.idx) &&
            e.clean &&
            getSymbolDirectionBucket(e.clean) === bucket
        );
        if (bucketMatches.length === 1) {
          match = bucketMatches[0];
        }
      }

      if (match) {
        claimedExisting.add(match.idx);
        const prev = match.row;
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

        const prevClean = match.clean;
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

    removedCount = Math.max(0, existingRows.length - claimedExisting.size);

    // Mutate store.list in place so object-schema store.root[store.key] stays linked
    store.list.splice(0, store.list.length, ...nextList);
    return {
      addedCount,
      updatedCount,
      removedCount,
      totalCount: store.list.length,
    };
  }

  // Merge mode:
  // 1. Pre-identify exact key matches and explicit originalKey targets so multi-alert
  //    imports on the same symbol don't accidentally clobber already-matching alerts.
  const exactClaimedExisting = new Set<number>();
  const itemDirectTarget = new Map<number, number>();
  for (let i = 0; i < opts.items.length; i++) {
    const item = opts.items[i];
    const itemKey = getAlertKey(item);
    let idx = -1;
    if (item.originalKey) {
      idx = store.list.findIndex(
        (a, rIdx) => !exactClaimedExisting.has(rIdx) && getAlertKey(a) === item.originalKey
      );
    }
    if (idx < 0) {
      idx = store.list.findIndex(
        (a, rIdx) => !exactClaimedExisting.has(rIdx) && getAlertKey(a) === itemKey
      );
    }
    if (idx >= 0) {
      exactClaimedExisting.add(idx);
      itemDirectTarget.set(i, idx);
    }
  }

  // Count remaining unmatched existing and incoming entries per (symbol, direction)
  const unmatchedExistingByBucket = new Map<string, number[]>();
  for (let rIdx = 0; rIdx < store.list.length; rIdx++) {
    if (exactClaimedExisting.has(rIdx)) continue;
    const clean = sanitizeShareableAlert(store.list[rIdx]);
    if (!clean) continue;
    const bucket = getSymbolDirectionBucket(clean);
    const arr = unmatchedExistingByBucket.get(bucket) ?? [];
    arr.push(rIdx);
    unmatchedExistingByBucket.set(bucket, arr);
  }

  const unmatchedIncomingByBucket = new Map<string, number[]>();
  for (let i = 0; i < opts.items.length; i++) {
    if (itemDirectTarget.has(i)) continue;
    const bucket = getSymbolDirectionBucket(opts.items[i]);
    const arr = unmatchedIncomingByBucket.get(bucket) ?? [];
    arr.push(i);
    unmatchedIncomingByBucket.set(bucket, arr);
  }

  const indicesToRemove = new Set<number>();

  for (let i = 0; i < opts.items.length; i++) {
    const item = opts.items[i];
    let targetIdx = itemDirectTarget.get(i) ?? -1;

    if (targetIdx < 0 && !item.originalKey) {
      const bucket = getSymbolDirectionBucket(item);
      const curIndices = unmatchedExistingByBucket.get(bucket) ?? [];
      const incIndices = unmatchedIncomingByBucket.get(bucket) ?? [];
      if (curIndices.length === 1 && incIndices.length === 1) {
        targetIdx = curIndices[0];
      }
    }

    if (targetIdx >= 0 && !indicesToRemove.has(targetIdx)) {
      const existing = store.list[targetIdx];
      const entry: PriceAlert = {
        ...existing,
        symbol: item.symbol,
        label: item.label || existing.label || item.symbol,
        target: item.target,
        direction: item.direction,
      };
      if (item.convertToEur) entry.convertToEur = true;
      else delete entry.convertToEur;
      store.list[targetIdx] = entry;
      updatedCount++;

      // If updating created an exact duplicate of another existing alert, drop the other row
      const newKey = getAlertKey(entry);
      for (let otherIdx = 0; otherIdx < store.list.length; otherIdx++) {
        if (otherIdx !== targetIdx && !indicesToRemove.has(otherIdx) && getAlertKey(store.list[otherIdx]) === newKey) {
          indicesToRemove.add(otherIdx);
        }
      }
    } else {
      const itemKey = getAlertKey(item);
      const dupIdx = store.list.findIndex(
        (a, rIdx) => !indicesToRemove.has(rIdx) && getAlertKey(a) === itemKey
      );
      if (dupIdx >= 0) {
        const existing = store.list[dupIdx];
        const entry: PriceAlert = {
          ...existing,
          symbol: item.symbol,
          label: item.label || existing.label || item.symbol,
          target: item.target,
          direction: item.direction,
        };
        if (item.convertToEur) entry.convertToEur = true;
        else delete entry.convertToEur;
        store.list[dupIdx] = entry;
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
  }

  if (indicesToRemove.size > 0) {
    const sortedRemove = [...indicesToRemove].sort((a, b) => b - a);
    for (const rIdx of sortedRemove) {
      store.list.splice(rIdx, 1);
    }
  }

  return {
    addedCount,
    updatedCount,
    removedCount: 0,
    totalCount: store.list.length,
  };
}
