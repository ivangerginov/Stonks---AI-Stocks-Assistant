import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const ALERTS_FILE = resolve(import.meta.dirname, "alerts.json");
const STATE_FILE = resolve(import.meta.dirname, "alert_state.json");
const SETTINGS_FILE = resolve(import.meta.dirname, "settings.json");
const ICON_FILE = resolve(import.meta.dirname, "stonks.ico");
const SCREEN_SCRIPT = resolve(import.meta.dirname, "screen_local.ts");
const IS_MANUAL = process.argv.includes("--manual");

function loadAlertSettings() {
  const defaults = {
    sp5001dDropPct: -2.0,
    sp5001wDropPct: -3.0,
    sp5001mDropPct: -5.0,
    sp5001wCooldownDays: 7,
    sp5001mCooldownDays: 30,
    priceAlertCooldownDays: 7,
    enableFearAndGreed: true,
    discordWebhookUrl: "",
    autoScan: {
      enabled: true,
      intervalDays: 30,
      region: "all",
      includeDividends: false,
    },
  };
  if (!existsSync(SETTINGS_FILE)) return defaults;
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf-8")) as {
      alerts?: Partial<typeof defaults>;
      autoScan?: Partial<typeof defaults.autoScan>;
      notifications?: { discordWebhookUrl?: unknown };
    };
    const a = raw?.alerts ?? {};
    const asCfg = raw?.autoScan ?? {};
    const nCfg = raw?.notifications ?? {};
    const neg = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) ? -Math.abs(v) : fallback;
    const posInt = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback;
    const minOneInt = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.round(v) : fallback;
    const reg = String(asCfg.region ?? "").toLowerCase();
    const envWebhook = (process.env.DISCORD_WEBHOOK_URL ?? "").trim();
    const cfgWebhook =
      typeof nCfg.discordWebhookUrl === "string" ? nCfg.discordWebhookUrl.trim() : "";
    return {
      sp5001dDropPct: neg(a.sp5001dDropPct, defaults.sp5001dDropPct),
      sp5001wDropPct: neg(a.sp5001wDropPct, defaults.sp5001wDropPct),
      sp5001mDropPct: neg(a.sp5001mDropPct, defaults.sp5001mDropPct),
      sp5001wCooldownDays: posInt(a.sp5001wCooldownDays, defaults.sp5001wCooldownDays),
      sp5001mCooldownDays: posInt(a.sp5001mCooldownDays, defaults.sp5001mCooldownDays),
      priceAlertCooldownDays: posInt(a.priceAlertCooldownDays, defaults.priceAlertCooldownDays),
      enableFearAndGreed:
        typeof a.enableFearAndGreed === "boolean"
          ? a.enableFearAndGreed
          : defaults.enableFearAndGreed,
      discordWebhookUrl: envWebhook || cfgWebhook,
      autoScan: {
        enabled:
          typeof asCfg.enabled === "boolean" ? asCfg.enabled : defaults.autoScan.enabled,
        intervalDays: minOneInt(asCfg.intervalDays, defaults.autoScan.intervalDays),
        region: ["all", "us", "eu", "asia", "sa"].includes(reg) ? reg : defaults.autoScan.region,
        includeDividends:
          typeof asCfg.includeDividends === "boolean"
            ? asCfg.includeDividends
            : defaults.autoScan.includeDividends,
      },
    };
  } catch {
    return defaults;
  }
}

const ALERT_CFG = loadAlertSettings();
const DISCORD_WEBHOOK_URL = ALERT_CFG.discordWebhookUrl;

// S&P 500 drop thresholds
const SP500_1D_DROP_PCT = ALERT_CFG.sp5001dDropPct; // 1 trading day
const SP500_1W_DROP_PCT = ALERT_CFG.sp5001wDropPct; // 1 week (5 trading days)
const SP500_1M_DROP_PCT = ALERT_CFG.sp5001mDropPct; // 1 month (21 trading days)

// Cooldowns (in days)
const SP500_1W_COOLDOWN_DAYS = ALERT_CFG.sp5001wCooldownDays;
const SP500_1M_COOLDOWN_DAYS = ALERT_CFG.sp5001mCooldownDays;
const PRICE_ALERT_COOLDOWN_DAYS = ALERT_CFG.priceAlertCooldownDays;
const ENABLE_FEAR_AND_GREED = ALERT_CFG.enableFearAndGreed;
const AUTO_SCAN_CFG = ALERT_CFG.autoScan;

interface PriceAlert {
  label?: string;
  symbol: string;
  convertToEur?: boolean;
  target: number;
  direction: "below" | "above";
}

interface AlertState {
  inFearZone: boolean;
  lastFearRating: string;
  lastFearScore: number | null;
  lastRunDate: string;
  lastAutoScanDate?: string;
  lastMonthlyScanDate?: string;
  lastSp5001wAlertDate?: string;
  lastSp5001mAlertDate?: string;
  priceAlertDates?: Record<string, string>;
}

function loadState(): AlertState {
  if (existsSync(STATE_FILE)) {
    try {
      return JSON.parse(readFileSync(STATE_FILE, "utf-8")) as AlertState;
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
  };
}

function saveState(state: AlertState): void {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
}

function isCooldownOver(
  lastAlertDate: string | undefined,
  cooldownDays: number
): boolean {
  if (!lastAlertDate) return true;
  const diffDays = (Date.now() - new Date(lastAlertDate).getTime()) / 86_400_000;
  return diffDays >= cooldownDays;
}

function titleCase(str: string): string {
  return str.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchSp500Stats(): Promise<{
  latest: number;
  change1dPct: number;
  change1wPct: number | null;
  change1mPct: number | null;
} | null> {
  const url =
    "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=3mo&interval=1d";
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; PriceAlertBot/1.0)" },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as any;
  const closes: number[] = (
    data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []
  ).filter(
    (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  );

  if (closes.length < 2) return null;
  const latest = closes[closes.length - 1];
  const prev1d = closes[closes.length - 2];
  const change1dPct = ((latest - prev1d) / prev1d) * 100;

  let change1wPct: number | null = null;
  if (closes.length >= 6) {
    const prev1w = closes[closes.length - 6];
    change1wPct = ((latest - prev1w) / prev1w) * 100;
  }

  let change1mPct: number | null = null;
  if (closes.length >= 22) {
    const prev1m = closes[closes.length - 22];
    change1mPct = ((latest - prev1m) / prev1m) * 100;
  }

  return { latest, change1dPct, change1wPct, change1mPct };
}

async function fetchFearAndGreed(): Promise<{
  score: number;
  rating: string;
} | null> {
  const url = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata";
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Referer: "https://edition.cnn.com/",
      Accept: "application/json",
    },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as any;
  const fg = data?.fear_and_greed;
  if (typeof fg?.score !== "number" || typeof fg?.rating !== "string") {
    return null;
  }
  return { score: fg.score, rating: fg.rating.toLowerCase() };
}

async function fetchLatestPrice(symbol: string): Promise<number | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?range=5d&interval=1d`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; PriceAlertBot/1.0)" },
  });
  if (!res.ok) return null;

  const data = (await res.json()) as any;
  const closes: number[] = (
    data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []
  ).filter(
    (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  );
  return closes.length > 0 ? closes[closes.length - 1] : null;
}

async function sendDiscord(message: string): Promise<void> {
  if (!DISCORD_WEBHOOK_URL) {
    console.log("No Discord webhook configured — skipping Discord notification.");
    return;
  }

  const lines = message.split("\n");
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if ((current + "\n" + line).length > 1900) {
      chunks.push(current.trim());
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current.trim()) chunks.push(current.trim());

  for (const content of chunks) {
    const res = await fetch(DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) {
      console.error(
        `Discord webhook failed (${res.status}): ${await res.text()}`
      );
    }
  }
}

function sendWindowsNotification(title: string, body: string): void {
  const safeTitle = title.replace(/'/g, "''");
  const safeBody = body.replace(/'/g, "''").replace(/\r?\n/g, "`n");
  const safeIcon = ICON_FILE.replace(/'/g, "''");
  const iconLine = existsSync(ICON_FILE)
    ? `$notify.Icon = New-Object System.Drawing.Icon('${safeIcon}')`
    : `$notify.Icon = [System.Drawing.SystemIcons]::Information`;
  const psScript = `
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $notify = New-Object System.Windows.Forms.NotifyIcon
    ${iconLine}
    $notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
    $notify.BalloonTipTitle = '${safeTitle}'
    $notify.BalloonTipText = '${safeBody}'
    $notify.Visible = $true
    $notify.ShowBalloonTip(10000)
    Start-Sleep -Seconds 11
    $notify.Dispose()
  `;
  try {
    execFileSync("powershell", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript], {
      stdio: "ignore",
      windowsHide: true,
    });
  } catch (err) {
    console.error("Windows notification failed:", err);
  }
}

async function main() {
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const state = loadState();

  // --- PART 1: MARKET ALERTS (S&P 500 + Fear & Greed -> Discord) ---
  const marketAlerts: string[] = [];

  const sp500 = await fetchSp500Stats();
  if (sp500) {
    console.log(
      `S&P 500: ${sp500.latest.toFixed(2)} | 1D: ${sp500.change1dPct.toFixed(
        2
      )}% | 1W: ${
        sp500.change1wPct !== null ? `${sp500.change1wPct.toFixed(2)}%` : "N/A"
      } | 1M: ${
        sp500.change1mPct !== null ? `${sp500.change1mPct.toFixed(2)}%` : "N/A"
      }`
    );

    if (sp500.change1dPct <= SP500_1D_DROP_PCT) {
      marketAlerts.push(
        `📉 **S&P 500** dropped **${Math.abs(sp500.change1dPct).toFixed(2)}%** today (${sp500.latest.toFixed(2)})`
      );
    }

    if (
      sp500.change1wPct !== null &&
      sp500.change1wPct <= SP500_1W_DROP_PCT &&
      isCooldownOver(state.lastSp5001wAlertDate, SP500_1W_COOLDOWN_DAYS)
    ) {
      marketAlerts.push(
        `📉 **S&P 500** dropped **${Math.abs(sp500.change1wPct).toFixed(2)}%** over the last week (${sp500.latest.toFixed(2)})`
      );
      state.lastSp5001wAlertDate = todayStr;
    }

    if (
      sp500.change1mPct !== null &&
      sp500.change1mPct <= SP500_1M_DROP_PCT &&
      isCooldownOver(state.lastSp5001mAlertDate, SP500_1M_COOLDOWN_DAYS)
    ) {
      marketAlerts.push(
        `📉 **S&P 500** dropped **${Math.abs(sp500.change1mPct).toFixed(2)}%** over the last month (${sp500.latest.toFixed(2)})`
      );
      state.lastSp5001mAlertDate = todayStr;
    }
  } else {
    console.warn("Could not fetch S&P 500 data.");
  }

  const fg = await fetchFearAndGreed();
  if (fg) {
    const isFearNow = fg.rating === "fear" || fg.rating === "extreme fear";
    console.log(
      `Fear & Greed: ${fg.score.toFixed(1)} (${fg.rating}) | Previously in fear: ${state.inFearZone}`
    );

    if (ENABLE_FEAR_AND_GREED && isFearNow && !state.inFearZone) {
      const prevLabel = titleCase(state.lastFearRating || "Neutral");
      const nowLabel = titleCase(fg.rating);
      marketAlerts.push(
        `😨 **Fear & Greed** moved from **${prevLabel}** into **${nowLabel}** (${fg.score.toFixed(0)}/100)`
      );
    }

    state.inFearZone = isFearNow;
    state.lastFearRating = fg.rating;
    state.lastFearScore = fg.score;
  } else {
    console.warn("Could not fetch CNN Fear & Greed Index.");
  }

  if (marketAlerts.length > 0) {
    await sendDiscord(`**Market Alert (${todayStr})**\n${marketAlerts.join("\n")}`);
  }

  // --- PART 2: PRICE TARGET ALERTS (alerts.json -> Discord) ---
  const priceHits: string[] = [];
  if (existsSync(ALERTS_FILE)) {
    const raw = JSON.parse(readFileSync(ALERTS_FILE, "utf-8")) as
      | PriceAlert[]
      | { priceAlerts?: PriceAlert[] };
    const watchlist = Array.isArray(raw) ? raw : (raw.priceAlerts ?? []);
    let eurUsdRate: number | null = null;
    state.priceAlertDates ??= {};

    for (const item of watchlist) {
      let price = await fetchLatestPrice(item.symbol);
      if (price === null) continue;

      if (item.convertToEur) {
        if (eurUsdRate === null) {
          eurUsdRate = await fetchLatestPrice("EURUSD=X");
        }
        if (!eurUsdRate) continue;
        price = price / eurUsdRate;
      }

      const name = item.label || item.symbol;
      console.log(
        `${name}: ${price.toFixed(2)} (target ${item.direction} ${item.target})`
      );

      const hit =
        (item.direction === "below" && price <= item.target) ||
        (item.direction === "above" && price >= item.target);

      if (hit) {
        if (
          isCooldownOver(state.priceAlertDates[name], PRICE_ALERT_COOLDOWN_DAYS)
        ) {
          priceHits.push(
            `🎯 **${name}** hit **${price.toFixed(2)}** (target: ${item.direction} ${item.target})`
          );
          state.priceAlertDates[name] = todayStr;
        }
      } else {
        delete state.priceAlertDates[name];
      }
    }
  }

  if (priceHits.length > 0) {
    const msg = `**Price Target Alert (${todayStr})**\n${priceHits.join("\n")}\n\n*Remember: run a full deep-dive in Stonks before buying.*`;
    await sendDiscord(msg);
  }

  // --- PART 3: SCHEDULED AUTO-SCAN (every X days -> Desktop file + Windows notification ONLY) ---
  let ranAutoScan = false;
  const lastScanDate = state.lastAutoScanDate || state.lastMonthlyScanDate;
  if (
    !IS_MANUAL &&
    AUTO_SCAN_CFG.enabled &&
    isCooldownOver(lastScanDate, AUTO_SCAN_CFG.intervalDays)
  ) {
    const regionLabels: Record<string, string> = {
      all: "World ETF",
      us: "US",
      eu: "EU",
      asia: "Asia",
      sa: "South America",
    };
    const regionLabel = regionLabels[AUTO_SCAN_CFG.region] ?? "World ETF";
    console.log(
      `Scheduled auto-scan due (every ${AUTO_SCAN_CFG.intervalDays}d, ${regionLabel}) — running market screen...`
    );

    const scanArgs = [
      SCREEN_SCRIPT,
      "--mode=file",
      `--region=${AUTO_SCAN_CFG.region}`,
    ];
    if (AUTO_SCAN_CFG.includeDividends) {
      scanArgs.push("--include-dividends");
    }

    try {
      execFileSync("node", scanArgs, { stdio: "inherit" });
      state.lastAutoScanDate = todayStr;
      state.lastMonthlyScanDate = todayStr;
      ranAutoScan = true;

      const desktopDir = process.env.USERPROFILE
        ? resolve(process.env.USERPROFILE, "Desktop")
        : import.meta.dirname;
      const outFileName = `stage2_prompt_${todayStr}.md`;
      const createdFile = existsSync(resolve(desktopDir, outFileName));

      sendWindowsNotification(
        "Stonks automatic scan complete",
        createdFile
          ? `${regionLabel} scan ran successfully — your shortlist prompt is ready on your Desktop.`
          : `${regionLabel} scan ran successfully — 0 companies passed all filters today.`
      );
    } catch (err) {
      console.error("Scheduled auto-scan paused or failed:", err);
      sendWindowsNotification(
        "Stonks automatic scan paused",
        `${regionLabel} scan hit a timeout or error — open Stonks to resume from checkpoint.`
      );
    }
  }

  state.lastRunDate = todayStr;
  saveState(state);

  if (marketAlerts.length === 0 && priceHits.length === 0 && !ranAutoScan) {
    console.log("No triggers today.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});