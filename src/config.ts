import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { writeFileAtomic } from "./platform.ts";

export const ROOT_DIR = resolve(import.meta.dirname, "..");
export const DATA_DIR = process.env.STONKS_DATA_DIR
  ? resolve(process.env.STONKS_DATA_DIR)
  : ROOT_DIR;

// User data files (derived from DATA_DIR for isolated testing)
export const ALERTS_FILE = resolve(DATA_DIR, "alerts.json");
export const STATE_FILE = resolve(DATA_DIR, "alert_state.json");
export const SETTINGS_FILE = resolve(DATA_DIR, "settings.json");
export const CHECKPOINT_FILE = resolve(DATA_DIR, "scan_checkpoint.json");
export const REPORTS_DIR = resolve(DATA_DIR, "reports");
export const STAGE2_FILE = resolve(REPORTS_DIR, "latest_stage2.json");
export const SKIPPED_REPORT_FILE = resolve(REPORTS_DIR, "latest_scan_skipped.json");
export const LAST_SCAN_RESULTS_FILE = resolve(REPORTS_DIR, "latest_scan_results.json");
export const SCAN_HISTORY_FILE = resolve(REPORTS_DIR, "scan_history.json");
export const LATEST_STAGE2_PROMPT_FILE = resolve(REPORTS_DIR, "latest_stage2_prompt.md");
export const LATEST_DEEP_DIVE_PROMPT_FILE = resolve(REPORTS_DIR, "latest_deep_dive_prompt.md");
export const FUNDAMENTALS_CACHE_FILE = resolve(REPORTS_DIR, "fundamentals_cache.json");
export const LOG_FILE = resolve(DATA_DIR, "stonks.log");

// Static app files & scripts (always derived from ROOT_DIR)
export const HTML_FILE = resolve(ROOT_DIR, "gui.html");
export const PUBLIC_DIR = resolve(ROOT_DIR, "public");
export const ICON_FILE = resolve(ROOT_DIR, "stonks.ico");
export const TEMPLATE_V13_FILE = resolve(ROOT_DIR, "Template v13.html");

export const SCRIPTS = {
  screen: resolve(ROOT_DIR, "screen_local.ts"),
  deep_dive: resolve(ROOT_DIR, "deep_dive.ts"),
  alerts: resolve(ROOT_DIR, "check_alerts.ts"),
} as const;

export const SCAN_REGION_SLICES = ["us", "eu", "asia", "sa", "other"] as const;
export const VALID_REGIONS = ["all", "us", "eu", "asia", "sa", "jp", "other"] as const;
export type ValidRegion = (typeof VALID_REGIONS)[number];

const REGION_ORDER = ["us", "eu", "asia", "jp", "sa", "other"] as const;

export function parseRegionSelection(
  input: unknown
): { ok: true; canonical: string; regions: string[] } | { ok: false; error: string } {
  const rawTokens: string[] = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      for (const part of String(item ?? "").split(/[,\s;]+/)) {
        if (part.trim()) rawTokens.push(part.trim().toLowerCase());
      }
    }
  } else if (typeof input === "string") {
    for (const part of input.split(/[,\s;]+/)) {
      if (part.trim()) rawTokens.push(part.trim().toLowerCase());
    }
  } else if (input === undefined || input === null) {
    return { ok: true, canonical: "all", regions: ["all"] };
  }

  if (rawTokens.length === 0) {
    return { ok: false, error: "Select at least one market region to scan." };
  }

  const normalized = new Set<string>();
  for (const raw of rawTokens) {
    const token =
      raw === "world" ? "all" : raw === "latam" ? "sa" : raw;
    if (!(VALID_REGIONS as readonly string[]).includes(token)) {
      return {
        ok: false,
        error: `Invalid region "${raw}". Expected ${VALID_REGIONS.join(", ")}.`,
      };
    }
    normalized.add(token);
  }

  if (
    normalized.has("all") ||
    SCAN_REGION_SLICES.every((slice) => normalized.has(slice))
  ) {
    return { ok: true, canonical: "all", regions: ["all"] };
  }

  // If both asia and jp are selected, asia already covers Japan
  if (normalized.has("asia") && normalized.has("jp")) {
    normalized.delete("jp");
  }

  const ordered = REGION_ORDER.filter((r) => normalized.has(r));
  return { ok: true, canonical: ordered.join(","), regions: ordered };
}

export interface ScannerSettings {
  minRoicPct: number;
  minOeYieldPct: number;
  maxNetDebtToOe: number;
  min1yRevGrowthPct: number;
  max1yShareChgPct: number;
  maxSbcToOcfPct: number;
  cacheTtlDays: number;
  excludeFinancialsAndReits: boolean;
}

export interface AlertSettings {
  sp5001dDropPct: number;
  sp5001wDropPct: number;
  sp5001mDropPct: number;
  sp5001wCooldownDays: number;
  sp5001mCooldownDays: number;
  priceAlertCooldownDays: number;
  enableFearAndGreed: boolean;
}

export interface AutoScanSettings {
  enabled: boolean;
  intervalDays: number;
  region: ValidRegion;
  includeDividends: boolean;
}

export interface NotificationSettings {
  soundOnScanComplete: boolean;
  windowsNotifyOnScanComplete: boolean;
  discordWebhookUrl: string;
}

export interface AppSettings {
  scanner: ScannerSettings;
  alerts: AlertSettings;
  autoScan: AutoScanSettings;
  notifications: NotificationSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  scanner: {
    minRoicPct: 12.0,
    minOeYieldPct: 3.0,
    maxNetDebtToOe: 3.0,
    min1yRevGrowthPct: 0.0,
    max1yShareChgPct: 2.0,
    maxSbcToOcfPct: 20.0,
    cacheTtlDays: 7,
    excludeFinancialsAndReits: true,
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

export function cloneDefaultSettings(): AppSettings {
  return {
    scanner: { ...DEFAULT_SETTINGS.scanner },
    alerts: { ...DEFAULT_SETTINGS.alerts },
    autoScan: { ...DEFAULT_SETTINGS.autoScan },
    notifications: { ...DEFAULT_SETTINGS.notifications },
  };
}

function asNum(v: unknown, fb: number): number {
  if (v === undefined || v === null || v === "") return fb;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fb;
}

function asNeg(v: unknown, fb: number): number {
  if (v === undefined || v === null || v === "") return fb;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? -Math.abs(n) : fb;
}

function asNonNegInt(v: unknown, fb: number): number {
  if (v === undefined || v === null || v === "") return fb;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fb;
}

function asMinOneInt(v: unknown, fb: number): number {
  if (v === undefined || v === null || v === "") return fb;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : fb;
}

function asBool(v: unknown, fb: boolean): boolean {
  return typeof v === "boolean" ? v : fb;
}

export function normalizeRegion(v: unknown, fallback: ValidRegion = "all"): ValidRegion {
  const s = String(v ?? "").trim().toLowerCase();
  return (VALID_REGIONS as readonly string[]).includes(s) ? (s as ValidRegion) : fallback;
}

export function mergeSettingsPatch(
  base: AppSettings,
  raw: Record<string, unknown>
): AppSettings {
  const sIn =
    raw.scanner && typeof raw.scanner === "object"
      ? (raw.scanner as Record<string, unknown>)
      : {};
  const aIn =
    raw.alerts && typeof raw.alerts === "object"
      ? (raw.alerts as Record<string, unknown>)
      : {};
  const asIn =
    raw.autoScan && typeof raw.autoScan === "object"
      ? (raw.autoScan as Record<string, unknown>)
      : {};
  const nIn =
    raw.notifications && typeof raw.notifications === "object"
      ? (raw.notifications as Record<string, unknown>)
      : {};

  return {
    scanner: {
      minRoicPct: asNum(sIn.minRoicPct, base.scanner.minRoicPct),
      minOeYieldPct: asNum(sIn.minOeYieldPct, base.scanner.minOeYieldPct),
      maxNetDebtToOe: asNum(sIn.maxNetDebtToOe, base.scanner.maxNetDebtToOe),
      min1yRevGrowthPct: asNum(sIn.min1yRevGrowthPct, base.scanner.min1yRevGrowthPct),
      max1yShareChgPct: asNum(sIn.max1yShareChgPct, base.scanner.max1yShareChgPct),
      maxSbcToOcfPct: asNum(sIn.maxSbcToOcfPct, base.scanner.maxSbcToOcfPct),
      cacheTtlDays: asNonNegInt(sIn.cacheTtlDays, base.scanner.cacheTtlDays),
      excludeFinancialsAndReits: asBool(
        sIn.excludeFinancialsAndReits,
        base.scanner.excludeFinancialsAndReits
      ),
    },
    alerts: {
      sp5001dDropPct: asNeg(aIn.sp5001dDropPct, base.alerts.sp5001dDropPct),
      sp5001wDropPct: asNeg(aIn.sp5001wDropPct, base.alerts.sp5001wDropPct),
      sp5001mDropPct: asNeg(aIn.sp5001mDropPct, base.alerts.sp5001mDropPct),
      sp5001wCooldownDays: asNonNegInt(
        aIn.sp5001wCooldownDays,
        base.alerts.sp5001wCooldownDays
      ),
      sp5001mCooldownDays: asNonNegInt(
        aIn.sp5001mCooldownDays,
        base.alerts.sp5001mCooldownDays
      ),
      priceAlertCooldownDays: asNonNegInt(
        aIn.priceAlertCooldownDays,
        base.alerts.priceAlertCooldownDays
      ),
      enableFearAndGreed: asBool(
        aIn.enableFearAndGreed,
        base.alerts.enableFearAndGreed
      ),
    },
    autoScan: {
      enabled: asBool(asIn.enabled, base.autoScan.enabled),
      intervalDays: asMinOneInt(asIn.intervalDays, base.autoScan.intervalDays),
      region: normalizeRegion(asIn.region, base.autoScan.region),
      includeDividends: asBool(asIn.includeDividends, base.autoScan.includeDividends),
    },
    notifications: {
      soundOnScanComplete: asBool(
        nIn.soundOnScanComplete,
        base.notifications.soundOnScanComplete
      ),
      windowsNotifyOnScanComplete: asBool(
        nIn.windowsNotifyOnScanComplete,
        base.notifications.windowsNotifyOnScanComplete
      ),
      discordWebhookUrl:
        typeof nIn.discordWebhookUrl === "string"
          ? nIn.discordWebhookUrl.trim()
          : base.notifications.discordWebhookUrl,
    },
  };
}

export function resetSettingsSection(
  current: AppSettings,
  section: string
): AppSettings {
  const defaults = cloneDefaultSettings();
  return {
    scanner:
      section === "scanner" || section === "all" ? defaults.scanner : current.scanner,
    alerts:
      section === "alerts" || section === "all" ? defaults.alerts : current.alerts,
    autoScan:
      section === "autoScan" || section === "all"
        ? defaults.autoScan
        : current.autoScan,
    notifications:
      section === "notifications" || section === "all"
        ? {
            ...defaults.notifications,
            discordWebhookUrl: current.notifications.discordWebhookUrl,
          }
        : current.notifications,
  };
}

export function loadSettings(): AppSettings {
  const defaults = cloneDefaultSettings();
  if (!existsSync(SETTINGS_FILE)) return defaults;
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf-8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaults;
    return mergeSettingsPatch(defaults, raw as Record<string, unknown>);
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  writeFileAtomic(SETTINGS_FILE, JSON.stringify(settings, null, 2) + "\n");
}

export function getDesktopDir(): string {
  const home = process.env.USERPROFILE || process.env.HOME;
  if (home) {
    const desktop = resolve(home, "Desktop");
    try {
      if (existsSync(desktop) && statSync(desktop).isDirectory()) {
        return desktop;
      }
    } catch {
      // fall through
    }
  }
  return DATA_DIR;
}

export function getStage2OutputPath(dateStr: string): string {
  return resolve(getDesktopDir(), `stage2_prompt_${dateStr}.md`);
}

export function regionDisplay(region?: string): string {
  const raw = String(region ?? "all").trim().toLowerCase();
  if (!raw || raw === "all" || raw === "world") {
    return "World ETF (MSCI ACWI)";
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    if (
      parts.includes("all") ||
      SCAN_REGION_SLICES.every((s) => parts.includes(s))
    ) {
      return "World ETF (MSCI ACWI)";
    }
    return parts.map((p) => regionShortLabel(p)).join(" + ");
  }
  switch (parts[0]) {
    case "us":
      return "US (S&P 500)";
    case "eu":
      return "European";
    case "jp":
      return "Japanese (Nikkei 225)";
    case "asia":
      return "Asian";
    case "sa":
    case "latam":
      return "South American";
    case "other":
      return "Other World (CA, AU, EMEA)";
    default:
      return "World ETF (MSCI ACWI)";
  }
}

export function regionShortLabel(region?: string): string {
  const raw = String(region ?? "all").trim().toLowerCase();
  if (!raw || raw === "all" || raw === "world") {
    return "World ETF";
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    if (
      parts.includes("all") ||
      SCAN_REGION_SLICES.every((s) => parts.includes(s))
    ) {
      return "World ETF";
    }
    return parts.map((p) => regionShortLabel(p)).join(" + ");
  }
  switch (parts[0]) {
    case "us":
      return "US";
    case "eu":
      return "Europe";
    case "asia":
      return "Asia";
    case "jp":
      return "Japan";
    case "sa":
    case "latam":
      return "South America";
    case "other":
      return "Other World";
    default:
      return "World ETF";
  }
}
