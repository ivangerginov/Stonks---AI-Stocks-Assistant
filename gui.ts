import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  spawn,
  execFile,
  execFileSync,
  type ChildProcess,
} from "node:child_process";
import { URL } from "node:url";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 3333);
const SHOULD_OPEN = process.argv.includes("--open");

const ROOT_DIR = import.meta.dirname;
const ALERTS_FILE = resolve(ROOT_DIR, "alerts.json");
const HTML_FILE = resolve(ROOT_DIR, "gui.html");
const CHECKPOINT_FILE = resolve(ROOT_DIR, "scan_checkpoint.json");
const SETTINGS_FILE = resolve(ROOT_DIR, "settings.json");
const ICON_FILE = resolve(ROOT_DIR, "stonks.ico");
const REPORTS_DIR = resolve(ROOT_DIR, "reports");
const STAGE2_FILE = resolve(REPORTS_DIR, "latest_stage2.json");
const SKIPPED_REPORT_FILE = resolve(REPORTS_DIR, "latest_scan_skipped.json");
const TEMPLATE_V13_FILE = resolve(ROOT_DIR, "Template v13.html");

const SCRIPTS = {
  screen: resolve(ROOT_DIR, "screen_local.ts"),
  deep_dive: resolve(ROOT_DIR, "deep_dive.ts"),
  alerts: resolve(ROOT_DIR, "check_alerts.ts"),
} as const;

type TaskAction = keyof typeof SCRIPTS;
type AlertDirection = "below" | "above";
type JobPhase = "idle" | "running" | "done" | "cancelled" | "error";

interface PriceAlert {
  label?: string;
  symbol: string;
  convertToEur?: boolean;
  target: number;
  direction: AlertDirection;
  [key: string]: unknown;
}

type AlertsStore =
  | { format: "array"; list: PriceAlert[] }
  | {
      format: "object";
      key: "priceAlerts" | "alerts";
      root: Record<string, unknown>;
      list: PriceAlert[];
    };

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
  name: string;
  price: number;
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
  percent: number | null; // null = indeterminate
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

function createIdleState(): ProgressState {
  return {
    phase: "idle",
    action: null,
    headline: "Ready for your next move",
    detail: "Run a market scan, build a deep-dive prompt, or check live alerts above.",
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

interface AppSettings {
  scanner: {
    minRoicPct: number;
    minOeYieldPct: number;
    maxNetDebtToOe: number;
    min1yRevGrowthPct: number;
    max1yShareChgPct: number;
    maxSbcToOcfPct: number;
  };
  alerts: {
    sp5001dDropPct: number;
    sp5001wDropPct: number;
    sp5001mDropPct: number;
    sp5001wCooldownDays: number;
    sp5001mCooldownDays: number;
    priceAlertCooldownDays: number;
    enableFearAndGreed: boolean;
  };
  autoScan: {
    enabled: boolean;
    intervalDays: number;
    region: string;
    includeDividends: boolean;
  };
  notifications: {
    soundOnScanComplete: boolean;
    windowsNotifyOnScanComplete: boolean;
    discordWebhookUrl: string;
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  scanner: {
    minRoicPct: 12.0,
    minOeYieldPct: 4.0,
    maxNetDebtToOe: 3.0,
    min1yRevGrowthPct: 0.0,
    max1yShareChgPct: 2.0,
    maxSbcToOcfPct: 20.0,
  },
  alerts: {
    sp5001dDropPct: -2.0,
    sp5001wDropPct: -3.0,
    sp5001mDropPct: -5.0,
    sp5001wCooldownDays: 7,
    sp5001mCooldownDays: 30,
    priceAlertCooldownDays: 7,
    enableFearAndGreed: true,
  },
  autoScan: {
    enabled: true,
    intervalDays: 30,
    region: "all",
    includeDividends: false,
  },
  notifications: {
    soundOnScanComplete: true,
    windowsNotifyOnScanComplete: true,
    discordWebhookUrl: "",
  },
};

function cloneDefaultSettings(): AppSettings {
  return {
    scanner: { ...DEFAULT_SETTINGS.scanner },
    alerts: { ...DEFAULT_SETTINGS.alerts },
    autoScan: { ...DEFAULT_SETTINGS.autoScan },
    notifications: { ...DEFAULT_SETTINGS.notifications },
  };
}

function loadSettings(): AppSettings {
  const d = cloneDefaultSettings();
  if (!existsSync(SETTINGS_FILE)) return d;
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf-8")) as Partial<AppSettings>;
    const num = (v: unknown, fb: number) =>
      typeof v === "number" && Number.isFinite(v) ? v : fb;
    const neg = (v: unknown, fb: number) =>
      typeof v === "number" && Number.isFinite(v) ? -Math.abs(v) : fb;
    const posInt = (v: unknown, fb: number) =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : fb;
    const minOneInt = (v: unknown, fb: number) =>
      typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.round(v) : fb;
    const bool = (v: unknown, fb: boolean) => (typeof v === "boolean" ? v : fb);
    const validRegion = (v: unknown, fb: string) => {
      const s = String(v ?? "").toLowerCase();
      return ["all", "us", "eu", "asia", "sa"].includes(s) ? s : fb;
    };

    return {
      scanner: {
        minRoicPct: num(raw.scanner?.minRoicPct, d.scanner.minRoicPct),
        minOeYieldPct: num(raw.scanner?.minOeYieldPct, d.scanner.minOeYieldPct),
        maxNetDebtToOe: num(raw.scanner?.maxNetDebtToOe, d.scanner.maxNetDebtToOe),
        min1yRevGrowthPct: num(raw.scanner?.min1yRevGrowthPct, d.scanner.min1yRevGrowthPct),
        max1yShareChgPct: num(raw.scanner?.max1yShareChgPct, d.scanner.max1yShareChgPct),
        maxSbcToOcfPct: num(raw.scanner?.maxSbcToOcfPct, d.scanner.maxSbcToOcfPct),
      },
      alerts: {
        sp5001dDropPct: neg(raw.alerts?.sp5001dDropPct, d.alerts.sp5001dDropPct),
        sp5001wDropPct: neg(raw.alerts?.sp5001wDropPct, d.alerts.sp5001wDropPct),
        sp5001mDropPct: neg(raw.alerts?.sp5001mDropPct, d.alerts.sp5001mDropPct),
        sp5001wCooldownDays: posInt(raw.alerts?.sp5001wCooldownDays, d.alerts.sp5001wCooldownDays),
        sp5001mCooldownDays: posInt(raw.alerts?.sp5001mCooldownDays, d.alerts.sp5001mCooldownDays),
        priceAlertCooldownDays: posInt(raw.alerts?.priceAlertCooldownDays, d.alerts.priceAlertCooldownDays),
        enableFearAndGreed: bool(raw.alerts?.enableFearAndGreed, d.alerts.enableFearAndGreed),
      },
      autoScan: {
        enabled: bool(raw.autoScan?.enabled, d.autoScan.enabled),
        intervalDays: minOneInt(raw.autoScan?.intervalDays, d.autoScan.intervalDays),
        region: validRegion(raw.autoScan?.region, d.autoScan.region),
        includeDividends: bool(raw.autoScan?.includeDividends, d.autoScan.includeDividends),
      },
      notifications: {
        soundOnScanComplete: bool(raw.notifications?.soundOnScanComplete, d.notifications.soundOnScanComplete),
        windowsNotifyOnScanComplete: bool(
          raw.notifications?.windowsNotifyOnScanComplete,
          d.notifications.windowsNotifyOnScanComplete
        ),
        discordWebhookUrl:
          typeof raw.notifications?.discordWebhookUrl === "string"
            ? raw.notifications.discordWebhookUrl.trim()
            : d.notifications.discordWebhookUrl,
      },
    };
  } catch {
    return d;
  }
}

function readAutoScanStatus(): { lastAutoScanDate: string | null; lastAlertRunDate: string | null } {
  const statePath = resolve(ROOT_DIR, "alert_state.json");
  if (!existsSync(statePath)) return { lastAutoScanDate: null, lastAlertRunDate: null };
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf-8")) as {
      lastAutoScanDate?: string;
      lastMonthlyScanDate?: string;
      lastRunDate?: string;
    };
    return {
      lastAutoScanDate: raw.lastAutoScanDate || raw.lastMonthlyScanDate || null,
      lastAlertRunDate: raw.lastRunDate || null,
    };
  } catch {
    return { lastAutoScanDate: null, lastAlertRunDate: null };
  }
}

function saveSettings(settings: AppSettings): void {
  writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2) + "\n", "utf-8");
}

function sendWindowsNotification(title: string, message: string): void {
  if (process.platform !== "win32") return;
  const esc = (s: string) => s.replace(/'/g, "''");
  const iconLine = existsSync(ICON_FILE)
    ? `$notify.Icon = New-Object System.Drawing.Icon('${esc(ICON_FILE)}')`
    : `$notify.Icon = [System.Drawing.SystemIcons]::Information`;
  const psScript = `
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $notify = New-Object System.Windows.Forms.NotifyIcon
    ${iconLine}
    $notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
    $notify.BalloonTipTitle = '${esc(title)}'
    $notify.BalloonTipText = '${esc(message)}'
    $notify.Visible = $true
    $notify.ShowBalloonTip(8000)
    Start-Sleep -Seconds 9
    $notify.Dispose()
  `;
  execFile(
    "powershell",
    ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript],
    { windowsHide: true },
    () => {
      // ignore notification errors
    }
  );
}

// --- Windows Clipboard Helpers (UTF-8 safe, zero dependencies) ---

function readClipboardUtf8(): string {
  if (process.platform !== "win32") return "";
  try {
    return execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
      ],
      { encoding: "utf-8", windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
    );
  } catch {
    return "";
  }
}

function writeClipboardUtf8(text: string): void {
  if (process.platform !== "win32") return;
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::In.ReadToEnd() | Set-Clipboard",
    ],
    { input: text, encoding: "utf-8", windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
  );
}

// --- Alerts Storage (preserves array OR object + sibling keys schema) ---

function loadAlerts(): AlertsStore {
  if (!existsSync(ALERTS_FILE)) {
    return { format: "array", list: [] };
  }

  const parsed = JSON.parse(readFileSync(ALERTS_FILE, "utf-8")) as unknown;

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

  throw new Error(`Unsupported JSON structure in ${ALERTS_FILE}`);
}

function saveAlerts(store: AlertsStore): void {
  const payload = store.format === "array" ? store.list : store.root;
  writeFileSync(ALERTS_FILE, JSON.stringify(payload, null, 2) + "\n", "utf-8");
}

function normalizeAlertResponse(list: PriceAlert[]): PriceAlert[] {
  return list.map((item) => ({
    ...item,
    symbol: String(item.symbol ?? "").trim(),
    label: item.label ?? "",
    direction: item.direction === "above" ? "above" : "below",
    target: Number(item.target),
    convertToEur: Boolean(item.convertToEur),
  }));
}

// --- SSE Broadcasting ---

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

// --- Parsers ---

function regionDisplay(region?: string): string {
  switch ((region ?? "all").toLowerCase()) {
    case "us":
      return "US (S&P 500)";
    case "eu":
      return "European";
    case "jp":
      return "Japanese (Nikkei 225)";
    case "asia":
      return "Asian";
    case "sa":
      return "South American";
    default:
      return "World ETF (MSCI ACWI)";
  }
}

function parsePassedLine(line: string): PassedCompany | null {
  // Format from screen_local.ts:
  // - **CPRT** [US | TTM as of 2026-07-31] (Copart, Inc.) | Price: 45.20 USD | MktCap: 43.8B USD | ROIC: 24.5% | OE Yield: 5.10% | NetDebt/OE: -1.42x | ...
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

// --- Child Process Runner ---

function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
    return;
  }

  if (process.platform === "win32") {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], (err) => {
      if (err) {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    });
  } else {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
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
    for (const line of parts) {
      onLine(line);
    }
  });

  return () => {
    if (carry.length > 0) {
      onLine(carry);
      carry = "";
    }
  };
}

function handleJobLine(
  job: ActiveJob,
  stream: "stdout" | "stderr",
  line: string
): void {
  const trimmed = line.trim();
  if (!trimmed) return;

  if (stream === "stdout") {
    job.stdoutLines.push(trimmed);
  } else {
    job.stderrLines.push(trimmed);
  }

  if (job.action === "screen") {
    // Handle rate-limit / timeout cooldown pause & auto-resume
    const cooldownMatch = trimmed.match(/^Cooldown:\s*(\d+)s\s*\(([^)]+)\)/i);
    if (cooldownMatch) {
      const waitSec = cooldownMatch[1];
      const reason = cooldownMatch[2];
      updateProgress({
        headline: `Cooling down ${waitSec}s — progress saved`,
        detail: `Paused briefly (${reason}). Saved ${job.scanCurrent}/${job.scanTotal || "?"} (${job.scanPassed} passed) and resuming automatically...`,
      });
      return;
    }

    if (trimmed.startsWith("Resumed:")) {
      updateProgress({
        headline: `Scanning ${regionDisplay(job.meta.region)} companies...`,
        detail: trimmed,
      });
      return;
    }

    if (trimmed.startsWith("Paused:")) {
      job.lastErrorLine = trimmed;
      return;
    }

    // Track individual tickers skipped due to missing/unmapped data
    const skippedMatch = trimmed.match(
      /^Skipped:\s*([^\s[]+)\s+\[([^\]]+)\](?:\s+\(([^)]+)\))?\s*\|\s*(.+)$/i
    );
    if (skippedMatch) {
      const sym = skippedMatch[1].trim();
      const reg = skippedMatch[2].trim();
      const name = skippedMatch[3]?.trim() || undefined;
      const reason = skippedMatch[4].trim();
      if (!job.skippedTickers.some((s) => s.symbol === sym)) {
        job.skippedTickers.push(name ? { symbol: sym, name, region: reg, reason } : { symbol: sym, region: reg, reason });
        job.scanErrors = Math.max(job.scanErrors, job.skippedTickers.length);
      }
      return;
    }

    // Stream each passing company immediately as screen_local.ts finds it
    const liveCompany = parsePassedLine(trimmed);
    if (liveCompany) {
      if (!job.livePassedCompanies.some((c) => c.symbol === liveCompany.symbol)) {
        job.livePassedCompanies.push(liveCompany);
        job.scanPassed = Math.max(job.scanPassed, job.livePassedCompanies.length);
        updateProgress({
          detail: `Match found: ${liveCompany.symbol}${liveCompany.name ? ` (${liveCompany.name})` : ""} — continuing scan...`,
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

    const loadedMatch = trimmed.match(/Loaded\s+(\d+)\s+global tickers/i);
    if (loadedMatch) {
      job.scanTotal = Number(loadedMatch[1]);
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

    const progMatch = trimmed.match(
      /Progress:\s*(\d+)\s*\/\s*(\d+)\s*\((\d+)\s+passed,\s*(\d+)\s+errors\)/i
    );
    if (progMatch) {
      job.scanCurrent = Number(progMatch[1]);
      job.scanTotal = Number(progMatch[2]);
      job.scanPassed = Number(progMatch[3]);
      job.scanErrors = Number(progMatch[4]);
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

    const breakdownMatch = trimmed.match(/^Passed:\s*(\d+)\s*\(/i);
    if (breakdownMatch) {
      job.scanPassed = Number(breakdownMatch[1]);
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
    if (trimmed.startsWith("S&P 500:")) {
      const m = trimmed.match(/S&P 500:\s*([0-9.,]+)\s*\|\s*1D:\s*([+-]?[0-9.]+%)/);
      job.sp500Summary = m ? `${m[1]} (${m[2]})` : trimmed.replace("S&P 500:", "").trim();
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

    if (trimmed.startsWith("Fear & Greed:")) {
      const m = trimmed.match(/Fear & Greed:\s*([0-9.]+)\s*\(([^)]+)\)/i);
      job.fgSummary = m ? `${m[1]} · ${m[2]}` : trimmed.replace("Fear & Greed:", "").trim();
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

    if (trimmed.includes("running monthly global screen")) {
      updateProgress({
        headline: "Running 1st-of-month global scan...",
        detail: "Monthly full-market scan triggered automatically.",
        percent: null,
      });
      return;
    }

    const priceMatch = trimmed.match(
      /^(.+?):\s*([0-9.,]+)\s*\(target\s+(below|above)\s+([0-9.,]+)\)/i
    );
    if (priceMatch) {
      const name = priceMatch[1].trim();
      const price = Number(priceMatch[2].replace(/,/g, ""));
      const direction: AlertDirection =
        priceMatch[3].toLowerCase() === "above" ? "above" : "below";
      const target = Number(priceMatch[4].replace(/,/g, ""));
      const hit =
        (direction === "below" && price <= target) ||
        (direction === "above" && price >= target);
      const gapPct = target > 0 ? ((price - target) / target) * 100 : 0;

      job.checkedAlerts.push({ name, price, direction, target, hit, gapPct });
      const total = Math.max(job.meta.totalAlerts ?? 1, job.checkedAlerts.length);
      const pct = Math.min(95, 48 + Math.round((job.checkedAlerts.length / total) * 47));

      updateProgress({
        headline: `Checking ${name}...`,
        detail: `${name} is trading at ${price.toFixed(2)} (target ${direction} ${target}).`,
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
      return;
    }
  }

  if (stream === "stderr" && /error|failed|could not find|usage:/i.test(trimmed)) {
    job.lastErrorLine = trimmed;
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
    const savedPathLine = job.stdoutLines.find((l) => l.endsWith(".md") && existsSync(l));
    if (job.meta.mode === "file") {
      if (savedPathLine && existsSync(savedPathLine)) {
        text = readFileSync(savedPathLine, "utf-8");
      } else {
        const today = new Date().toISOString().slice(0, 10);
        const expectedPath = resolve(ROOT_DIR, "..", `stage2_prompt_${today}.md`);
        if (existsSync(expectedPath)) {
          text = readFileSync(expectedPath, "utf-8");
        }
      }
    } else {
      text = readClipboardUtf8();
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

    let text = "";
    const outFile = !isBatch && tickers[0] ? resolve(ROOT_DIR, `deep_dive_${tickers[0]}.md`) : "";
    if (job.meta.saveFile && outFile && existsSync(outFile)) {
      text = readFileSync(outFile, "utf-8");
    } else {
      text = readClipboardUtf8();
    }

    return {
      text,
      buttonLabel: isBatch ? `Copy ${tickers.length}-stock research prompt` : "Copy research prompt",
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
        { label: "Mode", value: isBatch ? `Batch (${tickers.length} stocks)` : "Full deep-dive" },
        { label: "Clipboard", value: "Ready", tone: "good" },
      ],
    };
  }

  // check_alerts.ts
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
    cwd: ROOT_DIR,
    windowsHide: true,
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
    const marketTag = (meta.region ?? "all").toLowerCase() === "all" ? "WORLD ETF" : (meta.region ?? "all").toUpperCase();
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
      detail: "Assembling the full institutional analysis prompt and copying it to your clipboard...",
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
        { label: "Mode", value: isBatch ? `Batch (${tickers.length} stocks)` : "Full deep-dive" },
        { label: "Clipboard", value: "Preparing..." },
      ],
    });
  } else {
    updateProgress({
      phase: "running",
      action,
      headline: "Checking S&P 500 & market pulse...",
      detail: "Fetching S&P 500 pullbacks, CNN Fear & Greed, and live prices for your watchlist...",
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
          sendWindowsNotification("Stonks Scan Complete", msg);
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

// --- HTTP Helpers ---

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

// --- AI JSON Extraction & Reports Storage ---

function ensureReportsDir(): void {
  if (!existsSync(REPORTS_DIR)) {
    mkdirSync(REPORTS_DIR, { recursive: true });
  }
}

function extractJsonObjectFromAiText(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Input is empty — paste the AI's JSON response first.");
  }

  const candidates: string[] = [];

  // 1. Prefer fenced ```json ... ``` blocks
  const fenceMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const m of fenceMatches) {
    if (m[1]?.trim()) candidates.push(m[1].trim());
  }

  // 2. Full trimmed text
  candidates.push(trimmed);

  // 3. Outermost { ... } slice
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try stripping trailing commas before } or ]
      try {
        const cleaned = cand.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(cleaned) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // continue to next candidate
      }
    }
  }

  throw new Error(
    "Could not find valid JSON in the pasted text. Make sure you copied the full JSON block from Gemini."
  );
}

function extractJsonValueFromAiText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Input is empty — paste the AI's JSON response first.");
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
  if (firstBracket >= 0 && lastBracket > firstBracket && (firstBrace < 0 || firstBracket < firstBrace)) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as unknown;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      try {
        const cleaned = cand.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(cleaned) as unknown;
        if (parsed && typeof parsed === "object") return parsed;
      } catch {
        // continue
      }
    }
  }

  throw new Error(
    "Could not find valid JSON in the pasted text. Make sure you copied the full JSON block from Gemini."
  );
}

function extractDeepDiveObjectsFromAiText(rawText: string): Array<Record<string, unknown>> {
  const val = extractJsonValueFromAiText(rawText);
  const isValidReport = (obj: unknown): obj is Record<string, unknown> =>
    Boolean(
      obj &&
        typeof obj === "object" &&
        !Array.isArray(obj) &&
        (obj as Record<string, unknown>).snapshot &&
        typeof (obj as Record<string, unknown>).snapshot === "object" &&
        (obj as Record<string, unknown>).verdict
    );

  if (Array.isArray(val)) {
    return val.filter(isValidReport);
  }
  if (val && typeof val === "object") {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.reports)) {
      return rec.reports.filter(isValidReport);
    }
    if (isValidReport(rec)) {
      return [rec];
    }
  }
  return [];
}

function saveSingleDeepDiveJson(parsedJson: Record<string, unknown>): DeepDiveSummary {
  const snap = parsedJson.snapshot as Record<string, unknown>;
  const verd = parsedJson.verdict as Record<string, unknown>;
  const val = (parsedJson.valuation ?? {}) as Record<string, unknown>;
  const sym = String(snap.symbol || "STOCK").trim().toUpperCase();
  const dateStr = String(snap.asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const id = safeFileId(`deep_dive_${sym}_${dateStr}`);
  const stored = {
    ...parsedJson,
    type: "stonks_deep_dive",
    savedAt: new Date().toISOString(),
  };

  ensureReportsDir();
  for (const oldExt of [".html", ".meta.json"]) {
    const oldPath = resolve(REPORTS_DIR, `${id}${oldExt}`);
    if (existsSync(oldPath)) {
      try {
        unlinkSync(oldPath);
      } catch {
        // ignore
      }
    }
  }
  writeFileSync(resolve(REPORTS_DIR, `${id}.json`), JSON.stringify(stored, null, 2) + "\n", "utf-8");
  const targetNum = Number(val.targetPrice);
  return {
    id,
    symbol: sym,
    company: String(snap.company || sym),
    asOfDate: dateStr,
    verdict: String(verd.choice || "Review"),
    polarity:
      verd.polarity === "buy" || verd.polarity === "watch" || verd.polarity === "wait"
        ? verd.polarity
        : "watch",
    targetPrice: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null,
    currency: String(snap.currency || ""),
    format: "json",
    savedAt: stored.savedAt,
  };
}

interface LastScanSkippedReport {
  date: string;
  scannedAt: string;
  region: string;
  regionLabel: string;
  totalScanned: number;
  passedCount: number;
  fallbackResolvedCount?: number;
  secFallbackCount?: number;
  skipped: SkippedTickerItem[];
}

function loadLastScanSkippedReport(): LastScanSkippedReport | null {
  if (!existsSync(SKIPPED_REPORT_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(SKIPPED_REPORT_FILE, "utf-8")) as LastScanSkippedReport;
    if (raw && Array.isArray(raw.skipped)) return raw;
  } catch {
    // ignore corrupt file
  }
  return null;
}

interface Stage2Survivor {
  symbol: string;
  name: string;
  field: string;
  verdict: "PASS" | "WATCH";
  reason: string;
}

interface Stage2Report {
  type: "stonks_stage2";
  date: string;
  savedAt: string;
  survivors: Stage2Survivor[];
}

function loadStage2Report(): Stage2Report | null {
  if (!existsSync(STAGE2_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(STAGE2_FILE, "utf-8")) as Stage2Report;
    if (raw && Array.isArray(raw.survivors)) return raw;
  } catch {
    // ignore
  }
  return null;
}

interface DeepDiveSummary {
  id: string;
  symbol: string;
  company: string;
  asOfDate: string;
  verdict: string;
  polarity: "buy" | "watch" | "wait";
  targetPrice: number | null;
  currency: string;
  format: "html" | "json";
  savedAt: string;
}

function safeFileId(str: string): string {
  return str.replace(/[^A-Za-z0-9._-]/g, "_").replace(/_+/g, "_");
}

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&middot;/gi, "·");
}

function stripHtmlTags(str: string): string {
  return decodeHtmlEntities(str.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractHtmlDocumentFromAiText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Prefer fenced ```html ... ``` blocks containing a full HTML doc
  const fenceMatches = [...trimmed.matchAll(/```(?:html|htm)?\s*([\s\S]*?)```/gi)];
  for (const m of fenceMatches) {
    const inner = (m[1] ?? "").trim();
    if (/<!doctype\s+html|<html[\s>]/i.test(inner) && /<\/html>/i.test(inner)) {
      return inner;
    }
  }

  // 2. Direct <!DOCTYPE html> ... </html> or <html ...> ... </html>
  const docMatch = trimmed.match(/(<!doctype\s+html[\s\S]*?<\/html>)/i);
  if (docMatch?.[1]) return docMatch[1].trim();

  const htmlMatch = trimmed.match(/(<html[\s\S]*?<\/html>)/i);
  if (htmlMatch?.[1]) return `<!DOCTYPE html>\n${htmlMatch[1].trim()}`;

  return null;
}

function detectCurrencyCode(text: string): string {
  if (/\bUSD\b|\$/i.test(text)) return "USD";
  if (/\bEUR\b|€/i.test(text)) return "EUR";
  if (/\bGBP\b|£/i.test(text)) return "GBP";
  if (/\bJPY\b|¥/i.test(text)) return "JPY";
  if (/\bCHF\b/i.test(text)) return "CHF";
  if (/\bCAD\b/i.test(text)) return "CAD";
  if (/\bAUD\b/i.test(text)) return "AUD";
  if (/\bINR\b|₹/i.test(text)) return "INR";
  if (/\bBRL\b|R\$/i.test(text)) return "BRL";
  if (/\bHKD\b/i.test(text)) return "HKD";
  if (/\bKRW\b|₩/i.test(text)) return "KRW";
  if (/\bTWD\b/i.test(text)) return "TWD";
  return "";
}

function extractMetadataFromTemplateHtml(html: string): Omit<DeepDiveSummary, "id" | "savedAt" | "format"> {
  const today = new Date().toISOString().slice(0, 10);

  // Extract snap cells by label
  const snapMap = new Map<string, string>();
  const snapRegex = /<div[^>]*class="[^"]*snap-cell[^"]*"[^>]*>[\s\S]*?<span[^>]*class="[^"]*snap-label[^"]*"[^>]*>([\s\S]*?)<\/span>[\s\S]*?<span[^>]*class="[^"]*snap-val[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = snapRegex.exec(html)) !== null) {
    snapMap.set(stripHtmlTags(sm[1]).toLowerCase(), stripHtmlTags(sm[2]));
  }

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Text = h1Match ? stripHtmlTags(h1Match[1]) : "";

  // Symbol
  let symbol = "";
  const tickerCell = snapMap.get("ticker / exchange") ?? "";
  if (tickerCell) {
    const firstPart = tickerCell.split(/[/|·(\s]/)[0]?.replace(/[^A-Za-z0-9.=^-]/g, "") ?? "";
    if (firstPart) symbol = firstPart.toUpperCase();
  }
  if (!symbol && h1Text) {
    const paren = h1Text.match(/\(([A-Za-z0-9.=^-]{1,12})\)/);
    if (paren?.[1]) symbol = paren[1].toUpperCase();
  }
  if (!symbol) symbol = "STOCK";

  // Company
  let company = "";
  const compCell = snapMap.get("company & hq") ?? "";
  if (compCell) {
    company = compCell.split(/[·(]/)[0]?.trim() || compCell;
  }
  if (!company && h1Text) {
    const afterDash = h1Text.split(/[—–-]\s*/).slice(1).join(" — ").trim();
    if (afterDash && !/\[Company/i.test(afterDash)) {
      company = afterDash.replace(/\s*\([^)]+\)\s*$/, "").trim();
    }
  }
  if (!company) company = symbol;

  // Date
  const dateCell = snapMap.get("date / asset type") ?? "";
  const dateMatch =
    dateCell.match(/\b(20\d{2}-\d{2}-\d{2})\b/) ||
    html.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const asOfDate = dateMatch?.[1] ?? today;

  // Verdict & Polarity
  let verdict = "Review";
  const choicesMatch = html.match(/<div[^>]*class="[^"]*verdict-choices[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (choicesMatch?.[1]) {
    const pickedMatch = choicesMatch[1].match(/<span[^>]*class="[^"]*picked[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (pickedMatch?.[1]) {
      verdict = stripHtmlTags(pickedMatch[1]).replace(/^[☑☐✓✔]\s*/, "").trim() || "Review";
    } else {
      const checkedMatch = choicesMatch[1].match(/☑\s*([^<☐]+)/);
      if (checkedMatch?.[1]) verdict = stripHtmlTags(checkedMatch[1]).trim() || "Review";
    }
  }
  let polarity: "buy" | "watch" | "wait" = "watch";
  if (/buy|dca|tranches/i.test(verdict)) polarity = "buy";
  else if (/pass|too hard|avoid/i.test(verdict)) polarity = "wait";

  // Target Price & Currency
  let targetPrice: number | null = null;
  let currency = "";
  const targetMatch = html.match(
    /Calculated Target Price<\/div>\s*<div[^>]*>([\s\S]*?)<\/div>/i
  );
  if (targetMatch?.[1]) {
    const tText = stripHtmlTags(targetMatch[1]);
    currency = detectCurrencyCode(tText);
    const numMatch = tText.match(/(\d[\d,]*(?:\.\d+)?)/);
    if (numMatch?.[1]) {
      const parsedNum = Number(numMatch[1].replace(/,/g, ""));
      if (Number.isFinite(parsedNum) && parsedNum > 0) targetPrice = parsedNum;
    }
  }
  if (!currency) {
    currency = detectCurrencyCode(snapMap.get("current price / 52w range") ?? "");
  }

  return { symbol, company, asOfDate, verdict, polarity, targetPrice, currency };
}

function renderLegacyJsonAsTemplateV13(data: Record<string, any>): string {
  let cssBlock = "";
  let headScript = "";
  let bodyScript = "";
  if (existsSync(TEMPLATE_V13_FILE)) {
    const tpl = readFileSync(TEMPLATE_V13_FILE, "utf-8");
    const styleMatch = tpl.match(/<style>[\s\S]*?<\/style>/i);
    if (styleMatch) cssBlock = styleMatch[0];
    const scripts = tpl.match(/<script>[\s\S]*?<\/script>/gi) ?? [];
    if (scripts[0]) headScript = scripts[0];
    if (scripts[1]) bodyScript = scripts[1];
  }

  const snap = data.snapshot ?? {};
  const verd = data.verdict ?? {};
  const val = data.valuation ?? {};
  const tech = data.technicals ?? {};
  const biz = data.business ?? {};
  const thesis = data.thesis ?? {};
  const fin = data.financials ?? {};
  const cap = data.capitalAllocation ?? {};
  const earn = data.earningsHistory ?? {};
  const moat = data.moatAndRisks ?? {};

  const sym = String(snap.symbol || "STOCK").toUpperCase();
  const company = String(snap.company || sym);
  const currency = String(snap.currency || "");
  const isEtf = /etf/i.test(String(snap.assetType || ""));

  const polarity = verd.polarity === "buy" || verd.polarity === "wait" ? verd.polarity : "watch";
  const accentVar =
    polarity === "buy" ? "var(--buy-ink)" : polarity === "wait" ? "var(--wait-ink)" : "var(--watch-ink)";

  const choiceRaw = String(verd.choice || "Watchlist");
  const verdictChoices = [
    { label: "Buy Now", match: /^buy\s*now$|^buy$/i },
    { label: "Buy in Tranches (DCA)", match: /tranch|dca|starter/i },
    { label: "Watchlist", match: /watch|wait/i },
    { label: "Pass", match: /^pass$/i },
    { label: 'B&M "Too Hard" Pile', match: /too hard/i, cls: "bm-pill-choice" },
  ];
  let matchedVerdict = false;
  const verdictHtml = verdictChoices
    .map((vc) => {
      const picked = !matchedVerdict && vc.match.test(choiceRaw);
      if (picked) matchedVerdict = true;
      const cls = [vc.cls || "", picked ? "picked" : ""].filter(Boolean).join(" ");
      const style = picked ? ` style="color: ${accentVar};"` : "";
      return `<span${cls ? ` class="${cls}"` : ""}${style}>${picked ? "☑" : "☐"} ${escapeHtml(vc.label)}</span>`;
    })
    .join("\n          ");

  const regimeRaw = String(verd.regime || "");
  const regimes = [
    {
      title: "Real Floor Is Forming (Contrarian Accumulation)",
      desc: "Strong fundamentals in Buy Zone, selling decelerating (Decel. Down), Fear/Extreme Fear — start staged tranches.",
      match: /floor|contrarian/i,
    },
    {
      title: "Confirmed Uptrend & Reclaim (Momentum Entry)",
      desc: "Quality business in Buy/Starter Zone with bullish SMAs, holding trendline, and upward momentum.",
      match: /uptrend|momentum/i,
    },
    {
      title: "Falling Knife — Wait for Base / Reclaim",
      desc: "Fundamentals intact, but accelerating downward (Accel. Down) below key MAs (Red Gate) — wait for stabilization.",
      match: /knife/i,
    },
    {
      title: "Wonderful Business, Overpriced — Wait",
      desc: "Passes B&M moat & quality hurdles, but in Wait Zone (> +10% above Target) or Greed — set price alert.",
      match: /overpriced/i,
    },
    {
      title: "Value Trap / Peak-Cycle Risk — Avoid",
      desc: "Cheap headline multiples mask deteriorating fundamentals, weak Owner Earnings, heavy debt/SBC, or peak margins.",
      match: /trap|peak/i,
    },
    {
      title: '"Too Hard" Pile / Thesis Broken — Pass',
      desc: "Outside Circle of Competence, unpredictable 10-year durability, or Thesis-Broken triggers already active.",
      match: /too hard|broken/i,
    },
  ];
  const regimeHtml = regimes
    .map((rg) => {
      const sel = rg.match.test(regimeRaw);
      const borderStyle = sel ? ` style="border-color: ${accentVar};"` : "";
      const titleStyle = sel ? ` style="color: ${accentVar};"` : "";
      return `<div class="regime-opt ${sel ? "selected" : "dimmed"}"${borderStyle}>
          <strong${titleStyle}>${sel ? "☑" : "☐"} ${escapeHtml(rg.title)}</strong>
          <em>${escapeHtml(rg.desc)}</em>
        </div>`;
    })
    .join("\n        ");

  const triggers = Array.isArray(verd.thesisBrokenTriggers) ? verd.thesisBrokenTriggers : [];
  const triggersHtml = triggers.length
    ? triggers.map((t: string, i: number) => `${i + 1}. ${escapeHtml(t)}`).join("<br>")
    : "—";

  const gates = verd.gates ?? {};
  const volTier = String(val.volatilityTier || "");
  const volLow = /low/i.test(volTier);
  const volMod = /moderate/i.test(volTier);
  const volHigh = /high/i.test(volTier);

  const qp = String(val.bmQualityPrice || "");
  const peers = Array.isArray(val.peers) ? val.peers : [];
  const peersRowsHtml = peers
    .map(
      (p: any) => `<tr${p.isTarget ? ' class="target-row"' : ""}>
            <td>${escapeHtml(p.name || "—")}</td>
            <td>${escapeHtml(p.ttmPe || "—")}</td>
            <td>${escapeHtml(p.fwdPe || "—")}</td>
            <td>${escapeHtml(p.evEbit || "—")}</td>
            <td>${escapeHtml(p.ps || "—")}</td>
            <td>${escapeHtml(p.pfcf || "—")}</td>
            <td>${escapeHtml(p.notes || (p.isTarget ? "Target company" : "—"))}</td>
          </tr>`
    )
    .join("\n          ");

  const az = val.actionZones ?? {};
  const trendRaw = String(tech.trendline || "");
  const supGate = String(tech.supportGate || "");
  const momRaw = String(tech.momentum || "");
  const ret = tech.returns ?? {};
  const pa = tech.priceAction ?? {};

  const retCls = (v: unknown) => {
    const s = String(v || "").trim();
    if (s.startsWith("+")) return "pos";
    if (s.startsWith("-")) return "neg";
    return "";
  };

  const segs = Array.isArray(biz.segments) ? biz.segments : [];
  const segRowsHtml = segs
    .map(
      (s: any) => `<tr>
          <td><strong>${escapeHtml(s.name || "—")}</strong>${s.share ? `<span class="sub-hint">${escapeHtml(s.share)}</span>` : ""}</td>
          <td>${escapeHtml(s.status || [s.growth, s.margin].filter(Boolean).join(" · ") || "—")}</td>
          <td>${escapeHtml(s.reality || s.notes || "—")}</td>
        </tr>`
    )
    .join("\n        ");

  const bullLis = (Array.isArray(thesis.bull) ? thesis.bull : [])
    .map((b: string) => `<li style="color: var(--ink);">${escapeHtml(b)}</li>`)
    .join("\n            ");
  const bearLis = (Array.isArray(thesis.bear) ? thesis.bear : [])
    .map((b: string) => `<li style="color: var(--ink);">${escapeHtml(b)}</li>`)
    .join("\n            ");

  // Section 1 gates (support v2 object with Yes/No checkboxes & legacy string)
  const gate10 = gates.tenYearClosure;
  const gate10IsObj = gate10 && typeof gate10 === "object";
  const gate10Ans = gate10IsObj ? String(gate10.answer || "") : String(gate10 || "");
  const gate10Note = gate10IsObj ? String(gate10.note || "") : String(gate10 || "—");
  const gate10Yes = /^yes\b/i.test(gate10Ans);
  const gate10No = /^no\b/i.test(gate10Ans);

  const gate20 = gates.drop20Sanity;
  const gate20IsObj = gate20 && typeof gate20 === "object";
  const gate20Ans = gate20IsObj ? String(gate20.answer || "") : String(gate20 || "");
  const gate20Note = gate20IsObj ? String(gate20.note || "") : String(gate20 || "—");
  const gate20Yes = /^yes\b|^buy\b/i.test(gate20Ans);
  const gate20No = /^no\b|^panic\b/i.test(gate20Ans);

  const gateFg = gates.macroFearGreed;
  const gateFgIsObj = gateFg && typeof gateFg === "object";
  const fgZone = gateFgIsObj ? String(gateFg.zone || "") : "";
  const gateFgHtml = gateFgIsObj
    ? `<span><strong>Global Fear &amp; Greed Index${gateFg.date ? ` (${escapeHtml(gateFg.date)})` : ""}:</strong> <strong>${escapeHtml(gateFg.score || "—")}</strong>${gateFg.note ? ` <em>(${escapeHtml(gateFg.note)})</em>` : ""}</span>
          <span>${/ext.*fear/i.test(fgZone) ? "☑" : "☐"} Ext. Fear &nbsp; ${/^fear$/i.test(fgZone) ? "☑" : "☐"} Fear &nbsp; ${/neutral/i.test(fgZone) ? "☑" : "☐"} Neutral &nbsp; ${/^greed$/i.test(fgZone) ? "☑" : "☐"} Greed &nbsp; ${/ext.*greed/i.test(fgZone) ? "☑" : "☐"} Ext. Greed</span>`
    : `<span><strong>Global Fear &amp; Greed Index:</strong> ${escapeHtml(gateFg || "—")}</span>`;

  // Section 2 Cash / Book Floor + Peers 7th column
  const peersRowsV2Html = peers
    .map(
      (p: any) => `<tr${p.isTarget ? ' class="target-row"' : ""}>
            <td>${escapeHtml(p.name || "—")}</td>
            <td>${escapeHtml(p.ttmPe || "—")}</td>
            <td>${escapeHtml(p.fwdPe || "—")}</td>
            <td>${escapeHtml(p.evEbit || "—")}</td>
            <td>${escapeHtml(p.ps || "—")}</td>
            <td>${escapeHtml(p.pfcf || "—")}</td>
            <td>${escapeHtml(p.context || p.notes || (p.isTarget ? "Target company" : "—"))}</td>
          </tr>`
    )
    .join("\n          ");

  // Section 3 Technicals (support v2 explicit status fields & v1 strings)
  const trendReading = String(tech.trendlineReading || tech.trendline || "—");
  const trendStatus = String(tech.trendlineStatus || tech.trendline || "");
  const smaReading = String(tech.smaRsiReading || tech.movingAveragesRsi || "—");
  const smaStatus = String(tech.smaStatus || tech.movingAveragesRsi || "");
  const supReading = String(tech.supportReading || tech.supportNote || "—");
  const momReading = String(tech.momentumReading || tech.momentumDetail || "—");
  const momStatus = String(tech.momentumStatus || tech.momentum || "");

  // Section 4 Circle of Competence (support v2 Yes/No grid & v1 string)
  const hasCircleV2 = Boolean(biz.circleSimple || biz.circleDurable);
  const circleHtml = hasCircleV2
    ? `<div class="bm-inline-grid">
        <div><strong>1. Simple &amp; Understandable?</strong><br>${/^yes/i.test(String(biz.circleSimple || "")) ? "☑" : "☐"} Yes — Inside Circle &nbsp;&nbsp; ${/^no/i.test(String(biz.circleSimple || "")) ? "☑" : "☐"} No — &quot;Too Hard&quot; Pile${biz.circleSimpleNote ? `<span class="sub-hint">${escapeHtml(biz.circleSimpleNote)}</span>` : ""}</div>
        <div><strong>2. 10-Year Durability?</strong><br>${/^yes/i.test(String(biz.circleDurable || "")) ? "☑" : "☐"} Yes — Predictable &nbsp;&nbsp; ${/^no/i.test(String(biz.circleDurable || "")) ? "☑" : "☐"} Uncertain / High Disruption Risk${biz.circleDurableNote ? `<span class="sub-hint">${escapeHtml(biz.circleDurableNote)}</span>` : ""}</div>
      </div>`
    : `<div>${escapeHtml(biz.circleOfCompetence || "—")}</div>`;

  // Section 6 Financial rows (full 9 v2 rows OR 4 v1 summary rows) + 4 B&M rows
  const fm = fin.metrics && typeof fin.metrics === "object" ? fin.metrics : null;
  const finMetricRowsHtml = fm
    ? [
        [
          `Latest Period Consolidated Revenue${fin.periodEnded ? `<span class="sub-hint">(Period ended: ${escapeHtml(fin.periodEnded)})</span>` : ""}`,
          fm.revenue,
        ],
        ["Core Segment / ARR / Guidance Outlook", fm.coreSegmentGuidance],
        ["Latest Period GAAP Net Income / EPS", fm.gaapNetIncomeEps],
        ["Gross &amp; Operating Margins", fm.margins],
        ["Trailing 12-Month Net Income / FCF", fm.ttmNetIncomeFcf],
        [
          `<strong>Earnings Quality: Cash Conv. &amp; GAAP Gap</strong><span class="sub-hint">3–5Y FCF/NI ≥ 80%, WC/Receivables &amp; GAAP vs. Non-GAAP EPS</span>`,
          fm.earningsQuality,
        ],
        ["Total Cash &amp; Working Capital", fm.cashAndWorkingCapital],
        [
          `<strong>Debt, Net Debt/EBITDA &amp; Maturity Wall</strong><span class="sub-hint">Target Net Debt/EBITDA &lt; 2.0–2.5x; IFRS 16 leases &amp; refi wall</span>`,
          fm.debtAndMaturity,
        ],
        [
          `<strong>Next Report &amp; 3M/6M EPS Revisions</strong><span class="sub-hint">Report date, consensus est. &amp; forward EPS/Rev revision trend (↑/↓)</span>`,
          fm.nextReportRevisions,
        ],
      ]
        .map(
          ([labelHtml, row]: [string, any]) =>
            `<tr><td>${labelHtml}</td><td>${escapeHtml(row?.figure || "—")}</td><td>${escapeHtml(row?.context || "—")}</td></tr>`
        )
        .join("\n        ")
    : `<tr><td><strong>Latest Period &amp; TTM Performance</strong></td><td>Reported</td><td>${escapeHtml(fin.latestPeriod || "—")}</td></tr>
        <tr><td><strong>Earnings Quality: Cash Conv. &amp; GAAP Gap</strong></td><td>Check</td><td>${escapeHtml(fin.earningsQuality || "—")}</td></tr>
        <tr><td><strong>Debt, Net Debt/EBITDA &amp; Maturity Wall</strong></td><td>Balance Sheet</td><td>${escapeHtml(fin.balanceSheet || "—")}</td></tr>
        <tr><td><strong>Next Report &amp; 3M/6M EPS Revisions</strong></td><td>Catalyst</td><td>${escapeHtml(fin.nextEarningsAndRevisions || "—")}</td></tr>`;

  const bmScorecard = Array.isArray(fin.bmScorecard) ? fin.bmScorecard : [];
  const bmScoreRowsHtml = bmScorecard
    .map((row: any) => {
      const g = String(row.grade || "WATCH").toUpperCase();
      const gCls = g === "PASS" ? "pos" : g === "FAIL" ? "neg" : "watch";
      const figTxt = row.figure ? `${g} · ${row.figure}` : g;
      return `<tr class="bm-row">
          <td><span class="bm-badge">B&amp;M</span><strong>${escapeHtml(row.criterion || "")}</strong></td>
          <td class="${gCls}"><strong>${escapeHtml(figTxt)}</strong></td>
          <td>${escapeHtml(row.detail || "")}</td>
        </tr>`;
    })
    .join("\n        ");

  const reactions = Array.isArray(earn.reactions) ? earn.reactions : [];
  const earnRowsHtml = reactions
    .map((rx: any) => {
      const mv = String(rx.movePct || "—");
      const qLabel = rx.quarterAndDate || [rx.quarter, rx.date].filter(Boolean).join(" · ") || "—";
      return `<tr>
          <td>${escapeHtml(qLabel)}</td>
          <td class="${retCls(mv)}">${escapeHtml(mv)}</td>
          <td>${escapeHtml(rx.trigger || "—")}</td>
        </tr>`;
    })
    .join("\n        ");

  const moatSources = Array.isArray(moat.moatSources) ? moat.moatSources.map((s: string) => s.toLowerCase()) : [];
  const hasMoat = (k: string) => moatSources.some((m: string) => m.includes(k));
  const sentRating = String(moat.sentimentRating || "");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pre-Investment Deep-Dive Worksheet — ${escapeHtml(company)} (${escapeHtml(sym)})</title>
  ${cssBlock}
  ${headScript}
</head>
<body>
<main class="document">

  <header class="topbar">
    <h1>Pre-Investment Deep-Dive Worksheet — ${escapeHtml(company)} (${escapeHtml(sym)})</h1>
    <div class="topbar-right">
      <div class="bm-legend">
        <span class="bm-badge">B&amp;M</span>
        <span>Buffett &amp; Munger quality, moat &amp; valuation filters</span>
      </div>
      <button type="button" class="theme-toggle" id="themeToggle" aria-label="Toggle light or dark mode">
        <span id="themeIcon">☀</span>
        <span id="themeLabel">Light Mode</span>
      </button>
    </div>
  </header>

  <section class="snapshot-grid">
    <div class="snap-cell"><span class="snap-label">Company &amp; HQ</span><span class="snap-val">${escapeHtml(company)}${snap.hq ? " · " + escapeHtml(snap.hq) : ""}</span></div>
    <div class="snap-cell"><span class="snap-label">Ticker / Exchange</span><span class="snap-val">${escapeHtml(sym)}${snap.exchange ? " / " + escapeHtml(snap.exchange) : ""}</span></div>
    <div class="snap-cell"><span class="snap-label">Founded / IPO (Public)</span><span class="snap-val">${escapeHtml(snap.foundedOrIpo || "—")}</span></div>
    <div class="snap-cell"><span class="snap-label">Date / Asset Type</span><span class="snap-val">${isEtf ? "☐ Stock &nbsp; ☑ ETF" : "☑ Stock &nbsp; ☐ ETF"} &nbsp;|&nbsp; ${escapeHtml(snap.asOfDate || "")}</span></div>

    <div class="snap-cell"><span class="snap-label">Country &amp; Sector</span><span class="snap-val">${escapeHtml(snap.sector || "—")}</span></div>
    <div class="snap-cell"><span class="snap-label">Current Price / 52W Range</span><span class="snap-val">${escapeHtml(snap.currentPrice !== undefined ? `${snap.currentPrice} ${currency}`.trim() : "—")} / ${escapeHtml(snap.range52w || "—")}</span></div>
    <div class="snap-cell"><span class="snap-label">Market Cap / Avg Vol</span><span class="snap-val">${escapeHtml(snap.marketCap || "—")} / ${escapeHtml(snap.avgVolume || "—")}</span></div>
    <div class="snap-cell"><span class="snap-label">Key Multiples</span><span class="snap-val">${escapeHtml(snap.multiplesSummary || "—")}</span></div>
  </section>

  <section class="sec">
    <h2>1. Executive Verdict, Regime &amp; Action Plan <span class="sec-tag">Read First — Decision Gate</span></h2>
    <div class="panel">
      <div class="verdict-bar">
        <span class="v-title">Checklist Verdict</span>
        <div class="verdict-choices">
          ${verdictHtml}
        </div>
      </div>

      <div class="regime-grid">
        ${regimeHtml}
      </div>

      <div class="synthesis-line">
        <strong>Bottom-Line Synthesis (Master Conclusion):</strong> ${escapeHtml(verd.synthesis || "—")}
      </div>

      <div class="kv-grid">
        <div class="lbl">Planned Allocation</div><div>${escapeHtml(verd.plannedAllocation || "—")}</div>
        <div class="lbl">Time Horizon</div><div>${escapeHtml(verd.timeHorizon || "—")}</div>
        <div class="lbl">Next Major Catalyst</div><div class="full">${escapeHtml(verd.nextCatalyst || "—")}</div>
        <div class="lbl tall">Thesis-Broken Triggers<span class="sub-hint">(When to sell / walk away)</span></div>
        <div class="full tall">${triggersHtml}</div>
      </div>

      <div class="gates-stack">
        <div class="gate-item gate-bm">
          <span><span class="bm-badge">B&amp;M</span><strong>10-Year Market Closure Test:</strong> ${escapeHtml(gate10Note)}</span>
          <strong>${gate10Yes ? "☑" : "☐"} Yes &nbsp;&nbsp; ${gate10No ? "☑" : "☐"} No</strong>
        </div>
        <div class="gate-item gate-sanity">
          <span><strong>20% Drop Sanity Check:</strong> ${escapeHtml(gate20Note)}</span>
          <strong>${gate20Yes ? "☑" : "☐"} Yes &nbsp;&nbsp; ${gate20No ? "☑" : "☐"} No</strong>
        </div>
        <div class="gate-item gate-macro">
          ${gateFgHtml}
        </div>
      </div>
    </div>
  </section>

  <section class="sec">
    <h2>2. Valuation, Peer Multiples &amp; Action Zones <span class="sec-tag">Margin of Safety</span></h2>
    <div class="vol-bar">
      <strong>Volatility Tier (Beta: ${escapeHtml(val.beta5y || "—")}):</strong>
      <span>${volLow ? "☑" : "☐"} Low (&lt; 1.0): 10–15% off</span>
      <span>${volMod ? "☑" : "☐"} Moderate (1.0–1.5): 15–25% off</span>
      <span>${volHigh ? "☑" : "☐"} High (&gt; 1.5): 25–35%+ off</span>
    </div>

    <div class="val-grid">
      <div class="lbl">Anchor Price &amp; Discount %</div><div class="val">${escapeHtml(val.fairValueAnchor !== undefined ? `${val.fairValueAnchor} ${currency}`.trim() : "—")}${val.anchorSource ? ` (${escapeHtml(val.anchorSource)})` : ""} / ${escapeHtml(val.discountPct !== undefined ? `${val.discountPct}% off` : "—")}</div>
      <div class="lbl">Calculated Target Price</div><div class="val"><strong>${escapeHtml(val.targetPrice !== undefined ? `${val.targetPrice} ${currency}`.trim() : "—")}</strong></div>
      <div class="lbl">Current vs. Target (%)</div><div class="val">${escapeHtml(val.currentVsTargetPct !== undefined ? `${val.currentVsTargetPct > 0 ? "+" : ""}${val.currentVsTargetPct}% vs. Target` : "—")}</div>
      <div class="lbl">Cash / Book Floor per Share</div><div class="val">${escapeHtml(val.cashPerShare || val.bvps ? `Cash: ${val.cashPerShare || "—"} · BVPS: ${val.bvps || "—"}` : "—")}</div>
      <div class="lbl">Implied Growth (Reverse DCF)</div><div class="val">${escapeHtml(val.reverseDcfImpliedGrowth || "—")}</div>
      <div class="lbl">Enterprise Value (EV)</div><div class="val">${escapeHtml(val.enterpriseValue || "—")}</div>
    </div>

    <div class="bm-val-grid">
      <div class="bm-lbl"><span class="bm-badge">B&amp;M</span> Owner Earnings Yield</div>
      <div>${escapeHtml(val.bmOwnerEarningsYield || "—")}</div>
      <div class="bm-lbl"><span class="bm-badge">B&amp;M</span> Quality / Price</div>
      <div>${/wonderful/i.test(qp) ? "☑" : "☐"} Wonderful @ Fair &nbsp; ${/cigar/i.test(qp) ? "☑" : "☐"} Cigar Butt &nbsp; ${/overpriced/i.test(qp) ? "☑" : "☐"} Overpriced</div>
    </div>

    <div class="multiples-wrap">
      <table class="multiples-table">
        <thead>
          <tr>
            <th>Multiples vs. History &amp; Peers</th>
            <th>TTM P/E</th>
            <th>Fwd P/E</th>
            <th>EV/EBIT</th>
            <th>P/S</th>
            <th>P/FCF</th>
            <th>Margin / ROIC &amp; Relative Context</th>
          </tr>
        </thead>
        <tbody>
          ${peersRowsV2Html}
        </tbody>
      </table>
    </div>

    <table class="zones">
      <thead><tr><th>Action Zone</th><th>Price Range</th><th>Disciplined Action Rule</th></tr></thead>
      <tbody>
        <tr><td class="buy">Buy Zone${az.currentZone === "buy" ? " (CURRENT)" : ""}</td><td>${escapeHtml(az.buyZone || "—")}</td><td>${escapeHtml(az.buyRule || "Full margin of safety met. Execute staged entry (cap at 25% starter if Technical Gate is Red).")}</td></tr>
        <tr><td class="watch">Watch / Starter Zone${az.currentZone === "watch" ? " (CURRENT)" : ""}</td><td>${escapeHtml(az.watchZone || "—")}</td><td>${escapeHtml(az.watchRule || "Wait for pullback into Buy Zone or confirmed 50-DMA reclaim before scaling in.")}</td></tr>
        <tr><td class="wait">Wait Zone${az.currentZone === "wait" ? " (CURRENT)" : ""}</td><td>${escapeHtml(az.waitZone || "—")}</td><td>${escapeHtml(az.waitRule || "Insufficient margin of safety. Do not chase — set price alert and wait.")}</td></tr>
      </tbody>
    </table>

    <div class="sec-conclusion">
      <strong>Section 2 Conclusion (Valuation):</strong> ${escapeHtml(val.conclusion || "—")}
    </div>
  </section>

  <div class="page-break"></div>

  <section class="sec">
    <h2>3. Technical Timing, Momentum &amp; Price Chart <span class="sec-tag">Entry Discipline</span></h2>
    <table class="tech-table">
      <thead><tr><th>Technical Timing Filter</th><th>Current Reading / Key Levels</th><th>Status</th></tr></thead>
      <tbody>
        <tr><td><strong>Primary Trendline</strong></td><td>${escapeHtml(trendReading)}</td><td>${/holding/i.test(trendStatus) ? "☑" : "☐"} Holding &nbsp; ${/broken/i.test(trendStatus) ? "☑" : "☐"} Broken</td></tr>
        <tr><td><strong>50-Day &amp; 200-Day SMA</strong></td><td>${escapeHtml(smaReading)}</td><td>${/bullish/i.test(smaStatus) ? "☑" : "☐"} Bullish &nbsp; ${/bearish|below/i.test(smaStatus) ? "☑" : "☐"} Bearish</td></tr>
        <tr><td><strong>Support / Reclaim Gate</strong></td><td>${escapeHtml(supReading)}</td><td>${/green/i.test(supGate) ? "☑" : "☐"} Green &nbsp; ${/yellow/i.test(supGate) ? "☑" : "☐"} Yellow &nbsp; ${/red/i.test(supGate) ? "☑" : "☐"} Red</td></tr>
        <tr>
          <td><strong>Trend Momentum (Accel / Decel)</strong><span class="sub-hint">1M % vs. 3M÷3 &amp; 6M÷6 monthly pace</span></td>
          <td>${escapeHtml(momReading)}</td>
          <td>${/accel.*up/i.test(momStatus) ? "☑" : "☐"} Accel. Up &nbsp; ${/decel.*up/i.test(momStatus) ? "☑" : "☐"} Decel. Up<br>${/decel.*down/i.test(momStatus) ? "☑" : "☐"} Decel. Down &nbsp; ${/accel.*down/i.test(momStatus) ? "☑" : "☐"} Accel. Down</td>
        </tr>
      </tbody>
    </table>

    <div class="returns-strip">
      <div><span>1Y Return</span><strong class="${retCls(ret.y1)}">${escapeHtml(ret.y1 || "—")}</strong></div>
      <div><span>3Y Return</span><strong class="${retCls(ret.y3)}">${escapeHtml(ret.y3 || "—")}</strong></div>
      <div><span>5Y Return</span><strong class="${retCls(ret.y5)}">${escapeHtml(ret.y5 || "—")}</strong></div>
    </div>

    <div class="chart-placeholder">
      <strong>Price Action Summary</strong>
      <span>ATH: ${escapeHtml(pa.ath || "—")} → 52W High: ${escapeHtml(pa.high52w || "—")} → 52W Low: ${escapeHtml(pa.low52w || "—")} → Current: ${escapeHtml(snap.currentPrice !== undefined ? `${snap.currentPrice} ${currency}`.trim() : "—")} (${escapeHtml(pa.offAthPct || "—")} off ATH)</span>
      ${ret.alpha5y ? `<span>5Y Alpha vs. S&amp;P 500: <strong class="${retCls(ret.alpha5y)}">${escapeHtml(ret.alpha5y)}</strong></span>` : ""}
    </div>

    <div class="sec-conclusion">
      <strong>Section 3 Conclusion (Technicals):</strong> ${escapeHtml(tech.conclusion || "—")}
    </div>
  </section>

  <section class="sec">
    <h2>4. Business Overview, Circle of Competence &amp; Segments <span class="sec-tag">What You Own</span></h2>
    <div class="writing-area">
      <p><strong>Overview &amp; Stage:</strong> ${escapeHtml(biz.overviewAndStage || biz.summary || "—")}</p>
      <p><strong>Business Model &amp; Core Question:</strong> ${escapeHtml(biz.modelAndCoreQuestion || biz.coreQuestion || "—")}</p>
    </div>

    <div class="bm-box">
      <div class="bm-box-title"><span class="bm-badge">B&amp;M</span> Circle of Competence &amp; 10-Year Predictability Gate</div>
      ${circleHtml}
    </div>

    <table class="seg-table">
      <thead><tr><th>Business Segment / Asset</th><th>Current Status</th><th>Operational Reality, Customers &amp; Key Milestones</th></tr></thead>
      <tbody>
        ${segRowsHtml}
      </tbody>
    </table>

    <div class="etf-strip">
      <strong>Optional ETF Check:</strong>
      <span>${escapeHtml(biz.etfCheck || "N/A — Individual Stock (Skipped)")}</span>
    </div>

    <div class="sec-conclusion">
      <strong>Section 4 Conclusion (Business Engine):</strong> ${escapeHtml(biz.conclusion || "—")}
    </div>
  </section>

  <section class="sec">
    <h2>5. Bull vs. Bear Thesis &amp; Munger's Inversion Test <span class="sec-tag">Catalysts &amp; Failure Modes</span></h2>
    <div class="thesis-grid">
      <div>
        <h3>Bull Case — Why It Could Go Up (Catalysts)</h3>
        <div class="thesis-body">
          <ul>
            ${bullLis}
          </ul>
        </div>
      </div>
      <div>
        <h3>Bear Case — Why It Could Go Down (Key Risks)</h3>
        <div class="thesis-body">
          <ul>
            ${bearLis}
          </ul>
        </div>
      </div>
    </div>

    <div class="bm-box">
      <div class="bm-box-title"><span class="bm-badge">B&amp;M</span> Munger's Inversion Test ("Invert, Always Invert")</div>
      <div style="font-size: 8.9px; color: var(--bm-body);">${escapeHtml(thesis.inversionTest || "—")}</div>
    </div>

    <div class="sec-conclusion">
      <strong>Section 5 Conclusion (Risk/Reward Asymmetry):</strong> ${escapeHtml(thesis.conclusion || "—")}
    </div>
  </section>

  <div class="page-break"></div>

  <section class="sec">
    <h2>6. Financial Health &amp; Buffett/Munger Quality Scorecard <span class="sec-tag">Numbers &amp; Balance Sheet</span></h2>
    <table class="fin-table">
      <thead><tr><th>Financial Metric</th><th>Latest Figure</th><th>Context, YoY/QoQ Trend &amp; One-Time Items</th></tr></thead>
      <tbody>
        ${finMetricRowsHtml}
        ${bmScoreRowsHtml}
      </tbody>
    </table>

    <div class="sec-conclusion">
      <strong>Section 6 Conclusion (Financial Strength &amp; Revisions):</strong> ${escapeHtml(fin.conclusion || "—")}
    </div>
  </section>

  <section class="sec">
    <h2>7. Capital Structure &amp; Allocation <span class="sec-tag">Dilution, Buybacks &amp; M&amp;A</span></h2>
    <table class="two-col-table">
      <thead><tr><th>Capital Allocation Factor</th><th>Findings / Data</th></tr></thead>
      <tbody>
        <tr>
          <td><strong>Share Count Trend, Splits, Buybacks &amp; SBC</strong><span class="sub-hint">3–5Y share count trend, reverse splits, active buybacks, dividend yield &amp; SBC dilution</span></td>
          <td>${escapeHtml(cap.shareStructureAndSbc || [cap.shareCountAndSplits, cap.buybacks, cap.dividends, cap.sbcPct].filter(Boolean).join(" | ") || "—")}</td>
        </tr>
        <tr class="bm-row">
          <td><span class="bm-badge">B&amp;M</span><strong>$1 Retained Earnings Test &amp; M&amp;A Discipline</strong><span class="sub-hint">Has every $1 retained created ≥ $1 in market value over 5–10 yrs? Buybacks below intrinsic value?</span></td>
          <td>${escapeHtml(cap.retainedEarningsAndMa || cap.retainedEarningsTest || "—")}</td>
        </tr>
      </tbody>
    </table>

    <div class="sec-conclusion">
      <strong>Section 7 Conclusion (Capital Allocation):</strong> ${escapeHtml(cap.conclusion || "—")}
    </div>
  </section>

  <div class="page-break"></div>

  <section class="sec">
    <h2>8. Last 5 Quarterly Earnings Reactions &amp; Drawdown History <span class="sec-tag">Market Behavior</span></h2>
    <table class="earnings-table">
      <thead><tr><th>Quarter / Report Date</th><th>Post-Earnings Move</th><th>Primary Trigger (Beat/Miss, Forward Guidance, News)</th></tr></thead>
      <tbody>
        ${earnRowsHtml}
      </tbody>
    </table>
    <table class="two-col-table" style="margin-top: 4px;">
      <tbody>
        <tr>
          <td><strong>Drawdowns &amp; Recovery History</strong></td>
          <td>${escapeHtml(earn.drawdowns || "—")}</td>
        </tr>
      </tbody>
    </table>

    <div class="sec-conclusion">
      <strong>Section 8 Conclusion (Earnings &amp; Drawdown Pattern):</strong> ${escapeHtml(earn.conclusion || "—")}
    </div>
  </section>

  <section class="sec">
    <h2>9. Moat, Customer Sentiment, Governance &amp; External Risks <span class="sec-tag">Durability &amp; Headwinds</span></h2>
    <table class="two-col-table">
      <thead><tr><th>Due Diligence Factor</th><th>Findings / Data</th></tr></thead>
      <tbody>
        <tr class="bm-row">
          <td><span class="bm-badge">B&amp;M</span><strong>Moat, Pricing Power &amp; Concentration</strong></td>
          <td>${hasMoat("brand") ? "☑" : "☐"} Brand &nbsp; ${hasMoat("switch") ? "☑" : "☐"} Switching Costs &nbsp; ${hasMoat("network") ? "☑" : "☐"} Network &nbsp; ${hasMoat("cost") || hasMoat("scale") ? "☑" : "☐"} Cost/Scale<br>${escapeHtml(moat.moatDetail || "—")}</td>
        </tr>
        <tr class="bm-row">
          <td><span class="bm-badge">B&amp;M</span><strong>Customer / User Sentiment &amp; Product Love</strong></td>
          <td>${/beloved/i.test(sentRating) ? "☑" : "☐"} Beloved &nbsp;&nbsp; ${/mixed|utility/i.test(sentRating) ? "☑" : "☐"} Mixed / Utility &nbsp;&nbsp; ${/resent/i.test(sentRating) ? "☑" : "☐"} Resented<br>${escapeHtml(moat.sentimentDetail || "—")}</td>
        </tr>
        <tr class="bm-row">
          <td><span class="bm-badge">B&amp;M</span><strong>Management Integrity, Candor &amp; Insiders</strong></td>
          <td>${escapeHtml(moat.governanceAndInsiders || "—")}</td>
        </tr>
        <tr>
          <td><strong>Institutional, Street Coverage &amp; Short Interest</strong></td>
          <td>${escapeHtml(moat.streetAndShorts || "—")}</td>
        </tr>
        <tr>
          <td><strong>Government, Policy &amp; Regulatory Risk</strong></td>
          <td>${escapeHtml(moat.regulatoryRisk || "—")}</td>
        </tr>
      </tbody>
    </table>

    <div class="sec-conclusion">
      <strong>Section 9 Conclusion (Moat, Sentiment &amp; Risk Cap):</strong> ${escapeHtml(moat.conclusion || "—")}
    </div>
  </section>

</main>
${bodyScript}
</body>
</html>`;
}

function listDeepDiveReports(): DeepDiveSummary[] {
  ensureReportsDir();
  const files = readdirSync(REPORTS_DIR);
  const byId = new Map<string, DeepDiveSummary>();

  // 1. HTML reports (Template v13 filled HTML — primary format)
  for (const file of files.filter((f) => f.startsWith("deep_dive_") && f.endsWith(".html"))) {
    try {
      const id = file.slice(0, -".html".length);
      const metaPath = resolve(REPORTS_DIR, `${id}.meta.json`);
      if (existsSync(metaPath)) {
        const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as DeepDiveSummary;
        byId.set(id, { ...meta, id, format: "html" });
      } else {
        const html = readFileSync(resolve(REPORTS_DIR, file), "utf-8");
        const parsed = extractMetadataFromTemplateHtml(html);
        byId.set(id, {
          ...parsed,
          id,
          format: "html",
          savedAt: parsed.asOfDate || new Date().toISOString(),
        });
      }
    } catch {
      // skip invalid file
    }
  }

  // 2. Legacy JSON reports (auto-rendered into Template v13 layout on view)
  for (const file of files.filter(
    (f) => f.startsWith("deep_dive_") && f.endsWith(".json") && !f.endsWith(".meta.json")
  )) {
    try {
      const id = file.slice(0, -".json".length);
      if (byId.has(id)) continue;
      const fullPath = resolve(REPORTS_DIR, file);
      const data = JSON.parse(readFileSync(fullPath, "utf-8")) as Record<string, any>;
      const snap = data.snapshot ?? {};
      const verd = data.verdict ?? {};
      const val = data.valuation ?? {};
      const polarity =
        verd.polarity === "buy" || verd.polarity === "watch" || verd.polarity === "wait"
          ? verd.polarity
          : "watch";
      const targetNum = Number(val.targetPrice);
      byId.set(id, {
        id,
        symbol: String(snap.symbol || "UNKNOWN").toUpperCase(),
        company: String(snap.company || snap.symbol || file),
        asOfDate: String(snap.asOfDate || ""),
        verdict: String(verd.choice || "Review"),
        polarity,
        targetPrice: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null,
        currency: String(snap.currency || ""),
        format: "json",
        savedAt: String(data.savedAt || snap.asOfDate || ""),
      });
    } catch {
      // skip invalid file
    }
  }

  const items = [...byId.values()];
  items.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return items;
}

// --- Stock Comparison Prompt Builder & Saved Comparisons ---

interface ComparisonSummary {
  id: string;
  date: string;
  symbols: string[];
  focus: string;
  verdictType: string;
  winnerSymbol: string;
  headline: string;
  savedAt: string;
}

function htmlReportToCleanText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(tr|p|div|h1|h2|h3|h4|li|section|header)>/gi, "\n")
      .replace(/<\/(td|th)>/gi, " | ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\|\s*/g, " | ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function loadReadableDeepDive(id: string): { summary: DeepDiveSummary; content: string } | null {
  const safeId = safeFileId(id);
  const summary = listDeepDiveReports().find((r) => r.id === safeId);
  if (!summary) return null;

  const htmlPath = resolve(REPORTS_DIR, `${safeId}.html`);
  const jsonPath = resolve(REPORTS_DIR, `${safeId}.json`);
  if (existsSync(htmlPath)) {
    const rawHtml = readFileSync(htmlPath, "utf-8");
    return { summary, content: htmlReportToCleanText(rawHtml) };
  }
  if (existsSync(jsonPath)) {
    const rawJson = JSON.parse(readFileSync(jsonPath, "utf-8")) as Record<string, unknown>;
    const { savedAt: _s, type: _t, version: _v, ...rest } = rawJson;
    return { summary, content: JSON.stringify(rest, null, 2) };
  }
  return null;
}

function buildComparisonPrompt(
  dossiers: Array<{ summary: DeepDiveSummary; content: string }>,
  focus: string
): string {
  const today = new Date().toISOString().slice(0, 10);
  const symbols = dossiers.map((d) => d.summary.symbol);

  const focusMap: Record<string, { label: string; instruction: string }> = {
    balanced: {
      label: "Balanced (upside + safety)",
      instruction:
        "Optimize for the best risk-adjusted 5-year compounding — balancing realistic 5-year upside, margin of safety, moat durability, and protection against permanent capital loss.",
    },
    upside: {
      label: "Maximum 5Y upside",
      instruction:
        "Prioritize the highest realistic 5-year total upside and per-share compounding potential, while still flagging any severe valuation or thesis-break risks clearly.",
    },
    safety: {
      label: "Capital preservation (lowest risk)",
      instruction:
        "Prioritize downside protection, balance-sheet fortress, earnings predictability, and narrow drawdowns — penalize fragile moats, high leverage, or wide valuation risk even if upside looks tempting.",
    },
    portfolio: {
      label: "Concentration vs. split allocation",
      instruction:
        "Explicitly test whether concentrating 100% into the single #1 finalist beats splitting capital across 2+ uncorrelated finalists (check sector/macro overlap and risk diversification).",
    },
  };
  const chosenFocus = focusMap[focus] ?? focusMap.balanced;

  const dossierBlocks = dossiers
    .map(
      (d, idx) =>
        `================================================================================\n` +
        `FINALIST ${idx + 1}: ${d.summary.symbol} — ${d.summary.company} (Report date: ${d.summary.asOfDate || today})\n` +
        `================================================================================\n` +
        d.content
    )
    .join("\n\n");

  const symbolListStr = symbols.join(", ");

  return `You are an institutional long-term equity allocator helping me decide between ${dossiers.length} finalist companies (${symbolListStr}) that have already passed quantitative screening and full deep-dive research.

Date: ${today}
Decision focus: ${chosenFocus.label}
Focus rule: ${chosenFocus.instruction}

================================================================================
MANDATORY HEAD-TO-HEAD COMPARISON RULES
================================================================================
1. GROUND EVERYTHING IN THE DEEP-DIVE DOSSIERS BELOW:
   - Compare every finalist side-by-side using the verified metrics, valuation anchors, target prices, margins of safety, technical timing, moats, balance sheets, and risks provided below.
   - Do NOT fence-sit. Rank every finalist from #1 to #${dossiers.length} with clear reasoning.

2. EXPLICIT UPSIDE & DOWNSIDE RISK MODELING (5-YEAR HORIZON):
   - For EACH finalist, estimate realistic 5-year return scenarios from its CURRENT price (stating the core EPS/Owner Earnings growth + ending multiple assumptions briefly):
     * Base Case 5Y Total Upside (%) and Annualized CAGR (%)
     * Bull Case 5Y Total Upside (%)
     * Bear / Downside Floor (%) — realistic 1–3 year drawdown or permanent-impairment risk if the bear case plays out
   - Assign a clear Risk Level ("Low" | "Moderate" | "Elevated" | "High") and explain the #1 risk that could permanently impair capital.

3. EXPLICIT TRADEOFFS ("CHOOSING X OVER THE OTHERS"):
   - For EACH finalist, spell out clearly:
     * What you GAIN by picking it over the other finalists (2–3 concrete advantages)
     * What you GIVE UP by picking it over the other finalists (2–3 concrete opportunity costs / drawbacks)
     * A crisp 1-sentence "Pick this one if..." rule.

4. DECISIVE FINAL VERDICT & CAPITAL ALLOCATION PLAN:
   - Decide whether I should pick a **Single Winner**, use a **Split Allocation** (with exact percentages summing to 100% across the chosen stocks), or **Wait** on all of them for better prices.
   - Give concrete **Flip Triggers**: what specific price drop or business event would make #2 overtake #1.

================================================================================
OUTPUT FORMAT (STRICT — RETURN ONLY ONE JSON BLOCK)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block.
- Do NOT output prose, markdown tables, or commentary outside the JSON block.
- Use plain numbers (no "%" or "$") for numeric fields: rank, allocationPct, scoreOutOf100, upside5yBasePct, upside5yBaseCagrPct, upside5yBullPct, downsideRiskPct, targetPrice.
- Rank finalists from 1 (best) to ${dossiers.length}.

\`\`\`json
{
  "type": "stonks_comparison",
  "version": 1,
  "date": "${today}",
  "focus": "${chosenFocus.label}",
  "verdict": {
    "decisionType": "Single winner | Split allocation | Wait for better prices",
    "winnerSymbol": "${symbols[0]}",
    "headline": "Crisp 1-sentence bottom-line recommendation.",
    "rationale": "3–4 sentences synthesizing why this choice wins on risk-adjusted upside, quality, and timing vs. the other finalists.",
    "allocation": [
      { "symbol": "${symbols[0]}", "allocationPct": 100, "role": "Core winner / Starter / Wait / Pass", "timing": "Buy now | Wait for target | Staged DCA" }
    ],
    "flipTriggers": [
      "Specific price or fundamental trigger that would flip #2 ahead of #1",
      "Second concrete condition that would change the ranking"
    ]
  },
  "rankings": [
    {
      "rank": 1,
      "symbol": "${symbols[0]}",
      "company": "Company Name",
      "currentPrice": "Price + currency",
      "targetPrice": 0,
      "currency": "USD",
      "marginOfSafety": "e.g. +5% above target (Watch zone) or -8% below target (Buy zone)",
      "upside5yBasePct": 75,
      "upside5yBaseCagrPct": 11.8,
      "upside5yBullPct": 135,
      "downsideRiskPct": -25,
      "upsideDrivers": "Brief 1-sentence math behind Base/Bull upside (growth + multiple + buybacks).",
      "riskLevel": "Low | Moderate | Elevated | High",
      "biggestRisk": "Single biggest threat to permanent earning power.",
      "moatAndQuality": "Concise 1-line summary (ROIC, moat, balance sheet).",
      "entryReadiness": "Buy now | Watch / near target | Wait — overpriced | Falling knife",
      "scoreOutOf100": 85,
      "bestFor": "Short 4–8 word summary of what this stock does best",
      "whatYouGain": [
        "Concrete advantage 1 vs. the other finalists",
        "Concrete advantage 2 vs. the other finalists"
      ],
      "whatYouGiveUp": [
        "Concrete tradeoff / opportunity cost 1 vs. the other finalists",
        "Concrete tradeoff / opportunity cost 2 vs. the other finalists"
      ],
      "pickThisIf": "Pick ${symbols[0]} if you want..."
    }
  ]
}
\`\`\`

================================================================================
DEEP-DIVE DOSSIERS TO COMPARE
================================================================================

${dossierBlocks}
`;
}

function listComparisons(): ComparisonSummary[] {
  ensureReportsDir();
  const files = readdirSync(REPORTS_DIR).filter(
    (f) => f.startsWith("compare_") && f.endsWith(".json")
  );
  const items: ComparisonSummary[] = [];

  for (const file of files) {
    try {
      const id = file.slice(0, -".json".length);
      const data = JSON.parse(readFileSync(resolve(REPORTS_DIR, file), "utf-8")) as Record<string, any>;
      const verd = data.verdict ?? {};
      const ranks = Array.isArray(data.rankings) ? data.rankings : [];
      const symbols = ranks
        .map((r: any) => String(r?.symbol || "").toUpperCase())
        .filter(Boolean);
      items.push({
        id,
        date: String(data.date || ""),
        symbols,
        focus: String(data.focus || "Balanced"),
        verdictType: String(verd.decisionType || "Comparison"),
        winnerSymbol: String(verd.winnerSymbol || symbols[0] || "").toUpperCase(),
        headline: String(verd.headline || ""),
        savedAt: String(data.savedAt || data.date || ""),
      });
    } catch {
      // skip invalid file
    }
  }

  items.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return items;
}

// --- Browser Launcher ---

function openAppWindow(url: string): void {
  if (process.platform !== "win32") {
    return;
  }

  const localAppData = process.env.LOCALAPPDATA ?? "";
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ...(localAppData
      ? [resolve(localAppData, "Google\\Chrome\\Application\\chrome.exe")]
      : []),
  ];

  for (const exe of candidates) {
    if (existsSync(exe)) {
      const proc = spawn(exe, [`--app=${url}`, "--window-size=1440,900"], {
        detached: true,
        stdio: "ignore",
      });
      proc.unref();
      return;
    }
  }

  const fallback = spawn("cmd", ["/c", "start", "", url], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  fallback.unref();
}

// --- Server & Routes ---

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#133d2e"/><path d="M6 22l6.5-7 5 4L26 9" fill="none" stroke="#e2aa3b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const server = createServer(async (req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  try {
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      const html = readFileSync(HTML_FILE, "utf-8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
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

    // GET /api/settings
    if (method === "GET" && pathname === "/api/settings") {
      sendJson(res, 200, {
        settings: loadSettings(),
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
      });
      return;
    }

    // POST /api/settings
    if (method === "POST" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const current = loadSettings();
      const sIn = (body.scanner && typeof body.scanner === "object"
        ? body.scanner
        : {}) as Record<string, unknown>;
      const aIn = (body.alerts && typeof body.alerts === "object"
        ? body.alerts
        : {}) as Record<string, unknown>;
      const asIn = (body.autoScan && typeof body.autoScan === "object"
        ? body.autoScan
        : {}) as Record<string, unknown>;
      const nIn = (body.notifications && typeof body.notifications === "object"
        ? body.notifications
        : {}) as Record<string, unknown>;

      const parseNum = (v: unknown, fb: number) => {
        if (v === undefined || v === null || v === "") return fb;
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
      };
      const parseNeg = (v: unknown, fb: number) => {
        if (v === undefined || v === null || v === "") return fb;
        const n = Number(v);
        return Number.isFinite(n) ? -Math.abs(n) : fb;
      };
      const parseDays = (v: unknown, fb: number) => {
        if (v === undefined || v === null || v === "") return fb;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 ? Math.round(n) : fb;
      };
      const parseIntervalDays = (v: unknown, fb: number) => {
        if (v === undefined || v === null || v === "") return fb;
        const n = Number(v);
        return Number.isFinite(n) && n >= 1 ? Math.round(n) : fb;
      };
      const parseRegion = (v: unknown, fb: string) => {
        const s = String(v ?? "").toLowerCase();
        return ["all", "us", "eu", "asia", "sa"].includes(s) ? s : fb;
      };

      const updated: AppSettings = {
        scanner: {
          minRoicPct: parseNum(sIn.minRoicPct, current.scanner.minRoicPct),
          minOeYieldPct: parseNum(sIn.minOeYieldPct, current.scanner.minOeYieldPct),
          maxNetDebtToOe: parseNum(sIn.maxNetDebtToOe, current.scanner.maxNetDebtToOe),
          min1yRevGrowthPct: parseNum(sIn.min1yRevGrowthPct, current.scanner.min1yRevGrowthPct),
          max1yShareChgPct: parseNum(sIn.max1yShareChgPct, current.scanner.max1yShareChgPct),
          maxSbcToOcfPct: parseNum(sIn.maxSbcToOcfPct, current.scanner.maxSbcToOcfPct),
        },
        alerts: {
          sp5001dDropPct: parseNeg(aIn.sp5001dDropPct, current.alerts.sp5001dDropPct),
          sp5001wDropPct: parseNeg(aIn.sp5001wDropPct, current.alerts.sp5001wDropPct),
          sp5001mDropPct: parseNeg(aIn.sp5001mDropPct, current.alerts.sp5001mDropPct),
          sp5001wCooldownDays: parseDays(aIn.sp5001wCooldownDays, current.alerts.sp5001wCooldownDays),
          sp5001mCooldownDays: parseDays(aIn.sp5001mCooldownDays, current.alerts.sp5001mCooldownDays),
          priceAlertCooldownDays: parseDays(aIn.priceAlertCooldownDays, current.alerts.priceAlertCooldownDays),
          enableFearAndGreed:
            typeof aIn.enableFearAndGreed === "boolean"
              ? aIn.enableFearAndGreed
              : current.alerts.enableFearAndGreed,
        },
        autoScan: {
          enabled:
            typeof asIn.enabled === "boolean" ? asIn.enabled : current.autoScan.enabled,
          intervalDays: parseIntervalDays(asIn.intervalDays, current.autoScan.intervalDays),
          region: parseRegion(asIn.region, current.autoScan.region),
          includeDividends:
            typeof asIn.includeDividends === "boolean"
              ? asIn.includeDividends
              : current.autoScan.includeDividends,
        },
        notifications: {
          soundOnScanComplete:
            typeof nIn.soundOnScanComplete === "boolean"
              ? nIn.soundOnScanComplete
              : current.notifications.soundOnScanComplete,
          windowsNotifyOnScanComplete:
            typeof nIn.windowsNotifyOnScanComplete === "boolean"
              ? nIn.windowsNotifyOnScanComplete
              : current.notifications.windowsNotifyOnScanComplete,
          discordWebhookUrl:
            typeof nIn.discordWebhookUrl === "string"
              ? nIn.discordWebhookUrl.trim()
              : current.notifications.discordWebhookUrl,
        },
      };

      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
      });
      return;
    }

    // POST /api/settings/reset
    if (method === "POST" && pathname === "/api/settings/reset") {
      const body = await readJsonBody(req);
      const section = String(body.section ?? "all");
      const current = loadSettings();
      const defaults = cloneDefaultSettings();
      const updated: AppSettings = {
        scanner: section === "scanner" || section === "all" ? defaults.scanner : current.scanner,
        alerts: section === "alerts" || section === "all" ? defaults.alerts : current.alerts,
        autoScan: section === "autoScan" || section === "all" ? defaults.autoScan : current.autoScan,
        notifications:
          section === "notifications" || section === "all"
            ? {
                ...defaults.notifications,
                discordWebhookUrl: current.notifications.discordWebhookUrl,
              }
            : current.notifications,
      };
      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
      });
      return;
    }

    // POST /api/test-webhook
    if (method === "POST" && pathname === "/api/test-webhook") {
      const body = await readJsonBody(req);
      const webhookUrl = String(
        body.url ?? loadSettings().notifications.discordWebhookUrl ?? ""
      ).trim();
      if (!webhookUrl) {
        sendJson(res, 400, { error: "Enter a Discord webhook URL first." });
        return;
      }
      if (!/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl)) {
        sendJson(res, 400, {
          error: "That does not look like a Discord webhook URL (https://discord.com/api/webhooks/...).",
        });
        return;
      }
      const resp = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: "✅ **Stonks** Discord webhook connected — daily market and price alerts are ready.",
        }),
      });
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

    // Read clipboard text (for 1-click "Paste from Clipboard & Display")
    if (method === "GET" && pathname === "/api/clipboard") {
      const text = readClipboardUtf8();
      sendJson(res, 200, { text });
      return;
    }

    // Stage 2 AI Shortlist (GET / POST / DELETE)
    if (method === "GET" && pathname === "/api/stage2") {
      sendJson(res, 200, { report: loadStage2Report() });
      return;
    }

    if (method === "POST" && pathname === "/api/stage2") {
      const body = await readJsonBody(req);
      const rawText = String(body.rawText ?? "");
      const parsed = extractJsonObjectFromAiText(rawText);

      if (!Array.isArray(parsed.survivors)) {
        sendJson(res, 400, {
          error: 'Expected a Stage 2 JSON object with a "survivors" array.',
        });
        return;
      }

      const survivors: Stage2Survivor[] = parsed.survivors
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const vRaw = String(item.verdict ?? "WATCH").trim().toUpperCase();
          return {
            symbol: String(item.symbol ?? "").trim().toUpperCase(),
            name: String(item.name ?? "").trim(),
            field: String(item.field ?? "").trim(),
            verdict: vRaw === "PASS" ? ("PASS" as const) : vRaw === "FAIL" ? ("FAIL" as any) : ("WATCH" as const),
            reason: String(item.reason ?? "").trim(),
          };
        })
        .filter((s) => Boolean(s.symbol) && (s.verdict === "PASS" || s.verdict === "WATCH"));

      survivors.sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === "PASS" ? -1 : 1));

      const report: Stage2Report = {
        type: "stonks_stage2",
        date: String(parsed.date || new Date().toISOString().slice(0, 10)),
        savedAt: new Date().toISOString(),
        survivors,
      };
      ensureReportsDir();
      writeFileSync(STAGE2_FILE, JSON.stringify(report, null, 2) + "\n", "utf-8");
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

    // Persistent Skipped Tickers from Latest Market Scan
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

    // Deep-Dive Reports Library (GET list / GET html / GET summary / POST save / DELETE one)
    if (method === "GET" && pathname === "/api/reports") {
      sendJson(res, 200, { reports: listDeepDiveReports() });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/reports/") && pathname.endsWith("/html")) {
      const rawId = pathname.slice("/api/reports/".length, -"/html".length);
      const id = safeFileId(decodeURIComponent(rawId));
      const htmlPath = resolve(REPORTS_DIR, `${id}.html`);
      const jsonPath = resolve(REPORTS_DIR, `${id}.json`);

      let htmlOut = "";
      if (existsSync(htmlPath)) {
        htmlOut = readFileSync(htmlPath, "utf-8");
      } else if (existsSync(jsonPath)) {
        const data = JSON.parse(readFileSync(jsonPath, "utf-8")) as Record<string, unknown>;
        htmlOut = renderLegacyJsonAsTemplateV13(data);
      } else {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Report not found.");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(htmlOut);
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/reports/")) {
      const id = safeFileId(decodeURIComponent(pathname.slice("/api/reports/".length)));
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

      // 1. Primary path: compact JSON deep-dive response from Gemini (single OR multi-company batch)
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

      // 2. Fallback: raw filled HTML document
      const htmlDoc = extractHtmlDocumentFromAiText(rawText);
      if (htmlDoc) {
        const meta = extractMetadataFromTemplateHtml(htmlDoc);
        const id = safeFileId(`deep_dive_${meta.symbol}_${meta.asOfDate}`);
        const summary: DeepDiveSummary = {
          ...meta,
          id,
          format: "html",
          savedAt: new Date().toISOString(),
        };
        ensureReportsDir();
        writeFileSync(resolve(REPORTS_DIR, `${id}.html`), htmlDoc, "utf-8");
        writeFileSync(
          resolve(REPORTS_DIR, `${id}.meta.json`),
          JSON.stringify(summary, null, 2) + "\n",
          "utf-8"
        );
        sendJson(res, 200, {
          ok: true,
          count: 1,
          id,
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
      const id = safeFileId(decodeURIComponent(pathname.slice("/api/reports/".length)));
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

    // Stock Comparison (POST prompt / GET list / GET one / POST save / DELETE one)
    if (method === "POST" && pathname === "/api/compare/prompt") {
      const body = await readJsonBody(req);
      const reportIds = Array.isArray(body.reportIds)
        ? body.reportIds.map((x) => String(x || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(reportIds)];
      if (uniqueIds.length < 2) {
        sendJson(res, 400, { error: "Select at least 2 saved deep-dive reports to compare." });
        return;
      }

      const dossiers: Array<{ summary: DeepDiveSummary; content: string }> = [];
      for (const id of uniqueIds) {
        const loaded = loadReadableDeepDive(id);
        if (loaded) dossiers.push(loaded);
      }
      if (dossiers.length < 2) {
        sendJson(res, 404, { error: "Could not load at least 2 selected deep-dive reports." });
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
      const id = safeFileId(decodeURIComponent(pathname.slice("/api/comparisons/".length)));
      const filePath = resolve(REPORTS_DIR, `${id}.json`);
      if (!existsSync(filePath)) {
        sendJson(res, 404, { error: "Comparison not found." });
        return;
      }
      const comparison = JSON.parse(readFileSync(filePath, "utf-8")) as Record<string, unknown>;
      sendJson(res, 200, { id, comparison });
      return;
    }

    if (method === "POST" && pathname === "/api/comparisons") {
      const body = await readJsonBody(req);
      const rawText = String(body.rawText ?? "");
      const parsed = extractJsonObjectFromAiText(rawText);

      if (!parsed.verdict || !Array.isArray(parsed.rankings) || parsed.rankings.length < 2) {
        sendJson(res, 400, {
          error:
            "Could not recognize a valid stock comparison response (expected verdict and at least 2 ranked companies).",
        });
        return;
      }

      const dateStr = String(parsed.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const syms = (parsed.rankings as Array<Record<string, unknown>>)
        .map((r) => String(r?.symbol || "").trim().toUpperCase())
        .filter(Boolean);
      const symTag = syms.slice(0, 4).join("_") || "STOCKS";
      const id = safeFileId(`compare_${symTag}_${dateStr}`);
      const stored = {
        ...parsed,
        type: "stonks_comparison",
        savedAt: new Date().toISOString(),
      };

      ensureReportsDir();
      writeFileSync(resolve(REPORTS_DIR, `${id}.json`), JSON.stringify(stored, null, 2) + "\n", "utf-8");
      sendJson(res, 200, {
        ok: true,
        id,
        comparison: stored,
        comparisons: listComparisons(),
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/comparisons/")) {
      const id = safeFileId(decodeURIComponent(pathname.slice("/api/comparisons/".length)));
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

    // GET /api/alerts
    if (method === "GET" && pathname === "/api/alerts") {
      const store = loadAlerts();
      const siblingKeys =
        store.format === "object"
          ? Object.keys(store.root).filter((k) => k !== store.key)
          : [];
      sendJson(res, 200, {
        alerts: normalizeAlertResponse(store.list),
        format: store.format,
        siblingKeys,
      });
      return;
    }

    // POST /api/alerts (add or update by symbol; preserves schema, sibling keys, and any existing convertToEur)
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

      const store = loadAlerts();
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
        if (body.convertToEur) {
          updatedEntry.convertToEur = true;
        } else {
          delete updatedEntry.convertToEur;
        }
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
      sendJson(res, 200, {
        action,
        alert: { ...updatedEntry, convertToEur: Boolean(updatedEntry.convertToEur) },
        alerts: normalizeAlertResponse(store.list),
      });
      return;
    }

    // DELETE /api/alerts/:symbol
    if (method === "DELETE" && pathname.startsWith("/api/alerts/")) {
      const rawSymbol = decodeURIComponent(pathname.slice("/api/alerts/".length));
      const symbol = rawSymbol.trim().toUpperCase();
      if (!symbol) {
        sendJson(res, 400, { error: "Missing symbol." });
        return;
      }

      const store = loadAlerts();
      const idx = store.list.findIndex(
        (a) => String(a.symbol ?? "").toUpperCase() === symbol
      );
      if (idx < 0) {
        sendJson(res, 404, { error: `Alert for ${symbol} not found.` });
        return;
      }

      const [removed] = store.list.splice(idx, 1);
      saveAlerts(store);
      sendJson(res, 200, {
        removed: removed.symbol,
        alerts: normalizeAlertResponse(store.list),
      });
      return;
    }

    // POST /api/run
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
        const mode = String(body.mode ?? "clipboard").toLowerCase();
        if (!["clipboard", "file"].includes(mode)) {
          sendJson(res, 400, { error: "Invalid mode. Expected clipboard or file." });
          return;
        }
        if (resume) {
          const cp = readCheckpointSummary();
          if (!cp) {
            sendJson(res, 404, { error: "No saved scan checkpoint found to resume." });
            return;
          }
          const args = ["--resume", `--mode=${mode}`];
          const job = startScriptJob("screen", args, {
            region: cp.region,
            mode,
            includeDividends: cp.includeDividends,
            resume: true,
          });
          sendJson(res, 200, { ok: true, id: job.id });
          return;
        }

        const region = String(body.region ?? "all").toLowerCase();
        const includeDividends = Boolean(body.includeDividends);
        if (!["all", "us", "eu", "jp", "asia", "sa"].includes(region)) {
          sendJson(res, 400, { error: "Invalid region. Expected all, us, eu, asia, sa, or jp." });
          return;
        }
        const args = [`--mode=${mode}`, `--region=${region}`];
        if (includeDividends) args.push("--include-dividends");
        const job = startScriptJob("screen", args, { region, mode, includeDividends });
        sendJson(res, 200, { ok: true, id: job.id });
        return;
      }

      if (action === "deep_dive") {
        const rawList: string[] = [];
        if (Array.isArray(body.tickers)) {
          for (const item of body.tickers) {
            rawList.push(String(item ?? ""));
          }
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
        if (tickers.length === 0 || tickers.some((t) => !/^[A-Z0-9.=^/-]{1,20}$/.test(t))) {
          sendJson(res, 400, { error: "Enter one or more valid ticker symbols." });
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
        const job = startScriptJob("alerts", ["--manual"], { totalAlerts });
        sendJson(res, 200, { ok: true, id: job.id });
        return;
      }

      sendJson(res, 400, { error: "Unknown action." });
      return;
    }

    // POST /api/cancel
    if (method === "POST" && pathname === "/api/cancel") {
      if (!activeJob) {
        sendJson(res, 200, { ok: true, cancelled: false });
        return;
      }
      activeJob.cancelled = true;
      updateProgress({
        headline: "Stopping operation...",
        detail: "Shutting down the active task cleanly...",
      });
      killProcessTree(activeJob.child);
      sendJson(res, 200, { ok: true, cancelled: true });
      return;
    }

    // POST /api/shutdown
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
      const res = await fetch(`http://${HOST}:${PORT}/api/health`);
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
  console.error(`Failed to start Stonks GUI server on port ${PORT}:`, err.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Stonks GUI listening at ${url}`);
  if (SHOULD_OPEN) {
    openAppWindow(url);
  }
});
