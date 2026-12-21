import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  ICON_FILE,
  SCRIPTS,
  getStage2OutputPath,
  loadSettings,
  regionShortLabel,
} from "./src/config.ts";
import { fetchWithTimeout, sendWindowsNotification } from "./src/platform.ts";
import {
  getAlertKey,
  getQuoteCacheKey,
  loadAlertState,
  loadAlerts,
  saveAlertState,
} from "./src/alerts_store.ts";
import { fetchLatestPrice, type LatestPriceResult } from "./src/market_data.ts";

const IS_MANUAL = process.argv.includes("--manual");
const JSON_EVENTS = process.argv.includes("--json-events");
const EVENT_PREFIX = "@@STONKS_EVENT@@";
const FETCH_TIMEOUT_MS = 12_000;

const APP_CFG = loadSettings();
const DISCORD_WEBHOOK_URL =
  (process.env.DISCORD_WEBHOOK_URL ?? "").trim() ||
  APP_CFG.notifications.discordWebhookUrl;

const SP500_1D_DROP_PCT = APP_CFG.alerts.sp5001dDropPct;
const SP500_1W_DROP_PCT = APP_CFG.alerts.sp5001wDropPct;
const SP500_1M_DROP_PCT = APP_CFG.alerts.sp5001mDropPct;

const SP500_1W_COOLDOWN_DAYS = APP_CFG.alerts.sp5001wCooldownDays;
const SP500_1M_COOLDOWN_DAYS = APP_CFG.alerts.sp5001mCooldownDays;
const PRICE_ALERT_COOLDOWN_DAYS = APP_CFG.alerts.priceAlertCooldownDays;
const ENABLE_FEAR_AND_GREED = APP_CFG.alerts.enableFearAndGreed;
const AUTO_SCAN_CFG = APP_CFG.autoScan;

function emitEvent(type: string, payload: Record<string, unknown>): void {
  if (!JSON_EVENTS) return;
  console.error(`${EVENT_PREFIX}${JSON.stringify({ type, ...payload })}`);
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
  try {
    const url =
      "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=3mo&interval=1d";
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; PriceAlertBot/1.0)" } },
      FETCH_TIMEOUT_MS
    );
    if (!res.ok) return null;

    const data = (await res.json()) as any;
    const closes: number[] = (
      data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []
    ).filter((v: unknown): v is number => typeof v === "number" && Number.isFinite(v));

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
  } catch (err) {
    console.warn("Failed to fetch S&P 500 stats:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function fetchFearAndGreed(): Promise<{
  score: number;
  rating: string;
} | null> {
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
      FETCH_TIMEOUT_MS
    );
    if (!res.ok) return null;

    const data = (await res.json()) as any;
    const fg = data?.fear_and_greed;
    if (typeof fg?.score !== "number" || typeof fg?.rating !== "string") {
      return null;
    }
    return { score: fg.score, rating: fg.rating.toLowerCase() };
  } catch (err) {
    console.warn("Failed to fetch Fear & Greed:", err instanceof Error ? err.message : String(err));
    return null;
  }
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
    try {
      const res = await fetchWithTimeout(
        DISCORD_WEBHOOK_URL,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content }),
        },
        FETCH_TIMEOUT_MS
      );
      if (!res.ok) {
        console.error(
          `Discord webhook failed (${res.status}): ${await res.text()}`
        );
      }
    } catch (err) {
      console.error("Discord webhook request failed:", err instanceof Error ? err.message : String(err));
    }
  }
}

async function main() {
  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);
  const state = loadAlertState();
  state.priceAlertDates ??= {};
  state.lastQuotes ??= {};

  // --- PART 1: MARKET ALERTS (S&P 500 + Fear & Greed -> Discord) ---
  const marketAlerts: string[] = [];

  const sp500 = await fetchSp500Stats();
  if (sp500) {
    emitEvent("sp500", { sp500 });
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
    emitEvent("fear_greed", { fearAndGreed: fg });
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

  state.lastMarketPulse = {
    checkedAt: nowIso,
    sp500: sp500 ?? null,
    fearAndGreed: fg ?? null,
  };

  if (marketAlerts.length > 0) {
    await sendDiscord(`**Market Alert (${todayStr})**\n${marketAlerts.join("\n")}`);
  }

  // --- PART 2: PRICE TARGET ALERTS (alerts.json -> Discord) ---
  const priceHits: string[] = [];
  const watchlist = loadAlerts().list;
  const rawQuotes = new Map<string, LatestPriceResult | null>();
  const fxRates = new Map<string, number>();
  const symbolCounts = new Map<string, number>();
  for (const item of watchlist) {
    const symKey = String(item.symbol ?? "").trim().toUpperCase();
    if (symKey) {
      symbolCounts.set(symKey, (symbolCounts.get(symKey) ?? 0) + 1);
    }
  }

  for (const item of watchlist) {
    const symKey = String(item.symbol ?? "").trim().toUpperCase();
    if (!symKey) continue;

    let quote: LatestPriceResult | null;
    if (rawQuotes.has(symKey)) {
      quote = rawQuotes.get(symKey) ?? null;
    } else {
      quote = await fetchLatestPrice(symKey, FETCH_TIMEOUT_MS, {
        includeSparkline: true,
      });
      rawQuotes.set(symKey, quote);
    }
    if (!quote) continue;

    const convertToEur = Boolean(item.convertToEur);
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
        console.warn(`Could not fetch FX rate ${pair} for ${symKey} — skipping.`);
        continue;
      }
      price = price / rate;
      if (sparkline && sparkline.length > 0) {
        sparkline = sparkline.map((v) => Math.round((v / rate) * 1000) / 1000);
      }
      effectiveCurrency = "EUR";
    }

    const name = item.label || item.symbol;
    const alertKey = getAlertKey(item);
    const quoteKey = getQuoteCacheKey(symKey, convertToEur);
    const hit =
      (item.direction === "below" && price <= item.target) ||
      (item.direction === "above" && price >= item.target);
    const gapPct = item.target > 0 ? ((price - item.target) / item.target) * 100 : 0;

    state.lastQuotes[quoteKey] = {
      price,
      currency: effectiveCurrency,
      checkedAt: new Date().toISOString(),
      convertedToEur: convertToEur,
      ...(sparkline && sparkline.length >= 2 ? { sparkline } : {}),
    };

    emitEvent("price_check", {
      item: {
        alertKey,
        symbol: symKey,
        name,
        price,
        currency: effectiveCurrency,
        direction: item.direction,
        target: item.target,
        hit,
        gapPct,
      },
    });
    console.log(
      `${name}: ${price.toFixed(2)} ${effectiveCurrency} (target ${item.direction} ${item.target})`
    );

    // Key cooldowns per alert (symbol + direction + target + currency) so multiple alerts on
    // the same stock track cooldowns independently. Fall back to legacy symKey/name only when
    // there is a single alert for this symbol.
    const isSingleForSymbol = (symbolCounts.get(symKey) ?? 0) === 1;
    const lastAlertDate =
      state.priceAlertDates[alertKey] ??
      (isSingleForSymbol
        ? state.priceAlertDates[symKey] ?? state.priceAlertDates[name]
        : undefined);
    if (hit) {
      if (isCooldownOver(lastAlertDate, PRICE_ALERT_COOLDOWN_DAYS)) {
        priceHits.push(
          `🎯 **${name}** hit **${price.toFixed(2)} ${effectiveCurrency}** (target: ${item.direction} ${item.target})`
        );
        state.priceAlertDates[alertKey] = todayStr;
        if (isSingleForSymbol) {
          delete state.priceAlertDates[symKey];
          if (name !== symKey) delete state.priceAlertDates[name];
        }
      }
    } else {
      delete state.priceAlertDates[alertKey];
      if (isSingleForSymbol) {
        delete state.priceAlertDates[symKey];
        if (name !== symKey) delete state.priceAlertDates[name];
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
    const regionLabel = regionShortLabel(AUTO_SCAN_CFG.region);
    emitEvent("auto_scan_start", {
      region: AUTO_SCAN_CFG.region,
      regionLabel,
      intervalDays: AUTO_SCAN_CFG.intervalDays,
    });
    console.log(
      `Scheduled auto-scan due (every ${AUTO_SCAN_CFG.intervalDays}d, ${regionLabel}) — running market screen...`
    );

    const scanArgs = [
      SCRIPTS.screen,
      "--mode=file",
      `--region=${AUTO_SCAN_CFG.region}`,
    ];
    if (AUTO_SCAN_CFG.includeDividends) {
      scanArgs.push("--include-dividends");
    }

    try {
      execFileSync(process.execPath, scanArgs, { stdio: "inherit" });
      state.lastAutoScanDate = todayStr;
      state.lastMonthlyScanDate = todayStr;
      ranAutoScan = true;

      const createdFile = existsSync(getStage2OutputPath(todayStr));
      sendWindowsNotification(
        "Stonks automatic scan complete",
        createdFile
          ? `${regionLabel} scan ran successfully — your shortlist prompt is ready on your Desktop.`
          : `${regionLabel} scan ran successfully — 0 companies passed all filters today.`,
        { sync: true, iconFile: ICON_FILE }
      );
    } catch (err) {
      console.error("Scheduled auto-scan paused or failed:", err);
      sendWindowsNotification(
        "Stonks automatic scan paused",
        `${regionLabel} scan hit a timeout or error — open Stonks to resume from checkpoint.`,
        { sync: true, iconFile: ICON_FILE }
      );
    }
  }

  state.lastRunDate = todayStr;
  saveAlertState(state);

  if (marketAlerts.length === 0 && priceHits.length === 0 && !ranAutoScan) {
    console.log("No triggers today.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
