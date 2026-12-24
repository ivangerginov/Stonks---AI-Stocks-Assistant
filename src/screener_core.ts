import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { writeFileAtomic } from "./platform.ts";

// Major European equities with Yahoo Finance exchange suffixes (used as fallback & supplement)
export const EUROPE_TICKERS = [
  "ASML.AS", "ADYEN.AS", "PROX.BR", "SAP.DE", "SIE.DE", "IFX.DE", "ADS.DE",
  "SHL.DE", "MTX.DE", "RHM.DE", "MC.PA", "RMS.PA", "SU.PA", "SAF.PA", "DSY.PA",
  "EL.PA", "NOVO-B.CO", "DSV.CO", "SPOT", "ATCO-A.ST", "EVO.ST", "HEXA-B.ST",
  "INVE-B.ST", "RACE.MI", "PRY.MI", "ITX.MC", "AMS.MC", "FER.MC", "LSEG.L",
  "REL.L", "EXPN.L", "III.L", "SGE.L", "HLMA.L", "AUTO.L", "LONN.SW", "PGHN.SW",
  "SIKA.SW", "STMN.SW", "VACN.SW", "KNEBV.HE", "WISE.L", "CRH", "FLUT",
];

// Major Asia (ex-Japan) equities with matching trading & reporting currencies
export const ASIA_TICKERS = [
  "CPNG", "SE", "GRAB", "MMYT",
  "005930.KS", "000660.KS", "207940.KS", "373220.KS", "035420.KS", "035720.KS",
  "259960.KS", "068270.KS", "005380.KS", "000270.KS", "012450.KS", "352820.KS",
  "042700.KS",
  "2330.TW", "2454.TW", "2317.TW", "2308.TW", "2382.TW", "3711.TW", "2345.TW",
  "3661.TW", "6669.TW", "3008.TW", "2379.TW", "3034.TW",
  "DMART.NS", "ETERNAL.NS", "POLICYBZR.NS", "PAYTM.NS", "NAUKRI.NS", "TRENT.NS",
  "DIXON.NS", "INDIGO.NS", "TCS.NS", "INFY.NS", "BHARTIARTL.NS", "SUNPHARMA.NS",
  "PERSISTENT.NS", "COFORGE.NS", "HAL.NS", "BEL.NS",
  "688981.SS", "688041.SS", "300750.SZ", "002594.SZ", "002371.SZ", "300308.SZ",
  "600519.SS", "300760.SZ", "000333.SZ", "002475.SZ",
  "0388.HK", "0066.HK", "D05.SI", "O39.SI", "U11.SI", "S68.SI",
];

// Major South American equities with matching trading & reporting currencies
export const SOUTH_AMERICA_TICKERS = [
  "MELI", "NU", "DLO", "GLOB", "VTEX", "SQM", "SCCO", "BVN", "VIST", "PAM",
  "CAAP", "LTM",
  "WEGE3.SA", "ITUB4.SA", "BPAC11.SA", "RDOR3.SA", "RADL3.SA", "RENT3.SA",
  "PRIO3.SA", "SUZB3.SA", "VALE3.SA", "B3SA3.SA", "TOTS3.SA", "ABEV3.SA",
  "EQTL3.SA", "SBSP3.SA", "LREN3.SA", "VIVT3.SA", "GGBR4.SA",
  "FALABELLA.SN", "CHILE.SN", "BSANTANDER.SN", "CENCOSUD.SN",
];

export type RegionCode = "US" | "CA" | "EU" | "JP" | "ASIA" | "AU" | "SA" | "EMEA";

export interface UniverseItem {
  symbol: string;
  region: RegionCode;
  name?: string;
}

export interface SkippedTicker {
  symbol: string;
  name?: string;
  region: RegionCode;
  reason: string;
}

export interface ScannerThresholds {
  minRoicPct: number;
  minOeYieldPct: number;
  maxNetDebtToOe: number;
  min1yRevGrowthPct: number;
  max1yShareChgPct: number;
  maxSbcToOcfPct: number;
}

export interface ExtractedFinancials {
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
  effectiveTaxRate?: number;
}

export interface RankedStock {
  symbol: string;
  region: RegionCode;
  name: string;
  currency: string;
  price: number;
  marketCapB: number;
  periodLabel: "TTM" | "FY";
  asOf: string;
  roicPct: number;
  roicAssetLight?: boolean;
  oeYieldPct: number;
  netDebtToOe: number;
  revGrowthPct: number;
  shareChgPct: number;
  sbcToOcfPct: number;
  capexToOcfPct?: number;
  preCapexYieldPct?: number;
  reinvestor?: boolean;
  reinvestorNote?: string;
  isNew?: boolean;
}

export interface ScanCheckpoint {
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

export interface FundamentalsCacheEntry {
  currency: string;
  fetchedAt: string;
  source: "yahoo_ttm" | "yahoo_fy" | "sec_edgar";
  financials: ExtractedFinancials;
}

export interface FundamentalsCache {
  version: 1;
  entries: Record<string, FundamentalsCacheEntry>;
}

const DEFAULT_TAX_RATE = 0.21;

export const EXCLUDED_SECTORS = new Set(["financial services", "real estate"]);

export function isExcludedSector(sector: string | undefined | null): boolean {
  if (!sector) return false;
  return EXCLUDED_SECTORS.has(String(sector).trim().toLowerCase());
}

export function normalizeCurrencyAndPrice(
  rawCurr: string | undefined | null,
  rawPrice: number | undefined | null
): { currency: string; price: number | null; factor: number } {
  const curr = String(rawCurr ?? "USD").trim();
  let currency = curr.toUpperCase();
  let factor = 1;

  if (curr === "GBp" || curr === "GBX" || curr === "Gbx") {
    currency = "GBP";
    factor = 100;
  } else if (curr === "ILA" || curr === "ILa") {
    currency = "ILS";
    factor = 100;
  } else if (curr === "ZAc" || curr === "ZAC") {
    currency = "ZAR";
    factor = 100;
  }

  const price =
    typeof rawPrice === "number" && Number.isFinite(rawPrice)
      ? rawPrice / factor
      : null;

  return { currency, price, factor };
}

export function normalizeCurrency(curr: string): string {
  return normalizeCurrencyAndPrice(curr, null).currency;
}

export function isoDate(d: unknown): string {
  return new Date(d as string | number | Date).toISOString().slice(0, 10);
}

export function summarizeSkipReason(errMsg: string): string {
  const s = String(errMsg || "").trim();
  if (/no price or market cap/i.test(s)) return "No price or market cap";
  if (/quote not found|not found|404/i.test(s))
    return "Quote not found (Yahoo + symbol search)";
  if (/no fundamentals|fundamentals|timeseries/i.test(s))
    return "No financial statements";
  if (/failed yahoo validation|schema/i.test(s)) return "Incomplete Yahoo data";
  if (/delisted|invalid/i.test(s)) return "Delisted or invalid symbol";
  return "No data available";
}

export function getRev(row: Record<string, any>): number | null {
  const val = row.totalRevenue ?? row.operatingRevenue;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function getOpInc(row: Record<string, any>): number | null {
  const val =
    row.operatingIncome ?? row.totalOperatingIncomeAsReported ?? row.EBIT;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function getShares(row: Record<string, any>): number | null {
  const val =
    row.dilutedAverageShares ??
    row.basicAverageShares ??
    row.ordinarySharesNumber ??
    row.shareIssued;
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null;
}

export function getEquity(row: Record<string, any>): number | null {
  const val =
    row.stockholdersEquity ??
    row.commonStockEquity ??
    row.totalEquityGrossMinorityInterest;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function getDebt(row: Record<string, any>): number {
  const val = row.totalDebt ?? row.longTermDebt ?? 0;
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, val) : 0;
}

export function getCash(row: Record<string, any>): number {
  const val =
    row.cashAndCashEquivalents ??
    row.cashCashEquivalentsAndShortTermInvestments ??
    row.endCashPosition ??
    0;
  return typeof val === "number" && Number.isFinite(val) ? Math.max(0, val) : 0;
}

function getTaxProvision(row: Record<string, any>): number | null {
  const val = row.taxProvision;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function getPretaxIncome(row: Record<string, any>): number | null {
  const val = row.pretaxIncome;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function computeClampedTaxRate(
  taxSum: number,
  pretaxSum: number,
  hasTaxData: boolean
): number {
  if (!hasTaxData || pretaxSum <= 0 || taxSum <= 0) return DEFAULT_TAX_RATE;
  const raw = taxSum / pretaxSum;
  return Math.max(0.1, Math.min(0.35, raw));
}

export function isQuarterlySpanValid(rows: Array<Record<string, any>>): boolean {
  if (rows.length < 4) return false;
  const newest = new Date(rows[0].date).getTime();
  const oldest = new Date(rows[3].date).getTime();
  const spanDays = (newest - oldest) / 86_400_000;
  return spanDays >= 200 && spanDays <= 400;
}

export function mergeByDate(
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

export function extractTtmFromQuarterly(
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
  let taxSum = 0;
  let pretaxSum = 0;
  let taxComplete = true;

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

    const qTax = getTaxProvision(q);
    const qPre = getPretaxIncome(q);
    if (qTax === null || qPre === null) taxComplete = false;
    else {
      taxSum += qTax;
      pretaxSum += qPre;
    }
  }

  const latest = cur4[0];
  const shares = getShares(latest);
  const prevShares =
    sorted.length >= 5 ? getShares(sorted[4]) : getShares(cur4[3]);
  const equity = getEquity(latest);

  if (ocf <= 0 || !shares || !prevShares || equity === null) {
    return null;
  }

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
    effectiveTaxRate: computeClampedTaxRate(taxSum, pretaxSum, taxComplete),
  };
}

export function extractFromAnnual(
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

  const tax = getTaxProvision(latest);
  const pretax = getPretaxIncome(latest);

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
    effectiveTaxRate: computeClampedTaxRate(
      tax ?? 0,
      pretax ?? 0,
      tax !== null && pretax !== null
    ),
  };
}

export interface EvaluatedMetrics {
  roicPct: number;
  roicAssetLight: boolean;
  oeYieldPct: number;
  netDebtToOe: number;
  revGrowthPct: number;
  shareChgPct: number;
  sbcToOcfPct: number;
  capexToOcfPct: number;
  preCapexYieldPct: number;
  reinvestor: boolean;
  reinvestorNote?: string;
}

export type EvaluationResult =
  | { ok: true; metrics: EvaluatedMetrics }
  | { ok: false; reason: "negOwnerEarnings" | "failedThresholds" };

export function evaluateFinancialMetrics(
  fin: ExtractedFinancials,
  marketCap: number,
  thresholds: ScannerThresholds
): EvaluationResult {
  const ownerEarnings = fin.ocf - fin.capex - fin.sbc;
  const preCapexCash = fin.ocf - fin.sbc;
  const capexToOcfPct = fin.ocf > 0 ? (fin.capex / fin.ocf) * 100 : 0;

  if (ownerEarnings <= 0 && (fin.ocf <= 0 || preCapexCash <= 0)) {
    return { ok: false, reason: "negOwnerEarnings" };
  }

  const taxRate =
    typeof fin.effectiveTaxRate === "number" && Number.isFinite(fin.effectiveTaxRate)
      ? Math.max(0.1, Math.min(0.35, fin.effectiveTaxRate))
      : DEFAULT_TAX_RATE;
  const nopat = fin.opInc * (1 - taxRate);
  const investedCapital = fin.equity + fin.debt - fin.cash;
  const netDebt = fin.debt - fin.cash;
  const cashFlowDenom = ownerEarnings > 0 ? ownerEarnings : preCapexCash;
  const netDebtToOe = netDebt / cashFlowDenom;

  let roicPct: number;
  let roicAssetLight = false;

  if (investedCapital > 0) {
    roicPct = (nopat / investedCapital) * 100;
  } else {
    if (fin.opInc <= 0) {
      return { ok: false, reason: ownerEarnings <= 0 ? "negOwnerEarnings" : "failedThresholds" };
    }
    const isNetCashAssetLight =
      fin.cash > fin.debt || netDebtToOe <= thresholds.maxNetDebtToOe;
    if (!isNetCashAssetLight) {
      return { ok: false, reason: ownerEarnings <= 0 ? "negOwnerEarnings" : "failedThresholds" };
    }
    const grossIc = fin.equity + fin.debt;
    if (grossIc > 0) {
      roicPct = Math.max((nopat / grossIc) * 100, thresholds.minRoicPct);
    } else {
      roicPct = 100;
    }
    roicAssetLight = true;
  }

  const oeYieldPct = (ownerEarnings / marketCap) * 100;
  const preCapexYieldPct = (preCapexCash / marketCap) * 100;
  const revGrowthPct = fin.revGrowthPct;
  const shareChgPct = ((fin.shares - fin.prevShares) / fin.prevShares) * 100;
  const sbcToOcfPct = fin.ocf > 0 ? (fin.sbc / fin.ocf) * 100 : 100;

  const passesStandard =
    ownerEarnings > 0 &&
    roicPct >= thresholds.minRoicPct &&
    oeYieldPct >= thresholds.minOeYieldPct &&
    netDebtToOe <= thresholds.maxNetDebtToOe &&
    revGrowthPct >= thresholds.min1yRevGrowthPct &&
    shareChgPct <= thresholds.max1yShareChgPct &&
    sbcToOcfPct <= thresholds.maxSbcToOcfPct;

  if (passesStandard) {
    return {
      ok: true,
      metrics: {
        roicPct,
        roicAssetLight,
        oeYieldPct,
        netDebtToOe,
        revGrowthPct,
        shareChgPct,
        sbcToOcfPct,
        capexToOcfPct,
        preCapexYieldPct,
        reinvestor: false,
      },
    };
  }

  // Strict Reinvestor Lane: catches fast-growing, GAAP-profitable compounders whose
  // headline ROIC or FCF is temporarily depressed by deliberate growth reinvestment
  // (e.g. heavy growth CapEx or a consolidated fintech/credit expansion like MELI),
  // while keeping debt, dilution, and SBC guardrails just as strict.
  const minReinvestorRevGrowth = Math.max(15, thresholds.min1yRevGrowthPct);
  const minReinvestorRoic = Math.max(8, thresholds.minRoicPct - 4);
  const passesReinvestorGuardrails =
    fin.opInc > 0 &&
    fin.ocf > 0 &&
    preCapexCash > 0 &&
    revGrowthPct >= minReinvestorRevGrowth &&
    roicPct >= minReinvestorRoic &&
    netDebtToOe <= thresholds.maxNetDebtToOe &&
    shareChgPct <= thresholds.max1yShareChgPct &&
    sbcToOcfPct <= thresholds.maxSbcToOcfPct;

  if (passesReinvestorGuardrails) {
    // Path A: Already passes OE Yield today, missed only ROIC slightly while growing >= 15%
    if (ownerEarnings > 0 && oeYieldPct >= thresholds.minOeYieldPct) {
      return {
        ok: true,
        metrics: {
          roicPct,
          roicAssetLight,
          oeYieldPct,
          netDebtToOe,
          revGrowthPct,
          shareChgPct,
          sbcToOcfPct,
          capexToOcfPct,
          preCapexYieldPct,
          reinvestor: true,
          reinvestorNote: `ROIC ${roicPct.toFixed(1)}% (growth reinvestment) while Rev +${revGrowthPct.toFixed(1)}%`,
        },
      };
    }

    // Path B: Heavy growth-CapEx cycle (>= 35% of OCF) compressing OE/FCF while Pre-CapEx OCF ex-SBC is reasonably priced
    if (capexToOcfPct >= 35 && preCapexYieldPct >= thresholds.minOeYieldPct) {
      return {
        ok: true,
        metrics: {
          roicPct,
          roicAssetLight,
          oeYieldPct,
          netDebtToOe,
          revGrowthPct,
          shareChgPct,
          sbcToOcfPct,
          capexToOcfPct,
          preCapexYieldPct,
          reinvestor: true,
          reinvestorNote: `Heavy CapEx (${capexToOcfPct.toFixed(0)}% of OCF; Pre-CapEx OCF Yield ${preCapexYieldPct.toFixed(1)}%)`,
        },
      };
    }
  }

  return {
    ok: false,
    reason: ownerEarnings <= 0 ? "negOwnerEarnings" : "failedThresholds",
  };
}

export function parseCsvLine(line: string): string[] {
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

export function locationToRegion(location: string): RegionCode {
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

export function mapAcwiToYahooSymbol(
  rawTicker: string,
  exchange: string
): string | null {
  const t = rawTicker.trim().toUpperCase();
  const ex = exchange.trim().toLowerCase();
  if (
    !t ||
    t === "-" ||
    ex.includes("no market") ||
    ex.includes("standard-classica-forts")
  ) {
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

export function filterAcwiByRegion(
  items: UniverseItem[],
  regionFilter: string
): UniverseItem[] {
  const parts = String(regionFilter || "all")
    .toLowerCase()
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.includes("all") || parts.includes("world")) {
    return items;
  }

  const allowed = new Set<RegionCode>();
  for (const rf of parts) {
    if (rf === "us") allowed.add("US");
    else if (rf === "eu") allowed.add("EU");
    else if (rf === "jp") allowed.add("JP");
    else if (rf === "asia") {
      allowed.add("ASIA");
      allowed.add("JP");
    } else if (rf === "sa" || rf === "latam") {
      allowed.add("SA");
    } else if (rf === "other") {
      allowed.add("CA");
      allowed.add("AU");
      allowed.add("EMEA");
    }
  }
  if (allowed.size === 0) return items;
  return items.filter((i) => allowed.has(i.region));
}

export function mergeUniverse(
  primary: UniverseItem[],
  supplement: UniverseItem[]
): UniverseItem[] {
  const seen = new Set<string>();
  const out: UniverseItem[] = [];
  for (const item of [...primary, ...supplement]) {
    const sym = item.symbol.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    out.push(item.name ? { ...item, symbol: sym } : { symbol: sym, region: item.region });
  }
  return out;
}

export function cleanCompanyNameForSearch(name: string): string {
  return name
    .replace(
      /\b(PAR|ORD|REG|SHS|ADR|REIT|NV|N\.V\.|SA|S\.A\.|AG|SE|PLC|INC|CORP|CORPORATION|LTD|LIMITED|CO|AB|ASA|SPA|S\.P\.A\.|BHD|TBK|PJSC|OYJ|NVDR|K\.K\.|HOLDING|HOLDINGS|GROUP|CLASS\s+[A-Z]|CL\s+[A-Z]|SERIES\s+[A-Z]|SER\s+[A-Z]|NON-VOTING|VOTING|PREF|PREFERRED)\b/gi,
      " "
    )
    .replace(/[^A-Za-z0-9&'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildTickerVariants(symbol: string): string[] {
  const variants: string[] = [];
  const dotIdx = symbol.lastIndexOf(".");
  const base = dotIdx >= 0 ? symbol.slice(0, dotIdx) : symbol;
  const suffix = dotIdx >= 0 ? symbol.slice(dotIdx) : "";

  const classMatch = base.match(/^([A-Z]{2,6})([AB])$/);
  if (classMatch && suffix) {
    variants.push(`${classMatch[1]}-${classMatch[2]}${suffix}`);
  }
  if (base.includes("-")) {
    variants.push(`${base.replace(/-/g, ".")}${suffix}`);
  } else if (base.includes(".")) {
    variants.push(`${base.replace(/\./g, "-")}${suffix}`);
  }
  if (suffix === ".L" && base.endsWith(".")) {
    variants.push(`${base.slice(0, -1)}.L`);
  }
  return variants.filter((v) => v && v !== symbol);
}

export function isThrottleOrNetworkError(err: unknown): boolean {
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

// ============================================================================
// SEC EDGAR Pure XBRL Extraction (aligned fiscal year-ends + short-term debt)
// ============================================================================

interface SecFactPoint {
  val: number;
  end: string;
  start?: string;
  form?: string;
  fy?: number;
  fp?: string;
  filed?: string;
}

export function extractSecAnnualSeries(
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

    const byEnd = new Map<string, { end: string; val: number; filed: string }>();
    for (const pt of rawPoints) {
      if (typeof pt.val !== "number" || !Number.isFinite(pt.val) || !pt.end)
        continue;
      const form = String(pt.form || "").toUpperCase();
      if (form !== "10-K" && form !== "10-K/A" && form !== "20-F") continue;
      if (isFlow) {
        if (!pt.start) continue;
        const days =
          (new Date(pt.end).getTime() - new Date(pt.start).getTime()) / 86_400_000;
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

function pickAlignedValue(
  series: Array<{ end: string; val: number }>,
  anchorEnd: string,
  maxDiffDays = 45
): number | null {
  const anchorMs = new Date(anchorEnd).getTime();
  if (!Number.isFinite(anchorMs)) return null;
  let best: { val: number; diff: number } | null = null;
  for (const pt of series) {
    const ms = new Date(pt.end).getTime();
    if (!Number.isFinite(ms)) continue;
    const diffDays = Math.abs(ms - anchorMs) / 86_400_000;
    if (diffDays <= maxDiffDays && (!best || diffDays < best.diff)) {
      best = { val: pt.val, diff: diffDays };
    }
  }
  return best ? best.val : null;
}

export function extractSecFinancialsFromCompanyFacts(
  data: { facts?: Record<string, Record<string, any>> },
  summaryRevGrowthPct: number | null
): ExtractedFinancials | null {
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
  const opIncSeries = extractSecAnnualSeries(
    gaap,
    ["OperatingIncomeLoss"],
    ["USD"],
    true
  );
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
  const totalDebtCombinedSeries = extractSecAnnualSeries(
    gaap,
    ["DebtAndCapitalLeaseObligations"],
    ["USD"],
    false
  );
  const ltDebtSeries = extractSecAnnualSeries(
    gaap,
    [
      "LongTermDebtAndCapitalLeaseObligations",
      "LongTermDebtNoncurrent",
      "LongTermDebt",
    ],
    ["USD"],
    false
  );
  const stDebtSeries = extractSecAnnualSeries(
    gaap,
    [
      "DebtCurrent",
      "LongTermDebtAndCapitalLeaseObligationsCurrent",
      "LongTermDebtCurrent",
      "ShortTermBorrowings",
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
  const taxSeries = extractSecAnnualSeries(
    gaap,
    ["IncomeTaxExpenseBenefit"],
    ["USD"],
    true
  );
  const pretaxSeries = extractSecAnnualSeries(
    gaap,
    [
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ],
    ["USD"],
    true
  );

  const anchorEnd = ocfSeries[0]?.end;
  if (!anchorEnd) return null;

  const ocf = ocfSeries[0].val;
  const opInc = pickAlignedValue(opIncSeries, anchorEnd);
  const equity = pickAlignedValue(equitySeries, anchorEnd);
  const shares = pickAlignedValue(sharesSeries, anchorEnd);
  // Previous fiscal year shares: latest entry strictly before anchor - 200 days
  const anchorMs = new Date(anchorEnd).getTime();
  const prevSharesPt = sharesSeries.find(
    (pt) => (anchorMs - new Date(pt.end).getTime()) / 86_400_000 >= 200
  );
  const prevShares = prevSharesPt?.val ?? null;

  if (opInc === null || ocf <= 0 || equity === null || !shares || !prevShares) {
    return null;
  }

  let revGrowthPct: number | null = null;
  const curRev = pickAlignedValue(revSeries, anchorEnd);
  const prevRevPt = revSeries.find(
    (pt) => (anchorMs - new Date(pt.end).getTime()) / 86_400_000 >= 200
  );
  if (curRev !== null && prevRevPt && prevRevPt.val > 0) {
    revGrowthPct = ((curRev - prevRevPt.val) / prevRevPt.val) * 100;
  } else if (summaryRevGrowthPct !== null) {
    revGrowthPct = summaryRevGrowthPct;
  }
  if (revGrowthPct === null) return null;

  const combinedDebt = pickAlignedValue(totalDebtCombinedSeries, anchorEnd);
  let totalDebt = 0;
  if (combinedDebt !== null) {
    totalDebt = Math.max(0, combinedDebt);
  } else {
    const lt = pickAlignedValue(ltDebtSeries, anchorEnd) ?? 0;
    const st = pickAlignedValue(stDebtSeries, anchorEnd) ?? 0;
    totalDebt = Math.max(0, lt) + Math.max(0, st);
  }

  const capex = Math.abs(pickAlignedValue(capexSeries, anchorEnd) ?? 0);
  const sbc = Math.max(0, pickAlignedValue(sbcSeries, anchorEnd) ?? 0);
  const cash = Math.max(0, pickAlignedValue(cashSeries, anchorEnd) ?? 0);
  const tax = pickAlignedValue(taxSeries, anchorEnd);
  const pretax = pickAlignedValue(pretaxSeries, anchorEnd);

  return {
    periodLabel: "FY",
    asOf: anchorEnd,
    revGrowthPct,
    opInc,
    ocf,
    capex,
    sbc,
    shares,
    prevShares,
    equity,
    debt: totalDebt,
    cash,
    effectiveTaxRate: computeClampedTaxRate(
      tax ?? 0,
      pretax ?? 0,
      tax !== null && pretax !== null
    ),
  };
}

// ============================================================================
// Fundamentals Disk Cache
// ============================================================================

export function loadFundamentalsCache(filePath: string): FundamentalsCache {
  if (!existsSync(filePath)) return { version: 1, entries: {} };
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as FundamentalsCache;
    if (raw && raw.version === 1 && raw.entries && typeof raw.entries === "object") {
      return raw;
    }
  } catch {
    // ignore corrupt cache
  }
  return { version: 1, entries: {} };
}

export function saveFundamentalsCache(
  filePath: string,
  cache: FundamentalsCache
): void {
  try {
    writeFileAtomic(filePath, JSON.stringify(cache));
  } catch {
    // ignore cache write failure
  }
}

export function getCachedFinancials(
  cache: FundamentalsCache,
  symbol: string,
  expectedCurrency: string,
  ttlDays: number
): FundamentalsCacheEntry | null {
  if (ttlDays <= 0) return null;
  const entry = cache.entries[symbol.toUpperCase()];
  if (!entry) return null;
  if (entry.currency !== expectedCurrency) return null;
  const fetchedMs = new Date(entry.fetchedAt).getTime();
  if (!Number.isFinite(fetchedMs)) return null;
  const ageDays = (Date.now() - fetchedMs) / 86_400_000;
  if (ageDays > ttlDays) return null;
  return entry;
}

export function setCachedFinancials(
  cache: FundamentalsCache,
  symbol: string,
  currency: string,
  source: FundamentalsCacheEntry["source"],
  financials: ExtractedFinancials
): void {
  cache.entries[symbol.toUpperCase()] = {
    currency,
    fetchedAt: new Date().toISOString(),
    source,
    financials,
  };
}

export function getFundamentalsCacheInfo(filePath: string): {
  entries: number;
  sizeBytes: number;
} {
  if (!existsSync(filePath)) return { entries: 0, sizeBytes: 0 };
  try {
    const sizeBytes = statSync(filePath).size;
    const cache = loadFundamentalsCache(filePath);
    return { entries: Object.keys(cache.entries).length, sizeBytes };
  } catch {
    return { entries: 0, sizeBytes: 0 };
  }
}

export function clearFundamentalsCache(filePath: string): void {
  try {
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch {
    // ignore
  }
}

// ============================================================================
// Formatting & Stage 2 Prompt Builder
// ============================================================================

export function formatRankedRow(c: RankedStock): string {
  const roicDisplay = c.roicAssetLight
    ? `>${c.roicPct.toFixed(1)}% (Asset-Light)`
    : `${c.roicPct.toFixed(1)}%`;
  const tagParts = [c.region, `${c.periodLabel} as of ${c.asOf}`];
  if (c.reinvestor) tagParts.push("Reinvestor");
  if (c.isNew) tagParts.push("NEW");
  const extraParts: string[] = [];
  if (typeof c.capexToOcfPct === "number" && Number.isFinite(c.capexToOcfPct) && c.reinvestor) {
    extraParts.push(`CapEx/OCF: ${c.capexToOcfPct.toFixed(0)}%`);
  }
  if (c.reinvestorNote) {
    extraParts.push(`Note: ${c.reinvestorNote}`);
  }
  const extraSuffix = extraParts.length > 0 ? ` | ${extraParts.join(" | ")}` : "";
  return `- **${c.symbol}** [${tagParts.join(" | ")}] (${c.name}) | Price: ${c.price.toFixed(
    2
  )} ${c.currency} | MktCap: ${c.marketCapB.toFixed(
    1
  )}B ${c.currency} | ROIC: ${roicDisplay} | OE Yield: ${c.oeYieldPct.toFixed(
    2
  )}% | NetDebt/OE: ${c.netDebtToOe.toFixed(
    2
  )}x | 1Y Rev Growth: ${c.revGrowthPct.toFixed(
    1
  )}% | 1Y Share Chg: ${c.shareChgPct.toFixed(
    1
  )}% | SBC/OCF: ${c.sbcToOcfPct.toFixed(1)}%${extraSuffix}`;
}

export function formatSkippedLine(sk: SkippedTicker): string {
  const namePart = sk.name ? ` (${sk.name.replace(/[|()]/g, " ").trim()})` : "";
  return `Skipped: ${sk.symbol} [${sk.region}]${namePart} | ${sk.reason}`;
}

export function buildStage2Prompt(
  passed: RankedStock[],
  today: string,
  includeDividends: boolean
): string {
  const standard = passed
    .filter((c) => !c.reinvestor)
    .sort((a, b) => b.oeYieldPct - a.oeYieldPct);
  const reinvestors = passed
    .filter((c) => Boolean(c.reinvestor))
    .sort((a, b) => b.revGrowthPct - a.revGrowthPct);
  const sorted = [...standard, ...reinvestors];
  const rows = sorted.map(formatRankedRow).join("\n");
  const dividendScopeText = includeDividends
    ? "high-ROIC, cash-generative companies (including dividend payers)"
    : "all non-dividend, high-ROIC, cash-generative companies";
  const dividendRiskText = includeDividends
    ? "or unsustainable dividend payout risk"
    : "or irregular special-dividend risk";

  return [
    `# Stage 2 Qualitative Filter (Global) - ${today}`,
    ``,
    `Act as a strict, skeptical, Buffett-style equity analyst using a guilty-until-proven-innocent standard (no hype, no fence-sitting), screening for candidates worthy of a large, concentrated 5–10 year position. Review the Stage 1 global survivors below (Global All-World ETF universe - ${dividendScopeText} evaluated on TTM financials where available). Companies tagged \`[NEW]\` are appearing in Stage 1 for the first time compared to prior scans.`,
    ``,
    `**DATA REUSE VS. TARGETED LOOKUP (SAVE TIME — DO NOT RE-FETCH STAGE 1 NUMBERS):**`,
    `- **REUSE AS GIVEN (do NOT re-fetch):** Every company's Stage 1 quantitative snapshot listed below — Price, Market Cap, ROIC, Owner Earnings Yield, NetDebt/OE, 1Y Revenue Growth, 1Y Share Change, SBC/OCF, and Reinvestor CapEx/OCF notes — was just computed from primary Yahoo Finance / SEC filings. Trust these metrics as your baseline.`,
    `- **FETCH ONLY NEW QUALITATIVE & FORWARD DATA:** Focus your research strictly on what Stage 1 cannot measure: core business model & real operating profit pool, moat & switching costs ("Glass Cannon" check), whether competitors are accelerating in taking market share, realistic 5-year Bull Case upside (85% minimum gate), recent disruption/AI/cyclical risks, and the "Would Buffett buy this?" quality test.`,
    ``,
    `Trailing financials are a rearview mirror. For each company, ask first why Wall Street might be pricing it cheaply over the next 5–10 years, and separate a **temporary solvable bruise** from **permanent moat decay**. Downgrade to **WATCH** or **FAIL** any company facing credible AI commoditization, seat-based SaaS compression, secular moat erosion, cyclical peak earnings, defensive lower-margin pivots/M&A, ${dividendRiskText}.`,
    ``,
    `**"Glass Cannon", Switching Costs, Real Profit Pool & Competitor Share Checks:**`,
    `- **Glass Cannon & 5-Second Unsubscribe Test:** FAIL or downgrade businesses that must constantly burn huge money (content, CapEx, customer subsidies, marketing/bidding wars) just to retain existing customers, or where customers can click "unsubscribe" in 5 seconds without real physical, workflow, or operational lock-in.`,
    `- **Real Profit Pool:** Ignore vanity user counts or global volume — identify which specific geography, product, or customer segment drives the bulk of operating profit, and FAIL or downgrade if *that specific profit engine* is the piece under attack.`,
    `- **Competitor Market-Share Acceleration Check (MANDATORY):** Actively check whether direct competitors or emerging disruptors are **accelerating in taking up more market share** (rivals growing meaningfully faster in core segments, rising customer switching/churn, or shrinking share over recent quarters/years). Show your finding in \`"competitorShareAccel"\` for every survivor, and **FAIL** or downgrade to **WATCH** if rivals are accelerating in taking share of the core profit pool.`,
    ``,
    `**85% Minimum 5-Year Bull Case Upside (HARD GATE — DO NOT PASS < 85% FORWARD):** For every candidate, estimate its realistic **5-year Bull Case total upside (%)** from today's price. **NO MULTIPLE-EXPANSION CHEATING:** The ≥85% upside MUST be driven primarily by realistic per-share revenue/Owner Earnings compounding — cap your assumed 5-year exit multiple at the lower of the company's 5-year historical median multiple or a reasonable mature-growth multiple (typically ≤ 25x FCF/EBIT, up to 30x only for monopoly-grade ROIC). Do NOT assume speculative multiple expansion to push a slow grower over 85%. If a stock's realistic 5-year Bull Case is **under 85%** (\`bullCase5yPct < 85\`), it **FAILS** — drop it completely and **do NOT show it** anywhere in \`"survivors"\`.`,
    ``,
    `**"Would Buffett buy this?" Filter (HARD GATE — DO NOT PASS "NO" FORWARD):** For every candidate, explicitly apply Warren Buffett's test: *would Buffett want to own this entire business for 10+ years (at a fair price)?* Look for simple, understandable economics, a durable wide moat, predictable cash flows, honest/rational capital allocation, and resistance to disruption. If the answer to "Would Buffett buy this?" is **No** (speculative story, "Too Hard" pile, black-box/fragile tech, commodity/cyclical gamble, weak moat, or questionable governance), you MUST mark it **FAIL** and drop it completely from \`"survivors"\`. Only businesses where Buffett would buy (now or at the right price) may pass forward as **PASS** or **WATCH**.`,
    ``,
    `**Reinvestment & \`[Reinvestor]\` rule (CRITICAL):** Do **not** penalize a company solely because near-term margins, headline ROIC, or reported FCF are temporarily compressed by deliberate **high-ROI growth reinvestment** (such as logistics/fulfillment buildout, R&D, store/capacity expansion, or a consolidated fintech/lending arm like MercadoLibre's Mercado Pago adding loan-funding debt to the balance sheet). However, keep your skeptical standard: for any \`[Reinvestor]\` candidate (or heavy-CapEx survivor), explicitly test whether the spending is **value-creating growth CapEx** that compounds revenue and widens the moat (>15% incremental returns), OR **defensive / capital-intensive spending** (cyclical commodities, utilities, low-return expansion) just to stand still. **FAIL** defensive or low-ROI capital burners; **PASS** or **WATCH** only when unit economics, moat expansion, and historical capital allocation justify the reinvestment.`,
    ``,
    `Output rules (STRICT — my Stonks app parses your response directly):`,
    `1. **DO NOT include any FAIL stocks** (including any stock with a realistic 5-year Bull Case under 85%) anywhere in your response. Drop them completely.`,
    `2. Sort surviving stocks with **PASS** first, then **WATCH**.`,
    `3. Return **ONLY** a single valid JSON object inside one \`\`\`json code block — no prose before or after, no markdown tables, no citation tags.`,
    `4. Use a plain number (no "+" or "%") for \`"bullCase5yPct"\` (must be >= 85 for every included survivor).`,
    `5. If zero stocks survive (all FAIL), return \`"survivors": []\`.`,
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
    `      "bullCase5yPct": 110,`,
    `      "competitorShareAccel": "No — holding/gaining share (brief proof) | Watch — rivals edging up (...) | Yes — rivals accelerating (...)",`,
    `      "reason": "1 concise sentence explaining why the moat, durability, and valuation hold up (or why it is WATCH)."`,
    `    }`,
    `  ]`,
    `}`,
    `\`\`\``,
    ``,
    `## Stage 1 Survivors (${sorted.length}${reinvestors.length > 0 ? ` — ${standard.length} standard, ${reinvestors.length} Reinvestor` : ""})`,
    rows || "*(None)*",
  ].join("\n");
}
