import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { URL } from "node:url";

import {
  CHECKPOINT_FILE,
  DEFAULT_SETTINGS,
  FUNDAMENTALS_CACHE_FILE,
  HTML_FILE,
  ICON_FILE,
  LATEST_DEEP_DIVE_PROMPT_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  PUBLIC_DIR,
  REPORTS_DIR,
  SCRIPTS,
  SKIPPED_REPORT_FILE,
  STAGE2_FILE,
  VALID_REGIONS,
  getStage2OutputPath,
  loadSettings,
  mergeSettingsPatch,
  regionDisplay,
  resetSettingsSection,
  saveSettings,
} from "./src/config.ts";
import {
  fetchWithTimeout,
  killProcessTree,
  openAppWindow,
  readClipboardUtf8,
  sendWindowsNotification,
  writeClipboardUtf8,
} from "./src/platform.ts";
import {
  loadAlertState,
  loadAlerts,
  normalizeAlertResponse,
  saveAlerts,
  type AlertDirection,
  type PriceAlert,
} from "./src/alerts_store.ts";
import {
  buildComparisonPrompt,
  extractDeepDiveObjectsFromAiText,
  extractHtmlDocumentFromAiText,
  extractJsonObjectFromAiText,
  listComparisons,
  listDeepDiveReports,
  loadLastScanSkippedReport,
  loadReadableDeepDive,
  loadStage2Report,
  renderDeepDiveJsonAsHtml,
  safeFileId,
  sanitizeRawHtmlReport,
  saveComparison,
  saveRawHtmlDeepDive,
  saveSingleDeepDiveJson,
  saveStage2Report,
  type Stage2Report,
  type Stage2Survivor,
} from "./src/reports.ts";
import {
  clearFundamentalsCache,
  getFundamentalsCacheInfo,
} from "./src/screener_core.ts";
import { validateLocalRequest } from "./src/security.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 3333);
const SHOULD_OPEN = process.argv.includes("--open");
const EVENT_PREFIX = "@@STONKS_EVENT@@";

const REPORT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

type TaskAction = keyof typeof SCRIPTS;
type JobPhase = "idle" | "running" | "done" | "cancelled" | "error";

interface MetricTile {
  label: string;
  value: string;
  tone?: "normal" | "good" | "warn" | "bad" | "gold";
}

interface PassedCompany {
  symbol: string;
  region: string;
  name: string;
  price: string;
  roic: string;
  oeYield: string;
  netDebtToOe: string;
}

interface CheckedAlertItem {
  symbol?: string;
  name: string;
  price: number;
  currency?: string;
  direction: AlertDirection;
  target: number;
  hit: boolean;
  gapPct: number;
}

interface CheckpointSummary {
  region: string;
  regionLabel: string;
  includeDividends: boolean;
  nextIndex: number;
  total: number;
  passedCount: number;
  updatedAt: string;
}

interface SkippedTickerItem {
  symbol: string;
  name?: string;
  region: string;
  reason: string;
}

interface ProgressState {
  phase: JobPhase;
  action: TaskAction | null;
  headline: string;
  detail: string;
  percent: number | null;
  startedAt: number | null;
  durationMs: number | null;
  exitCode: number | null;
  metrics: MetricTile[];
  passedCount: number;
  passedCompanies: PassedCompany[];
  skippedTickers: SkippedTickerItem[];
  checkedAlerts: CheckedAlertItem[];
  hasResult: boolean;
  resultButtonLabel: string;
  resultMeta: string;
  checkpoint: CheckpointSummary | null;
}

interface ActiveJob {
  id: number;
  action: TaskAction;
  meta: {
    region?: string;
    mode?: string;
    includeDividends?: boolean;
    noCache?: boolean;
    resume?: boolean;
    ticker?: string;
    tickers?: string[];
    saveFile?: boolean;
    totalAlerts?: number;
  };
  child: ChildProcess;
  startedAt: number;
  cancelled: boolean;
  stdoutLines: string[];
  stderrLines: string[];
  scanTotal: number;
  scanCurrent: number;
  scanPassed: number;
  scanErrors: number;
  livePassedCompanies: PassedCompany[];
  skippedTickers: SkippedTickerItem[];
  checkedAlerts: CheckedAlertItem[];
  sp500Summary: string;
  fgSummary: string;
  lastErrorLine: string;
}

const sseClients = new Set<ServerResponse>();
let activeJob: ActiveJob | null = null;
let lastResultText = "";
let nextJobId = 1;
let isShuttingDown = false;
let idleCloseTimer: NodeJS.Timeout | null = null;

function cancelIdleClose(): void {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
}

function scheduleIdleCloseIfNeeded(): void {
  if (!SHOULD_OPEN || isShuttingDown) return;
  if (sseClients.size > 0 || activeJob !== null) return;
  cancelIdleClose();
  idleCloseTimer = setTimeout(() => {
    if (sseClients.size === 0 && activeJob === null) {
      shutdownServer();
    }
  }, 8_000);
}

function readCheckpointSummary(): CheckpointSummary | null {
  if (!existsSync(CHECKPOINT_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(CHECKPOINT_FILE, "utf-8")) as {
      version?: number;
      region?: string;
      includeDividends?: boolean;
      universe?: unknown[];
      nextIndex?: number;
      passed?: unknown[];
      updatedAt?: string;
    };
    if (
      raw &&
      raw.version === 1 &&
      Array.isArray(raw.universe) &&
      raw.universe.length > 0 &&
      typeof raw.nextIndex === "number" &&
      raw.nextIndex > 0 &&
      raw.nextIndex < raw.universe.length
    ) {
      const region = String(raw.region || "all").toLowerCase();
      return {
        region,
        regionLabel: regionDisplay(region),
        includeDividends: Boolean(raw.includeDividends),
        nextIndex: raw.nextIndex,
        total: raw.universe.length,
        passedCount: Array.isArray(raw.passed) ? raw.passed.length : 0,
        updatedAt: String(raw.updatedAt || ""),
      };
    }
  } catch {
    // ignore corrupt checkpoint
  }
  return null;
}

function readAutoScanStatus(): {
  lastAutoScanDate: string | null;
  lastAlertRunDate: string | null;
} {
  const st = loadAlertState();
  return {
    lastAutoScanDate: st.lastAutoScanDate || st.lastMonthlyScanDate || null,
    lastAlertRunDate: st.lastRunDate || null,
  };
}

function createIdleState(): ProgressState {
  return {
    phase: "idle",
    action: null,
    headline: "Ready for your next move",
    detail:
      "Run a market scan, build a deep-dive prompt, or check live alerts above.",
    percent: 0,
    startedAt: null,
    durationMs: null,
    exitCode: null,
    metrics: [],
    passedCount: 0,
    passedCompanies: [],
    skippedTickers: [],
    checkedAlerts: [],
    hasResult: false,
    resultButtonLabel: "Copy prompt & results",
    resultMeta: "",
    checkpoint: readCheckpointSummary(),
  };
}

let progressState: ProgressState = createIdleState();

function sendSse(res: ServerResponse, event: string, data: unknown): void {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    sseClients.delete(res);
  }
}

function broadcast(event: string, data: unknown): void {
  for (const client of sseClients) {
    sendSse(client, event, data);
  }
}

function updateProgress(patch: Partial<ProgressState>): void {
  progressState = { ...progressState, ...patch };
  broadcast("progress", progressState);
}

function parsePassedLine(line: string): PassedCompany | null {
  const m = line.match(
    /^- \*\*([^*]+)\*\*\s+\[([A-Z]+)[^\]]*\]\s+\((.+?)\)\s+\|\s+Price:\s+([^|]+?)\s+\|.*ROIC:\s+([^|]+?)\s+\|\s+OE Yield:\s+([^|]+?)\s+\|\s+NetDebt\/OE:\s+([^|]+)/
  );
  if (m) {
    return {
      symbol: m[1].trim(),
      region: m[2].trim(),
      name: m[3].trim(),
      price: m[4].trim(),
      roic: m[5].trim(),
      oeYield: m[6].trim(),
      netDebtToOe: m[7].trim(),
    };
  }
  const simple = line.match(/^- \*\*([^*]+)\*\*/);
  if (simple) {
    return {
      symbol: simple[1].trim(),
      region: "",
      name: "",
      price: "",
      roic: "",
      oeYield: "",
      netDebtToOe: "",
    };
  }
  return null;
}

function extractPassedCompanies(promptText: string): PassedCompany[] {
  const results: PassedCompany[] = [];
  for (const line of promptText.split(/\r?\n/)) {
    const parsed = parsePassedLine(line.trim());
    if (parsed) results.push(parsed);
  }
  return results;
}

function attachLineStream(
  readable: NodeJS.ReadableStream | null,
  onLine: (line: string) => void
): () => void {
  let carry = "";
  if (!readable) return () => {};

  readable.setEncoding("utf-8");
  readable.on("data", (chunk: string) => {
    carry += chunk;
    const parts = carry.split(/\r?\n/);
    carry = parts.pop() ?? "";
    for (const line of parts) onLine(line);
  });

  return () => {
    if (carry.length > 0) {
      onLine(carry);
      carry = "";
    }
  };
}

function handleStructuredEvent(job: ActiveJob, ev: Record<string, any>): void {
  const type = String(ev.type || "");
  if (job.action === "screen") {
    if (type === "loaded") {
      job.scanTotal = Number(ev.total || 0);
      updateProgress({
        headline: `Scanning ${regionDisplay(job.meta.region)} companies...`,
        detail: job.meta.includeDividends
          ? `Checking ${job.scanTotal} companies (including dividend payers) for high ROIC, Owner Earnings yield, and low debt.`
          : `Checking ${job.scanTotal} companies for high ROIC, Owner Earnings yield, low debt, and zero dividends.`,
        percent: 4,
        passedCount: 0,
        passedCompanies: [],
        skippedTickers: [],
        metrics: [
          { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
          { label: "Scanned", value: `0 / ${job.scanTotal}` },
          { label: "Passed", value: "0", tone: "good" },
          { label: "Skipped (no data)", value: "0" },
        ],
      });
      return;
    }

    if (type === "passed" && ev.company) {
      const c = ev.company as PassedCompany;
      if (c.symbol && !job.livePassedCompanies.some((x) => x.symbol === c.symbol)) {
        job.livePassedCompanies.push(c);
        job.scanPassed = Math.max(job.scanPassed, job.livePassedCompanies.length);
        updateProgress({
          detail: `Match found: ${c.symbol}${c.name ? ` (${c.name})` : ""} — continuing scan...`,
          passedCount: job.scanPassed,
          passedCompanies: job.livePassedCompanies.slice(),
          skippedTickers: job.skippedTickers.slice(),
          metrics: [
            { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
            {
              label: "Scanned",
              value:
                job.scanTotal > 0
                  ? `${job.scanCurrent} / ${job.scanTotal}`
                  : String(job.scanCurrent),
            },
            { label: "Passed", value: String(job.scanPassed), tone: "good" },
            { label: "Skipped (no data)", value: String(job.scanErrors) },
          ],
        });
      }
      return;
    }

    if (type === "skipped" && ev.item) {
      const sk = ev.item as SkippedTickerItem;
      if (sk.symbol && !job.skippedTickers.some((x) => x.symbol === sk.symbol)) {
        job.skippedTickers.push(sk);
        job.scanErrors = Math.max(job.scanErrors, job.skippedTickers.length);
      }
      return;
    }

    if (type === "progress") {
      job.scanCurrent = Number(ev.current || 0);
      job.scanTotal = Number(ev.total || job.scanTotal);
      job.scanPassed = Number(ev.passed || 0);
      job.scanErrors = Number(ev.errors || 0);
      const pct = Math.min(
        96,
        Math.max(5, Math.round((job.scanCurrent / Math.max(1, job.scanTotal)) * 94))
      );
      updateProgress({
        headline: `Scanning ${regionDisplay(job.meta.region)} companies...`,
        detail: `Evaluated ${job.scanCurrent} of ${job.scanTotal} companies — ${job.scanPassed} ${job.scanPassed === 1 ? "company has" : "companies have"} passed so far.`,
        percent: pct,
        passedCount: job.scanPassed,
        passedCompanies: job.livePassedCompanies.slice(),
        skippedTickers: job.skippedTickers.slice(),
        metrics: [
          { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
          { label: "Scanned", value: `${job.scanCurrent} / ${job.scanTotal}` },
          {
            label: "Passed",
            value: String(job.scanPassed),
            tone: job.scanPassed > 0 ? "good" : "normal",
          },
          { label: "Skipped (no data)", value: String(job.scanErrors) },
        ],
      });
      return;
    }

    if (type === "cooldown") {
      updateProgress({
        headline: `Cooling down ${ev.waitSec ?? ""}s — progress saved`,
        detail: `Paused briefly (${ev.reason || "rate limit"}). Saved ${ev.current ?? job.scanCurrent}/${ev.total ?? job.scanTotal} (${ev.passed ?? job.scanPassed} passed) and resuming automatically...`,
      });
      return;
    }

    if (type === "resumed") {
      updateProgress({
        headline: `Scanning ${regionDisplay(job.meta.region)} companies...`,
        detail: String(ev.message || "Resumed scanning."),
      });
      return;
    }

    if (type === "paused") {
      job.lastErrorLine = String(ev.message || "Scan paused.");
      return;
    }

    if (type === "breakdown") {
      job.scanPassed = Number(ev.passed || 0);
      updateProgress({
        headline:
          job.scanPassed > 0 ? "Preparing your AI filter prompt..." : "Finishing scan...",
        detail:
          job.scanPassed > 0
            ? `${job.scanPassed} ${job.scanPassed === 1 ? "company" : "companies"} passed the quantitative filter. Packaging results...`
            : "0 companies passed the quantitative filter — skipping output.",
        percent: 98,
        passedCount: job.scanPassed,
        skippedTickers: job.skippedTickers.slice(),
        metrics: [
          { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
          {
            label: "Scanned",
            value: job.scanTotal > 0 ? `${job.scanTotal} / ${job.scanTotal}` : "Done",
          },
          {
            label: "Passed",
            value: String(job.scanPassed),
            tone: job.scanPassed > 0 ? "good" : "normal",
          },
          { label: "Skipped (no data)", value: String(job.scanErrors) },
        ],
      });
      return;
    }
  }

  if (job.action === "alerts") {
    if (type === "sp500" && ev.sp500) {
      const s = ev.sp500;
      const sign = Number(s.change1dPct) >= 0 ? "+" : "";
      job.sp500Summary = `${Number(s.latest).toFixed(2)} (${sign}${Number(s.change1dPct).toFixed(2)}%)`;
      updateProgress({
        headline: "Reading market sentiment...",
        detail: "Checked S&P 500 pullbacks. Fetching CNN Fear & Greed Index...",
        percent: 30,
        metrics: [
          { label: "S&P 500", value: job.sp500Summary },
          { label: "Fear & Greed", value: "Loading..." },
          { label: "Watchlist", value: `0 / ${job.meta.totalAlerts ?? 0}` },
        ],
      });
      return;
    }

    if (type === "fear_greed" && ev.fearAndGreed) {
      const fg = ev.fearAndGreed;
      job.fgSummary = `${Number(fg.score).toFixed(1)} · ${String(fg.rating)}`;
      updateProgress({
        headline: "Checking your price watchlist...",
        detail: `Sentiment is ${job.fgSummary}. Pulling live quotes for every target...`,
        percent: 48,
        metrics: [
          { label: "S&P 500", value: job.sp500Summary || "—" },
          {
            label: "Fear & Greed",
            value: job.fgSummary,
            tone: /fear/i.test(job.fgSummary) ? "gold" : "normal",
          },
          { label: "Watchlist", value: `0 / ${job.meta.totalAlerts ?? 0}` },
        ],
      });
      return;
    }

    if (type === "auto_scan_start") {
      updateProgress({
        headline: `Running scheduled ${ev.regionLabel || "market"} scan...`,
        detail: `Automatic scan triggered (every ${ev.intervalDays ?? "?"} days).`,
        percent: null,
      });
      return;
    }

    if (type === "price_check" && ev.item) {
      const item = ev.item as CheckedAlertItem;
      job.checkedAlerts.push(item);
      const total = Math.max(job.meta.totalAlerts ?? 1, job.checkedAlerts.length);
      const pct = Math.min(95, 48 + Math.round((job.checkedAlerts.length / total) * 47));
      updateProgress({
        headline: `Checking ${item.name}...`,
        detail: `${item.name} is trading at ${Number(item.price).toFixed(2)}${item.currency ? ` ${item.currency}` : ""} (target ${item.direction} ${item.target}).`,
        percent: pct,
        checkedAlerts: job.checkedAlerts.slice(),
        metrics: [
          { label: "S&P 500", value: job.sp500Summary || "—" },
          {
            label: "Fear & Greed",
            value: job.fgSummary || "—",
            tone: /fear/i.test(job.fgSummary) ? "gold" : "normal",
          },
          {
            label: "Checked",
            value: `${job.checkedAlerts.length} / ${total}`,
            tone: "good",
          },
        ],
      });
    }
  }
}

function handleJobLine(
  job: ActiveJob,
  stream: "stdout" | "stderr",
  line: string
): void {
  const trimmed = line.trim();
  if (!trimmed) return;

  if (stream === "stderr" && trimmed.startsWith(EVENT_PREFIX)) {
    try {
      const ev = JSON.parse(trimmed.slice(EVENT_PREFIX.length)) as Record<string, any>;
      handleStructuredEvent(job, ev);
    } catch {
      // ignore malformed event line
    }
    return;
  }

  if (stream === "stdout") {
    job.stdoutLines.push(trimmed);
  } else {
    job.stderrLines.push(trimmed);
    if (/error|failed|could not find|usage:/i.test(trimmed)) {
      job.lastErrorLine = trimmed;
    }
  }
}

function captureResultAfterSuccess(job: ActiveJob): {
  text: string;
  buttonLabel: string;
  meta: string;
  passedCompanies: PassedCompany[];
  passedCount: number;
  checkedAlerts: CheckedAlertItem[];
  headline: string;
  detail: string;
  metrics: MetricTile[];
} {
  if (job.action === "screen") {
    if (job.scanPassed === 0 && job.livePassedCompanies.length === 0) {
      return {
        text: "",
        buttonLabel: "Copy prompt & survivors",
        meta: `0 passed · ${regionDisplay(job.meta.region)}`,
        passedCompanies: [],
        passedCount: 0,
        checkedAlerts: [],
        headline: "Scan complete — 0 companies passed",
        detail:
          "No companies met every threshold, so nothing was copied to your clipboard or saved to a file.",
        metrics: [
          { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
          {
            label: "Scanned",
            value: job.scanTotal > 0 ? String(job.scanTotal) : "All",
          },
          { label: "Passed", value: "0", tone: "warn" },
          { label: "Skipped (no data)", value: String(job.scanErrors) },
        ],
      };
    }

    let text = "";
    if (existsSync(LATEST_STAGE2_PROMPT_FILE)) {
      text = readFileSync(LATEST_STAGE2_PROMPT_FILE, "utf-8");
    } else if (job.meta.mode === "file") {
      const today = new Date().toISOString().slice(0, 10);
      const desktopPath = getStage2OutputPath(today);
      if (existsSync(desktopPath)) {
        text = readFileSync(desktopPath, "utf-8");
      }
    }

    const passedCompanies = extractPassedCompanies(text);
    const passedCount = passedCompanies.length || job.scanPassed;
    const modeNote =
      job.meta.mode === "file"
        ? "Saved to your Desktop. Click Copy prompt & survivors anytime to paste into Gemini."
        : "Copied to your clipboard — paste directly into Gemini, or click Copy prompt & survivors again anytime.";

    return {
      text,
      buttonLabel: "Copy prompt & survivors",
      meta: `${passedCount} passed · ${regionDisplay(job.meta.region)}`,
      passedCompanies,
      passedCount,
      checkedAlerts: [],
      headline: `Scan complete — ${passedCount} ${passedCount === 1 ? "company" : "companies"} passed`,
      detail: modeNote,
      metrics: [
        { label: "Market", value: (job.meta.region ?? "all").toUpperCase() },
        {
          label: "Scanned",
          value: job.scanTotal > 0 ? String(job.scanTotal) : "All",
        },
        {
          label: "Passed",
          value: String(passedCount),
          tone: passedCount > 0 ? "good" : "warn",
        },
        { label: "Skipped (no data)", value: String(job.scanErrors) },
      ],
    };
  }

  if (job.action === "deep_dive") {
    const tickers =
      Array.isArray(job.meta.tickers) && job.meta.tickers.length > 0
        ? job.meta.tickers
        : job.meta.ticker
        ? [job.meta.ticker]
        : [];
    const isBatch = tickers.length > 1;
    const tickerLabel = isBatch
      ? `${tickers.length} stocks (${tickers.join(", ")})`
      : tickers[0] ?? "";
    const tickerShort = isBatch
      ? tickers.length <= 3
        ? tickers.join(", ")
        : `${tickers.slice(0, 3).join(", ")} +${tickers.length - 3}`
      : tickers[0] ?? "";

    const text = existsSync(LATEST_DEEP_DIVE_PROMPT_FILE)
      ? readFileSync(LATEST_DEEP_DIVE_PROMPT_FILE, "utf-8")
      : "";

    return {
      text,
      buttonLabel: isBatch
        ? `Copy ${tickers.length}-stock research prompt`
        : "Copy research prompt",
      meta: `${tickerLabel} · Ready to paste into Gemini`,
      passedCompanies: [],
      passedCount: 0,
      checkedAlerts: [],
      headline: isBatch
        ? `Batch research prompt ready for ${tickers.length} stocks`
        : `Research prompt ready for ${tickerLabel}`,
      detail: isBatch
        ? `Copied to your clipboard for ${tickers.join(", ")}. Paste into Gemini, then paste its JSON response back below to save all ${tickers.length} reports at once.`
        : `Copied to your clipboard. Open Gemini and press Ctrl+V to run the full company analysis.`,
      metrics: [
        { label: isBatch ? "Tickers" : "Ticker", value: tickerShort || "—", tone: "gold" },
        {
          label: "Mode",
          value: isBatch ? `Batch (${tickers.length} stocks)` : "Full deep-dive",
        },
        { label: "Clipboard", value: "Ready", tone: "good" },
      ],
    };
  }

  const summaryLines = job.stdoutLines.slice();
  const text = summaryLines.join("\n");
  const hitCount = job.checkedAlerts.filter((a) => a.hit).length;
  const noTriggers = summaryLines.some((l) => /no triggers today/i.test(l));

  return {
    text,
    buttonLabel: "Copy alert summary",
    meta: `${job.checkedAlerts.length} watchlist targets checked`,
    passedCompanies: [],
    passedCount: 0,
    checkedAlerts: job.checkedAlerts.slice(),
    headline:
      hitCount > 0
        ? `${hitCount} price ${hitCount === 1 ? "target" : "targets"} triggered`
        : noTriggers
        ? "All clear — no alerts triggered"
        : "Alert check complete",
    detail:
      hitCount > 0
        ? "Notifications have been sent to Discord. Review triggered stocks below before acting."
        : "Market pullbacks, sentiment, and all watchlist price targets are up to date.",
    metrics: [
      { label: "S&P 500", value: job.sp500Summary || "—" },
      {
        label: "Fear & Greed",
        value: job.fgSummary || "—",
        tone: /fear/i.test(job.fgSummary) ? "gold" : "normal",
      },
      {
        label: "Targets checked",
        value: String(job.checkedAlerts.length),
        tone: "good",
      },
      {
        label: "Triggered",
        value: String(hitCount),
        tone: hitCount > 0 ? "gold" : "normal",
      },
    ],
  };
}

function startScriptJob(
  action: TaskAction,
  scriptArgs: string[],
  meta: ActiveJob["meta"]
): ActiveJob {
  const scriptPath = SCRIPTS[action];
  if (!existsSync(scriptPath)) {
    throw new Error(`Script not found: ${scriptPath}`);
  }

  const startedAt = Date.now();
  const child = spawn(process.execPath, [scriptPath, ...scriptArgs], {
    cwd: process.cwd(),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: process.env,
  });

  const job: ActiveJob = {
    id: nextJobId++,
    action,
    meta,
    child,
    startedAt,
    cancelled: false,
    stdoutLines: [],
    stderrLines: [],
    scanTotal: 0,
    scanCurrent: 0,
    scanPassed: 0,
    scanErrors: 0,
    livePassedCompanies: [],
    skippedTickers: [],
    checkedAlerts: [],
    sp500Summary: "",
    fgSummary: "",
    lastErrorLine: "",
  };
  activeJob = job;

  if (action === "screen") {
    const marketTag =
      (meta.region ?? "all").toLowerCase() === "all"
        ? "WORLD ETF"
        : (meta.region ?? "all").toUpperCase();
    updateProgress({
      phase: "running",
      action,
      headline: meta.resume
        ? `Resuming ${regionDisplay(meta.region)} scan...`
        : `Loading ${regionDisplay(meta.region)} companies...`,
      detail: meta.resume
        ? "Restoring saved progress and picking up right where the scan left off..."
        : "Pulling live ETF holdings and preparing quality, cash flow, and debt filters...",
      percent: null,
      startedAt,
      durationMs: null,
      exitCode: null,
      passedCount: 0,
      passedCompanies: [],
      skippedTickers: [],
      checkedAlerts: [],
      metrics: [
        { label: "Market", value: marketTag },
        { label: "Scanned", value: "0" },
        { label: "Passed", value: "0" },
        { label: "Skipped (no data)", value: "0" },
      ],
    });
  } else if (action === "deep_dive") {
    const tickers =
      Array.isArray(meta.tickers) && meta.tickers.length > 0
        ? meta.tickers
        : meta.ticker
        ? [meta.ticker]
        : [];
    const isBatch = tickers.length > 1;
    const tickerDisplay = isBatch
      ? `${tickers.length} stocks (${tickers.slice(0, 3).join(", ")}${tickers.length > 3 ? ` +${tickers.length - 3}` : ""})`
      : tickers[0] ?? "—";
    updateProgress({
      phase: "running",
      action,
      headline: isBatch
        ? `Building batch research prompt for ${tickers.length} stocks...`
        : `Building research prompt for ${tickers[0] ?? ""}...`,
      detail:
        "Assembling the full institutional analysis prompt and copying it to your clipboard...",
      percent: null,
      startedAt,
      durationMs: null,
      exitCode: null,
      passedCount: 0,
      passedCompanies: [],
      skippedTickers: [],
      checkedAlerts: [],
      metrics: [
        { label: isBatch ? "Tickers" : "Ticker", value: tickerDisplay, tone: "gold" },
        {
          label: "Mode",
          value: isBatch ? `Batch (${tickers.length} stocks)` : "Full deep-dive",
        },
        { label: "Clipboard", value: "Preparing..." },
      ],
    });
  } else {
    updateProgress({
      phase: "running",
      action,
      headline: "Checking S&P 500 & market pulse...",
      detail:
        "Fetching S&P 500 pullbacks, CNN Fear & Greed, and live prices for your watchlist...",
      percent: 10,
      startedAt,
      durationMs: null,
      exitCode: null,
      passedCount: 0,
      passedCompanies: [],
      skippedTickers: [],
      checkedAlerts: [],
      metrics: [
        { label: "S&P 500", value: "Loading..." },
        { label: "Fear & Greed", value: "Pending" },
        { label: "Watchlist", value: `0 / ${meta.totalAlerts ?? 0}` },
      ],
    });
  }

  const flushStdout = attachLineStream(child.stdout, (line) =>
    handleJobLine(job, "stdout", line)
  );
  const flushStderr = attachLineStream(child.stderr, (line) =>
    handleJobLine(job, "stderr", line)
  );

  child.on("error", (err) => {
    job.lastErrorLine = err.message;
  });

  child.on("close", (code) => {
    flushStdout();
    flushStderr();

    const durationMs = Date.now() - job.startedAt;
    if (activeJob?.id === job.id) {
      activeJob = null;
    }
    scheduleIdleCloseIfNeeded();

    if (job.cancelled) {
      const cp = readCheckpointSummary();
      updateProgress({
        phase: "cancelled",
        headline: cp ? "Scan paused — progress saved" : "Operation stopped",
        detail: cp
          ? `Saved at ${cp.nextIndex}/${cp.total} (${cp.passedCount} passed). Click Resume Scan anytime to pick up where you left off.`
          : `Cancelled after ${(durationMs / 1000).toFixed(1)}s. Ready whenever you want to run again.`,
        percent: progressState.percent ?? 0,
        durationMs,
        exitCode: code,
        checkpoint: cp,
      });
      return;
    }

    if (code === 2 && job.action === "screen") {
      const cp = readCheckpointSummary();
      updateProgress({
        phase: "cancelled",
        headline: "Scan paused — progress saved",
        detail:
          job.lastErrorLine ||
          (cp
            ? `Saved at ${cp.nextIndex}/${cp.total} (${cp.passedCount} passed) after repeated timeouts. Resume anytime.`
            : "Paused after repeated timeouts. Resume anytime."),
        percent: progressState.percent ?? 0,
        durationMs,
        exitCode: code,
        checkpoint: cp,
      });
      return;
    }

    if (code === 0) {
      const captured = captureResultAfterSuccess(job);
      lastResultText = captured.text.trim().length > 0 ? captured.text : "";
      updateProgress({
        phase: "done",
        headline: captured.headline,
        detail: captured.detail,
        percent: 100,
        durationMs,
        exitCode: 0,
        metrics: captured.metrics,
        passedCount: captured.passedCount,
        passedCompanies: captured.passedCompanies,
        skippedTickers: job.skippedTickers.slice(),
        checkedAlerts: captured.checkedAlerts,
        hasResult: lastResultText.trim().length > 0,
        resultButtonLabel: captured.buttonLabel,
        resultMeta: captured.meta,
        checkpoint: readCheckpointSummary(),
      });

      if (job.action === "screen") {
        const cfg = loadSettings();
        if (cfg.notifications.windowsNotifyOnScanComplete) {
          const msg =
            captured.passedCount > 0
              ? `${captured.passedCount} ${captured.passedCount === 1 ? "company" : "companies"} passed the ${regionDisplay(job.meta.region)} scan.`
              : `0 companies passed the ${regionDisplay(job.meta.region)} scan.`;
          sendWindowsNotification("Stonks Scan Complete", msg, {
            iconFile: ICON_FILE,
          });
        }
      }
      return;
    }

    updateProgress({
      phase: "error",
      headline: "Something went wrong",
      detail:
        job.lastErrorLine ||
        `Exited with code ${code ?? "unknown"} after ${(durationMs / 1000).toFixed(1)}s.`,
      percent: 100,
      durationMs,
      exitCode: code,
      checkpoint: readCheckpointSummary(),
    });
  });

  return job;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    let bytes = 0;
    const limit = 1024 * 2048;

    req.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limit) {
        rejectBody(new Error("Request payload too large"));
        req.destroy();
        return;
      }
      raw += chunk.toString("utf-8");
    });

    req.on("end", () => {
      if (!raw.trim()) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          rejectBody(new Error("Expected JSON object"));
          return;
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        rejectBody(new Error("Invalid JSON body"));
      }
    });

    req.on("error", rejectBody);
  });
}

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#133d2e"/><path d="M6 22l6.5-7 5 4L26 9" fill="none" stroke="#e2aa3b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const PUBLIC_EXEMPT_PATHS = new Set([
  "/",
  "/index.html",
  "/app.css",
  "/app.js",
  "/favicon.ico",
  "/api/health",
]);

const server = createServer(async (req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  try {
    // Enforce localhost Host & anti-CSRF checks on API/non-exempt requests
    if (!PUBLIC_EXEMPT_PATHS.has(pathname) || method !== "GET") {
      const check = validateLocalRequest(req, PORT, pathname);
      if (!check.ok) {
        sendJson(res, check.status, { error: check.error });
        return;
      }
    }

    // Static assets
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      const html = readFileSync(HTML_FILE, "utf-8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
      return;
    }

    if (method === "GET" && pathname === "/app.css") {
      const css = readFileSync(resolve(PUBLIC_DIR, "app.css"), "utf-8");
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(css);
      return;
    }

    if (method === "GET" && pathname === "/app.js") {
      const js = readFileSync(resolve(PUBLIC_DIR, "app.js"), "utf-8");
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(js);
      return;
    }

    if (method === "GET" && pathname === "/favicon.ico") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
      });
      res.end(FAVICON_SVG);
      return;
    }

    if (method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, { ok: true, app: "stonks-gui", port: PORT });
      return;
    }

    if (method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.flushHeaders?.();
      cancelIdleClose();
      sseClients.add(res);

      progressState = { ...progressState, checkpoint: readCheckpointSummary() };
      sendSse(res, "progress", progressState);

      req.on("close", () => {
        sseClients.delete(res);
        scheduleIdleCloseIfNeeded();
      });
      return;
    }

    if (method === "DELETE" && pathname === "/api/checkpoint") {
      try {
        if (existsSync(CHECKPOINT_FILE)) unlinkSync(CHECKPOINT_FILE);
      } catch {
        // ignore
      }
      updateProgress({ checkpoint: null });
      sendJson(res, 200, { ok: true });
      return;
    }

    // Settings & Cache
    if (method === "GET" && pathname === "/api/settings") {
      sendJson(res, 200, {
        settings: loadSettings(),
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const updated = mergeSettingsPatch(loadSettings(), body);
      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/settings/reset") {
      const body = await readJsonBody(req);
      const updated = resetSettingsSection(loadSettings(), String(body.section ?? "all"));
      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/cache/clear") {
      clearFundamentalsCache(FUNDAMENTALS_CACHE_FILE);
      sendJson(res, 200, {
        ok: true,
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/test-webhook") {
      const body = await readJsonBody(req);
      const webhookUrl = String(
        body.url ?? loadSettings().notifications.discordWebhookUrl ?? ""
      ).trim();
      if (!webhookUrl) {
        sendJson(res, 400, { error: "Enter a Discord webhook URL first." });
        return;
      }
      if (
        !/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(
          webhookUrl
        )
      ) {
        sendJson(res, 400, {
          error:
            "That does not look like a Discord webhook URL (https://discord.com/api/webhooks/...).",
        });
        return;
      }
      const resp = await fetchWithTimeout(
        webhookUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content:
              "✅ **Stonks** Discord webhook connected — daily market and price alerts are ready.",
          }),
        },
        10_000
      );
      if (!resp.ok) {
        sendJson(res, 502, {
          error: `Discord returned status ${resp.status}. Double-check the webhook URL.`,
        });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/api/copy-result") {
      if (!lastResultText.trim()) {
        sendJson(res, 404, { error: "Run an operation first to copy its result." });
        return;
      }
      writeClipboardUtf8(lastResultText);
      sendJson(res, 200, {
        ok: true,
        label: progressState.resultButtonLabel,
        meta: progressState.resultMeta,
        text: lastResultText,
        chars: lastResultText.length,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/clipboard") {
      sendJson(res, 200, { text: readClipboardUtf8() });
      return;
    }

    // Stage 2 AI Shortlist
    if (method === "GET" && pathname === "/api/stage2") {
      sendJson(res, 200, { report: loadStage2Report() });
      return;
    }

    if (method === "POST" && pathname === "/api/stage2") {
      const body = await readJsonBody(req);
      const parsed = extractJsonObjectFromAiText(String(body.rawText ?? ""));
      if (!Array.isArray(parsed.survivors)) {
        sendJson(res, 400, {
          error: 'Expected a Stage 2 JSON object with a "survivors" array.',
        });
        return;
      }
      const survivors: Stage2Survivor[] = parsed.survivors
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object")
        )
        .map((item) => {
          const vRaw = String(item.verdict ?? "WATCH").trim().toUpperCase();
          return {
            symbol: String(item.symbol ?? "").trim().toUpperCase(),
            name: String(item.name ?? "").trim(),
            field: String(item.field ?? "").trim(),
            verdict:
              vRaw === "PASS"
                ? ("PASS" as const)
                : vRaw === "FAIL"
                ? ("FAIL" as any)
                : ("WATCH" as const),
            reason: String(item.reason ?? "").trim(),
          };
        })
        .filter(
          (s) => Boolean(s.symbol) && (s.verdict === "PASS" || s.verdict === "WATCH")
        );

      survivors.sort((a, b) =>
        a.verdict === b.verdict ? 0 : a.verdict === "PASS" ? -1 : 1
      );

      const report: Stage2Report = {
        type: "stonks_stage2",
        date: String(parsed.date || new Date().toISOString().slice(0, 10)),
        savedAt: new Date().toISOString(),
        survivors,
      };
      saveStage2Report(report);
      sendJson(res, 200, { ok: true, report });
      return;
    }

    if (method === "DELETE" && pathname === "/api/stage2") {
      try {
        if (existsSync(STAGE2_FILE)) unlinkSync(STAGE2_FILE);
      } catch {
        // ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Persistent Skipped Tickers
    if (method === "GET" && pathname === "/api/scan-skipped") {
      sendJson(res, 200, { report: loadLastScanSkippedReport() });
      return;
    }

    if (method === "DELETE" && pathname === "/api/scan-skipped") {
      try {
        if (existsSync(SKIPPED_REPORT_FILE)) unlinkSync(SKIPPED_REPORT_FILE);
      } catch {
        // ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Deep-Dive Reports Library
    if (method === "GET" && pathname === "/api/reports") {
      sendJson(res, 200, { reports: listDeepDiveReports() });
      return;
    }

    if (
      method === "GET" &&
      pathname.startsWith("/api/reports/") &&
      pathname.endsWith("/html")
    ) {
      const rawId = pathname.slice("/api/reports/".length, -"/html".length);
      const id = safeFileId(decodeURIComponent(rawId));
      const htmlPath = resolve(REPORTS_DIR, `${id}.html`);
      const jsonPath = resolve(REPORTS_DIR, `${id}.json`);

      let htmlOut = "";
      if (existsSync(htmlPath)) {
        htmlOut = sanitizeRawHtmlReport(readFileSync(htmlPath, "utf-8"));
      } else if (existsSync(jsonPath)) {
        const data = JSON.parse(
          readFileSync(jsonPath, "utf-8")
        ) as Record<string, unknown>;
        htmlOut = renderDeepDiveJsonAsHtml(data);
      } else {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Report not found.");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": REPORT_CSP,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(htmlOut);
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/reports/")) {
      const id = safeFileId(
        decodeURIComponent(pathname.slice("/api/reports/".length))
      );
      const summary = listDeepDiveReports().find((r) => r.id === id);
      if (!summary) {
        sendJson(res, 404, { error: "Report not found." });
        return;
      }
      sendJson(res, 200, { id, summary });
      return;
    }

    if (method === "POST" && pathname === "/api/reports") {
      const body = await readJsonBody(req);
      const rawText = String(body.rawText ?? "");

      let parsedList: Array<Record<string, unknown>> = [];
      try {
        parsedList = extractDeepDiveObjectsFromAiText(rawText);
      } catch {
        // fall through to HTML fallback
      }

      if (parsedList.length > 0) {
        const summaries = parsedList.map((item) => saveSingleDeepDiveJson(item));
        sendJson(res, 200, {
          ok: true,
          count: summaries.length,
          id: summaries[0].id,
          summary: summaries[0],
          summaries,
          reports: listDeepDiveReports(),
        });
        return;
      }

      const htmlDoc = extractHtmlDocumentFromAiText(rawText);
      if (htmlDoc) {
        const summary = saveRawHtmlDeepDive(htmlDoc);
        sendJson(res, 200, {
          ok: true,
          count: 1,
          id: summary.id,
          summary,
          summaries: [summary],
          reports: listDeepDiveReports(),
        });
        return;
      }

      sendJson(res, 400, {
        error:
          "Could not recognize a valid deep-dive response. Copy the full JSON code block from Gemini.",
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/reports/")) {
      const id = safeFileId(
        decodeURIComponent(pathname.slice("/api/reports/".length))
      );
      for (const ext of [".html", ".meta.json", ".json"]) {
        const p = resolve(REPORTS_DIR, `${id}${ext}`);
        if (existsSync(p)) {
          try {
            unlinkSync(p);
          } catch {
            // ignore
          }
        }
      }
      sendJson(res, 200, { ok: true, reports: listDeepDiveReports() });
      return;
    }

    // Stock Comparisons
    if (method === "POST" && pathname === "/api/compare/prompt") {
      const body = await readJsonBody(req);
      const reportIds = Array.isArray(body.reportIds)
        ? body.reportIds.map((x) => String(x || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(reportIds)];
      if (uniqueIds.length < 2) {
        sendJson(res, 400, {
          error: "Select at least 2 saved deep-dive reports to compare.",
        });
        return;
      }

      const dossiers = uniqueIds
        .map((id) => loadReadableDeepDive(id))
        .filter((d): d is NonNullable<typeof d> => d !== null);
      if (dossiers.length < 2) {
        sendJson(res, 404, {
          error: "Could not load at least 2 selected deep-dive reports.",
        });
        return;
      }

      const focus = String(body.focus ?? "balanced").toLowerCase();
      const prompt = buildComparisonPrompt(dossiers, focus);
      writeClipboardUtf8(prompt);

      sendJson(res, 200, {
        ok: true,
        prompt,
        chars: prompt.length,
        symbols: dossiers.map((d) => d.summary.symbol),
        focus,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/comparisons") {
      sendJson(res, 200, { comparisons: listComparisons() });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/comparisons/")) {
      const id = safeFileId(
        decodeURIComponent(pathname.slice("/api/comparisons/".length))
      );
      const filePath = resolve(REPORTS_DIR, `${id}.json`);
      if (!existsSync(filePath)) {
        sendJson(res, 404, { error: "Comparison not found." });
        return;
      }
      const comparison = JSON.parse(
        readFileSync(filePath, "utf-8")
      ) as Record<string, unknown>;
      sendJson(res, 200, { id, comparison });
      return;
    }

    if (method === "POST" && pathname === "/api/comparisons") {
      const body = await readJsonBody(req);
      const parsed = extractJsonObjectFromAiText(String(body.rawText ?? ""));
      if (
        !parsed.verdict ||
        !Array.isArray(parsed.rankings) ||
        parsed.rankings.length < 2
      ) {
        sendJson(res, 400, {
          error:
            "Could not recognize a valid stock comparison response (expected verdict and at least 2 ranked companies).",
        });
        return;
      }

      const { id, comparison } = saveComparison(parsed);
      sendJson(res, 200, {
        ok: true,
        id,
        comparison,
        comparisons: listComparisons(),
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/comparisons/")) {
      const id = safeFileId(
        decodeURIComponent(pathname.slice("/api/comparisons/".length))
      );
      const filePath = resolve(REPORTS_DIR, `${id}.json`);
      if (existsSync(filePath)) {
        try {
          unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
      sendJson(res, 200, { ok: true, comparisons: listComparisons() });
      return;
    }

    // Watchlist & Price Alerts
    if (method === "GET" && pathname === "/api/alerts") {
      const store = loadAlerts({ throwOnCorrupt: true });
      const st = loadAlertState();
      const siblingKeys =
        store.format === "object"
          ? Object.keys(store.root).filter((k) => k !== store.key)
          : [];
      sendJson(res, 200, {
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
        lastMarketPulse: st.lastMarketPulse ?? null,
        format: store.format,
        siblingKeys,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/alerts") {
      const body = await readJsonBody(req);
      const symbol = String(body.symbol ?? "").trim().toUpperCase();
      if (!symbol) {
        sendJson(res, 400, { error: "Ticker symbol is required." });
        return;
      }

      const rawTarget = String(body.target ?? "").replace(/[$€£¥,\s]/g, "");
      const target = Number(rawTarget);
      if (!Number.isFinite(target) || target <= 0) {
        sendJson(res, 400, { error: "Target price must be a positive number." });
        return;
      }

      const directionRaw = String(body.direction ?? "below").trim().toLowerCase();
      if (directionRaw !== "below" && directionRaw !== "above") {
        sendJson(res, 400, { error: 'Direction must be "below" or "above".' });
        return;
      }
      const direction: AlertDirection = directionRaw;
      const labelInput = String(body.label ?? "").trim();
      const originalSymbol = String(body.originalSymbol ?? "").trim().toUpperCase();

      const store = loadAlerts({ throwOnCorrupt: true });
      const origIdx = originalSymbol
        ? store.list.findIndex(
            (a) => String(a.symbol ?? "").toUpperCase() === originalSymbol
          )
        : -1;
      const symIdx = store.list.findIndex(
        (a) => String(a.symbol ?? "").toUpperCase() === symbol
      );

      const targetIdx = origIdx >= 0 ? origIdx : symIdx;
      const existing = targetIdx >= 0 ? store.list[targetIdx] : null;
      const label = labelInput || existing?.label || symbol;

      const updatedEntry: PriceAlert = {
        ...(existing ? { ...existing } : {}),
        label,
        symbol,
        target,
        direction,
      };
      if (typeof body.convertToEur === "boolean") {
        if (body.convertToEur) updatedEntry.convertToEur = true;
        else delete updatedEntry.convertToEur;
      }

      let action: "added" | "updated";
      if (targetIdx >= 0) {
        store.list[targetIdx] = updatedEntry;
        if (origIdx >= 0 && symIdx >= 0 && symIdx !== origIdx) {
          store.list.splice(symIdx, 1);
        }
        action = "updated";
      } else {
        store.list.push(updatedEntry);
        action = "added";
      }

      saveAlerts(store);
      const st = loadAlertState();
      sendJson(res, 200, {
        action,
        alert: { ...updatedEntry, convertToEur: Boolean(updatedEntry.convertToEur) },
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/alerts/")) {
      const symbol = decodeURIComponent(pathname.slice("/api/alerts/".length))
        .trim()
        .toUpperCase();
      if (!symbol) {
        sendJson(res, 400, { error: "Missing symbol." });
        return;
      }

      const store = loadAlerts({ throwOnCorrupt: true });
      const idx = store.list.findIndex(
        (a) => String(a.symbol ?? "").toUpperCase() === symbol
      );
      if (idx < 0) {
        sendJson(res, 404, { error: `Alert for ${symbol} not found.` });
        return;
      }

      const [removed] = store.list.splice(idx, 1);
      saveAlerts(store);
      const st = loadAlertState();
      sendJson(res, 200, {
        removed: removed.symbol,
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    // Run Jobs
    if (method === "POST" && pathname === "/api/run") {
      if (activeJob) {
        sendJson(res, 409, {
          error: "An operation is already running. Stop it first.",
        });
        return;
      }

      const body = await readJsonBody(req);
      const action = String(body.action ?? "");

      if (action === "screen") {
        const resume = Boolean(body.resume);
        const noCache = Boolean(body.noCache);
        const mode = String(body.mode ?? "clipboard").toLowerCase();
        if (!["clipboard", "file"].includes(mode)) {
          sendJson(res, 400, {
            error: "Invalid mode. Expected clipboard or file.",
          });
          return;
        }
        if (resume) {
          const cp = readCheckpointSummary();
          if (!cp) {
            sendJson(res, 404, {
              error: "No saved scan checkpoint found to resume.",
            });
            return;
          }
          const args = ["--resume", `--mode=${mode}`, "--json-events"];
          if (noCache) args.push("--no-cache");
          const job = startScriptJob("screen", args, {
            region: cp.region,
            mode,
            includeDividends: cp.includeDividends,
            noCache,
            resume: true,
          });
          sendJson(res, 200, { ok: true, id: job.id });
          return;
        }

        const region = String(body.region ?? "all").toLowerCase();
        const includeDividends = Boolean(body.includeDividends);
        if (!(VALID_REGIONS as readonly string[]).includes(region)) {
          sendJson(res, 400, {
            error: `Invalid region. Expected ${VALID_REGIONS.join(", ")}.`,
          });
          return;
        }
        const args = [`--mode=${mode}`, `--region=${region}`, "--json-events"];
        if (includeDividends) args.push("--include-dividends");
        if (noCache) args.push("--no-cache");
        const job = startScriptJob("screen", args, {
          region,
          mode,
          includeDividends,
          noCache,
        });
        sendJson(res, 200, { ok: true, id: job.id });
        return;
      }

      if (action === "deep_dive") {
        const rawList: string[] = [];
        if (Array.isArray(body.tickers)) {
          for (const item of body.tickers) rawList.push(String(item ?? ""));
        }
        if (typeof body.ticker === "string" && body.ticker.trim()) {
          rawList.push(body.ticker);
        }
        const tickers = [
          ...new Set(
            rawList
              .flatMap((s) => s.split(/[,\s;]+/))
              .map((t) => t.trim().toUpperCase())
              .filter(Boolean)
          ),
        ];
        if (
          tickers.length === 0 ||
          tickers.some((t) => !/^[A-Z0-9.=^/-]{1,20}$/.test(t))
        ) {
          sendJson(res, 400, {
            error: "Enter one or more valid ticker symbols.",
          });
          return;
        }
        const saveFile = Boolean(body.saveFile);
        const args = saveFile ? [...tickers, "--file"] : [...tickers];
        const job = startScriptJob("deep_dive", args, {
          ticker: tickers[0],
          tickers,
          saveFile,
        });
        sendJson(res, 200, { ok: true, id: job.id, tickers });
        return;
      }

      if (action === "alerts") {
        let totalAlerts = 0;
        try {
          totalAlerts = loadAlerts().list.length;
        } catch {
          totalAlerts = 0;
        }
        const job = startScriptJob("alerts", ["--manual", "--json-events"], {
          totalAlerts,
        });
        sendJson(res, 200, { ok: true, id: job.id });
        return;
      }

      sendJson(res, 400, { error: "Unknown action." });
      return;
    }

    if (method === "POST" && pathname === "/api/cancel") {
      if (!activeJob) {
        sendJson(res, 200, { ok: true, cancelled: false });
        return;
      }
      activeJob.cancelled = true;
      updateProgress({
        headline: "Stopping operation...",
        detail: "Saving checkpoint and shutting down cleanly...",
      });
      killProcessTree(activeJob.child);
      sendJson(res, 200, { ok: true, cancelled: true });
      return;
    }

    if (method === "POST" && pathname === "/api/shutdown") {
      res.on("finish", () => {
        setTimeout(shutdownServer, 40);
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
  }
});

const heartbeatTimer = setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(": ping\n\n");
    } catch {
      sseClients.delete(client);
    }
  }
}, 15_000);
heartbeatTimer.unref();

function shutdownServer(): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  clearInterval(heartbeatTimer);

  if (activeJob) {
    activeJob.cancelled = true;
    killProcessTree(activeJob.child);
    activeJob = null;
  }

  broadcast("shutdown", { ok: true });
  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // ignore
    }
  }
  sseClients.clear();

  server.close(() => {
    process.exit(0);
  });

  setTimeout(() => {
    process.exit(0);
  }, 250).unref();
}

process.on("SIGINT", shutdownServer);
process.on("SIGTERM", shutdownServer);

server.on("error", async (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE" && SHOULD_OPEN) {
    try {
      const res = await fetchWithTimeout(
        `http://${HOST}:${PORT}/api/health`,
        {},
        2_000
      );
      if (res.ok) {
        const data = (await res.json()) as { app?: string };
        if (data.app === "stonks-gui") {
          openAppWindow(`http://localhost:${PORT}`);
          process.exit(0);
        }
      }
    } catch {
      // fall through
    }
  }
  console.error(
    `Failed to start Stonks GUI server on port ${PORT}:`,
    err.message
  );
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Stonks GUI listening at ${url}`);
  if (SHOULD_OPEN) {
    openAppWindow(url);
  }
});
