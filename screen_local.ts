import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { resolve } from "node:path";
import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const ACWI_CSV_URL =
  "https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf/latest-holdings.csv";
const SP500_CSV_URL =
  "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv";
const NIKKEI_WIKI_URL = "https://en.wikipedia.org/wiki/Nikkei_225";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_USER_AGENT = "StonksScreener/1.0 (local-research-tool)";
const CHECKPOINT_FILE = resolve(import.meta.dirname, "scan_checkpoint.json");
const SETTINGS_FILE = resolve(import.meta.dirname, "settings.json");
const REPORTS_DIR = resolve(import.meta.dirname, "reports");
const SKIPPED_REPORT_FILE = resolve(REPORTS_DIR, "latest_scan_skipped.json");

const REQUEST_TIMEOUT_MS = 12_000;
const COOLDOWN_STEPS_SEC = [20, 45, 90, 150];
const CONSECUTIVE_ERROR_THRESHOLD = 5;

// Major European equities with Yahoo Finance exchange suffixes
const EUROPE_TICKERS = [
  "ASML.AS", "ADYEN.AS", "PROX.BR", "SAP.DE", "SIE.DE", "IFX.DE", "ADS.DE",
  "SHL.DE", "MTX.DE", "RHM.DE", "MC.PA", "RMS.PA", "SU.PA", "SAF.PA", "DSY.PA",
  "EL.PA", "NOVO-B.CO", "DSV.CO", "SPOT", "ATCO-A.ST", "EVO.ST", "HEXA-B.ST",
  "INVE-B.ST", "RACE.MI", "PRY.MI", "ITX.MC", "AMS.MC", "FER.MC", "LSEG.L",
  "REL.L", "EXPN.L", "III.L", "SGE.L", "HLMA.L", "AUTO.L", "LONN.SW", "PGHN.SW",
  "SIKA.SW", "STMN.SW", "VACN.SW", "KNEBV.HE", "WISE.L", "CRH", "FLUT",
];

// Major Asia (ex-Japan) equities with matching trading & reporting currencies
const ASIA_TICKERS = [
  // SEA & Korea USD-reporting leaders
  "CPNG", "SE", "GRAB", "MMYT",
  // South Korea (KRW)
  "005930.KS", "000660.KS", "207940.KS", "373220.KS", "035420.KS", "035720.KS",
  "259960.KS", "068270.KS", "005380.KS", "000270.KS", "012450.KS", "352820.KS",
  "042700.KS",
  // Taiwan (TWD)
  "2330.TW", "2454.TW", "2317.TW", "2308.TW", "2382.TW", "3711.TW", "2345.TW",
  "3661.TW", "6669.TW", "3008.TW", "2379.TW", "3034.TW",
  // India (INR)
  "DMART.NS", "ETERNAL.NS", "POLICYBZR.NS", "PAYTM.NS", "NAUKRI.NS", "TRENT.NS",
  "DIXON.NS", "INDIGO.NS", "TCS.NS", "INFY.NS", "BHARTIARTL.NS", "SUNPHARMA.NS",
  "PERSISTENT.NS", "COFORGE.NS", "HAL.NS", "BEL.NS",
  // China A-shares (CNY)
  "688981.SS", "688041.SS", "300750.SZ", "002594.SZ", "002371.SZ", "300308.SZ",
  "600519.SS", "300760.SZ", "000333.SZ", "002475.SZ",
  // Hong Kong & Singapore (HKD / SGD)
  "0388.HK", "0066.HK", "D05.SI", "O39.SI", "U11.SI", "S68.SI",
];

// Major South American equities with matching trading & reporting currencies
const SOUTH_AMERICA_TICKERS = [
  // Argentina, Brazil, Uruguay, Chile & Peru USD-reporting leaders
  "MELI", "NU", "DLO", "GLOB", "VTEX", "SQM", "SCCO", "BVN", "VIST", "PAM",
  "CAAP", "LTM",
  // Brazil (BRL)
  "WEGE3.SA", "ITUB4.SA", "BPAC11.SA", "RDOR3.SA", "RADL3.SA", "RENT3.SA",
  "PRIO3.SA", "SUZB3.SA", "VALE3.SA", "B3SA3.SA", "TOTS3.SA", "ABEV3.SA",
  "EQTL3.SA", "SBSP3.SA", "LREN3.SA", "VIVT3.SA", "GGBR4.SA",
  // Chile (CLP)
  "FALABELLA.SN", "CHILE.SN", "BSANTANDER.SN", "CENCOSUD.SN",
];

type RegionCode = "US" | "CA" | "EU" | "JP" | "ASIA" | "AU" | "SA" | "EMEA";

interface UniverseItem {
  symbol: string;
  region: RegionCode;
  name?: string;
}

interface SkippedTicker {
  symbol: string;
  name?: string;
  region: RegionCode;
  reason: string;
}

interface ScanCheckpoint {
  version: 1;
  region: string;
  includeDividends: boolean;
  startedAt: string;
  updatedAt: string;
  universe: UniverseItem[];
  nextIndex: number;
  passed: RankedStock[];
  skippedTickers?: SkippedTicker[];
  stats: Record<string, number>;
  firstErrorSample: string;
}

function summarizeSkipReason(errMsg: string): string {
  const s = String(errMsg || "").trim();
  if (/no price or market cap/i.test(s)) return "No price or market cap";
  if (/quote not found|not found|404/i.test(s)) return "Quote not found (Yahoo + symbol search)";
  if (/no fundamentals|fundamentals|timeseries/i.test(s)) return "No financial statements";
  if (/failed yahoo validation|schema/i.test(s)) return "Incomplete Yahoo data";
  if (/delisted|invalid/i.test(s)) return "Delisted or invalid symbol";
  return "No data available";
}

// Stage 1 quantitative thresholds (loaded from settings.json if present)
function loadScannerThresholds() {
  const defaults = {
    minRoicPct: 12.0,
    minOeYieldPct: 4.0,
    maxNetDebtToOe: 3.0,
    min1yRevGrowthPct: 0.0,
    max1yShareChgPct: 2.0,
    maxSbcToOcfPct: 20.0,
  };
  if (!existsSync(SETTINGS_FILE)) return defaults;
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf-8")) as {
      scanner?: Partial<typeof defaults>;
    };
    const s = raw?.scanner ?? {};
    const num = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) ? v : fallback;
    return {
      minRoicPct: num(s.minRoicPct, defaults.minRoicPct),
      minOeYieldPct: num(s.minOeYieldPct, defaults.minOeYieldPct),
      maxNetDebtToOe: num(s.maxNetDebtToOe, defaults.maxNetDebtToOe),
      min1yRevGrowthPct: num(s.min1yRevGrowthPct, defaults.min1yRevGrowthPct),
      max1yShareChgPct: num(s.max1yShareChgPct, defaults.max1yShareChgPct),
      maxSbcToOcfPct: num(s.maxSbcToOcfPct, defaults.maxSbcToOcfPct),
    };
  } catch {
    return defaults;
  }
}

const THRESHOLDS = loadScannerThresholds();
const MIN_ROIC_PCT = THRESHOLDS.minRoicPct;
const MIN_OE_YIELD_PCT = THRESHOLDS.minOeYieldPct;
const MAX_NET_DEBT_TO_OE = THRESHOLDS.maxNetDebtToOe;
const MIN_1Y_REV_GROWTH_PCT = THRESHOLDS.min1yRevGrowthPct;
const MAX_1Y_SHARE_CHG_PCT = THRESHOLDS.max1yShareChgPct;
const MAX_SBC_TO_OCF_PCT = THRESHOLDS.maxSbcToOcfPct;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface ExtractedFinancials {
  periodLabel: "TTM" | "FY";
  asOf: string;
  revGrowthPct: number;
  opInc: number;
  ocf: number;
  capex: number;
  sbc: number;
  shares: number;
  prevShares: number;
  equity: number;
  debt: number;
  cash: number;
}

interface RankedStock {
  symbol: string;
  region: RegionCode;
  name: string;
  currency: string;
  price: number;
  marketCapB: number;
  periodLabel: "TTM" | "FY";
  asOf: string;
  roicPct: number;
  oeYieldPct: number;
  netDebtToOe: number;
  revGrowthPct: number;
  shareChgPct: number;
  sbcToOcfPct: number;
}

const stats: Record<string, number> = {
  passed: 0,
  ttmUsed: 0,
  fyFallback: 0,
  secFallback: 0,
  fallbackResolved: 0,
  dividendPayer: 0,
  currencyMismatch: 0,
  missingFields: 0,
  negOwnerEarnings: 0,
  failedThresholds: 0,
  errors: 0,
};
let firstErrorSample = "";

function normalizeCurrency(curr: string): string {
  return curr === "GBp" ? "GBP" : curr.toUpperCase();
}

function isoDate(d: unknown): string {
  return new Date(d as string | number | Date).toISOString().slice(0, 10);
}

function getRev(row: Record<string, any>): number | null {
  const val = row.totalRevenue ?? row.operatingRevenue;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function getOpInc(row: Record<string, any>): number | null {
  const val =
    row.operatingIncome ?? row.totalOperatingIncomeAsReported ?? row.EBIT;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function getShares(row: Record<string, any>): number | null {
  const val =
    row.dilutedAverageShares ??
    row.basicAverageShares ??
    row.ordinarySharesNumber ??
    row.shareIssued;
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null;
}

function getEquity(row: Record<string, any>): number | null {
  const val =
    row.stockholdersEquity ??
    row.commonStockEquity ??
    row.totalEquityGrossMinorityInterest;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function getDebt(row: Record<string, any>): number {
  const val = row.totalDebt ?? row.longTermDebt ?? 0;
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, val) : 0;
}

function getCash(row: Record<string, any>): number {
  const val =
    row.cashAndCashEquivalents ??
    row.cashCashEquivalentsAndShortTermInvestments ??
    row.endCashPosition ??
    0;
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, val) : 0;
}

function isQuarterlySpanValid(rows: Array<Record<string, any>>): boolean {
  if (rows.length < 4) return false;
  const newest = new Date(rows[0].date).getTime();
  const oldest = new Date(rows[3].date).getTime();
  const spanDays = (newest - oldest) / 86_400_000;
  // 4 consecutive quarters span ~270-280 days; reject semi-annual/gapped data (>400 days)
  return spanDays >= 200 && spanDays <= 400;
}

function mergeByDate(
  primary: Array<Record<string, any>>,
  extra: Array<Record<string, any>>
): Array<Record<string, any>> {
  const map = new Map<string, Record<string, any>>();
  for (const row of primary) {
    if (!row?.date) continue;
    const key = isoDate(row.date);
    map.set(key, { ...(map.get(key) ?? {}), ...row });
  }
  for (const row of extra) {
    if (!row?.date) continue;
    const key = isoDate(row.date);
    map.set(key, { ...row, ...(map.get(key) ?? {}) });
  }
  return [...map.values()];
}

async function fetchSeriesWithFinancials(
  symbol: string,
  period1: string,
  type: "quarterly" | "annual"
): Promise<Array<Record<string, any>>> {
  const base = (await yahooFinance.fundamentalsTimeSeries(
    symbol,
    { period1, type, module: "all" },
    { validateResult: false }
  )) as Array<Record<string, any>>;

  if (!Array.isArray(base) || base.length === 0) return [];

  const sorted = [...base]
    .filter((r) => r?.date)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  // Yahoo's module:"all" occasionally drops income-statement keys (e.g., totalRevenue / operatingIncome)
  const checkCount = Math.min(type === "quarterly" ? 4 : 2, sorted.length);
  const missingIncome = sorted
    .slice(0, checkCount)
    .some((r) => getRev(r) === null || getOpInc(r) === null);

  if (!missingIncome) return sorted;

  try {
    const finOnly = (await yahooFinance.fundamentalsTimeSeries(
      symbol,
      { period1, type, module: "financials" },
      { validateResult: false }
    )) as Array<Record<string, any>>;
    if (Array.isArray(finOnly) && finOnly.length > 0) {
      return mergeByDate(sorted, finOnly).sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
    }
  } catch {
    // Proceed with base rows if supplemental fetch fails
  }

  return sorted;
}

function extractTtmFromQuarterly(
  series: Array<Record<string, any>>,
  summaryRevGrowthPct: number | null
): ExtractedFinancials | null {
  const sorted = series
    .filter(
      (row) =>
        row?.date &&
        typeof row.operatingCashFlow === "number" &&
        getOpInc(row) !== null
    )
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  if (sorted.length < 4) return null;

  const cur4 = sorted.slice(0, 4);
  if (!isQuarterlySpanValid(cur4)) return null;

  let opInc = 0;
  let ocf = 0;
  let capex = 0;
  let sbc = 0;
  let cur4Rev = 0;
  let cur4RevComplete = true;

  for (const q of cur4) {
    const qOp = getOpInc(q);
    if (qOp === null || typeof q.operatingCashFlow !== "number") return null;
    opInc += qOp;
    ocf += q.operatingCashFlow;
    capex += Math.abs(q.capitalExpenditure ?? q.purchaseOfPPE ?? 0);
    sbc += Math.max(0, q.stockBasedCompensation ?? 0);

    const qRev = getRev(q);
    if (qRev === null) cur4RevComplete = false;
    else cur4Rev += qRev;
  }

  const latest = cur4[0];
  const shares = getShares(latest);
  // Exact YoY quarter share count needs only 5 quarters (index 0 vs index 4)
  const prevShares =
    sorted.length >= 5 ? getShares(sorted[4]) : getShares(cur4[3]);
  const equity = getEquity(latest);

  if (ocf <= 0 || !shares || !prevShares || equity === null) {
    return null;
  }

  // Revenue growth priority: 8-quarter TTM YoY -> Yahoo financialData.revenueGrowth -> 5-quarter YoY
  let revGrowthPct: number | null = null;
  if (sorted.length >= 8 && cur4RevComplete) {
    const prev4 = sorted.slice(4, 8);
    if (isQuarterlySpanValid(prev4)) {
      const prevRevs = prev4.map(getRev);
      if (prevRevs.every((v): v is number => v !== null)) {
        const prev4Rev = prevRevs.reduce((a, b) => a + b, 0);
        if (prev4Rev > 0) revGrowthPct = ((cur4Rev - prev4Rev) / prev4Rev) * 100;
      }
    }
  }
  if (revGrowthPct === null && summaryRevGrowthPct !== null) {
    revGrowthPct = summaryRevGrowthPct;
  }
  if (revGrowthPct === null && sorted.length >= 5) {
    const r0 = getRev(cur4[0]);
    const r4 = getRev(sorted[4]);
    if (r0 !== null && r4 !== null && r4 > 0) {
      revGrowthPct = ((r0 - r4) / r4) * 100;
    }
  }
  if (revGrowthPct === null) return null;

  return {
    periodLabel: "TTM",
    asOf: isoDate(latest.date),
    revGrowthPct,
    opInc,
    ocf,
    capex,
    sbc,
    shares,
    prevShares,
    equity,
    debt: getDebt(latest),
    cash: getCash(latest),
  };
}

function extractFromAnnual(
  series: Array<Record<string, any>>,
  summaryRevGrowthPct: number | null
): ExtractedFinancials | null {
  const sorted = series
    .filter(
      (row) =>
        row?.date &&
        typeof row.operatingCashFlow === "number" &&
        getOpInc(row) !== null
    )
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  if (sorted.length < 2) return null;

  const latest = sorted[0];
  const prev = sorted[1];

  const opInc = getOpInc(latest);
  const ocf = latest.operatingCashFlow;
  const shares = getShares(latest);
  const prevShares = getShares(prev);
  const equity = getEquity(latest);

  if (
    opInc === null ||
    typeof ocf !== "number" ||
    ocf <= 0 ||
    !shares ||
    !prevShares ||
    equity === null
  ) {
    return null;
  }

  const rev = getRev(latest);
  const prevRev = getRev(prev);
  let revGrowthPct: number | null = null;
  if (rev !== null && prevRev !== null && prevRev > 0) {
    revGrowthPct = ((rev - prevRev) / prevRev) * 100;
  } else if (summaryRevGrowthPct !== null) {
    revGrowthPct = summaryRevGrowthPct;
  }
  if (revGrowthPct === null) return null;

  return {
    periodLabel: "FY",
    asOf: isoDate(latest.date),
    revGrowthPct,
    opInc,
    ocf,
    capex: Math.abs(latest.capitalExpenditure ?? latest.purchaseOfPPE ?? 0),
    sbc: Math.max(0, latest.stockBasedCompensation ?? 0),
    shares,
    prevShares,
    equity,
    debt: getDebt(latest),
    cash: getCash(latest),
  };
}

async function fetchSp500Tickers(): Promise<Array<{ symbol: string; name?: string }>> {
  try {
    const res = await fetch(SP500_CSV_URL, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LocalScreener/1.0)" },
    });
    if (!res.ok) return [];
    const csv = await res.text();
    const seen = new Set<string>();
    const out: Array<{ symbol: string; name?: string }> = [];
    for (const line of csv.split(/\r?\n/).slice(1)) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      const raw = cols[0]?.trim().replace(/^"|"$/g, "");
      if (!raw) continue;
      const sym = raw.replace(/\./g, "-").toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      const name = cols[1]?.trim().replace(/^"|"$/g, "") || undefined;
      out.push({ symbol: sym, name });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchNikkei225Tickers(): Promise<string[]> {
  try {
    const res = await fetch(NIKKEI_WIKI_URL, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LocalScreener/1.0)" },
    });
    if (!res.ok) return [];
    const html = await res.text();
    const matches = [...html.matchAll(/TYO:\s*(?:<[^>]+>)*(\d{4})/g)];
    return [...new Set(matches.map((m) => `${m[1]}.T`))];
  } catch {
    return [];
  }
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function locationToRegion(location: string): RegionCode {
  const loc = location.toLowerCase();
  if (loc === "united states") return "US";
  if (loc === "canada") return "CA";
  if (loc === "japan") return "JP";
  if (loc === "australia" || loc === "new zealand") return "AU";
  if (
    [
      "brazil",
      "chile",
      "peru",
      "colombia",
      "argentina",
      "mexico",
      "uruguay",
    ].includes(loc)
  ) {
    return "SA";
  }
  if (
    [
      "india",
      "china",
      "hong kong",
      "korea (south)",
      "taiwan",
      "singapore",
      "malaysia",
      "thailand",
      "indonesia",
      "philippines",
    ].includes(loc)
  ) {
    return "ASIA";
  }
  if (
    [
      "israel",
      "south africa",
      "turkey",
      "saudi arabia",
      "united arab emirates",
      "qatar",
      "kuwait",
      "egypt",
    ].includes(loc)
  ) {
    return "EMEA";
  }
  return "EU";
}

function mapAcwiToYahooSymbol(rawTicker: string, exchange: string): string | null {
  const t = rawTicker.trim().toUpperCase();
  const ex = exchange.trim().toLowerCase();
  if (!t || t === "-" || ex.includes("no market") || ex.includes("standard-classica-forts")) {
    return null;
  }

  const cleanDash = (s: string) => s.replace(/[\s.]+/g, "-").replace(/-+$/, "");
  const cleanAlnum = (s: string) => s.replace(/\s+/g, "").replace(/\.+$/, "");

  if (ex === "nyse" || ex === "nasdaq" || ex.includes("cboe")) {
    return cleanDash(t);
  }
  if (ex.includes("tokyo")) return `${cleanAlnum(t)}.T`;
  if (ex.includes("hong kong")) {
    const digits = cleanAlnum(t);
    return /^\d+$/.test(digits) ? `${digits.padStart(4, "0")}.HK` : `${digits}.HK`;
  }
  if (ex.includes("shanghai")) return `${cleanAlnum(t)}.SS`;
  if (ex.includes("shenzhen")) return `${cleanAlnum(t)}.SZ`;
  if (ex.includes("national stock exchange of india")) return `${cleanAlnum(t)}.NS`;
  if (ex === "bse ltd") return `${cleanAlnum(t)}.BO`;
  if (ex.includes("toronto")) return `${cleanDash(t)}.TO`;
  if (ex.includes("korea exchange (kosdaq)")) {
    return `${cleanAlnum(t).padStart(6, "0")}.KQ`;
  }
  if (ex.includes("korea exchange")) {
    return `${cleanAlnum(t).padStart(6, "0")}.KS`;
  }
  if (ex.includes("taiwan stock exchange")) return `${cleanAlnum(t)}.TW`;
  if (ex.includes("gretai")) return `${cleanAlnum(t)}.TWO`;
  if (ex.includes("london stock exchange")) return `${cleanAlnum(t)}.L`;
  if (ex.includes("euronext paris")) return `${cleanAlnum(t)}.PA`;
  if (ex.includes("xetra")) return `${cleanAlnum(t)}.DE`;
  if (ex.includes("asx")) return `${cleanAlnum(t)}.AX`;
  if (ex === "xbsp") return `${cleanAlnum(t)}.SA`;
  if (ex.includes("six swiss")) return `${cleanAlnum(t)}.SW`;
  if (ex.includes("nasdaq omx nordic")) return `${cleanDash(t)}.ST`;
  if (ex.includes("saudi")) return `${cleanAlnum(t)}.SR`;
  if (ex.includes("johannesburg")) return `${cleanAlnum(t)}.JO`;
  if (ex.includes("borsa italiana")) return `${cleanAlnum(t)}.MI`;
  if (ex.includes("euronext amsterdam")) return `${cleanAlnum(t)}.AS`;
  if (ex.includes("bolsa de madrid")) return `${cleanAlnum(t)}.MC`;
  if (ex.includes("bolsa mexicana")) return `${cleanAlnum(t)}.MX`;
  if (ex.includes("bursa malaysia")) return `${cleanAlnum(t)}.KL`;
  if (ex.includes("warsaw")) return `${cleanAlnum(t)}.WA`;
  if (ex.includes("copenhagen")) return `${cleanDash(t)}.CO`;
  if (ex.includes("tel aviv")) return `${cleanAlnum(t)}.TA`;
  if (ex.includes("singapore exchange")) return `${cleanAlnum(t)}.SI`;
  if (ex.includes("euronext brussels")) return `${cleanAlnum(t)}.BR`;
  if (ex.includes("helsinki")) return `${cleanDash(t)}.HE`;
  if (ex.includes("oslo")) return `${cleanAlnum(t)}.OL`;
  if (ex.includes("thailand")) return `${t.replace(/\.R$/i, "")}.BK`;
  if (ex.includes("athens")) return `${cleanAlnum(t)}.AT`;
  if (ex.includes("istanbul")) return `${t.replace(/\.E$/i, "")}.IS`;
  if (ex.includes("santiago")) return `${cleanDash(t)}.SN`;
  if (ex.includes("dubai")) return `${cleanAlnum(t)}.AE`;
  if (ex.includes("abu dhabi")) return `${cleanAlnum(t)}.AD`;
  if (ex.includes("qatar")) return `${cleanAlnum(t)}.QA`;
  if (ex.includes("philippine")) return `${cleanAlnum(t)}.PS`;
  if (ex.includes("indonesia")) return `${cleanAlnum(t)}.JK`;
  if (ex.includes("lisbon")) return `${cleanAlnum(t)}.LS`;
  if (ex.includes("wiener")) return `${cleanAlnum(t)}.VI`;
  if (ex.includes("irish")) return `${cleanAlnum(t)}.IR`;
  if (ex.includes("new zealand")) return `${cleanAlnum(t)}.NZ`;
  if (ex.includes("budapest")) return `${cleanAlnum(t)}.BD`;
  if (ex.includes("colombia")) return `${cleanAlnum(t)}.CL`;
  if (ex.includes("prague")) return `${cleanAlnum(t)}.PR`;
  if (ex.includes("egyptian")) return `${cleanAlnum(t)}.CA`;
  if (ex.includes("kuwait")) return `${cleanAlnum(t)}.KW`;

  return null;
}

async function fetchWorldEtfTickers(): Promise<UniverseItem[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(ACWI_CSV_URL, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    });
    clearTimeout(timer);
    if (!res.ok) return [];

    const text = await res.text();
    const lines = text.split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => l.startsWith("Ticker,Name,"));
    if (headerIdx < 0) return [];

    const seen = new Set<string>();
    const items: UniverseItem[] = [];

    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = parseCsvLine(line);
      if (cols.length < 11) continue;
      if (cols[3]?.trim() !== "Equity") continue;

      const symbol = mapAcwiToYahooSymbol(cols[0] ?? "", cols[10] ?? "");
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      const name = (cols[1] ?? "").trim() || undefined;
      items.push({ symbol, region: locationToRegion(cols[9] ?? ""), name });
    }

    return items;
  } catch {
    return [];
  }
}

async function buildGlobalUniverse(regionFilter: string): Promise<UniverseItem[]> {
  if (regionFilter === "all" || regionFilter === "world") {
    const worldEtf = await fetchWorldEtfTickers();
    if (worldEtf.length >= 500) {
      return worldEtf;
    }
    console.error("World ETF CSV unavailable — falling back to combined regional lists.");
  }

  const universe: UniverseItem[] = [];
  const seen = new Set<string>();
  const add = (symbol: string, region: RegionCode, name?: string) => {
    if (!seen.has(symbol)) {
      seen.add(symbol);
      universe.push(name ? { symbol, region, name } : { symbol, region });
    }
  };

  if (regionFilter === "all" || regionFilter === "world" || regionFilter === "us") {
    const us = await fetchSp500Tickers();
    for (const item of us) add(item.symbol, "US", item.name);
  }
  if (regionFilter === "all" || regionFilter === "world" || regionFilter === "eu") {
    for (const symbol of EUROPE_TICKERS) add(symbol, "EU");
  }
  if (regionFilter === "all" || regionFilter === "world" || regionFilter === "asia" || regionFilter === "jp") {
    const jp = await fetchNikkei225Tickers();
    for (const symbol of jp) add(symbol, "JP");
  }
  if (regionFilter === "all" || regionFilter === "world" || regionFilter === "asia") {
    for (const symbol of ASIA_TICKERS) add(symbol, "ASIA");
  }
  if (regionFilter === "all" || regionFilter === "world" || regionFilter === "sa" || regionFilter === "latam") {
    for (const symbol of SOUTH_AMERICA_TICKERS) add(symbol, "SA");
  }

  return universe;
}

// ============================================================================
// FALLBACK TIER 2: Yahoo Finance Symbol Auto-Resolver (for exchange-suffix mismatches)
// ============================================================================
function cleanCompanyNameForSearch(name: string): string {
  return name
    .replace(/\b(PAR|ORD|REG|SHS|ADR|REIT|NV|N\.V\.|SA|S\.A\.|AG|SE|PLC|INC|CORP|CORPORATION|LTD|LIMITED|CO|AB|ASA|SPA|S\.P\.A\.|BHD|TBK|PJSC|OYJ|NVDR|K\.K\.|HOLDING|HOLDINGS|GROUP|CLASS\s+[A-Z]|CL\s+[A-Z]|SERIES\s+[A-Z]|SER\s+[A-Z]|NON-VOTING|VOTING|PREF|PREFERRED)\b/gi, " ")
    .replace(/[^A-Za-z0-9&'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTickerVariants(symbol: string): string[] {
  const variants: string[] = [];
  const dotIdx = symbol.lastIndexOf(".");
  const base = dotIdx >= 0 ? symbol.slice(0, dotIdx) : symbol;
  const suffix = dotIdx >= 0 ? symbol.slice(dotIdx) : "";

  // e.g. NOVOB.CO -> NOVO-B.CO, ATCOA.ST -> ATCO-A.ST, HEIAB.ST -> HEIA-B.ST
  const classMatch = base.match(/^([A-Z]{2,6})([AB])$/);
  if (classMatch && suffix) {
    variants.push(`${classMatch[1]}-${classMatch[2]}${suffix}`);
  }
  // e.g. BRK.B -> BRK-B or BRK-B.TO -> BRK.B.TO
  if (base.includes("-")) {
    variants.push(`${base.replace(/-/g, ".")}${suffix}`);
  } else if (base.includes(".")) {
    variants.push(`${base.replace(/\./g, "-")}${suffix}`);
  }
  // Trailing dot/character cleanup for UK/CA tickers
  if (suffix === ".L" && base.endsWith(".")) {
    variants.push(`${base.slice(0, -1)}.L`);
  }
  return variants.filter((v) => v && v !== symbol);
}

async function resolveYahooSymbolFallback(
  symbol: string,
  region: RegionCode,
  companyName?: string
): Promise<string | null> {
  const dotIdx = symbol.lastIndexOf(".");
  const expectedSuffix = dotIdx >= 0 ? symbol.slice(dotIdx).toUpperCase() : "";

  // 1. Try deterministic symbol format variations first (fast)
  for (const variant of buildTickerVariants(symbol)) {
    try {
      const probe = (await yahooFinance.quoteSummary(
        variant,
        { modules: ["price"] },
        { validateResult: false }
      )) as any;
      if (probe?.price?.regularMarketPrice > 0) {
        return variant;
      }
    } catch {
      // try next
    }
  }

  // 2. Search Yahoo Finance by cleaned company name
  if (!companyName) return null;
  const cleaned = cleanCompanyNameForSearch(companyName);
  const queries = [cleaned];
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length > 2) {
    queries.push(words.slice(0, 2).join(" "));
  }

  for (const q of queries) {
    if (q.length < 3) continue;
    try {
      const searchRes = (await yahooFinance.search(q, {
        quotesCount: 6,
        newsCount: 0,
      })) as any;
      const equities = (Array.isArray(searchRes?.quotes) ? searchRes.quotes : []).filter(
        (item: any) =>
          item &&
          typeof item.symbol === "string" &&
          item.symbol.toUpperCase() !== symbol.toUpperCase() &&
          (item.quoteType === "EQUITY" || !item.quoteType)
      );
      if (equities.length === 0) continue;

      // Prefer exact same exchange suffix if original had one
      if (expectedSuffix) {
        const sameExchange = equities.find((e: any) =>
          String(e.symbol).toUpperCase().endsWith(expectedSuffix)
        );
        if (sameExchange) return String(sameExchange.symbol).toUpperCase();
      } else if (region === "US") {
        const usMatch = equities.find((e: any) => !String(e.symbol).includes("."));
        if (usMatch) return String(usMatch.symbol).toUpperCase();
      }
      // Fallback: accept top equity result only if it's not an OTC pink sheet when we expect a major exchange
      const nonOtc = equities.find((e: any) => {
        const ex = String(e.exchange || "").toUpperCase();
        return ex !== "PNK" && ex !== "OQX" && ex !== "OBB";
      });
      if (nonOtc) return String(nonOtc.symbol).toUpperCase();
    } catch {
      // ignore search failure
    }
  }
  return null;
}

// ============================================================================
// FALLBACK TIER 3: Secondary Website — Official SEC EDGAR XBRL Company Facts (US)
// ============================================================================
let secTickerMapPromise: Promise<Map<string, string>> | null = null;

async function getSecTickerMap(): Promise<Map<string, string>> {
  if (!secTickerMapPromise) {
    secTickerMapPromise = (async () => {
      const map = new Map<string, string>();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        const res = await fetch(SEC_TICKERS_URL, {
          signal: controller.signal,
          headers: { "User-Agent": SEC_USER_AGENT },
        });
        clearTimeout(timer);
        if (!res.ok) return map;
        const data = (await res.json()) as Record<
          string,
          { cik_str?: number | string; ticker?: string }
        >;
        for (const entry of Object.values(data)) {
          if (!entry?.ticker || entry.cik_str === undefined) continue;
          const cik = String(entry.cik_str).padStart(10, "0");
          const t = String(entry.ticker).trim().toUpperCase();
          map.set(t, cik);
          if (t.includes("-")) map.set(t.replace(/-/g, "."), cik);
          if (t.includes(".")) map.set(t.replace(/\./g, "-"), cik);
        }
      } catch {
        // SEC unavailable
      }
      return map;
    })();
  }
  return secTickerMapPromise;
}

interface SecFactPoint {
  val: number;
  end: string;
  start?: string;
  form?: string;
  fy?: number;
  fp?: string;
  filed?: string;
}

function extractSecAnnualSeries(
  nsObj: Record<string, any> | undefined,
  concepts: string[],
  unitKeys: string[],
  isFlow: boolean
): Array<{ end: string; val: number }> {
  if (!nsObj) return [];
  for (const concept of concepts) {
    const units = nsObj[concept]?.units;
    if (!units) continue;
    let rawPoints: SecFactPoint[] | null = null;
    for (const uk of unitKeys) {
      if (Array.isArray(units[uk]) && units[uk].length > 0) {
        rawPoints = units[uk];
        break;
      }
    }
    if (!rawPoints) continue;

    // Keep 10-K annual entries (for flow items, verify duration ~300-400 days so Q4 standalone isn't picked)
    const byEnd = new Map<string, { end: string; val: number; filed: string }>();
    for (const pt of rawPoints) {
      if (typeof pt.val !== "number" || !Number.isFinite(pt.val) || !pt.end) continue;
      const form = String(pt.form || "").toUpperCase();
      if (form !== "10-K" && form !== "10-K/A" && form !== "20-F") continue;
      if (isFlow) {
        if (!pt.start) continue;
        const days = (new Date(pt.end).getTime() - new Date(pt.start).getTime()) / 86_400_000;
        if (days < 300 || days > 400) continue;
      }
      const existing = byEnd.get(pt.end);
      const filed = String(pt.filed || "");
      if (!existing || filed >= existing.filed) {
        byEnd.set(pt.end, { end: pt.end, val: pt.val, filed });
      }
    }

    const sorted = [...byEnd.values()].sort((a, b) => b.end.localeCompare(a.end));
    if (sorted.length > 0) {
      return sorted.map((x) => ({ end: x.end, val: x.val }));
    }
  }
  return [];
}

async function fetchSecEdgarFinancials(
  symbol: string,
  summaryRevGrowthPct: number | null
): Promise<ExtractedFinancials | null> {
  try {
    const tickerMap = await getSecTickerMap();
    const cik =
      tickerMap.get(symbol.toUpperCase()) ??
      tickerMap.get(symbol.toUpperCase().replace(/\./g, "-"));
    if (!cik) return null;

    await sleep(120); // polite SEC rate limit (<10 req/s)
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      signal: controller.signal,
      headers: { "User-Agent": SEC_USER_AGENT },
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = (await res.json()) as { facts?: Record<string, Record<string, any>> };
    const gaap = data?.facts?.["us-gaap"];
    const dei = data?.facts?.["dei"];
    if (!gaap) return null;

    const revSeries = extractSecAnnualSeries(
      gaap,
      [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "SalesRevenueGoodsNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
      ],
      ["USD"],
      true
    );
    const opIncSeries = extractSecAnnualSeries(gaap, ["OperatingIncomeLoss"], ["USD"], true);
    const ocfSeries = extractSecAnnualSeries(
      gaap,
      ["NetCashProvidedByUsedInOperatingActivities"],
      ["USD"],
      true
    );
    const capexSeries = extractSecAnnualSeries(
      gaap,
      [
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PaymentsToAcquireProductiveAssets",
      ],
      ["USD"],
      true
    );
    const sbcSeries = extractSecAnnualSeries(
      gaap,
      ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
      ["USD"],
      true
    );
    const equitySeries = extractSecAnnualSeries(
      gaap,
      [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
      ],
      ["USD"],
      false
    );
    const debtSeries = extractSecAnnualSeries(
      gaap,
      [
        "LongTermDebtAndCapitalLeaseObligations",
        "LongTermDebt",
        "LongTermDebtNoncurrent",
      ],
      ["USD"],
      false
    );
    const cashSeries = extractSecAnnualSeries(
      gaap,
      [
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsAndShortTermInvestments",
      ],
      ["USD"],
      false
    );
    let sharesSeries = extractSecAnnualSeries(
      gaap,
      [
        "WeightedAverageNumberOfDilutedSharesOutstanding",
        "WeightedAverageNumberOfSharesOutstandingBasic",
      ],
      ["shares"],
      true
    );
    if (sharesSeries.length < 2) {
      sharesSeries = extractSecAnnualSeries(
        dei,
        ["EntityCommonStockSharesOutstanding"],
        ["shares"],
        false
      );
    }

    const opInc = opIncSeries[0]?.val ?? null;
    const ocf = ocfSeries[0]?.val ?? null;
    const equity = equitySeries[0]?.val ?? null;
    const shares = sharesSeries[0]?.val ?? null;
    const prevShares = sharesSeries[1]?.val ?? null;

    if (
      opInc === null ||
      ocf === null ||
      ocf <= 0 ||
      equity === null ||
      !shares ||
      !prevShares
    ) {
      return null;
    }

    let revGrowthPct: number | null = null;
    if (revSeries.length >= 2 && revSeries[1].val > 0) {
      revGrowthPct = ((revSeries[0].val - revSeries[1].val) / revSeries[1].val) * 100;
    } else if (summaryRevGrowthPct !== null) {
      revGrowthPct = summaryRevGrowthPct;
    }
    if (revGrowthPct === null) return null;

    return {
      periodLabel: "FY",
      asOf: ocfSeries[0]?.end || opIncSeries[0]?.end || new Date().toISOString().slice(0, 10),
      revGrowthPct,
      opInc,
      ocf,
      capex: Math.abs(capexSeries[0]?.val ?? 0),
      sbc: Math.max(0, sbcSeries[0]?.val ?? 0),
      shares,
      prevShares,
      equity,
      debt: Math.max(0, debtSeries[0]?.val ?? 0),
      cash: Math.max(0, cashSeries[0]?.val ?? 0),
    };
  } catch {
    return null;
  }
}

async function evaluateCompany(
  symbol: string,
  region: RegionCode,
  includeDividends: boolean,
  companyName?: string,
  allowSymbolFallback = true
): Promise<RankedStock | null> {
  // Step 1: Fast quote + optional strict $0 dividend check
  let summary: any;
  try {
    summary = (await yahooFinance.quoteSummary(
      symbol,
      { modules: ["price", "summaryDetail", "financialData"] },
      { validateResult: false }
    )) as any;
  } catch (err) {
    if (allowSymbolFallback && !isThrottleOrNetworkError(err)) {
      const resolved = await resolveYahooSymbolFallback(symbol, region, companyName);
      if (resolved) {
        stats.fallbackResolved++;
        return evaluateCompany(resolved, region, includeDividends, companyName, false);
      }
    }
    throw err;
  }

  const divRate =
    summary?.summaryDetail?.dividendRate ??
    summary?.summaryDetail?.trailingAnnualDividendRate ??
    0;
  const divYield = summary?.summaryDetail?.dividendYield ?? 0;
  if (!includeDividends && (divRate > 0 || divYield > 0)) {
    stats.dividendPayer++;
    return null;
  }

  const rawPrice = summary?.price?.regularMarketPrice;
  const marketCap = summary?.price?.marketCap;
  const rawPriceCurr = summary?.price?.currency ?? "USD";
  const priceCurrency = normalizeCurrency(rawPriceCurr);
  const finCurrency = normalizeCurrency(
    summary?.financialData?.financialCurrency ?? priceCurrency
  );
  const price = rawPriceCurr === "GBp" && rawPrice ? rawPrice / 100 : rawPrice;
  const name = summary?.price?.shortName || summary?.price?.longName || companyName || symbol;
  const rawRevGrowth = summary?.financialData?.revenueGrowth;
  const summaryRevGrowthPct =
    typeof rawRevGrowth === "number" && Number.isFinite(rawRevGrowth)
      ? rawRevGrowth * 100
      : null;

  if (!price || price <= 0 || !marketCap || marketCap <= 0) {
    if (allowSymbolFallback) {
      const resolved = await resolveYahooSymbolFallback(symbol, region, companyName);
      if (resolved) {
        stats.fallbackResolved++;
        return evaluateCompany(resolved, region, includeDividends, companyName, false);
      }
    }
    throw new Error("No price or market cap");
  }
  if (finCurrency !== priceCurrency) {
    stats.currencyMismatch++;
    return null;
  }

  // Step 2: Try TTM (last 4 quarters) first; fall back to Annual, then SEC EDGAR (US)
  const threeYearsAgo = new Date();
  threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);
  const period1Q = threeYearsAgo.toISOString().slice(0, 10);

  let fin: ExtractedFinancials | null = null;

  try {
    const qSeries = await fetchSeriesWithFinancials(symbol, period1Q, "quarterly");
    fin = extractTtmFromQuarterly(qSeries, summaryRevGrowthPct);
  } catch {
    // Fall back to annual below
  }

  if (fin) {
    stats.ttmUsed++;
  } else {
    try {
      const fourYearsAgo = new Date();
      fourYearsAgo.setFullYear(fourYearsAgo.getFullYear() - 4);
      const aSeries = await fetchSeriesWithFinancials(
        symbol,
        fourYearsAgo.toISOString().slice(0, 10),
        "annual"
      );
      fin = extractFromAnnual(aSeries, summaryRevGrowthPct);
      if (fin) stats.fyFallback++;
    } catch (annErr) {
      if (isThrottleOrNetworkError(annErr)) throw annErr;
      // Fall through to SEC EDGAR secondary source below
    }
  }

  if (!fin && (region === "US" || !symbol.includes("."))) {
    fin = await fetchSecEdgarFinancials(symbol, summaryRevGrowthPct);
    if (fin) stats.secFallback++;
  }

  if (!fin) {
    stats.missingFields++;
    return null;
  }

  const ownerEarnings = fin.ocf - fin.capex - fin.sbc;
  if (ownerEarnings <= 0) {
    stats.negOwnerEarnings++;
    return null;
  }

  const investedCapital = fin.equity + fin.debt - fin.cash;
  if (investedCapital <= 0) {
    stats.failedThresholds++;
    return null;
  }

  const roicPct = ((fin.opInc * 0.79) / investedCapital) * 100;
  const oeYieldPct = (ownerEarnings / marketCap) * 100;
  const netDebtToOe = (fin.debt - fin.cash) / ownerEarnings;
  const revGrowthPct = fin.revGrowthPct;
  const shareChgPct = ((fin.shares - fin.prevShares) / fin.prevShares) * 100;
  const sbcToOcfPct = (fin.sbc / fin.ocf) * 100;

  if (
    roicPct < MIN_ROIC_PCT ||
    oeYieldPct < MIN_OE_YIELD_PCT ||
    netDebtToOe > MAX_NET_DEBT_TO_OE ||
    revGrowthPct < MIN_1Y_REV_GROWTH_PCT ||
    shareChgPct > MAX_1Y_SHARE_CHG_PCT ||
    sbcToOcfPct > MAX_SBC_TO_OCF_PCT
  ) {
    stats.failedThresholds++;
    return null;
  }

  stats.passed++;

  return {
    symbol,
    region,
    name,
    currency: priceCurrency,
    price,
    marketCapB: marketCap / 1e9,
    periodLabel: fin.periodLabel,
    asOf: fin.asOf,
    roicPct,
    oeYieldPct,
    netDebtToOe,
    revGrowthPct,
    shareChgPct,
    sbcToOcfPct,
  };
}

function formatRankedRow(c: RankedStock): string {
  return `- **${c.symbol}** [${c.region} | ${c.periodLabel} as of ${c.asOf}] (${c.name}) | Price: ${c.price.toFixed(
    2
  )} ${c.currency} | MktCap: ${c.marketCapB.toFixed(
    1
  )}B ${c.currency} | ROIC: ${c.roicPct.toFixed(
    1
  )}% | OE Yield: ${c.oeYieldPct.toFixed(
    2
  )}% | NetDebt/OE: ${c.netDebtToOe.toFixed(
    2
  )}x | 1Y Rev Growth: ${c.revGrowthPct.toFixed(
    1
  )}% | 1Y Share Chg: ${c.shareChgPct.toFixed(
    1
  )}% | SBC/OCF: ${c.sbcToOcfPct.toFixed(1)}%`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolveP, rejectP) => {
    const timer = setTimeout(() => {
      rejectP(new Error(`Request timed out after ${Math.round(ms / 1000)}s (${label})`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolveP(val);
      },
      (err) => {
        clearTimeout(timer);
        rejectP(err);
      }
    );
  });
}

function isThrottleOrNetworkError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("too many requests") ||
    msg.includes("rate limit") ||
    msg.includes("timed out") ||
    msg.includes("etimedout") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("eai_again") ||
    msg.includes("fetch failed") ||
    msg.includes("socket hang up") ||
    msg.includes("network") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("crumb")
  );
}

function saveCheckpoint(cp: ScanCheckpoint): void {
  try {
    writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2), "utf-8");
  } catch {
    // ignore disk save failure
  }
}

function loadCheckpoint(): ScanCheckpoint | null {
  if (!existsSync(CHECKPOINT_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(CHECKPOINT_FILE, "utf-8")) as ScanCheckpoint;
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.universe) &&
      parsed.universe.length > 0 &&
      typeof parsed.nextIndex === "number" &&
      parsed.nextIndex < parsed.universe.length
    ) {
      return parsed;
    }
  } catch {
    // corrupt checkpoint
  }
  return null;
}

function clearCheckpoint(): void {
  try {
    if (existsSync(CHECKPOINT_FILE)) unlinkSync(CHECKPOINT_FILE);
  } catch {
    // ignore
  }
}

function regionDisplayLabel(region: string): string {
  const r = region.toLowerCase();
  if (r === "us") return "US";
  if (r === "eu") return "Europe";
  if (r === "asia") return "Asia";
  if (r === "jp") return "Japan";
  if (r === "sa" || r === "latam") return "South America";
  return "World ETF";
}

function saveSkippedReport(payload: {
  date: string;
  scannedAt: string;
  region: string;
  regionLabel: string;
  totalScanned: number;
  passedCount: number;
  fallbackResolvedCount: number;
  secFallbackCount: number;
  skipped: SkippedTicker[];
}): void {
  try {
    if (!existsSync(REPORTS_DIR)) {
      mkdirSync(REPORTS_DIR, { recursive: true });
    }
    writeFileSync(SKIPPED_REPORT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  } catch {
    // ignore disk save failure
  }
}

function formatSkippedLine(sk: SkippedTicker): string {
  const namePart = sk.name ? ` (${sk.name.replace(/[|()]/g, " ").trim()})` : "";
  return `Skipped: ${sk.symbol} [${sk.region}]${namePart} | ${sk.reason}`;
}

async function main() {
  const modeArg =
    process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] ?? "file";
  let regionArg =
    process.argv.find((a) => a.startsWith("--region="))?.split("=")[1] ?? "all";
  let includeDividends =
    process.argv.includes("--include-dividends") ||
    process.argv.includes("--dividends=true");
  const resumeFlag = process.argv.includes("--resume");
  const today = new Date().toISOString().slice(0, 10);

  let universe: UniverseItem[] = [];
  let passed: RankedStock[] = [];
  let skippedTickers: SkippedTicker[] = [];
  let startIndex = 0;
  let startedAt = new Date().toISOString();

  const existingCp = resumeFlag ? loadCheckpoint() : null;
  if (existingCp) {
    regionArg = existingCp.region;
    includeDividends = existingCp.includeDividends;
    universe = existingCp.universe;
    passed = Array.isArray(existingCp.passed) ? existingCp.passed : [];
    skippedTickers = Array.isArray(existingCp.skippedTickers) ? existingCp.skippedTickers : [];
    startIndex = Math.max(0, Math.min(existingCp.nextIndex, universe.length));
    startedAt = existingCp.startedAt || startedAt;
    for (const k of Object.keys(stats)) {
      if (typeof existingCp.stats?.[k] === "number") {
        stats[k] = existingCp.stats[k];
      }
    }
    firstErrorSample = existingCp.firstErrorSample || "";

    console.error(
      `Loaded ${universe.length} global tickers (region=${regionArg}, dividends=${includeDividends ? "included" : "excluded"}). Resuming from ${startIndex}/${universe.length}...`
    );
    for (const prev of passed) {
      console.error(formatRankedRow(prev));
    }
    for (const sk of skippedTickers) {
      console.error(formatSkippedLine(sk));
    }
    console.error(
      `Progress: ${startIndex}/${universe.length} (${passed.length} passed, ${stats.errors} errors)`
    );
  } else {
    clearCheckpoint();
    universe = await buildGlobalUniverse(regionArg.toLowerCase());
    console.error(
      `Loaded ${universe.length} global tickers (region=${regionArg}, dividends=${includeDividends ? "included" : "excluded"}). Scanning...`
    );
  }

  let currentIdx = startIndex;
  const persistNow = () => {
    if (universe.length > 0 && currentIdx < universe.length) {
      saveCheckpoint({
        version: 1,
        region: regionArg,
        includeDividends,
        startedAt,
        updatedAt: new Date().toISOString(),
        universe,
        nextIndex: currentIdx,
        passed,
        skippedTickers,
        stats: { ...stats },
        firstErrorSample,
      });
    }
  };

  process.on("SIGINT", () => {
    persistNow();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    persistNow();
    process.exit(143);
  });

  let delayMs = universe.length > 800 ? 220 : 180;
  let consecutiveErrors = 0;
  let cooldownLevel = 0;

  for (let i = startIndex; i < universe.length; i++) {
    currentIdx = i;
    const { symbol, region, name: itemName } = universe[i];

    await sleep(delayMs);

    try {
      const result = await withTimeout(
        evaluateCompany(symbol, region, includeDividends, itemName),
        REQUEST_TIMEOUT_MS,
        symbol
      );
      consecutiveErrors = 0;
      cooldownLevel = 0;

      if (result) {
        passed.push(result);
        console.error(formatRankedRow(result));
        currentIdx = i + 1;
        persistNow();
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTransient = isThrottleOrNetworkError(err);
      consecutiveErrors++;

      if (isTransient || consecutiveErrors >= CONSECUTIVE_ERROR_THRESHOLD) {
        // Save progress before pausing so nothing found so far is ever lost
        currentIdx = i;
        persistNow();

        if (cooldownLevel >= COOLDOWN_STEPS_SEC.length) {
          console.error(
            `Paused: Yahoo Finance unavailable after multiple retries (${errMsg}). Saved progress at ${i}/${universe.length} (${passed.length} passed) — resume anytime.`
          );
          process.exit(2);
        }

        const waitSec = COOLDOWN_STEPS_SEC[cooldownLevel];
        cooldownLevel++;
        delayMs = Math.min(600, Math.round(delayMs * 1.45));
        consecutiveErrors = 0;

        console.error(
          `Cooldown: ${waitSec}s (${isTransient ? "rate limit / timeout" : "repeated errors"}) — saved ${i}/${universe.length} (${passed.length} passed), auto-resuming...`
        );
        await sleep(waitSec * 1000);
        console.error(
          `Resumed: continuing from ${i + 1}/${universe.length} (${passed.length} passed)`
        );
        i--; // retry this exact ticker
        continue;
      }

      stats.errors++;
      const reason = summarizeSkipReason(errMsg);
      const skEntry: SkippedTicker = itemName
        ? { symbol, name: itemName, region, reason }
        : { symbol, region, reason };
      skippedTickers.push(skEntry);
      console.error(formatSkippedLine(skEntry));
      if (!firstErrorSample) {
        firstErrorSample = `${symbol}: ${errMsg}`;
      }
    }

    currentIdx = i + 1;
    if (currentIdx % 10 === 0 || currentIdx === universe.length) {
      console.error(
        `Progress: ${currentIdx}/${universe.length} (${passed.length} passed, ${stats.errors} errors)`
      );
      persistNow();
    }
  }

  clearCheckpoint();

  saveSkippedReport({
    date: today,
    scannedAt: new Date().toISOString(),
    region: regionArg.toLowerCase(),
    regionLabel: regionDisplayLabel(regionArg),
    totalScanned: universe.length,
    passedCount: passed.length,
    fallbackResolvedCount: stats.fallbackResolved,
    secFallbackCount: stats.secFallback,
    skipped: skippedTickers,
  });

  console.error("\n--- Scan Breakdown ---");
  console.error(
    `Passed: ${stats.passed} (TTM: ${stats.ttmUsed}, FY fallback: ${stats.fyFallback}, SEC EDGAR fallback: ${stats.secFallback}, Symbol auto-resolved: ${stats.fallbackResolved}) | Dividends: ${stats.dividendPayer} | Failed thresholds: ${stats.failedThresholds} | Missing fields: ${stats.missingFields} | Neg OE: ${stats.negOwnerEarnings} | Currency mismatch: ${stats.currencyMismatch} | Skipped: ${stats.errors}`
  );
  if (firstErrorSample) {
    console.error(`First error sample -> ${firstErrorSample}`);
  }

  if (passed.length === 0) {
    console.log(
      `\nDone! 0 companies passed Stage 1 — nothing was copied to clipboard or saved to file.`
    );
    return;
  }

  passed.sort((a, b) => b.oeYieldPct - a.oeYieldPct);

  const rows = passed.map(formatRankedRow).join("\n");

  const dividendScopeText = includeDividends
    ? "high-ROIC, cash-generative companies (including dividend payers)"
    : "all non-dividend, high-ROIC, cash-generative companies";
  const dividendRiskText = includeDividends
    ? "or unsustainable dividend payout risk"
    : "or irregular special-dividend risk";

  const promptText = [
    `# Stage 2 Qualitative Filter (Global) - ${today}`,
    ``,
    `Act as a strict, skeptical, fundamentals-first equity analyst using a guilty-until-proven-innocent standard. Review the Stage 1 global survivors below (Global All-World ETF universe - ${dividendScopeText} evaluated on TTM financials where available).`,
    ``,
    `For each company, ask first why the market might be pricing it cheaply. Downgrade to **WATCH** or **FAIL** any company facing credible AI commoditization, seat-based SaaS compression, secular moat erosion, cyclical peak earnings, ${dividendRiskText}.`,
    ``,
    `Output rules (STRICT — my Stonks app parses your response directly):`,
    `1. **DO NOT include any FAIL stocks** anywhere in your response. Drop them completely.`,
    `2. Sort surviving stocks with **PASS** first, then **WATCH**.`,
    `3. Return **ONLY** a single valid JSON object inside one \`\`\`json code block — no prose before or after, no markdown tables, no citation tags.`,
    `4. If zero stocks survive (all FAIL), return \`"survivors": []\`.`,
    ``,
    `Required JSON format:`,
    `\`\`\`json`,
    `{`,
    `  "type": "stonks_stage2",`,
    `  "date": "${today}",`,
    `  "survivors": [`,
    `    {`,
    `      "symbol": "TICKER",`,
    `      "name": "Company Name",`,
    `      "field": "Industry / Sector",`,
    `      "verdict": "PASS",`,
    `      "reason": "1 concise sentence explaining why the moat, durability, and valuation hold up (or why it is WATCH)."`,
    `    }`,
    `  ]`,
    `}`,
    `\`\`\``,
    ``,
    `## Stage 1 Survivors (${passed.length})`,
    rows || "*(None)*",
  ].join("\n");

  if (modeArg === "clipboard") {
    execSync("clip", { input: promptText, encoding: "utf-8" });
    console.log(
      `\nDone! Copied ${passed.length} global Stage 1 survivors + Stage 2 prompt to your clipboard.`
    );
    return;
  }

  const outPath = resolve(import.meta.dirname, "..", `stage2_prompt_${today}.md`);
  writeFileSync(outPath, promptText, "utf-8");
  console.log(
    `\nDone! Saved ${passed.length} global Stage 1 survivors to:\n${outPath}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});