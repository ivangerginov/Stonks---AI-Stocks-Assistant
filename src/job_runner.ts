import type { ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";

import {
  CHECKPOINT_FILE,
  ICON_FILE,
  LATEST_DEEP_DIVE_PROMPT_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  ROOT_DIR,
  SCRIPTS,
  getStage2OutputPath,
  loadSettings,
  regionDisplay,
  regionShortLabel,
} from "./config.ts";
import { killProcessTree, sendWindowsNotification } from "./platform.ts";
import type { AlertDirection } from "./alerts_store.ts";

const EVENT_PREFIX = "@@STONKS_EVENT@@";

export type TaskAction = keyof typeof SCRIPTS;
export type JobPhase = "idle" | "running" | "done" | "cancelled" | "error";

export interface MetricTile {
  label: string;
  value: string;
  tone?: "normal" | "good" | "warn" | "bad" | "gold";
}

export interface PassedCompany {
  symbol: string;
  region: string;
  name: string;
  price: string;
  roic: string;
  oeYield: string;
  netDebtToOe: string;
  isNew?: boolean;
}

export interface CheckedAlertItem {
  symbol?: string;
  name: string;
  price: number;
  currency?: string;
  direction: AlertDirection;
  target: number;
  hit: boolean;
  gapPct: number;
}

export interface CheckpointSummary {
  region: string;
  regionLabel: string;
  includeDividends: boolean;
  nextIndex: number;
  total: number;
  passedCount: number;
  updatedAt: string;
}

export interface SkippedTickerItem {
  symbol: string;
  name?: string;
  region: string;
  reason: string;
}

export interface ProgressState {
  phase: JobPhase;
  action: TaskAction | null;
  headline: string;
  detail: string;
  percent: number | null;
  startedAt: number | null;
  durationMs: number | null;
  exitCode: number | null;
  scanCurrent?: number;
  scanTotal?: number;
  scanStartCurrent?: number;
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

export interface JobMeta {
  region?: string;
  mode?: string;
  includeDividends?: boolean;
  excludeFinancials?: boolean;
  noCache?: boolean;
  resume?: boolean;
  ticker?: string;
  tickers?: string[];
  saveFile?: boolean;
  totalAlerts?: number;
}

export interface ActiveJob {
  id: number;
  action: TaskAction;
  meta: JobMeta;
  child: ChildProcess;
  startedAt: number;
  cancelled: boolean;
  stdoutLines: string[];
  stderrLines: string[];
  scanTotal: number;
  scanCurrent: number;
  scanStartCurrent: number | null;
  scanPassed: number;
  scanErrors: number;
  livePassedCompanies: PassedCompany[];
  skippedTickers: SkippedTickerItem[];
  checkedAlerts: CheckedAlertItem[];
  sp500Summary: string;
  fgSummary: string;
  lastErrorLine: string;
}

function parsePassedLine(line: string): PassedCompany | null {
  const m = line.match(
    /^- \*\*([^*]+)\*\*\s+\[([A-Z]+)[^\]]*\]\s+\((.+?)\)\s+\|\s+Price:\s+([^|]+?)\s+\|.*ROIC:\s+([^|]+?)\s+\|\s+OE Yield:\s+([^|]+?)\s+\|\s+NetDebt\/OE:\s+([^|]+)/
  );
  if (m) {
    const isNew = /\|\s*NEW\b/i.test(line);
    return {
      symbol: m[1].trim(),
      region: m[2].trim(),
      name: m[3].trim(),
      price: m[4].trim(),
      roic: m[5].trim(),
      oeYield: m[6].trim(),
      netDebtToOe: m[7].trim(),
      ...(isNew ? { isNew: true } : {}),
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

export function readCheckpointSummary(): CheckpointSummary | null {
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

export function createJobManager(opts: {
  shouldOpen: boolean;
  onShutdown: () => void;
}) {
  const sseClients = new Set<ServerResponse>();
  let activeJob: ActiveJob | null = null;
  let lastResultText = "";
  let nextJobId = 1;
  let isShuttingDown = false;
  let idleCloseTimer: NodeJS.Timeout | null = null;

  let progressState: ProgressState = {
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

  function cancelIdleClose(): void {
    if (idleCloseTimer) {
      clearTimeout(idleCloseTimer);
      idleCloseTimer = null;
    }
  }

  function scheduleIdleCloseIfNeeded(): void {
    if (!opts.shouldOpen || isShuttingDown) return;
    if (sseClients.size > 0 || activeJob !== null) return;
    cancelIdleClose();
    idleCloseTimer = setTimeout(() => {
      if (sseClients.size === 0 && activeJob === null) {
        opts.onShutdown();
      }
    }, 8_000);
  }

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

  function addSseClient(res: ServerResponse): void {
    cancelIdleClose();
    sseClients.add(res);
    progressState = { ...progressState, checkpoint: readCheckpointSummary() };
    sendSse(res, "progress", progressState);
  }

  function removeSseClient(res: ServerResponse): void {
    sseClients.delete(res);
    scheduleIdleCloseIfNeeded();
  }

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

  function handleStructuredEvent(job: ActiveJob, ev: Record<string, any>): void {
    const type = String(ev.type || "");
    if (job.action === "screen") {
      if (type === "loaded") {
        job.scanTotal = Number(ev.total || 0);
        if (job.scanStartCurrent === null) job.scanStartCurrent = 0;
        updateProgress({
          headline: `Scanning ${regionDisplay(job.meta.region)} companies...`,
          detail: job.meta.includeDividends
            ? `Checking ${job.scanTotal} companies (including dividend payers) for high ROIC, Owner Earnings yield, and low debt.`
            : `Checking ${job.scanTotal} companies for high ROIC, Owner Earnings yield, low debt, and zero dividends.`,
          percent: 4,
          scanCurrent: 0,
          scanTotal: job.scanTotal,
          scanStartCurrent: job.scanStartCurrent,
          passedCount: 0,
          passedCompanies: [],
          skippedTickers: [],
          metrics: [
            { label: "Market", value: regionShortLabel(job.meta.region) },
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
            detail: `${job.scanPassed} ${job.scanPassed === 1 ? "company has" : "companies have"} passed Stage 1 so far — continuing scan...`,
            passedCount: job.scanPassed,
            passedCompanies: job.livePassedCompanies.slice(),
            skippedTickers: job.skippedTickers.slice(),
            metrics: [
              { label: "Market", value: regionShortLabel(job.meta.region) },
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
        if (job.scanStartCurrent === null) {
          job.scanStartCurrent = job.meta.resume ? Math.max(0, job.scanCurrent - 1) : 0;
        }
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
          scanCurrent: job.scanCurrent,
          scanTotal: job.scanTotal,
          scanStartCurrent: job.scanStartCurrent,
          passedCount: job.scanPassed,
          passedCompanies: job.livePassedCompanies.slice(),
          skippedTickers: job.skippedTickers.slice(),
          metrics: [
            { label: "Market", value: regionShortLabel(job.meta.region) },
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
            job.scanPassed > 0
              ? "Preparing your AI filter prompt..."
              : "Finishing scan...",
          detail:
            job.scanPassed > 0
              ? `${job.scanPassed} ${job.scanPassed === 1 ? "company" : "companies"} passed the quantitative filter. Packaging results...`
              : "0 companies passed the quantitative filter — skipping output.",
          percent: 98,
          passedCount: job.scanPassed,
          skippedTickers: job.skippedTickers.slice(),
          metrics: [
            { label: "Market", value: regionShortLabel(job.meta.region) },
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

  function captureResultAfterSuccess(job: ActiveJob) {
    if (job.action === "screen") {
      if (job.scanPassed === 0 && job.livePassedCompanies.length === 0) {
        return {
          text: "",
          buttonLabel: "Copy Stage 2 prompt",
          meta: `0 passed · ${regionDisplay(job.meta.region)}`,
          passedCompanies: [] as PassedCompany[],
          passedCount: 0,
          checkedAlerts: [] as CheckedAlertItem[],
          headline: "Stage 1 scan complete — 0 companies passed",
          detail:
            "No companies met every threshold, so nothing was copied to your clipboard or saved to a file.",
          metrics: [
            { label: "Market", value: regionShortLabel(job.meta.region) },
            {
              label: "Scanned",
              value: job.scanTotal > 0 ? String(job.scanTotal) : "All",
            },
            { label: "Passed", value: "0", tone: "warn" as const },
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
          ? "Stage 2 prompt saved to your Desktop. Click Copy Stage 2 prompt to paste into Gemini, then paste its JSON reply below to see surviving stocks."
          : "Stage 2 prompt copied to your clipboard — paste it into Gemini, then paste its JSON reply into Stage 2 · AI shortlist below to see surviving stocks.";

      return {
        text,
        buttonLabel: "Copy Stage 2 prompt",
        meta: `${passedCount} passed Stage 1 · ${regionDisplay(job.meta.region)}`,
        passedCompanies,
        passedCount,
        checkedAlerts: [] as CheckedAlertItem[],
        headline: `Stage 1 scan complete — ${passedCount} ${passedCount === 1 ? "company" : "companies"} passed`,
        detail: modeNote,
        metrics: [
          { label: "Market", value: regionShortLabel(job.meta.region) },
          {
            label: "Scanned",
            value: job.scanTotal > 0 ? String(job.scanTotal) : "All",
          },
          {
            label: "Passed",
            value: String(passedCount),
            tone: passedCount > 0 ? ("good" as const) : ("warn" as const),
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
        passedCompanies: [] as PassedCompany[],
        passedCount: 0,
        checkedAlerts: [] as CheckedAlertItem[],
        headline: isBatch
          ? `Batch research prompt ready for ${tickers.length} stocks`
          : `Research prompt ready for ${tickerLabel}`,
        detail: isBatch
          ? `Copied to your clipboard for ${tickers.join(", ")}. Paste into Gemini, then paste its JSON response back below to save all ${tickers.length} reports at once.`
          : `Copied to your clipboard. Open Gemini and press Ctrl+V to run the full company analysis.`,
        metrics: [
          {
            label: isBatch ? "Tickers" : "Ticker",
            value: tickerShort || "—",
            tone: "gold" as const,
          },
          {
            label: "Mode",
            value: isBatch ? `Batch (${tickers.length} stocks)` : "Full deep-dive",
          },
          { label: "Clipboard", value: "Ready", tone: "good" as const },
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
      passedCompanies: [] as PassedCompany[],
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
          tone: /fear/i.test(job.fgSummary) ? ("gold" as const) : ("normal" as const),
        },
        {
          label: "Targets checked",
          value: String(job.checkedAlerts.length),
          tone: "good" as const,
        },
        {
          label: "Triggered",
          value: String(hitCount),
          tone: hitCount > 0 ? ("gold" as const) : ("normal" as const),
        },
      ],
    };
  }

  function startScriptJob(
    action: TaskAction,
    scriptArgs: string[],
    meta: JobMeta
  ): ActiveJob {
    const scriptPath = SCRIPTS[action];
    if (!existsSync(scriptPath)) {
      throw new Error(`Script not found: ${scriptPath}`);
    }

    const startedAt = Date.now();
    // Always run scripts with ROOT_DIR as cwd so relative file outputs land in the Stonks folder
    const child = spawn(process.execPath, [scriptPath, ...scriptArgs], {
      cwd: ROOT_DIR,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    if (action !== "screen") {
      child.stdin?.end();
    }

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
      scanStartCurrent: null,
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
      const marketTag = regionShortLabel(meta.region);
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
        scanCurrent: 0,
        scanTotal: 0,
        scanStartCurrent: meta.resume ? undefined : 0,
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
        scanCurrent: 0,
        scanTotal: 0,
        scanStartCurrent: meta.resume ? undefined : 0,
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

  function cancelActiveJob(): boolean {
    if (!activeJob) return false;
    activeJob.cancelled = true;
    updateProgress({
      headline: "Stopping operation...",
      detail: "Saving checkpoint and shutting down cleanly...",
    });
    killProcessTree(activeJob.child);
    return true;
  }

  function cleanupOnShutdown(): void {
    if (isShuttingDown) return;
    isShuttingDown = true;
    cancelIdleClose();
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
  }

  return {
    getProgressState: () => progressState,
    getLastResultText: () => lastResultText,
    hasActiveJob: () => activeJob !== null,
    addSseClient,
    removeSseClient,
    broadcast,
    updateProgress,
    readCheckpointSummary,
    startScriptJob,
    cancelActiveJob,
    cleanupOnShutdown,
  };
}
