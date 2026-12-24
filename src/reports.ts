import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  LAST_SCAN_RESULTS_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  REPORTS_DIR,
  SCAN_HISTORY_FILE,
  SKIPPED_REPORT_FILE,
  STAGE2_FILE,
  TEMPLATE_V13_FILE,
  mergeSettingsPatch,
  saveSettings,
  type AppSettings,
} from "./config.ts";
import { writeFileAtomic } from "./platform.ts";
import { saveAlerts, type AlertsStore } from "./alerts_store.ts";

export interface Stage2Survivor {
  symbol: string;
  name: string;
  field: string;
  verdict: "PASS" | "WATCH";
  bullCase5yPct?: number;
  competitorShareAccel?: string;
  reason: string;
}

export interface Stage2Report {
  type: "stonks_stage2";
  date: string;
  savedAt: string;
  survivors: Stage2Survivor[];
}

export interface LastScanPassedCompany {
  symbol: string;
  region: string;
  name: string;
  price: string;
  roic: string;
  oeYield: string;
  netDebtToOe: string;
  isNew?: boolean;
}

export interface LastScanResultsReport {
  date: string;
  scannedAt: string;
  region: string;
  regionLabel: string;
  includeDividends: boolean;
  totalScanned: number;
  passedCount: number;
  newCount?: number;
  hasPriorHistory?: boolean;
  skippedCount: number;
  passedCompanies: LastScanPassedCompany[];
  promptText: string;
}

export interface Stage1ScanHistory {
  version: 1;
  updatedAt: string;
  totalScans: number;
  seenSymbols: Record<string, string>;
}

export interface LastScanSkippedReport {
  date: string;
  scannedAt: string;
  region: string;
  regionLabel: string;
  totalScanned: number;
  passedCount: number;
  fallbackResolvedCount?: number;
  secFallbackCount?: number;
  skipped: Array<{
    symbol: string;
    name?: string;
    region: string;
    reason: string;
  }>;
}

export interface DeepDiveSummary {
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
  tenYearClosurePassed?: boolean | null;
  wouldBuffettBuy?: "Yes" | "At right price" | "No" | null;
}

export function parseWouldBuffettBuyFromJson(
  data: Record<string, any> | null | undefined
): "Yes" | "At right price" | "No" | null {
  const gate = data?.verdict?.gates?.wouldBuffettBuy;
  if (gate === undefined || gate === null) return null;
  const raw =
    typeof gate === "object"
      ? String((gate as Record<string, unknown>).answer ?? "").trim()
      : String(gate).trim();
  if (!raw) return null;
  if (/at\s+right\s+price|right\s+price|if\s+cheaper|watch/i.test(raw)) return "At right price";
  if (/^yes\b/i.test(raw)) return "Yes";
  if (/^no\b/i.test(raw)) return "No";
  return null;
}

export function isEligibleForComparison(summary: DeepDiveSummary): boolean {
  return (
    summary.tenYearClosurePassed === true &&
    summary.wouldBuffettBuy !== "No"
  );
}

export function parseWouldBuffettBuyFromHtml(
  html: string
): "Yes" | "At right price" | "No" | null {
  const gateMatch = html.match(/Would Buffett Buy This\?[\s\S]{0,600}?<\/div>/i);
  if (!gateMatch) return null;
  const text = stripHtmlTags(gateMatch[0]);
  if (/☑\s*Yes\b/i.test(text)) return "Yes";
  if (/☑\s*At right price\b/i.test(text)) return "At right price";
  if (/☑\s*No\b/i.test(text)) return "No";
  return null;
}

export function parseTenYearClosureFromJson(
  data: Record<string, any> | null | undefined
): boolean | null {
  const gate = data?.verdict?.gates?.tenYearClosure;
  if (gate === undefined || gate === null) return null;
  const raw =
    typeof gate === "object"
      ? String((gate as Record<string, unknown>).answer ?? "").trim()
      : String(gate).trim();
  if (!raw) return null;
  if (/^yes\b/i.test(raw)) return true;
  if (/^no\b/i.test(raw)) return false;
  return null;
}

export function parseTenYearClosureFromHtml(html: string): boolean | null {
  const gateMatch =
    html.match(/10-Year Market Closure Test[\s\S]{0,600}?<\/div>/i) ||
    html.match(
      /<div[^>]*class="[^"]*gate-bm[^"]*"[^>]*>([\s\S]*?)<\/div>/i
    );
  if (!gateMatch) return null;
  const text = stripHtmlTags(gateMatch[0]);
  if (/☑\s*Yes\b/i.test(text)) return true;
  if (/☑\s*No\b/i.test(text)) return false;
  return null;
}

export interface ComparisonSummary {
  id: string;
  date: string;
  symbols: string[];
  focus: string;
  verdictType: string;
  winnerSymbol: string;
  headline: string;
  savedAt: string;
}

export function ensureReportsDir(): void {
  if (!existsSync(REPORTS_DIR)) {
    mkdirSync(REPORTS_DIR, { recursive: true });
  }
}

export function safeFileId(str: string): string {
  return str
    .replace(/\.\.+/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+|[._]+$/g, "");
}

export function isValidReportId(id: string): boolean {
  return id.startsWith("deep_dive_") && id.length > "deep_dive_".length;
}

export function isValidComparisonId(id: string): boolean {
  return id.startsWith("compare_") && id.length > "compare_".length;
}

export function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function decodeHtmlEntities(str: string): string {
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

export function stripHtmlTags(str: string): string {
  return decodeHtmlEntities(str.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strip active content (scripts, iframes, embeds, event handlers, javascript: URIs)
 * from legacy/pasted HTML reports so they are safe to display in the viewer.
 */
export function sanitizeRawHtmlReport(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, "")
    .replace(/<iframe\b[^>]*\/?>/gi, "")
    .replace(/<object\b[\s\S]*?<\/object\s*>/gi, "")
    .replace(/<object\b[^>]*\/?>/gi, "")
    .replace(/<embed\b[^>]*\/?>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)[^>]*>/gi, "")
    .replace(/<base\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /\b(href|src|action|formaction|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[\s\S]*?\2/gi,
      '$1="#"'
    )
    .replace(
      /\b(href|src|action|formaction|xlink:href)\s*=\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*/gi,
      '$1="#"'
    );
}

export function extractJsonObjectFromAiText(
  rawText: string
): Record<string, unknown> {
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
      try {
        const cleaned = cand.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(cleaned) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // continue
      }
    }
  }

  throw new Error(
    "Could not find valid JSON in the pasted text. Make sure you copied the full JSON block from Gemini."
  );
}

export function extractJsonValueFromAiText(rawText: string): unknown {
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

export function extractDeepDiveObjectsFromAiText(
  rawText: string
): Array<Record<string, unknown>> {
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

  if (Array.isArray(val)) return val.filter(isValidReport);
  if (val && typeof val === "object") {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.reports)) return rec.reports.filter(isValidReport);
    if (isValidReport(rec)) return [rec];
  }
  return [];
}

export function extractHtmlDocumentFromAiText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenceMatches = [
    ...trimmed.matchAll(/```(?:html|htm)?\s*([\s\S]*?)```/gi),
  ];
  for (const m of fenceMatches) {
    const inner = (m[1] ?? "").trim();
    if (/<!doctype\s+html|<html[\s>]/i.test(inner) && /<\/html>/i.test(inner)) {
      return inner;
    }
  }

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

function normalizeVerdictLabel(raw: unknown): string {
  const s = String(raw || "Review").trim();
  if (/^buy\s+in\s+tranches(?:\s*\(\s*dca\s*\))?$/i.test(s)) return "DCA";
  return s || "Review";
}

export function extractMetadataFromTemplateHtml(
  html: string
): Omit<DeepDiveSummary, "id" | "savedAt" | "format"> {
  const today = new Date().toISOString().slice(0, 10);

  const snapMap = new Map<string, string>();
  const snapRegex =
    /<div[^>]*class="[^"]*snap-cell[^"]*"[^>]*>[\s\S]*?<span[^>]*class="[^"]*snap-label[^"]*"[^>]*>([\s\S]*?)<\/span>[\s\S]*?<span[^>]*class="[^"]*snap-val[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = snapRegex.exec(html)) !== null) {
    snapMap.set(stripHtmlTags(sm[1]).toLowerCase(), stripHtmlTags(sm[2]));
  }

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Text = h1Match ? stripHtmlTags(h1Match[1]) : "";

  let symbol = "";
  const tickerCell = snapMap.get("ticker / exchange") ?? "";
  if (tickerCell) {
    const firstPart =
      tickerCell.split(/[/|·(\s]/)[0]?.replace(/[^A-Za-z0-9.=^-]/g, "") ?? "";
    if (firstPart) symbol = firstPart.toUpperCase();
  }
  if (!symbol && h1Text) {
    const paren = h1Text.match(/\(([A-Za-z0-9.=^-]{1,12})\)/);
    if (paren?.[1]) symbol = paren[1].toUpperCase();
  }
  if (!symbol) symbol = "STOCK";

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

  const dateCell = snapMap.get("date / asset type") ?? "";
  const dateMatch =
    dateCell.match(/\b(20\d{2}-\d{2}-\d{2})\b/) ||
    html.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const asOfDate = dateMatch?.[1] ?? today;

  let verdict = "Review";
  const choicesMatch = html.match(
    /<div[^>]*class="[^"]*verdict-choices[^"]*"[^>]*>([\s\S]*?)<\/div>/i
  );
  if (choicesMatch?.[1]) {
    const pickedMatch = choicesMatch[1].match(
      /<span[^>]*class="[^"]*picked[^"]*"[^>]*>([\s\S]*?)<\/span>/i
    );
    if (pickedMatch?.[1]) {
      verdict =
        stripHtmlTags(pickedMatch[1]).replace(/^[☑☐✓✔]\s*/, "").trim() || "Review";
    } else {
      const checkedMatch = choicesMatch[1].match(/☑\s*([^<☐]+)/);
      if (checkedMatch?.[1]) verdict = stripHtmlTags(checkedMatch[1]).trim() || "Review";
    }
  }
  let polarity: "buy" | "watch" | "wait" = "watch";
  if (/buy|dca|tranches/i.test(verdict)) polarity = "buy";
  else if (/pass|too hard|avoid/i.test(verdict)) polarity = "wait";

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
  const tenYearClosurePassed = parseTenYearClosureFromHtml(html);
  const wouldBuffettBuy = parseWouldBuffettBuyFromHtml(html);

  return {
    symbol,
    company,
    asOfDate,
    verdict: normalizeVerdictLabel(verdict),
    polarity,
    targetPrice,
    currency,
    tenYearClosurePassed,
    wouldBuffettBuy,
  };
}

let cachedTemplateCss: string | null = null;

function getTemplateCssBlock(): string {
  if (cachedTemplateCss !== null) return cachedTemplateCss;
  cachedTemplateCss = "";
  if (existsSync(TEMPLATE_V13_FILE)) {
    const tpl = readFileSync(TEMPLATE_V13_FILE, "utf-8");
    const styleMatch = tpl.match(/<style>[\s\S]*?<\/style>/i);
    if (styleMatch) cachedTemplateCss = styleMatch[0];
  }
  return cachedTemplateCss;
}

/**
 * Render a structured deep-dive JSON report into printable Template v13 HTML.
 * Emits zero <script> tags — theme toggling is driven by the parent viewer.
 */
export function renderDeepDiveJsonAsHtml(data: Record<string, any>): string {
  const cssBlock = getTemplateCssBlock();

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

  const polarity =
    verd.polarity === "buy" || verd.polarity === "wait" ? verd.polarity : "watch";
  const accentVar =
    polarity === "buy"
      ? "var(--buy-ink)"
      : polarity === "wait"
      ? "var(--wait-ink)"
      : "var(--watch-ink)";

  const choiceRaw = String(verd.choice || "Watchlist");
  const verdictChoices = [
    { label: "Buy Now", match: /^buy\s*now$|^buy$/i },
    { label: "DCA", match: /tranch|dca|starter/i },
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

  const triggers = Array.isArray(verd.thesisBrokenTriggers)
    ? verd.thesisBrokenTriggers
    : [];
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

  const az = val.actionZones ?? {};
  const supGate = String(tech.supportGate || "");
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

  const rawBull5y = thesis.bullCase5yPct;
  const bull5yNum =
    typeof rawBull5y === "number" && Number.isFinite(rawBull5y)
      ? rawBull5y
      : typeof rawBull5y === "string" && rawBull5y.trim()
      ? Number(rawBull5y.replace(/[+%,\s]/g, ""))
      : NaN;
  const hasBull5y = Number.isFinite(bull5yNum);
  const bull5yPass = hasBull5y && bull5yNum >= 85;
  const bull5yNote = String(thesis.bullCase5yNote || "").trim();
  const bull5yStripHtml =
    hasBull5y || bull5yNote
      ? `\n    <div class="bm-box">
      <div class="bm-box-title"><span class="bm-badge">B&amp;M</span> 5-Year Bull Case Upside (85% Minimum Hurdle)</div>
      <div style="font-size: 8.9px; color: var(--bm-body); display: flex; flex-wrap: wrap; gap: 10px; align-items: baseline;">
        ${
          hasBull5y
            ? `<strong class="${bull5yPass ? "pos" : "neg"}">${bull5yNum >= 0 ? "+" : ""}${escapeHtml(bull5yNum)}%</strong> <strong>${bull5yPass ? "☑ PASS (≥ 85%)" : "☑ FAIL (&lt; 85%)"}</strong>`
            : ""
        }${bull5yNote ? `<span>${escapeHtml(bull5yNote)}</span>` : ""}
      </div>
    </div>`
      : "";

  const gate10 = gates.tenYearClosure;
  const gate10IsObj = gate10 && typeof gate10 === "object";
  const gate10Ans = gate10IsObj ? String(gate10.answer || "") : String(gate10 || "");
  const gate10Note = gate10IsObj ? String(gate10.note || "") : String(gate10 || "—");
  const gate10Yes = /^yes\b/i.test(gate10Ans);
  const gate10No = /^no\b/i.test(gate10Ans);

  const gateBuffett = gates.wouldBuffettBuy;
  const gateBuffettIsObj = gateBuffett && typeof gateBuffett === "object";
  const gateBuffettAns = gateBuffettIsObj
    ? String(gateBuffett.answer || "")
    : String(gateBuffett || "");
  const gateBuffettNote = gateBuffettIsObj
    ? String(gateBuffett.note || "")
    : String(gateBuffett || "—");
  const gateBuffettPrice = /at\s+right\s+price|right\s+price/i.test(gateBuffettAns);
  const gateBuffettYes = !gateBuffettPrice && /^yes\b/i.test(gateBuffettAns);
  const gateBuffettNo = !gateBuffettPrice && /^no\b/i.test(gateBuffettAns);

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

  const trendReading = String(tech.trendlineReading || tech.trendline || "—");
  const trendStatus = String(tech.trendlineStatus || tech.trendline || "");
  const smaReading = String(tech.smaRsiReading || tech.movingAveragesRsi || "—");
  const smaStatus = String(tech.smaStatus || tech.movingAveragesRsi || "");
  const supReading = String(tech.supportReading || tech.supportNote || "—");
  const momReading = String(tech.momentumReading || tech.momentumDetail || "—");
  const momStatus = String(tech.momentumStatus || tech.momentum || "");

  const hasCircleV2 = Boolean(biz.circleSimple || biz.circleDurable);
  const circleHtml = hasCircleV2
    ? `<div class="bm-inline-grid">
        <div><strong>1. Simple &amp; Understandable?</strong><br>${/^yes/i.test(String(biz.circleSimple || "")) ? "☑" : "☐"} Yes — Inside Circle &nbsp;&nbsp; ${/^no/i.test(String(biz.circleSimple || "")) ? "☑" : "☐"} No — &quot;Too Hard&quot; Pile${biz.circleSimpleNote ? `<span class="sub-hint">${escapeHtml(biz.circleSimpleNote)}</span>` : ""}</div>
        <div><strong>2. 10-Year Durability?</strong><br>${/^yes/i.test(String(biz.circleDurable || "")) ? "☑" : "☐"} Yes — Predictable &nbsp;&nbsp; ${/^no/i.test(String(biz.circleDurable || "")) ? "☑" : "☐"} Uncertain / High Disruption Risk${biz.circleDurableNote ? `<span class="sub-hint">${escapeHtml(biz.circleDurableNote)}</span>` : ""}</div>
      </div>`
    : `<div>${escapeHtml(biz.circleOfCompetence || "—")}</div>`;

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
          `<strong>Debt, Net Debt/EBITDA &amp; Off-Balance-Sheet</strong><span class="sub-hint">Target Net Debt/EBITDA &lt; 2.0–2.5x; IFRS 16 leases, refi wall &amp; major commitments</span>`,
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
      const qLabel =
        rx.quarterAndDate ||
        [rx.quarter, rx.date].filter(Boolean).join(" · ") ||
        "—";
      return `<tr>
          <td>${escapeHtml(qLabel)}</td>
          <td class="${retCls(mv)}">${escapeHtml(mv)}</td>
          <td>${escapeHtml(rx.trigger || "—")}</td>
        </tr>`;
    })
    .join("\n        ");

  const moatSources = Array.isArray(moat.moatSources)
    ? moat.moatSources.map((s: string) => s.toLowerCase())
    : [];
  const hasMoat = (k: string) => moatSources.some((m: string) => m.includes(k));
  const sentRating = String(moat.sentimentRating || "");
  const compShareTrend = String(moat.competitorShareTrend || "");
  const compShareYes = /^yes\b|accelerat/i.test(compShareTrend) && !/^no\b/i.test(compShareTrend);
  const compShareWatch = !compShareYes && /watch|edg|mixed/i.test(compShareTrend);
  const compShareNo = !compShareYes && !compShareWatch && /^no\b|hold|gain|stable/i.test(compShareTrend);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pre-Investment Deep-Dive Worksheet — ${escapeHtml(company)} (${escapeHtml(sym)})</title>
  ${cssBlock}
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
          <span><span class="bm-badge">B&amp;M</span><strong>Would Buffett Buy This?</strong> ${escapeHtml(gateBuffettNote)}</span>
          <strong>${gateBuffettYes ? "☑" : "☐"} Yes &nbsp;&nbsp; ${gateBuffettPrice ? "☑" : "☐"} At right price &nbsp;&nbsp; ${gateBuffettNo ? "☑" : "☐"} No</strong>
        </div>
        <div class="gate-item gate-bm">
          <span><span class="bm-badge">B&amp;M</span><strong>10-Year Market Closure Test:</strong> ${escapeHtml(gate10Note)}</span>
          <strong>${gate10Yes ? "☑" : "☐"} Yes &nbsp;&nbsp; ${gate10No ? "☑" : "☐"} No</strong>
        </div>
        <div class="gate-item gate-sanity">
          <span><strong>-30% Tomorrow Sanity Check:</strong> ${escapeHtml(gate20Note)}</span>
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
    </div>${bull5yStripHtml}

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
          <td><span class="bm-badge">B&amp;M</span><strong>Competitor Market-Share Acceleration</strong><span class="sub-hint">Are rivals accelerating in taking market share?</span></td>
          <td>${compShareNo ? "☑" : "☐"} No — Holding / Gaining &nbsp;&nbsp; ${compShareWatch ? "☑" : "☐"} Watch — Rivals Edging Up &nbsp;&nbsp; ${compShareYes ? "☑" : "☐"} Yes — Rivals Accelerating<br>${escapeHtml(moat.competitorShareDetail || "—")}</td>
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
</body>
</html>`;
}

export function saveSingleDeepDiveJson(
  parsedJson: Record<string, unknown>
): DeepDiveSummary {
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
  writeFileAtomic(
    resolve(REPORTS_DIR, `${id}.json`),
    JSON.stringify(stored, null, 2) + "\n"
  );
  const targetNum = Number(val.targetPrice);
  return {
    id,
    symbol: sym,
    company: String(snap.company || sym),
    asOfDate: dateStr,
    verdict: normalizeVerdictLabel(verd.choice),
    polarity:
      verd.polarity === "buy" || verd.polarity === "watch" || verd.polarity === "wait"
        ? verd.polarity
        : "watch",
    targetPrice: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null,
    currency: String(snap.currency || ""),
    format: "json",
    savedAt: stored.savedAt,
    tenYearClosurePassed: parseTenYearClosureFromJson(parsedJson),
    wouldBuffettBuy: parseWouldBuffettBuyFromJson(parsedJson),
  };
}

export function saveRawHtmlDeepDive(rawHtml: string): DeepDiveSummary {
  const sanitized = sanitizeRawHtmlReport(rawHtml);
  const meta = extractMetadataFromTemplateHtml(sanitized);
  const id = safeFileId(`deep_dive_${meta.symbol}_${meta.asOfDate}`);
  const summary: DeepDiveSummary = {
    ...meta,
    id,
    format: "html",
    savedAt: new Date().toISOString(),
  };
  ensureReportsDir();
  writeFileAtomic(resolve(REPORTS_DIR, `${id}.html`), sanitized);
  writeFileAtomic(
    resolve(REPORTS_DIR, `${id}.meta.json`),
    JSON.stringify(summary, null, 2) + "\n"
  );
  return summary;
}

export function listDeepDiveReports(): DeepDiveSummary[] {
  ensureReportsDir();
  const files = readdirSync(REPORTS_DIR);
  const byId = new Map<string, DeepDiveSummary>();

  for (const file of files.filter(
    (f) => f.startsWith("deep_dive_") && f.endsWith(".html")
  )) {
    try {
      const id = file.slice(0, -".html".length);
      const metaPath = resolve(REPORTS_DIR, `${id}.meta.json`);
      if (existsSync(metaPath)) {
        const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as DeepDiveSummary;
        let tenYearClosurePassed =
          meta.tenYearClosurePassed === true || meta.tenYearClosurePassed === false
            ? meta.tenYearClosurePassed
            : null;
        let wouldBuffettBuy = meta.wouldBuffettBuy ?? null;
        if (meta.tenYearClosurePassed === undefined || meta.wouldBuffettBuy === undefined) {
          try {
            const html = readFileSync(resolve(REPORTS_DIR, file), "utf-8");
            if (meta.tenYearClosurePassed === undefined) {
              tenYearClosurePassed = parseTenYearClosureFromHtml(html);
            }
            if (meta.wouldBuffettBuy === undefined) {
              wouldBuffettBuy = parseWouldBuffettBuyFromHtml(html);
            }
          } catch {
            // keep defaults
          }
        }
        byId.set(id, {
          ...meta,
          verdict: normalizeVerdictLabel(meta.verdict),
          id,
          format: "html",
          tenYearClosurePassed,
          wouldBuffettBuy,
        });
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

  for (const file of files.filter(
    (f) =>
      f.startsWith("deep_dive_") &&
      f.endsWith(".json") &&
      !f.endsWith(".meta.json")
  )) {
    try {
      const id = file.slice(0, -".json".length);
      if (byId.has(id)) continue;
      const data = JSON.parse(
        readFileSync(resolve(REPORTS_DIR, file), "utf-8")
      ) as Record<string, any>;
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
        verdict: normalizeVerdictLabel(verd.choice),
        polarity,
        targetPrice: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null,
        currency: String(snap.currency || ""),
        format: "json",
        savedAt: String(data.savedAt || snap.asOfDate || ""),
        tenYearClosurePassed: parseTenYearClosureFromJson(data),
        wouldBuffettBuy: parseWouldBuffettBuyFromJson(data),
      });
    } catch {
      // skip invalid file
    }
  }

  const items = [...byId.values()];
  items.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return items;
}

export function loadStage2Report(): Stage2Report | null {
  if (!existsSync(STAGE2_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(STAGE2_FILE, "utf-8")) as Stage2Report;
    if (raw && Array.isArray(raw.survivors)) return raw;
  } catch {
    // ignore
  }
  return null;
}

export function saveStage2Report(report: Stage2Report): void {
  ensureReportsDir();
  writeFileAtomic(STAGE2_FILE, JSON.stringify(report, null, 2) + "\n");
}

export function loadLastScanSkippedReport(): LastScanSkippedReport | null {
  if (!existsSync(SKIPPED_REPORT_FILE)) return null;
  try {
    const raw = JSON.parse(
      readFileSync(SKIPPED_REPORT_FILE, "utf-8")
    ) as LastScanSkippedReport;
    if (raw && Array.isArray(raw.skipped)) return raw;
  } catch {
    // ignore corrupt file
  }
  return null;
}

export function parsePassedCompaniesFromPrompt(
  promptText: string
): LastScanPassedCompany[] {
  const results: LastScanPassedCompany[] = [];
  for (const rawLine of String(promptText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(
      /^- \*\*([^*]+)\*\*\s+\[([A-Z]+)[^\]]*\]\s+\((.+?)\)\s+\|\s+Price:\s+([^|]+?)\s+\|.*ROIC:\s+([^|]+?)\s+\|\s+OE Yield:\s+([^|]+?)\s+\|\s+NetDebt\/OE:\s+([^|]+)/
    );
    if (m) {
      const isNew = /\|\s*NEW\b/i.test(line);
      results.push({
        symbol: m[1].trim(),
        region: m[2].trim(),
        name: m[3].trim(),
        price: m[4].trim(),
        roic: m[5].trim(),
        oeYield: m[6].trim(),
        netDebtToOe: m[7].trim(),
        ...(isNew ? { isNew: true } : {}),
      });
      continue;
    }
    const simple = line.match(/^- \*\*([^*]+)\*\*/);
    if (simple) {
      results.push({
        symbol: simple[1].trim(),
        region: "",
        name: "",
        price: "",
        roic: "",
        oeYield: "",
        netDebtToOe: "",
      });
    }
  }
  return results;
}

export function saveLastScanResultsReport(report: LastScanResultsReport): void {
  ensureReportsDir();
  writeFileAtomic(LAST_SCAN_RESULTS_FILE, JSON.stringify(report, null, 2) + "\n");
}

export function loadLastScanResultsReport(): LastScanResultsReport | null {
  if (existsSync(LAST_SCAN_RESULTS_FILE)) {
    try {
      const raw = JSON.parse(
        readFileSync(LAST_SCAN_RESULTS_FILE, "utf-8")
      ) as Partial<LastScanResultsReport>;
      if (raw && Array.isArray(raw.passedCompanies)) {
        const promptText =
          typeof raw.promptText === "string"
            ? raw.promptText
            : existsSync(LATEST_STAGE2_PROMPT_FILE)
            ? readFileSync(LATEST_STAGE2_PROMPT_FILE, "utf-8")
            : "";
        return {
          date: String(raw.date || ""),
          scannedAt: String(raw.scannedAt || raw.date || ""),
          region: String(raw.region || "all"),
          regionLabel: String(raw.regionLabel || "World ETF"),
          includeDividends: Boolean(raw.includeDividends),
          totalScanned: Number(raw.totalScanned || 0),
          passedCount: Number(raw.passedCount ?? raw.passedCompanies.length),
          newCount:
            typeof raw.newCount === "number" && Number.isFinite(raw.newCount)
              ? raw.newCount
              : raw.passedCompanies.filter((c) => Boolean(c?.isNew)).length,
          hasPriorHistory: Boolean(raw.hasPriorHistory),
          skippedCount: Number(raw.skippedCount || 0),
          passedCompanies: raw.passedCompanies,
          promptText,
        };
      }
    } catch {
      // fall through to legacy reconstruction
    }
  }

  // Fallback for scans completed before latest_scan_results.json existed
  if (existsSync(LATEST_STAGE2_PROMPT_FILE)) {
    try {
      const promptText = readFileSync(LATEST_STAGE2_PROMPT_FILE, "utf-8");
      const passedCompanies = parsePassedCompaniesFromPrompt(promptText);
      const skipped = loadLastScanSkippedReport();
      let scannedAt = skipped?.scannedAt || "";
      if (!scannedAt) {
        try {
          scannedAt = statSync(LATEST_STAGE2_PROMPT_FILE).mtime.toISOString();
        } catch {
          scannedAt = new Date().toISOString();
        }
      }
      const headerDate = promptText.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
      const date = skipped?.date || headerDate || scannedAt.slice(0, 10);
      const includeDividends = /including dividend payers/i.test(promptText);
      return {
        date,
        scannedAt,
        region: skipped?.region || "all",
        regionLabel: skipped?.regionLabel || "World ETF",
        includeDividends,
        totalScanned: Number(skipped?.totalScanned || 0),
        passedCount: passedCompanies.length,
        skippedCount: Array.isArray(skipped?.skipped) ? skipped.skipped.length : 0,
        passedCompanies,
        promptText,
      };
    } catch {
      // ignore unreadable fallback
    }
  }

  return null;
}

export function loadScanHistory(): Stage1ScanHistory {
  if (existsSync(SCAN_HISTORY_FILE)) {
    try {
      const raw = JSON.parse(
        readFileSync(SCAN_HISTORY_FILE, "utf-8")
      ) as Partial<Stage1ScanHistory>;
      if (raw && raw.seenSymbols && typeof raw.seenSymbols === "object" && !Array.isArray(raw.seenSymbols)) {
        const cleanSeen: Record<string, string> = {};
        for (const [sym, ts] of Object.entries(raw.seenSymbols)) {
          const upper = String(sym || "").trim().toUpperCase();
          if (upper) cleanSeen[upper] = String(ts || "");
        }
        return {
          version: 1,
          updatedAt: String(raw.updatedAt || ""),
          totalScans:
            typeof raw.totalScans === "number" && Number.isFinite(raw.totalScans)
              ? Math.max(0, Math.round(raw.totalScans))
              : Object.keys(cleanSeen).length > 0
              ? 1
              : 0,
          seenSymbols: cleanSeen,
        };
      }
    } catch {
      // ignore corrupt history and fall through to auto-seed
    }
  }

  // Auto-seed from the existing last scan report so upgrading users immediately detect NEW companies
  const prevScan = loadLastScanResultsReport();
  if (prevScan && Array.isArray(prevScan.passedCompanies)) {
    const seeded: Record<string, string> = {};
    const stamp = prevScan.scannedAt || prevScan.date || new Date().toISOString();
    for (const c of prevScan.passedCompanies) {
      const sym = String(c?.symbol || "").trim().toUpperCase();
      if (sym && !seeded[sym]) seeded[sym] = stamp;
    }
    return {
      version: 1,
      updatedAt: stamp,
      totalScans: 1,
      seenSymbols: seeded,
    };
  }

  return {
    version: 1,
    updatedAt: "",
    totalScans: 0,
    seenSymbols: {},
  };
}

export function saveScanHistory(history: Stage1ScanHistory): void {
  ensureReportsDir();
  writeFileAtomic(SCAN_HISTORY_FILE, JSON.stringify(history, null, 2) + "\n");
}

export function getKnownStage1Symbols(): {
  seen: Set<string>;
  hasPriorHistory: boolean;
} {
  const history = loadScanHistory();
  const seen = new Set(Object.keys(history.seenSymbols));
  const hasPriorHistory = history.totalScans > 0 || seen.size > 0;
  return { seen, hasPriorHistory };
}

export function recordScanHistory(
  passedSymbols: string[],
  scannedAt: string = new Date().toISOString()
): {
  newSymbols: Set<string>;
  hasPriorHistory: boolean;
  history: Stage1ScanHistory;
} {
  const history = loadScanHistory();
  const hasPriorHistory =
    history.totalScans > 0 || Object.keys(history.seenSymbols).length > 0;
  const newSymbols = new Set<string>();

  for (const rawSym of passedSymbols) {
    const sym = String(rawSym || "").trim().toUpperCase();
    if (!sym) continue;
    if (!Object.prototype.hasOwnProperty.call(history.seenSymbols, sym)) {
      if (hasPriorHistory) {
        newSymbols.add(sym);
      }
      history.seenSymbols[sym] = scannedAt;
    }
  }

  history.totalScans += 1;
  history.updatedAt = scannedAt;
  saveScanHistory(history);

  return { newSymbols, hasPriorHistory, history };
}

export function buildNewOnlyStage2PromptFromReport(
  report: LastScanResultsReport | null | undefined
): { prompt: string; newCount: number } | null {
  if (!report || !report.promptText || !report.promptText.trim()) return null;
  const newSyms = new Set(
    (report.passedCompanies || [])
      .filter((c) => Boolean(c && c.isNew && c.symbol))
      .map((c) => String(c.symbol).trim().toUpperCase())
  );
  if (newSyms.size === 0) return null;

  const lines = report.promptText.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => /^##\s+Stage 1 Survivors/i.test(l.trim()));
  if (headerIdx < 0) return null;

  const prefix = lines.slice(0, headerIdx);
  const keptRows: string[] = [];
  for (const rawLine of lines.slice(headerIdx + 1)) {
    const trimmed = rawLine.trim();
    const m = trimmed.match(/^- \*\*([^*]+)\*\*/);
    if (!m) continue;
    const sym = m[1].trim().toUpperCase();
    if (newSyms.has(sym) || /\|\s*NEW\b/i.test(trimmed)) {
      keptRows.push(rawLine);
    }
  }
  if (keptRows.length === 0) return null;

  const prompt = [
    ...prefix,
    `## Stage 1 Survivors (${keptRows.length} NEW only — never seen in prior Stage 1 scans)`,
    ...keptRows,
  ].join("\n");
  return { prompt, newCount: keptRows.length };
}

export function loadStage1AndStage2Context(tickers: string[]): string {
  const wanted = new Set(
    tickers.map((t) => String(t || "").trim().toUpperCase()).filter(Boolean)
  );
  if (wanted.size === 0) return "";

  const scan = loadLastScanResultsReport();
  const stage2 = loadStage2Report();
  const scanBySym = new Map<string, LastScanPassedCompany>();
  for (const c of scan?.passedCompanies ?? []) {
    const s = String(c?.symbol || "").trim().toUpperCase();
    if (s) scanBySym.set(s, c);
  }
  const s2BySym = new Map<string, Stage2Survivor>();
  for (const s of stage2?.survivors ?? []) {
    const sym = String(s?.symbol || "").trim().toUpperCase();
    if (sym) s2BySym.set(sym, s);
  }

  const lines: string[] = [];
  for (const sym of wanted) {
    const c = scanBySym.get(sym);
    const s2 = s2BySym.get(sym);
    if (!c && !s2) continue;
    const parts: string[] = [];
    if (c) {
      parts.push(
        `Stage 1 (${scan?.date || "latest"}): Price=${c.price || "—"} | ROIC=${c.roic || "—"} | OE Yield=${c.oeYield || "—"} | NetDebt/OE=${c.netDebtToOe || "—"}${c.isNew ? " | [NEW]" : ""}`
      );
    }
    if (s2) {
      const bullTxt =
        typeof s2.bullCase5yPct === "number" && Number.isFinite(s2.bullCase5yPct)
          ? ` | 5Y Bull=+${s2.bullCase5yPct}%`
          : "";
      const compTxt = s2.competitorShareAccel
        ? ` | Competitors=${s2.competitorShareAccel}`
        : "";
      parts.push(
        `Stage 2 (${stage2?.date || "latest"}): ${s2.verdict}${bullTxt}${compTxt}${s2.reason ? ` | Note: ${s2.reason}` : ""}`
      );
    }
    lines.push(`- **${sym}**: ${parts.join(" ; ")}`);
  }

  return lines.join("\n");
}

export function loadPreviousReportDiffContext(symbol: string): string {
  const upper = String(symbol || "").trim().toUpperCase();
  if (!upper) return "";
  const match = listDeepDiveReports().find(
    (r) => String(r.symbol || "").trim().toUpperCase() === upper
  );
  if (!match) return "";

  const jsonPath = resolve(REPORTS_DIR, `${match.id}.json`);
  if (existsSync(jsonPath)) {
    try {
      const data = JSON.parse(readFileSync(jsonPath, "utf-8")) as Record<string, any>;
      const snap = data.snapshot ?? {};
      const verd = data.verdict ?? {};
      const val = data.valuation ?? {};
      const thesis = data.thesis ?? {};
      const moat = data.moatAndRisks ?? {};
      const lines: string[] = [];
      const curr = String(snap.currency || match.currency || "");
      lines.push(
        `Prior Report (${match.asOfDate || "previous"}): Price=${snap.currentPrice !== undefined ? `${snap.currentPrice} ${curr}`.trim() : "—"} | Target=${val.targetPrice !== undefined ? `${val.targetPrice} ${curr}`.trim() : "—"} | Verdict=${verd.choice || match.verdict} (${verd.regime || "—"})`
      );
      const bGate = verd.gates?.wouldBuffettBuy?.answer ?? match.wouldBuffettBuy ?? "—";
      const tGate = verd.gates?.tenYearClosure?.answer ?? (match.tenYearClosurePassed === true ? "Yes" : match.tenYearClosurePassed === false ? "No" : "—");
      const bullTxt =
        typeof thesis.bullCase5yPct === "number" && Number.isFinite(thesis.bullCase5yPct)
          ? `+${thesis.bullCase5yPct}%`
          : "—";
      lines.push(
        `Prior Gates & Hurdles: 10Y Closure=${tGate} | WouldBuffettBuy=${bGate} | 5Y Bull=${bullTxt} | CompetitorShare=${moat.competitorShareTrend || "—"}`
      );
      if (Array.isArray(verd.thesisBrokenTriggers) && verd.thesisBrokenTriggers.length > 0) {
        lines.push(
          `Prior Thesis-Broken Triggers to re-check: ${verd.thesisBrokenTriggers
            .slice(0, 3)
            .map((t: unknown, i: number) => `${i + 1}) ${clipText(t, 120)}`)
            .join(" | ")}`
        );
      }
      if (verd.synthesis) {
        lines.push(`Prior Synthesis: ${clipText(verd.synthesis, 220)}`);
      }
      return lines.join("\n");
    } catch {
      // fall through to summary-only
    }
  }

  return `Prior Report (${match.asOfDate || "previous"}): Verdict=${match.verdict}${
    match.targetPrice ? ` | Target=${match.targetPrice} ${match.currency}`.trim() : ""
  }`;
}

export interface DeepDivePromptOptions {
  refresh?: boolean;
  previousAsOfDate?: string;
  fromStage2?: boolean;
  stage2Tickers?: string[];
  localDataPackText?: string;
  stage12ContextText?: string;
  previousReportContextText?: string;
}

export function buildDeepDivePrompt(
  rawTickers: string[],
  today: string = new Date().toISOString().slice(0, 10),
  options?: DeepDivePromptOptions
): string {
  const tickers = [
    ...new Set(
      rawTickers
        .flatMap((arg) => String(arg || "").split(/[,\s;]+/))
        .map((t) => t.trim().toUpperCase())
        .filter((t) => /^[A-Z0-9.=^/-]{1,20}$/.test(t))
    ),
  ];
  if (tickers.length === 0) {
    throw new Error("At least one valid ticker symbol is required.");
  }

  const isBatch = tickers.length > 1;
  const primaryTicker = tickers[0];
  const isRefresh = Boolean(options?.refresh);
  const fromStage2 = !isRefresh && Boolean(options?.fromStage2);
  const prevDate = String(options?.previousAsOfDate || "").trim();
  const localPack = String(options?.localDataPackText || "").trim();
  const stage12Context = String(options?.stage12ContextText || "").trim();
  const prevReportContext = String(options?.previousReportContextText || "").trim();

  const localPackBlock = localPack
    ? `\n================================================================================\nVERIFIED LOCAL MARKET, TECHNICALS & MACRO DATA PACK (PRE-FETCHED ${today} — REUSE DIRECTLY)\n================================================================================\nThe numbers below were just pulled locally from Yahoo Finance, your Stage 1 cache, and CNN Fear & Greed. REUSE these verified prices, 52W ranges, Beta, multiples, 50/200-DMA, RSI(14), 1M–5Y returns, momentum, ownership, short interest, 10Y Treasury yield, and Fear & Greed directly — do NOT waste searches re-fetching them. Spend your web research ONLY on what is NOT listed below (e.g., 2 peer multiples, 5Y historical avg multiples, Reverse DCF, top 3 segments/KPIs, latest quarterly filing details & off-balance-sheet obligations, last 5 earnings reactions, user sentiment, competitor market-share acceleration, and recent news).\n\n${localPack}\n`
    : "";

  let dataFetchGuidance = "";
  if (isRefresh) {
    const prevBlock = prevReportContext
      ? `\nPRIOR REPORT BASELINE (CHECK WHAT CHANGED & WHETHER ANY KILL-TRIGGER FIRED):\n${prevReportContext}\n- In \`verdict.synthesis\`, explicitly note what materially changed since ${prevDate || "the prior report"} and whether ANY prior Thesis-Broken Trigger was tripped.\n`
      : "";
    dataFetchGuidance = `\nFRESH DATA REFRESH${prevDate ? ` (PREVIOUS REPORT: ${prevDate})` : ""} (FETCH ALL NEW DATA FRESH):\n- Fetch brand-new, up-to-date filings, recent quarterly earnings, guidance changes, competitor market-share trends, user sentiment, and news as of ${today}${localPack ? " (reusing the live prices, technicals, multiples, and macro numbers pre-fetched in the Local Data Pack below)" : ""}.\n- Do NOT blindly copy outdated numbers or conclusions from the prior analysis; re-evaluate every section and gate fresh.${prevBlock}`;
  } else if (fromStage2) {
    const suppliedStage2 = Array.isArray(options?.stage2Tickers)
      ? new Set(
          options.stage2Tickers
            .map((t) => String(t || "").trim().toUpperCase())
            .filter(Boolean)
        )
      : null;
    const reuseTickers = suppliedStage2
      ? tickers.filter((t) => suppliedStage2.has(t))
      : tickers;
    const freshTickers = suppliedStage2
      ? tickers.filter((t) => !suppliedStage2.has(t))
      : [];

    if (reuseTickers.length > 0) {
      const reuseLabel = reuseTickers.join(", ");
      const freshLine =
        freshTickers.length > 0
          ? `\n- For ticker(s) NOT evaluated in Stage 2 (${freshTickers.join(", ")}): Fetch ALL verified, up-to-date market data, financials, technicals, valuation multiples, earnings history, moat/competitor share data, and news from scratch as of ${today}${localPack ? " (reusing any fields already supplied in the Local Data Pack below)" : ""}.`
          : "";
      const embeddedStage12 = stage12Context
        ? `\nEMBEDDED STAGE 1 & STAGE 2 CONTEXT (WORKS EVEN IN A NEW CHAT):\n${stage12Context}\n`
        : "";
      dataFetchGuidance = `\nDATA REUSE VS. TARGETED FETCH (CONTINUING FROM STAGE 2):\n- For ${reuseTickers.length > 1 ? `tickers you just evaluated in Stage 2 (${reuseLabel})` : `${reuseLabel}, which you just evaluated in Stage 2`}:\n  * REUSE (do NOT re-fetch): Stage 1 quantitative baseline metrics (Price, Market Cap, ROIC, Owner Earnings Yield, NetDebt/OE, 1Y Revenue Growth, 1Y Share Change, SBC/OCF), any verified live data in the Local Data Pack below, and the Stage 2 qualitative findings already verified (core business & real operating profit pool, moat & Glass Cannon / switching-cost assessment, competitor market-share acceleration, 5Y Bull Case thesis, and Buffett quality lens).\n  * FETCH ONLY THE NEW WORKSHEET DATA not already provided:\n    1) Valuation comps (Sec. 2): 5Y historical avg multiples, 2 direct peers' multiples, Reverse DCF implied growth, and conservative Fair Value Anchor.\n    2) Segments, Deep Financials & Capital Allocation (Sec. 4, 6, 7): Top 3 segments & sector unit KPIs, latest quarter revenue/GAAP NI/EPS, 3–5Y FCF/NI cash conversion, debt maturity wall & off-balance-sheet commitments, 3M/6M EPS revisions, 10Y earnings consistency, 3–5Y share count/splits/buyback prices, $1 retained earnings test & M&A history.\n    3) Earnings, Sentiment & External Risks (Sec. 8, 9): Last 5 quarterly earnings moves/triggers, historical drawdowns, user sentiment (Reddit/Trustpilot/App Store/G2), TTM open-market insider buys/sales, top institutional holders, regulatory/tariff risks, plus any technical/macro fields missing from the Local Data Pack.\n  * Fallback: If any field is missing from both your chat history and the embedded blocks below, fetch it fresh as of ${today}.${freshLine}${embeddedStage12}`;
    } else {
      dataFetchGuidance = `\nFULL FRESH RESEARCH (STANDALONE DEEP-DIVE — FETCH ALL DATA):\n- No prior market-scan context has been supplied. Fetch ALL verified, up-to-date filings, peer comps, segments, last 5 earnings reactions, user sentiment, insider/short details, competitor market-share trends, and news from scratch as of ${today}${localPack ? " (while directly reusing the live prices, technicals, multiples, and macro data pre-fetched in the Local Data Pack below)" : ""}.\n`;
    }
  } else {
    dataFetchGuidance = `\nFULL FRESH RESEARCH (STANDALONE DEEP-DIVE — FETCH ALL DATA):\n- No prior market-scan context has been supplied. Fetch ALL verified, up-to-date filings, peer comps, segments, last 5 earnings reactions, user sentiment, insider/short details, competitor market-share trends, and news from scratch as of ${today}${localPack ? " (while directly reusing the live prices, technicals, multiples, and macro data pre-fetched in the Local Data Pack below)" : ""}.\n`;
  }
  dataFetchGuidance = `${dataFetchGuidance}${localPackBlock}`;

  const sharedRules = `================================================================================
ANALYST POSTURE & MANDATORY RESEARCH RULES
================================================================================
0. SKEPTICAL BUFFETT-STYLE POSTURE (LARGE CONCENTRATED 5–10 YEAR POSITION):
   - Evaluate ${isBatch ? "each company" : "this company"} as if sizing a **LARGE, concentrated 5–10 year position**. Assume the stock is **guilty until proven innocent** — no hype, no cheerleading, no fence-sitting.
   - Trailing financials are a rearview mirror: always prioritize forward 5–10 year durability, real profit-engine protection, and hidden balance-sheet or capital-intensity cracks over backward-looking ratios.

1. WORKFLOW ORDER (SYNTHESIZE SECTION 1 LAST${isBatch ? " FOR EACH COMPANY" : ""}):
   - Research and complete SECTIONS 2 THROUGH 9 FIRST with verified, current market data (exact exchange, trading currency, split-adjusted prices, and primary-filing dividend/split status).
   - Write a crisp 1–2 sentence "conclusion" for each of Sections 2–9.
   - ONLY AFTER Sections 2–9 are complete, synthesize Section 1 ("verdict") from the evidence without confirmation bias.
   - POSITION-SIZING REALISM (verdict.plannedAllocation): Explicitly classify the sizing tier as one of: **Safe Core Bet** (durable moat + truly discounted, safe for a large concentrated position), **Great Business, Overpriced** (wait for Buy-Zone alert price), **Sized Contrarian Bet Only** (cheap, but real 5–10Y disruption risk — keep position small), or **"Too Hard" Pile / Skip**.
   - "WOULD BUFFETT BUY THIS?" TEST (HARD GATE — verdict.gates.wouldBuffettBuy): Explicitly judge whether Warren Buffett would buy this business using his real criteria (simple understandable economics, wide durable moat, honest/rational management, predictable owner earnings, and margin of safety). Answer strictly one of:
     * "Yes" — Buffett-grade wonderful business trading at a fair or attractive price today.
     * "At right price" — Wonderful business Buffett would gladly own, but today's valuation lacks margin of safety.
     * "No" — Buffett would pass ("Too Hard" pile, fragile/eroding moat, cyclical/commodity gamble, excessive SBC/debt, or weak capital allocation/governance). Stocks answering "No" do NOT advance forward to head-to-head stock comparison.
   - 10-YEAR MARKET CLOSURE TEST (HARD GATE — verdict.gates.tenYearClosure.answer): Must be strictly "Yes" or "No" (never "Maybe", "Conditional", or blank). Answer "Yes" ONLY if you would confidently hold this business untouched if the stock market closed for 10 years — durable moat, predictable decade-long earning power, sound balance sheet, and low disruption or cyclical-collapse risk. Answer "No" for boom-bust cyclicals, commodity peaks, fragile moats, high disruption risk, weak governance, or "Too Hard" pile businesses. ONLY stocks with 10-Year Market Closure Test = "Yes" AND "Would Buffett buy this?" ≠ "No" advance to head-to-head comparison.
   - 85% MINIMUM 5-YEAR BULL CASE HURDLE (HARD UPSIDE GATE — thesis.bullCase5yPct): Estimate the realistic 5-year Bull Case total upside (%) from current price. **NO MULTIPLE-EXPANSION CHEATING:** The ≥85% upside MUST come primarily from realistic per-share revenue/Owner Earnings compounding — cap your assumed 5-year exit multiple at the lower of the company's 5-year historical median multiple or a reasonable mature-growth multiple (typically ≤ 25x FCF/EBIT, up to 30x only for monopoly-grade ROIC). If realistic 5-year Bull Case upside is **below 85%**, the stock **fails the upside hurdle** (do NOT rate it \`Buy Now\` or \`DCA\` — mark \`Pass\`, or \`Watchlist\` only if a substantially lower target entry unlocks ≥85% bull upside, and state the failure plainly in \`verdict.synthesis\`).
   - "-30% TOMORROW" SANITY CHECK (verdict.gates.drop20Sanity): Answer "Yes" or "No" — if this stock drops **30% next quarter on a scary headline**, is the business model sturdy enough to hold untouched for 10 years, or too fragile to sleep well?
   - Keep text concise and information-dense (designed to fit cleanly onto 4 A4 portrait pages when rendered).${
     isBatch
       ? `\n   - Give EVERY company the exact same full institutional depth — NEVER abbreviate, summarize, skip fields, or write "similar to above" for later companies.`
       : ""
   }

2. SECTION-BY-SECTION RULES:
   - Section 2 (Valuation, Peer Multiples & Action Zones):
     * Volatility Tier (5Y Beta; note realized vol if higher): Low (<1.0): 10–15% off | Moderate (1.0–1.5): 15–25% off | High (>1.5): 25–35%+ off.
     * Fair Value Anchor: Conservative intrinsic/fair-value anchor (cross-check Street targets, historical multiples, EV/EBIT, Owner Earnings; haircut aggressive consensus). For high-reinvestment compounders, separate Maintenance CapEx from deliberate Growth CapEx (and note expensed growth R&D/S&M or consolidated fintech/credit-book funding distortions) so Fair Value reflects true steady-state earning power — ONLY credit growth spending when historical incremental ROIC (ROIIC >15%) proves it widens the moat.
     * targetPrice = fairValueAnchor * (1 - discountPct / 100) as a plain number in native currency.
     * currentVsTargetPct = ((currentPrice / targetPrice) - 1) * 100 (1 decimal).
     * Enterprise Value = Market Cap + Total Debt - Cash & Equivalents.
     * Implied Growth (Reverse DCF): 5–10Y annual FCF / Owner Earnings growth rate priced in at current share price for a 10–12% hurdle return.
     * B&M Owner Earnings Yield = (Normalized Owner Earnings ex-SBC using estimated Maintenance CapEx / Market Cap) vs. 10Y Treasury Yield (+ local 10Y if non-US).
     * Multiples Table (4 rows): Row 1 = Target Company (isTarget: true), Row 2 = 5-Year Historical Avg / Med, Rows 3–4 = 2 closest direct peers. Include TTM P/E, Fwd P/E, EV/EBIT, P/S, P/FCF, and Margin / ROIC & Relative Context.
     * Action Zones: Buy <= Target | Watch = Target to Target * 1.10 (+10%) | Wait > Target * 1.10.
   - Section 3 (Technicals):
     * Primary Trendline (Holding / Broken), 50-DMA & 200-DMA + 14-day RSI (Bullish / Bearish), Support Gate (Green / Yellow / Red), Trend Momentum (compare 1M% vs 3M/3 & 6M/6: Accel. Up / Decel. Up / Decel. Down / Accel. Down), 1Y/3Y/5Y Returns, and Price Action Summary (ATH + date, 52W High/Low, % off ATH).
   - Section 4 (Business — Where the Real Profit Pool Lives):
     * Business model, maturity stage, key sector unit KPIs (NRR, SSS, DIO, etc.), single 5-year Core Question, B&M Circle of Competence & 10-Year Durability Gate (Yes/No), top 3 segments, and Optional ETF Check ("N/A — Individual Stock (Skipped)" for stocks).
     * **REAL PROFIT POOL TEST (CRITICAL):** Ignore vanity user counts or global volume. In \`modelAndCoreQuestion\` and \`segments\`, identify **which exact geography, product, or customer segment generates the bulk of operating profit**, and state bluntly whether *that specific profit engine* is protected or is the exact piece under attack.
   - Section 5 (Thesis, 85% Bull Hurdle, Bruise vs. Decay & Inversion):
     * 4 concrete Bull catalysts, 4 concrete Bear risks, realistic **5-Year Bull Case Upside (%)** (\`bullCase5yPct\` as a plain number + brief math in \`bullCase5yNote\`, explicitly testing the **85% minimum** hurdle), and Munger's Inversion Test (realistic path to permanently lose 50%+ earning power in 5–10 years).
     * **TEMPORARY BRUISE VS. PERMANENT MOAT DECAY (CRITICAL):** Trailing financials are a rearview mirror. If the stock is down or cheap, explain what Wall Street is actually afraid of over the next 5–10 years, separate a **one-time solvable bruise** from **structural disruption or creeping moat erosion**, and actively **stress-test the bull case** in \`inversionTest\` / \`conclusion\` to pinpoint where it runs into a wall.
   - Section 6 (Financial Health, Hidden Cracks & B&M Scorecard):
     * Fill all 9 financial metric rows (latest figure + YoY/QoQ context) AND all 4 B&M Quality Scorecard rows (PASS / BORDERLINE / WATCH / FAIL + concrete metrics): (1) ROE, ROIC & Incremental ROIC (15% hurdle), (2) Owner Earnings Ex-SBC (separate Maintenance CapEx vs. Growth CapEx), (3) Financial Fortress (Net Debt/EBITDA < 2.0–2.5x, D/E <= 0.5, maturity wall, AND **major off-balance-sheet obligations** such as purchase/content/compute commitments, lease obligations, or guarantees), (4) 10-Year Earnings Consistency.
     * Reinvestment & Structure Nuance: Do NOT mechanically FAIL ROIC, Owner Earnings, or Financial Fortress solely because near-term numbers are compressed by deliberate high-ROI growth CapEx/R&D or a consolidated fintech/credit arm (e.g. MELI's Mercado Pago funding debt). Evaluate core unit economics and historical ROIIC (>15% hurdle) — credit genuine moat-widening reinvestment, but explicitly flag and FAIL defensive or low-ROI capital intensity.
   - Section 7 (Capital Allocation & Defensive Pivot Check):
     * 3–5Y share count trend, splits, buyback price discipline, dividend status/yield/payout, SBC % of OCF/FCF, and B&M $1 Retained Earnings Test & M&A discipline — explicitly state whether management is **staying disciplined or being dragged into defensive, lower-margin pivots or M&A just to protect market share**.
   - Section 8 (Earnings & Drawdowns):
     * Last 5 quarterly prints (newest first: quarter + date, post-earnings move %, primary trigger) and major historical drawdowns & recovery time.
   - Section 9 (Moat, Competitor Share Acceleration, "Glass Cannon" Test, Sentiment, Governance & External Risks):
     * Moat sources (Brand, Switching Costs, Network, Cost/Scale), rivals, >10% customer/supplier concentration & bubble check.
     * **COMPETITOR MARKET-SHARE ACCELERATION CHECK (CRITICAL):** Explicitly check and show whether the company's direct competitors or emerging disruptors are **accelerating in taking up more market share** (compare recent 1–3Y revenue/unit/customer growth rates, win rates, and market-share trends of core rivals vs. this company). Set \`competitorShareTrend\` to strictly one of \`"No — holding/gaining share"\`, \`"Watch — rivals edging up"\`, or \`"Yes — rivals accelerating"\`, and back it up with concrete rival names and numbers in \`competitorShareDetail\`.
     * **"GLASS CANNON" & SWITCHING-COST TEST (CRITICAL):** In \`moatDetail\`, explicitly test (a) whether the business must spend huge money constantly (content, CapEx, customer subsidies, marketing/bidding wars) just to keep existing customers, and (b) how hard it is for customers to leave — can they click "unsubscribe" in 5 seconds, or are they physically, operationally, or deeply locked in?
     * Real user sentiment from Reddit/Trustpilot/App Store/G2 (Beloved / Mixed / Utility / Resented + praise & complaints); management candor, dropped disclosures, insider ownership % & TTM open-market buys vs sales; top institutional holders, Street Buy/Hold/Sell & 12M target, Short Interest % of float & Days to Cover; geopolitical/tariff/tax/regulatory risks; and position-sizing cap (Safe Core Bet vs. Sized Contrarian Bet Only).`;

  const singleReportSchema = `{
  "type": "stonks_deep_dive",
  "version": 2,
  "snapshot": {
    "company": "Full Company Name",
    "symbol": "${primaryTicker}",
    "exchange": "Exchange",
    "currency": "USD",
    "asOfDate": "${today}",
    "assetType": "Stock",
    "hq": "City, Country",
    "foundedOrIpo": "Founded YYYY · IPO YYYY",
    "sector": "Country · Sector / Industry",
    "currentPrice": 0,
    "range52w": "Low – High",
    "marketCap": "$0.0B",
    "avgVolume": "0.0M",
    "multiplesSummary": "P/E 0.0x · Fwd 0.0x · EV/EBIT 0.0x · P/FCF 0.0x"
  },
  "verdict": {
    "choice": "Buy Now | DCA | Watchlist | Pass | B&M \\"Too Hard\\" Pile",
    "polarity": "buy | watch | wait",
    "regime": "Real Floor Is Forming | Confirmed Uptrend & Reclaim | Falling Knife | Wonderful Business, Overpriced | Value Trap / Peak-Cycle Risk | Too Hard Pile / Thesis Broken",
    "synthesis": "Decisive 2–4 sentence master conclusion synthesized from Sections 2–9.",
    "plannedAllocation": "Safe Core Bet | Great Business, Overpriced | Sized Contrarian Bet Only | Too Hard / Skip — plus position size % & tranche plan",
    "timeHorizon": "5–10+ Years",
    "nextCatalyst": "Next earnings date / major milestone",
    "thesisBrokenTriggers": [
      "Objective trigger 1",
      "Objective trigger 2",
      "Objective trigger 3"
    ],
    "gates": {
      "wouldBuffettBuy": { "answer": "Yes | At right price | No", "note": "1-sentence Buffett-lens verdict on business quality, moat, management & price" },
      "tenYearClosure": { "answer": "Yes | No", "note": "Brief rationale" },
      "drop20Sanity": { "answer": "Yes | No", "note": "If it drops 30% tomorrow on a scary headline, sturdy enough to hold untouched for 10Y or too fragile?" },
      "macroFearGreed": { "date": "${today}", "score": "00 / 100", "zone": "Ext. Fear | Fear | Neutral | Greed | Ext. Greed", "note": "10Y yield / macro context" }
    }
  },
  "valuation": {
    "volatilityTier": "Low | Moderate | High",
    "beta5y": "1.00",
    "fairValueAnchor": 0,
    "anchorSource": "Conservative basis (e.g. EV/EBIT + Street haircut)",
    "discountPct": 15,
    "targetPrice": 0,
    "currentVsTargetPct": 0,
    "cashPerShare": "$0.00/sh",
    "bvps": "$0.00/sh",
    "reverseDcfImpliedGrowth": "0.0%/yr FCF growth priced in (10–12% hurdle; assumption)",
    "enterpriseValue": "$0.0B",
    "bmOwnerEarningsYield": "0.0% vs. 10Y Bond: 0.0%",
    "bmQualityPrice": "Wonderful @ Fair | Cigar Butt | Overpriced",
    "peers": [
      { "name": "${primaryTicker}", "isTarget": true, "ttmPe": "-", "fwdPe": "-", "evEbit": "-", "ps": "-", "pfcf": "-", "context": "Margins / ROIC & context" },
      { "name": "5-Year Historical Avg / Med", "isTarget": false, "ttmPe": "-", "fwdPe": "-", "evEbit": "-", "ps": "-", "pfcf": "-", "context": "Historical valuation context" },
      { "name": "Peer 1 (TICKER)", "isTarget": false, "ttmPe": "-", "fwdPe": "-", "evEbit": "-", "ps": "-", "pfcf": "-", "context": "Relative margin / ROIC" },
      { "name": "Peer 2 (TICKER)", "isTarget": false, "ttmPe": "-", "fwdPe": "-", "evEbit": "-", "ps": "-", "pfcf": "-", "context": "Relative margin / ROIC" }
    ],
    "actionZones": {
      "buyZone": "≤ Target",
      "buyRule": "Full margin of safety met. Execute staged entry (cap at 25% starter if Technical Gate is Red).",
      "watchZone": "Target – +10%",
      "watchRule": "Wait for pullback into Buy Zone or confirmed 50-DMA reclaim before scaling in.",
      "waitZone": "> +10%",
      "waitRule": "Insufficient margin of safety. Do not chase — set price alert and wait.",
      "currentZone": "buy | watch | wait"
    },
    "conclusion": "1–2 sentence valuation takeaway and disciplined entry price."
  },
  "technicals": {
    "trendlineReading": "Key trendline levels & behavior",
    "trendlineStatus": "Holding | Broken",
    "smaRsiReading": "50-DMA: ___ · 200-DMA: ___ · RSI: ___",
    "smaStatus": "Bullish | Bearish",
    "supportReading": "Floor: ___ / Reclaim Level: ___",
    "supportGate": "Green | Yellow | Red",
    "momentumReading": "1M: __% | 3M: __% (__%/mo) | 6M: __% (__%/mo)",
    "momentumStatus": "Accel. Up | Decel. Up | Decel. Down | Accel. Down",
    "returns": { "y1": "+0.0%", "y3": "+0.0%", "y5": "+0.0%" },
    "priceAction": { "ath": "Price (Date)", "high52w": "-", "low52w": "-", "offAthPct": "-0.0%" },
    "conclusion": "1–2 sentence technical timing takeaway."
  },
  "business": {
    "overviewAndStage": "Core products/services, footprint & maturity stage",
    "modelAndCoreQuestion": "Where the real operating profit pool lives (exact geography/product/segment — ignoring vanity users), whether THAT profit engine is protected or under attack, key KPIs & central 5Y question",
    "circleSimple": "Yes | No",
    "circleSimpleNote": "Why simple or too hard",
    "circleDurable": "Yes | No",
    "circleDurableNote": "10-year predictability / disruption assessment",
    "segments": [
      { "name": "Segment 1", "status": "Share / YoY / Margin", "reality": "Operational reality, profit-pool role & whether protected or under attack" },
      { "name": "Segment 2", "status": "Share / YoY / Margin", "reality": "Operational reality, profit-pool role & whether protected or under attack" },
      { "name": "Segment 3", "status": "Share / YoY / Margin", "reality": "Operational reality, profit-pool role & whether protected or under attack" }
    ],
    "etfCheck": "N/A — Individual Stock (Skipped)",
    "conclusion": "1–2 sentence business engine, real profit pool & durability takeaway."
  },
  "thesis": {
    "bull": ["Bull catalyst 1", "Bull catalyst 2", "Bull catalyst 3", "Bull catalyst 4"],
    "bear": ["Bear risk 1", "Bear risk 2", "Bear risk 3", "Bear risk 4"],
    "bullCase5yPct": 110,
    "bullCase5yNote": "Brief 5Y bull math (EPS/OE growth + exit multiple) & explicit PASS (>= 85%) or FAIL (< 85%) hurdle call.",
    "inversionTest": "Temporary bruise vs. permanent moat decay: what Wall Street fears over 5–10Y, where the bull case runs into a wall, and realistic path to lose 50%+ earning power.",
    "conclusion": "1–2 sentence risk/reward asymmetry, bruise-vs-decay call & #1 swing variable."
  },
  "financials": {
    "periodEnded": "Q# YYYY / FY YYYY",
    "metrics": {
      "revenue": { "figure": "$0.0B", "context": "YoY/QoQ growth & drivers" },
      "coreSegmentGuidance": { "figure": "-", "context": "Core segment / ARR / management guidance" },
      "gaapNetIncomeEps": { "figure": "$0.0B / $0.00", "context": "YoY trend & one-time items" },
      "margins": { "figure": "GM 00% / OM 00%", "context": "Margin trajectory & drivers" },
      "ttmNetIncomeFcf": { "figure": "NI $0B / FCF $0B", "context": "TTM cash generation context" },
      "earningsQuality": { "figure": "00% FCF/NI", "context": "3–5Y cash conversion, WC/receivables & GAAP vs Non-GAAP gap" },
      "cashAndWorkingCapital": { "figure": "$0.0B / CR 0.0x", "context": "Liquidity & working capital health" },
      "debtAndMaturity": { "figure": "ND/EBITDA 0.0x", "context": "Total debt, equity, IFRS 16 leases, maturity wall & major off-balance-sheet obligations (purchase/content/compute commitments)" },
      "nextReportRevisions": { "figure": "YYYY-MM-DD (↑/↓)", "context": "Consensus est. & 3M/6M EPS/revenue revisions" }
    },
    "bmScorecard": [
      { "criterion": "ROE, ROIC & Incremental ROIC (ROIIC)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "ROIC 00%", "detail": "Return on capital & incremental CapEx returns" },
      { "criterion": "Owner Earnings (Ex-SBC)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "$0.0B", "detail": "NI + D&A - Maint CapEx - SBC vs reported FCF" },
      { "criterion": "Financial Fortress (Debt Check)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "D/E 0.0x", "detail": "Net Debt/EBITDA, LT Debt/NI, off-balance-sheet commitments & interest coverage" },
      { "criterion": "10-Year Earnings Consistency", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "Steady / Cyclical", "detail": "Multi-year EPS/FCF consistency across cycles" }
    ],
    "conclusion": "1–2 sentence financial strength, cash conversion & revisions takeaway."
  },
  "capitalAllocation": {
    "shareStructureAndSbc": "3–5Y share count trend, splits, buyback spend/avg price, dividend yield/payout & SBC % of OCF/FCF",
    "retainedEarningsAndMa": "B&M $1 Retained Earnings Test, M&A/buyback discipline & whether management is staying disciplined vs. dragged into defensive lower-margin pivots/M&A",
    "conclusion": "1–2 sentence capital allocation takeaway."
  },
  "earningsHistory": {
    "reactions": [
      { "quarterAndDate": "Q# YYYY (YYYY-MM-DD)", "movePct": "+0.0%", "trigger": "Beat/miss, guidance & primary driver" },
      { "quarterAndDate": "Q# YYYY (YYYY-MM-DD)", "movePct": "-0.0%", "trigger": "Beat/miss, guidance & primary driver" },
      { "quarterAndDate": "Q# YYYY (YYYY-MM-DD)", "movePct": "+0.0%", "trigger": "Beat/miss, guidance & primary driver" },
      { "quarterAndDate": "Q# YYYY (YYYY-MM-DD)", "movePct": "-0.0%", "trigger": "Beat/miss, guidance & primary driver" },
      { "quarterAndDate": "Q# YYYY (YYYY-MM-DD)", "movePct": "+0.0%", "trigger": "Beat/miss, guidance & primary driver" }
    ],
    "drawdowns": "Historical major drawdowns and recovery duration",
    "conclusion": "1–2 sentence earnings reaction pattern & entry timing takeaway."
  },
  "moatAndRisks": {
    "moatSources": ["Brand", "Switching Costs"],
    "moatDetail": "Glass Cannon test (must it spend huge recurring CapEx/content/subsidies to keep customers?), 5-second unsubscribe vs. deep operational lock-in, rivals, >10% customer/supplier concentration & bubble check",
    "competitorShareTrend": "No — holding/gaining share | Watch — rivals edging up | Yes — rivals accelerating",
    "competitorShareDetail": "Are competitors accelerating in taking up more market share? Name top rivals, compare recent growth/share trajectories, and state clearly whether share loss is accelerating.",
    "sentimentRating": "Beloved | Mixed / Utility | Resented",
    "sentimentDetail": "Reddit / Trustpilot / App Store / G2 praise & complaints",
    "governanceAndInsiders": "Candor, dropped disclosures, M&A discipline, insider ownership % & TTM open-market buys vs sales",
    "streetAndShorts": "Top holders, Street Buy/Hold/Sell & 12M target mean/range, Short Interest % of float & Days to Cover",
    "regulatoryRisk": "Subsidies, contracts, tariffs, taxes, geopolitics & regulatory headwinds",
    "conclusion": "1–2 sentence moat durability, sentiment & position-sizing cap takeaway (Safe Core Bet vs. Sized Contrarian Bet Only)."
  }
}`;

  return isBatch
    ? `Act as a skeptical, Buffett-style equity analyst evaluating ALL ${tickers.length} companies below for a LARGE, concentrated 5–10 year position using verified, up-to-date financials and recent news as of ${today}. Assume every stock is guilty until proven innocent — no hype, no fence-sitting:
${tickers.map((t, idx) => `${idx + 1}. **${t}**`).join("\n")}
${dataFetchGuidance}
${sharedRules}

================================================================================
OUTPUT FORMAT (STRICT — MY APP IMPORTS ALL ${tickers.length} REPORTS DIRECTLY)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block containing ALL ${tickers.length} complete company reports in the "reports" array (in the order listed above: ${tickers.join(", ")}).
- Do NOT output HTML, CSS, or any prose before or after the JSON block.
- Do NOT include citation brackets like [1] or placeholder tokens.
- Use plain numbers (no "$" or "%") for: currentPrice, fairValueAnchor, discountPct, targetPrice, currentVsTargetPct, bullCase5yPct.
- Every single element of "reports" MUST follow the exact full company schema below — zero omitted keys, zero abbreviations.

\`\`\`json
{
  "type": "stonks_deep_dive_batch",
  "version": 2,
  "asOfDate": "${today}",
  "reports": [
${singleReportSchema
  .split("\n")
  .map((l) => "    " + l)
  .join("\n")},
    { "... repeat the EXACT same complete object structure for each remaining ticker: ${tickers.slice(1).join(", ")} ..." }
  ]
}
\`\`\`
`
    : `Act as a skeptical, Buffett-style equity analyst evaluating **${primaryTicker}** for a LARGE, concentrated 5–10 year position using verified, up-to-date financials and recent news as of ${today}. Assume the stock is guilty until proven innocent — no hype, no fence-sitting.
${dataFetchGuidance}
${sharedRules}

================================================================================
OUTPUT FORMAT (STRICT — MY APP RENDERS THIS DIRECTLY INTO THE WORKSHEET)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block.
- Do NOT output HTML, CSS, or any prose before or after the JSON block.
- Do NOT include citation brackets like [1] or placeholder tokens.
- Use plain numbers (no "$" or "%") for: currentPrice, fairValueAnchor, discountPct, targetPrice, currentVsTargetPct, bullCase5yPct.

\`\`\`json
${singleReportSchema}
\`\`\`
`;
}

export function htmlReportToCleanText(html: string): string {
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

export function loadReadableDeepDive(
  id: string
): { summary: DeepDiveSummary; content: string } | null {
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
    const rawJson = JSON.parse(
      readFileSync(jsonPath, "utf-8")
    ) as Record<string, unknown>;
    const { savedAt: _s, type: _t, version: _v, ...rest } = rawJson;
    return { summary, content: JSON.stringify(rest, null, 2) };
  }
  return null;
}

export function loadAlertPromptDossier(id: string): {
  summary: DeepDiveSummary;
  valuationExcerpt: string;
} | null {
  const safeId = safeFileId(id);
  const summary = listDeepDiveReports().find((r) => r.id === safeId);
  if (!summary) return null;

  const jsonPath = resolve(REPORTS_DIR, `${safeId}.json`);
  if (existsSync(jsonPath)) {
    try {
      const rawJson = JSON.parse(
        readFileSync(jsonPath, "utf-8")
      ) as Record<string, any>;
      const snap = rawJson.snapshot ?? {};
      const verd = rawJson.verdict ?? {};
      const val = rawJson.valuation ?? {};
      const compact = {
        snapshot: {
          company: snap.company ?? summary.company,
          symbol: snap.symbol ?? summary.symbol,
          exchange: snap.exchange ?? "",
          currency: snap.currency ?? summary.currency,
          asOfDate: snap.asOfDate ?? summary.asOfDate,
          currentPrice: snap.currentPrice ?? null,
        },
        verdict: {
          choice: verd.choice ?? summary.verdict,
          regime: verd.regime ?? "",
          synthesis: verd.synthesis ?? "",
        },
        valuation: {
          fairValueAnchor: val.fairValueAnchor ?? null,
          discountPct: val.discountPct ?? null,
          targetPrice: val.targetPrice ?? summary.targetPrice,
          currentVsTargetPct: val.currentVsTargetPct ?? null,
          actionZones: val.actionZones ?? null,
          conclusion: val.conclusion ?? "",
        },
      };
      return { summary, valuationExcerpt: JSON.stringify(compact, null, 2) };
    } catch {
      // fall through to generic loader
    }
  }

  const readable = loadReadableDeepDive(safeId);
  if (!readable) return null;
  const excerpt =
    readable.content.length > 3500
      ? readable.content.slice(0, 3500) + "\n...[truncated]"
      : readable.content;
  return { summary: readable.summary, valuationExcerpt: excerpt };
}

export function buildWatchlistAlertsPrompt(
  dossiers: Array<{ summary: DeepDiveSummary; valuationExcerpt: string }>,
  today: string = new Date().toISOString().slice(0, 10)
): string {
  const nowIso = `${today}T00:00:00.000Z`;
  const symbols = dossiers.map((d) => d.summary.symbol);

  const summaryLines = dossiers
    .map((d, idx) => {
      const s = d.summary;
      const targetTxt =
        s.targetPrice !== null && Number.isFinite(s.targetPrice)
          ? `${s.targetPrice}${s.currency ? ` ${s.currency}` : ""}`
          : "See dossier valuation / Buy Zone below";
      return `${idx + 1}. **${s.symbol}** (${s.company || s.symbol}) — Suggested buy target: **under ${targetTxt}** | Verdict: ${s.verdict || "Review"} | Report date: ${s.asOfDate || today}`;
    })
    .join("\n");

  const dossierBlocks = dossiers
    .map(
      (d, idx) =>
        `--- COMPANY ${idx + 1}: ${d.summary.symbol} (${d.summary.company || d.summary.symbol}) ---\n` +
        d.valuationExcerpt
    )
    .join("\n\n");

  const sampleFirst = dossiers[0]?.summary;
  const sampleSym = sampleFirst?.symbol || "TICKER";
  const sampleLabel = sampleFirst?.company || sampleSym;
  const sampleTarget =
    sampleFirst?.targetPrice && Number.isFinite(sampleFirst.targetPrice)
      ? sampleFirst.targetPrice
      : 100;

  return `Create a Stonks price-alerts JSON file for ALL ${dossiers.length} selected ${dossiers.length === 1 ? "company" : "companies"} below (${symbols.join(", ")}), setting every alert to trigger **under X price** (\`"direction": "below"\`), where **X** is the suggested buy target price from the program's deep-dive research below.

================================================================================
SELECTED COMPANIES & SUGGESTED TARGET PRICES
================================================================================
${summaryLines}

================================================================================
STRICT FILE & SCHEMA RULES (DIRECTLY IMPORTABLE BY STONKS WATCHLIST)
================================================================================
1. Include ALL ${dossiers.length} selected ${dossiers.length === 1 ? "company" : "companies"} (${symbols.join(", ")}) in the \`"alerts"\` array — do not omit any.
2. Set \`"direction": "below"\` on EVERY entry so each alert triggers when the stock drops under its suggested target price.
3. Set \`"target"\` to a plain positive number (no currency symbols, no commas, no quotes) representing the suggested buy price in each stock's native trading currency (matching its Yahoo Finance ticker symbol).
   - Use the exact suggested \`targetPrice\` from each company's deep-dive dossier below. Only adjust if a dossier is missing a numeric target price (in which case derive it from that dossier's Buy Zone / Fair Value Anchor).
4. Set \`"symbol"\` to the exact Yahoo Finance ticker symbol shown above, and \`"label"\` to the clean company name.
5. **NO WEB SEARCH / NO RE-FETCH:** Use ONLY the embedded deep-dive valuation and target-price reference data below (or your prior deep-dive analysis in this chat) — do NOT browse or re-fetch live stock prices.
6. Suggested filename if you generate a downloadable file: \`stonks-watchlist-${today}.json\`.
7. Return ONLY a single valid JSON object inside one \`\`\`json code block (or a downloadable \`.json\` file with the exact same JSON content) so I can drop the file or paste it straight into Stonks → Price watchlist → Share / Import.

\`\`\`json
{
  "type": "stonks_watchlist",
  "version": 1,
  "exportedAt": "${nowIso}",
  "alerts": [
    {
      "symbol": "${sampleSym}",
      "label": "${sampleLabel}",
      "target": ${sampleTarget},
      "direction": "below"
    }
  ]
}
\`\`\`

================================================================================
DEEP-DIVE VALUATION & TARGET PRICE REFERENCE DATA
================================================================================
${dossierBlocks}
`;
}

export const MAX_COMPARE_PROMPT_CHARS = 42_000;

function clipText(val: unknown, maxLen: number): string {
  const s = String(val ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length <= maxLen) return s;
  return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + "…";
}

export function buildCompactComparisonDossier(
  rawJson: Record<string, any>,
  summary: DeepDiveSummary,
  compactLevel: 0 | 1 | 2 = 0
): string {
  const snap = rawJson.snapshot ?? {};
  const verd = rawJson.verdict ?? {};
  const val = rawJson.valuation ?? {};
  const tech = rawJson.technicals ?? {};
  const biz = rawJson.business ?? {};
  const thesis = rawJson.thesis ?? {};
  const fin = rawJson.financials ?? {};
  const cap = rawJson.capitalAllocation ?? {};
  const earn = rawJson.earningsHistory ?? {};
  const moat = rawJson.moatAndRisks ?? {};

  const maxStr = compactLevel === 0 ? 220 : compactLevel === 1 ? 140 : 95;
  const maxList = compactLevel === 0 ? 3 : compactLevel === 1 ? 2 : 1;

  const lines: string[] = [];
  const priceTxt =
    snap.currentPrice !== undefined && snap.currentPrice !== null
      ? `${snap.currentPrice} ${snap.currency || summary.currency || ""}`.trim()
      : "—";
  const targetTxt =
    val.targetPrice !== undefined && val.targetPrice !== null
      ? `${val.targetPrice} ${snap.currency || summary.currency || ""}`.trim()
      : summary.targetPrice !== null
      ? `${summary.targetPrice} ${summary.currency || ""}`.trim()
      : "—";

  lines.push(
    `Profile: ${clipText(snap.sector, 80) || "—"} | MktCap: ${clipText(snap.marketCap, 40) || "—"} | Price: ${priceTxt} | Multiples: ${clipText(snap.multiplesSummary, 100) || "—"}`
  );
  const buffettGate = verd.gates?.wouldBuffettBuy;
  const buffettAns =
    buffettGate && typeof buffettGate === "object"
      ? clipText(buffettGate.answer, 24)
      : clipText(buffettGate, 24);
  const buffettNote =
    buffettGate && typeof buffettGate === "object"
      ? clipText(buffettGate.note, compactLevel === 0 ? 110 : 75)
      : "";
  lines.push(
    `Verdict: ${clipText(verd.choice || summary.verdict, 40)} | Regime: ${clipText(verd.regime, 60)} | 10Y Closure: ${clipText(verd.gates?.tenYearClosure?.answer || "Yes", 20)}${buffettAns ? ` | WouldBuffettBuy: ${buffettAns}${buffettNote ? ` (${buffettNote})` : ""}` : ""}`
  );
  if (verd.synthesis) {
    lines.push(`Synthesis: ${clipText(verd.synthesis, maxStr)}`);
  }
  lines.push(
    `Valuation: Anchor=${val.fairValueAnchor ?? "—"} (Disc ${val.discountPct ?? "—"}%) | Target=${targetTxt} | VsTarget=${val.currentVsTargetPct !== undefined ? `${val.currentVsTargetPct}%` : "—"} | Zone=${val.actionZones?.currentZone || "—"} | Beta=${val.beta5y || "—"} (${val.volatilityTier || "—"})`
  );
  if (val.reverseDcfImpliedGrowth || val.bmOwnerEarningsYield || val.bmQualityPrice) {
    lines.push(
      `Intrinsic: RevDCF=${clipText(val.reverseDcfImpliedGrowth, 90) || "—"} | OEY=${clipText(val.bmOwnerEarningsYield, 70) || "—"} | B&M=${clipText(val.bmQualityPrice, 40) || "—"}`
    );
  }
  if (val.conclusion) lines.push(`ValNote: ${clipText(val.conclusion, maxStr)}`);

  lines.push(
    `Technicals: Trend=${clipText(tech.trendlineStatus, 25) || "—"} | SMA=${clipText(tech.smaStatus, 25) || "—"} | Gate=${clipText(tech.supportGate, 20) || "—"} | Mom=${clipText(tech.momentumStatus, 30) || "—"} | Ret 1Y/3Y/5Y=${tech.returns?.y1 || "—"}/${tech.returns?.y3 || "—"}/${tech.returns?.y5 || "—"} | OffATH=${tech.priceAction?.offAthPct || "—"}`
  );

  const scorecard = Array.isArray(fin.bmScorecard)
    ? fin.bmScorecard
        .map((r: any) => `${clipText(r.criterion, 35)}=${r.grade || "?"}(${clipText(r.figure, 25)})`)
        .join("; ")
    : "";
  if (scorecard) lines.push(`B&M Scorecard: ${clipText(scorecard, maxStr + 60)}`);
  if (fin.conclusion) lines.push(`Financials: ${clipText(fin.conclusion, maxStr)}`);

  if (compactLevel < 2 && cap.conclusion) {
    lines.push(`CapitalAlloc: ${clipText(cap.conclusion, maxStr)}`);
  }
  if (biz.conclusion) {
    lines.push(`Business: ${clipText(biz.conclusion, maxStr)}`);
  }

  const bulls = Array.isArray(thesis.bull)
    ? thesis.bull.slice(0, maxList).map((x: unknown) => clipText(x, 85)).filter(Boolean)
    : [];
  const bears = Array.isArray(thesis.bear)
    ? thesis.bear.slice(0, maxList).map((x: unknown) => clipText(x, 85)).filter(Boolean)
    : [];
  if (bulls.length) lines.push(`Bull: ${bulls.join(" | ")}`);
  if (bears.length) lines.push(`Bear: ${bears.join(" | ")}`);
  if (typeof thesis.bullCase5yPct === "number" && Number.isFinite(thesis.bullCase5yPct)) {
    lines.push(`Bull5Y: +${thesis.bullCase5yPct}%${thesis.bullCase5yNote ? ` (${clipText(thesis.bullCase5yNote, 90)})` : ""}`);
  }
  if (thesis.inversionTest) lines.push(`Inversion: ${clipText(thesis.inversionTest, maxStr)}`);

  const moatSrc = Array.isArray(moat.moatSources) ? moat.moatSources.join(", ") : "";
  lines.push(
    `Moat/Risks: Sources=[${clipText(moatSrc, 70)}] | Sentiment=${clipText(moat.sentimentRating, 30) || "—"} | ${clipText(moat.conclusion, maxStr)}`
  );
  if (moat.competitorShareTrend || moat.competitorShareDetail) {
    lines.push(
      `CompetitorShare: ${clipText(moat.competitorShareTrend, 45) || "—"}${moat.competitorShareDetail ? ` — ${clipText(moat.competitorShareDetail, compactLevel === 0 ? 140 : 85)}` : ""}`
    );
  }
  if (compactLevel === 0 && earn.drawdowns) {
    lines.push(`Drawdowns: ${clipText(earn.drawdowns, 140)}`);
  }
  if (compactLevel === 0 && Array.isArray(verd.thesisBrokenTriggers) && verd.thesisBrokenTriggers.length) {
    lines.push(
      `KillTriggers: ${verd.thesisBrokenTriggers
        .slice(0, 2)
        .map((t: unknown) => clipText(t, 80))
        .join(" | ")}`
    );
  }

  return lines.join("\n");
}

function compactDossierContentToBudget(
  summary: DeepDiveSummary,
  content: string,
  maxChars: number
): string {
  const trimmed = String(content || "").trim();
  if (trimmed.length <= maxChars) return trimmed;

  // If raw JSON was passed directly, compact it structurally first
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, any>;
      for (const level of [0, 1, 2] as const) {
        const compacted = buildCompactComparisonDossier(parsed, summary, level);
        if (compacted.length <= maxChars) return compacted;
      }
      const ultra = buildCompactComparisonDossier(parsed, summary, 2);
      return ultra.slice(0, Math.max(200, maxChars - 14)).trimEnd() + "\n...[trimmed]";
    } catch {
      // fall through to text truncation
    }
  }

  return trimmed.slice(0, Math.max(200, maxChars - 14)).trimEnd() + "\n...[trimmed]";
}

export function loadComparisonDossier(
  id: string
): { summary: DeepDiveSummary; content: string } | null {
  const safeId = safeFileId(id);
  const summary = listDeepDiveReports().find((r) => r.id === safeId);
  if (!summary) return null;

  const jsonPath = resolve(REPORTS_DIR, `${safeId}.json`);
  if (existsSync(jsonPath)) {
    try {
      const rawJson = JSON.parse(
        readFileSync(jsonPath, "utf-8")
      ) as Record<string, any>;
      return {
        summary,
        content: buildCompactComparisonDossier(rawJson, summary, 0),
      };
    } catch {
      // fall through
    }
  }

  return loadReadableDeepDive(safeId);
}

export interface ComparisonPromptOptions {
  livePrices?: Record<string, { price: number; currency: string }>;
}

export function buildComparisonPrompt(
  dossiers: Array<{ summary: DeepDiveSummary; content: string }>,
  focus: string,
  options?: ComparisonPromptOptions
): string {
  const today = new Date().toISOString().slice(0, 10);
  const livePrices = options?.livePrices ?? {};
  const symbols = dossiers.map((d) => d.summary.symbol);
  const count = dossiers.length;
  const strictBrevity = count >= 6;

  const isAllIn = focus === "allin" || focus === "portfolio";
  const isEvaluateAll = focus === "all" || focus === "evaluate_all" || focus === "evaluate-all";
  const allInConfig = {
    label: "All-in single stock (100% conviction)",
    instruction:
      "If you had to go 100% ALL-IN into ONE single stock from this list and hold it for 5–10 years, pick the ONE stock with the highest conviction and state your exact certainty (0–100%) in that choice. Weigh its realistic 5-year upside, downside floor, and permanent-impairment risk against every other finalist — no splitting allowed.",
  };
  const evaluateAllConfig = {
    label: "Evaluate all categories",
    instruction:
      "Give a simple, direct, decisive answer for ALL FOUR categories in one response: (1) Max 5Y upside, (2) Lowest risk, (3) All-in single stock (100% conviction + certainty %), and (4) Balanced (best risk-adjusted compounding).",
  };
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
    allin: allInConfig,
    portfolio: allInConfig,
    all: evaluateAllConfig,
    evaluate_all: evaluateAllConfig,
    "evaluate-all": evaluateAllConfig,
  };
  const chosenFocus = focusMap[focus] ?? focusMap.balanced;

  const symbolListStr = symbols.join(", ");
  const outputBudgetRule = strictBrevity
    ? `- OUTPUT LENGTH BUDGET (CRITICAL — ${count} STOCKS): Keep EVERY text field ultra-concise (<= 14 words per field; exactly 2 short bullets <= 10 words each for "whatYouGain" and "whatYouGiveUp"; 2–3 sentences for "rationale"; 1–2 crisp sentences for "cashCheck.rationale"; 1 crisp sentence per item in "categoryVerdicts" if present; 2 "flipTriggers"). In "verdict.allocation", list ONLY stocks receiving >0% allocation (or top 3 if Waiting). Emit compact valid JSON so your full reply finishes well inside your output token limit and NEVER truncates mid-JSON.`
    : `- OUTPUT LENGTH BUDGET: Keep every text field crisp and high-signal (1 concise sentence per field; 1–2 sentences for "cashCheck.rationale"; 2 concrete bullets each for "whatYouGain" and "whatYouGiveUp") so your full JSON reply completes cleanly without truncation.`;

  const rule4Block = isEvaluateAll
    ? `4. SIMPLE ANSWER FOR ALL 4 CATEGORIES (\`"categoryVerdicts"\` — MANDATORY):
   - Give a **simple, plain-English, decisive answer** for EVERY ONE of these 4 categories in \`"categoryVerdicts"\`:
     1) **Max 5Y upside** (\`key: "upside"\`): Name the single winner with the highest realistic 5-year upside, its upside figure, and a simple 1-sentence reason why.
     2) **Lowest risk** (\`key: "safety"\`): Name the safest capital-preservation winner (strongest fortress balance sheet, widest moat, smallest drawdown risk) and a simple 1-sentence reason why.
     3) **All-in single stock** (\`key: "allin"\`): If forced to go 100% all-in into ONE stock for 5–10 years, name the single winner, give your exact certainty (\`certaintyPct\`: 0–100), and a simple 1-sentence reason why.
     4) **Balanced** (\`key: "balanced"\`): Name the best overall risk-adjusted choice (single pick or simple % split) and a simple 1-sentence reason why.
   - Keep each category's \`"answer"\` short, direct, and easy to act on (1 crisp sentence, no fluff).
   - Also populate the top-level \`"verdict"\` with \`"decisionType": "All categories evaluated"\` (using the Balanced winner as \`winnerSymbol\` and a brief summary in \`headline\` / \`rationale\`) plus 2 concrete **Flip Triggers**.`
    : isAllIn
    ? `4. ALL-IN SINGLE-STOCK VERDICT (100% CONCENTRATION + CERTAINTY):
   - Answer directly: **"If you were to go 100% all-in into ONE stock, which one would it be and with what certainty?"**
   - Do NOT split capital. Set \`"decisionType": "All-in single stock"\` and assign \`"allocationPct": 100\` to ONLY the single #1 winner in \`"verdict.allocation"\` (still note whether timing is \`Buy now\`, \`Staged DCA\`, or \`Wait for target\`).
   - Provide an explicit **Certainty score (\`"certaintyPct"\`: 0–100)** reflecting your conviction that this single pick delivers strong 5-year compounding without permanent capital loss, plus a crisp 1–2 sentence **\`"certaintyRationale"\`** explaining what supports that certainty and the #1 reason it is not 100%.
   - Clearly synthesize the all-in winner's upside, downside floor, and biggest risk vs. every runner-up.
   - Give 2 concrete **Flip Triggers**: what specific price drop or business event would make #2 overtake #1.`
    : `4. DECISIVE FINAL VERDICT & CAPITAL ALLOCATION PLAN:
   - Decide whether I should pick a **Single winner**, use a **Split allocation** (with exact percentages summing to 100% across the chosen stocks), or **Wait for better prices** on all of them.
   - Give 2 concrete **Flip Triggers**: what specific price drop or business event would make #2 overtake #1.`;

  const numericFieldsList =
    "rank, allocationPct, certaintyPct, scoreOutOf100, upside5yBasePct, upside5yBaseCagrPct, upside5yBullPct, downsideRiskPct, targetPrice";

  const verdictSchemaFields = isEvaluateAll
    ? `    "decisionType": "All categories evaluated",
    "winnerSymbol": "${symbols[0]}",
    "headline": "Crisp 1-sentence overall takeaway summarizing the winners across all 4 categories.",
    "rationale": "2 sentences synthesizing how the finalists stack up across Max 5Y upside, Lowest risk, All-in single stock, and Balanced.",`
    : isAllIn
    ? `    "decisionType": "All-in single stock",
    "winnerSymbol": "${symbols[0]}",
    "certaintyPct": 82,
    "certaintyRationale": "1–2 sentences explaining why your certainty is this % and the main risk keeping it below 100%.",
    "headline": "Crisp 1-sentence all-in recommendation naming the single winner, certainty %, upside, and risk.",
    "rationale": "2–3 sentences synthesizing why going 100% all-in on this stock beats every other finalist on upside, downside floor, risk, and entry timing.",`
    : `    "decisionType": "Single winner | Split allocation | Wait for better prices",
    "winnerSymbol": "${symbols[0]}",
    "headline": "Crisp 1-sentence bottom-line recommendation.",
    "rationale": "2–3 sentences synthesizing why this choice wins on risk-adjusted upside, quality, and timing vs. the other finalists.",`;

  const categoryVerdictsSchemaBlock = isEvaluateAll
    ? `  "categoryVerdicts": [
    {
      "key": "upside",
      "category": "Max 5Y upside",
      "winnerSymbol": "${symbols[0]}",
      "timing": "Buy now | Staged DCA | Wait for target",
      "keyMetric": "+115% 5Y bull / +14%/yr base",
      "answer": "Simple 1-sentence answer stating why this stock wins on 5-year upside."
    },
    {
      "key": "safety",
      "category": "Lowest risk",
      "winnerSymbol": "${symbols[0]}",
      "timing": "Buy now | Staged DCA | Wait for target",
      "keyMetric": "Low risk · -15% bear floor",
      "answer": "Simple 1-sentence answer stating why this stock has the safest downside floor and widest moat."
    },
    {
      "key": "allin",
      "category": "All-in single stock",
      "winnerSymbol": "${symbols[0]}",
      "certaintyPct": 82,
      "timing": "Buy now | Staged DCA | Wait for target",
      "keyMetric": "82% certainty · 100% single pick",
      "answer": "Simple 1-sentence answer naming the 100% all-in pick, why it wins overall, and the main risk keeping certainty below 100%."
    },
    {
      "key": "balanced",
      "category": "Balanced",
      "winnerSymbol": "${symbols[0]}",
      "timing": "Buy now | Staged DCA | Wait for target",
      "keyMetric": "Best risk-adjusted · Buy / Watch",
      "answer": "Simple 1-sentence answer naming the best balanced choice (or simple % split) and timing."
    }
  ],
`
    : "";

  const promptPrefix = `You are an institutional long-term equity allocator helping me decide between ${count} finalist companies (${symbolListStr}) that have already passed quantitative screening, full deep-dive research, the 10-Year Market Closure Test, and the "Would Buffett buy this?" gate.

Date: ${today}
Decision focus: ${chosenFocus.label}
Focus rule: ${chosenFocus.instruction}

================================================================================
MANDATORY HEAD-TO-HEAD COMPARISON RULES
================================================================================
1. GROUND EVERYTHING IN THE COMPACT DEEP-DIVE DOSSIERS BELOW (GUILTY-UNTIL-PROVEN-INNOCENT & NO REDUNDANT RE-FETCHING):
   - **DATA REUSE RULE (DO NOT RE-FETCH EXISTING DATA):** Every finalist's verified price, valuation anchor, target price, multiples, technicals, B&M scorecard, moat, competitor market-share trend, risks, and gates are already embedded in the Deep-Dive Dossiers below (and may also appear earlier in this chat). **REUSE these verified facts as given — do NOT run web searches to re-fetch prices, financials, multiples, or news already supplied.** Only do a targeted lookup if a specific dossier is missing a critical field needed to rank finalists fairly (e.g. a legacy report missing competitor share acceleration).
   - Compare every finalist side-by-side using the verified metrics, valuation anchors, target prices, margins of safety, technical timing, moats, balance sheets, risks, and **"Would Buffett buy this?"** verdicts provided below.
   - Weight **"Would Buffett buy this?"**, **where the real operating profit pool lives** (protected vs. under attack), **whether competitors are accelerating in taking up more market share**, **Glass Cannon / switching-cost lock-in** (5-second unsubscribe vs. deep lock-in), and **Temporary Bruise vs. Permanent Moat Decay** heavily when ranking finalists.
   - **COMPETITOR MARKET-SHARE ACCELERATION CHECK:** For EACH finalist, explicitly state in \`"competitorShareAccel"\` whether direct competitors or disruptors are accelerating in taking up more market share (\`"No — holding/gaining share"\`, \`"Watch — rivals edging up"\`, or \`"Yes — rivals accelerating"\` + named rival & brief proof). Heavily penalize any company losing share at an accelerating pace.
   - Distinguish **Safe Core Bet** candidates (sturdy enough to hold untouched through a -30% scary headline for 10 years) from **Sized Contrarian Bet Only** names (cheap, but real 5–10Y disruption risk — never safe for a large concentrated or all-in position).
   - Do NOT fence-sit. Rank every finalist from #1 to #${count} with clear reasoning.

2. EXPLICIT UPSIDE & DOWNSIDE RISK MODELING (5-YEAR HORIZON — 85% MINIMUM BULL HURDLE):
   - For EACH finalist, estimate realistic 5-year return scenarios from its **LIVE PRICE TODAY** (when stamped at the top of its dossier, overriding any older report price) — stating core EPS/Owner Earnings growth + sensible capped exit multiple briefly:
     * Base Case 5Y Total Upside (%) and Annualized CAGR (%)
     * Bull Case 5Y Total Upside (%) — explicitly flag any finalist whose realistic 5Y Bull Case is under the **+85% minimum hurdle** (no speculative multiple expansion)
     * Bear / Downside Floor (%) — realistic 1–3 year drawdown or permanent-impairment risk if the bear case plays out
   - Assign a clear Risk Level ("Low" | "Moderate" | "Elevated" | "High") and state the #1 risk that could permanently impair capital.

3. EXPLICIT TRADEOFFS ("CHOOSING X OVER THE OTHERS"):
   - For EACH finalist, spell out clearly:
     * What you GAIN by picking it over the other finalists (2 concrete advantages)
     * What you GIVE UP by picking it over the other finalists (2 concrete opportunity costs / drawbacks)
     * A crisp 1-sentence "Pick this one if..." rule.

${rule4Block}

5. CASH VS. INVEST CHECK (OPPORTUNITY COST — "SHOULD I KEEP MY CASH & DO NOTHING?"):
   - Answer honestly and directly: **"Should I keep my cash, do nothing, and wait for better opportunities on the market — or is the upside here actually worth deploying capital?"**
   - Judge the #1 pick's realistic 5-year Base CAGR and margin of safety against the opportunity cost of holding cash and waiting for a fatter pitch (e.g., whether expected return clears a ~10–12%+ hurdle vs. risk-free cash or a broad index without overpaying).
   - If the expected return is **too slow** or the margin of safety is too thin for the risk, say so plainly (\`"recommendation": "Keep cash & wait"\`, \`"worthTheReturn": "No — too slow"\`) — even when Rule 4 still names the best stock among these finalists.

================================================================================
OUTPUT FORMAT (STRICT — RETURN ONLY ONE JSON BLOCK)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block.
- Do NOT output prose, markdown tables, or commentary outside the JSON block.
- Use plain numbers (no "%" or "$") for numeric fields: ${numericFieldsList}.
- Rank all ${count} finalists from 1 (best) to ${count}.
${outputBudgetRule}

\`\`\`json
{
  "type": "stonks_comparison",
  "version": 1,
  "date": "${today}",
  "focus": "${chosenFocus.label}",
  "verdict": {
${verdictSchemaFields}
    "cashCheck": {
      "recommendation": "Deploy now | Wait for target | Keep cash & wait",
      "worthTheReturn": "Yes | Borderline | No — too slow",
      "rationale": "1–2 crisp sentences on whether the expected CAGR & margin of safety justify deploying cash now vs. doing nothing and waiting for a better market opportunity."
    },
    "allocation": [
      { "symbol": "${symbols[0]}", "allocationPct": 100, "role": "${isAllIn ? "100% All-in winner" : "Core winner / Starter / Wait / Pass"}", "timing": "Buy now | Wait for target | Staged DCA" }
    ],
    "flipTriggers": [
      "Specific price or fundamental trigger that would flip #2 ahead of #1",
      "Second concrete condition that would change the ranking"
    ]
  },
${categoryVerdictsSchemaBlock}  "rankings": [
    {
      "rank": 1,
      "symbol": "${symbols[0]}",
      "company": "Company Name",
      "currentPrice": "Price + currency",
      "targetPrice": 0,
      "currency": "USD",
      "marginOfSafety": "e.g. +5% above target (Watch) or -8% below target (Buy)",
      "upside5yBasePct": 75,
      "upside5yBaseCagrPct": 11.8,
      "upside5yBullPct": 135,
      "downsideRiskPct": -25,
      "upsideDrivers": "Brief 1-sentence math behind Base/Bull upside.",
      "riskLevel": "Low | Moderate | Elevated | High",
      "biggestRisk": "Single biggest threat to permanent earning power.",
      "moatAndQuality": "Concise 1-line summary (ROIC, moat, balance sheet).",
      "competitorShareAccel": "No — holding/gaining | Watch — rivals edging up | Yes — rivals accelerating (+ named rival)",
      "entryReadiness": "Buy now | Watch / near target | Wait — overpriced | Falling knife",
      "scoreOutOf100": 85,
      "bestFor": "Short 4–8 word summary of what this stock does best",
      "whatYouGain": [
        "Concrete advantage 1 vs. other finalists",
        "Concrete advantage 2 vs. other finalists"
      ],
      "whatYouGiveUp": [
        "Concrete tradeoff 1 vs. other finalists",
        "Concrete tradeoff 2 vs. other finalists"
      ],
      "pickThisIf": "Pick ${symbols[0]} if you want..."
    }
  ]
}
\`\`\`

================================================================================
DEEP-DIVE DOSSIERS TO COMPARE (${count} FINALISTS — ALL PASSED 10Y CLOSURE TEST)
================================================================================

`;

  const remainingBudget = Math.max(
    4_000,
    MAX_COMPARE_PROMPT_CHARS - promptPrefix.length - 120
  );
  const perDossierBudget = Math.max(
    550,
    Math.floor(remainingBudget / Math.max(1, count)) - 110
  );

  const dossierBlocks = dossiers
    .map((d, idx) => {
      const symUpper = d.summary.symbol.toUpperCase();
      const header = `--- FINALIST ${idx + 1}: ${d.summary.symbol} — ${d.summary.company} (${d.summary.asOfDate || today}) ---\n`;
      const live = livePrices[symUpper];
      let liveLine = "";
      if (live && Number.isFinite(live.price) && live.price > 0) {
        const extras: string[] = [];
        const priceMatch = d.content.match(/Price:\s*(\d+(?:\.\d+)?)/i);
        const oldPrice = priceMatch ? Number(priceMatch[1]) : NaN;
        if (Number.isFinite(oldPrice) && oldPrice > 0) {
          const chgPct = ((live.price - oldPrice) / oldPrice) * 100;
          extras.push(
            `${chgPct >= 0 ? "+" : ""}${chgPct.toFixed(1)}% vs report's ${oldPrice}`
          );
        }
        if (
          typeof d.summary.targetPrice === "number" &&
          Number.isFinite(d.summary.targetPrice) &&
          d.summary.targetPrice > 0
        ) {
          const vsTarget = ((live.price / d.summary.targetPrice) - 1) * 100;
          extras.push(
            `${vsTarget >= 0 ? "+" : ""}${vsTarget.toFixed(1)}% vs Target ${d.summary.targetPrice}`
          );
        }
        liveLine = `LIVE PRICE TODAY (${today}): ${live.price} ${live.currency}${
          extras.length ? ` (${extras.join("; ")})` : ""
        }\n`;
      }
      const body = compactDossierContentToBudget(
        d.summary,
        d.content,
        Math.max(400, perDossierBudget - header.length - liveLine.length)
      );
      return header + liveLine + body;
    })
    .join("\n\n");

  return `${promptPrefix}${dossierBlocks}\n`;
}

function slugifyFocus(focus: unknown): string {
  const s = String(focus || "balanced")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return s || "balanced";
}

export function saveComparison(
  parsed: Record<string, unknown>
): { id: string; comparison: Record<string, unknown> } {
  ensureReportsDir();
  const dateStr = String(parsed.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const syms = (parsed.rankings as Array<Record<string, unknown>>)
    .map((r) => String(r?.symbol || "").trim().toUpperCase())
    .filter(Boolean);
  const symTag = syms.slice(0, 4).join("_") || "STOCKS";
  const focusSlug = slugifyFocus(parsed.focus);
  const baseId = safeFileId(`compare_${symTag}_${dateStr}_${focusSlug}`);

  let id = baseId;
  let counter = 2;
  while (existsSync(resolve(REPORTS_DIR, `${id}.json`))) {
    id = `${baseId}_${counter}`;
    counter++;
  }

  const stored = {
    ...parsed,
    type: "stonks_comparison",
    savedAt: new Date().toISOString(),
  };
  writeFileAtomic(
    resolve(REPORTS_DIR, `${id}.json`),
    JSON.stringify(stored, null, 2) + "\n"
  );
  return { id, comparison: stored };
}

export function listComparisons(): ComparisonSummary[] {
  ensureReportsDir();
  const files = readdirSync(REPORTS_DIR).filter(
    (f) => f.startsWith("compare_") && f.endsWith(".json")
  );
  const items: ComparisonSummary[] = [];

  for (const file of files) {
    try {
      const id = file.slice(0, -".json".length);
      const data = JSON.parse(
        readFileSync(resolve(REPORTS_DIR, file), "utf-8")
      ) as Record<string, any>;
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

// --- Full Backup Export / Import ---

export interface BackupReportItem {
  id: string;
  format: "json" | "html";
  data?: Record<string, unknown>;
  html?: string;
  meta?: DeepDiveSummary;
}

export interface BackupComparisonItem {
  id: string;
  data: Record<string, unknown>;
}

export interface StonksBackupBundle {
  type: "stonks_backup";
  version: 1;
  exportedAt: string;
  settings: AppSettings;
  alerts: unknown;
  stage2: Stage2Report | null;
  scanHistory?: Stage1ScanHistory | null;
  reports: BackupReportItem[];
  comparisons: BackupComparisonItem[];
}

export function exportBackupBundle(
  settings: AppSettings,
  alertsStore: AlertsStore
): StonksBackupBundle {
  ensureReportsDir();
  const files = readdirSync(REPORTS_DIR);
  const reports: BackupReportItem[] = [];
  const comparisons: BackupComparisonItem[] = [];

  for (const file of files) {
    if (file.startsWith("deep_dive_") && file.endsWith(".html")) {
      const id = safeFileId(file.slice(0, -".html".length));
      if (!isValidReportId(id)) continue;
      try {
        const html = readFileSync(resolve(REPORTS_DIR, file), "utf-8");
        const metaPath = resolve(REPORTS_DIR, `${id}.meta.json`);
        const meta = existsSync(metaPath)
          ? (JSON.parse(readFileSync(metaPath, "utf-8")) as DeepDiveSummary)
          : undefined;
        reports.push({ id, format: "html", html, meta });
      } catch {
        // skip unreadable file
      }
    } else if (
      file.startsWith("deep_dive_") &&
      file.endsWith(".json") &&
      !file.endsWith(".meta.json")
    ) {
      const id = safeFileId(file.slice(0, -".json".length));
      if (!isValidReportId(id)) continue;
      try {
        const data = JSON.parse(
          readFileSync(resolve(REPORTS_DIR, file), "utf-8")
        ) as Record<string, unknown>;
        reports.push({ id, format: "json", data });
      } catch {
        // skip unreadable file
      }
    } else if (file.startsWith("compare_") && file.endsWith(".json")) {
      const id = safeFileId(file.slice(0, -".json".length));
      if (!isValidComparisonId(id)) continue;
      try {
        const data = JSON.parse(
          readFileSync(resolve(REPORTS_DIR, file), "utf-8")
        ) as Record<string, unknown>;
        comparisons.push({ id, data });
      } catch {
        // skip unreadable file
      }
    }
  }

  return {
    type: "stonks_backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    alerts: alertsStore.format === "array" ? alertsStore.list : alertsStore.root,
    stage2: loadStage2Report(),
    scanHistory: existsSync(SCAN_HISTORY_FILE) ? loadScanHistory() : null,
    reports,
    comparisons,
  };
}

export function importBackupBundle(
  rawPayload: Record<string, unknown>,
  currentSettings: AppSettings
): {
  restoredSettings: boolean;
  restoredAlerts: boolean;
  restoredStage2: boolean;
  reportsRestored: number;
  comparisonsRestored: number;
} {
  if (rawPayload.type !== "stonks_backup") {
    throw new Error('Invalid backup file (expected type "stonks_backup").');
  }

  let restoredSettings = false;
  if (rawPayload.settings && typeof rawPayload.settings === "object" && !Array.isArray(rawPayload.settings)) {
    const merged = mergeSettingsPatch(
      currentSettings,
      rawPayload.settings as Record<string, unknown>
    );
    saveSettings(merged);
    restoredSettings = true;
  }

  let restoredAlerts = false;
  if (Array.isArray(rawPayload.alerts)) {
    saveAlerts({ format: "array", list: rawPayload.alerts as any[] });
    restoredAlerts = true;
  } else if (rawPayload.alerts && typeof rawPayload.alerts === "object") {
    const root = rawPayload.alerts as Record<string, unknown>;
    if (Array.isArray(root.priceAlerts)) {
      saveAlerts({
        format: "object",
        key: "priceAlerts",
        root,
        list: root.priceAlerts as any[],
      });
      restoredAlerts = true;
    } else if (Array.isArray(root.alerts)) {
      saveAlerts({
        format: "object",
        key: "alerts",
        root,
        list: root.alerts as any[],
      });
      restoredAlerts = true;
    }
  }

  let restoredStage2 = false;
  if (rawPayload.stage2 && typeof rawPayload.stage2 === "object" && !Array.isArray(rawPayload.stage2)) {
    const s2 = rawPayload.stage2 as Stage2Report;
    if (Array.isArray(s2.survivors)) {
      saveStage2Report(s2);
      restoredStage2 = true;
    }
  }

  if (
    rawPayload.scanHistory &&
    typeof rawPayload.scanHistory === "object" &&
    !Array.isArray(rawPayload.scanHistory)
  ) {
    const sh = rawPayload.scanHistory as Partial<Stage1ScanHistory>;
    if (sh.seenSymbols && typeof sh.seenSymbols === "object" && !Array.isArray(sh.seenSymbols)) {
      const cleanSeen: Record<string, string> = {};
      for (const [sym, ts] of Object.entries(sh.seenSymbols)) {
        const upper = String(sym || "").trim().toUpperCase();
        if (upper) cleanSeen[upper] = String(ts || "");
      }
      saveScanHistory({
        version: 1,
        updatedAt: String(sh.updatedAt || new Date().toISOString()),
        totalScans:
          typeof sh.totalScans === "number" && Number.isFinite(sh.totalScans)
            ? Math.max(0, Math.round(sh.totalScans))
            : Object.keys(cleanSeen).length > 0
            ? 1
            : 0,
        seenSymbols: cleanSeen,
      });
    }
  }

  ensureReportsDir();
  let reportsRestored = 0;
  if (Array.isArray(rawPayload.reports)) {
    for (const item of rawPayload.reports) {
      if (!item || typeof item !== "object") continue;
      const rec = item as BackupReportItem;
      const id = safeFileId(String(rec.id || ""));
      if (!isValidReportId(id)) continue;

      if (rec.format === "html" && typeof rec.html === "string") {
        const sanitized = sanitizeRawHtmlReport(rec.html);
        writeFileAtomic(resolve(REPORTS_DIR, `${id}.html`), sanitized);
        if (rec.meta && typeof rec.meta === "object") {
          writeFileAtomic(
            resolve(REPORTS_DIR, `${id}.meta.json`),
            JSON.stringify({ ...rec.meta, id, format: "html" }, null, 2) + "\n"
          );
        }
        reportsRestored++;
      } else if (rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)) {
        writeFileAtomic(
          resolve(REPORTS_DIR, `${id}.json`),
          JSON.stringify(rec.data, null, 2) + "\n"
        );
        reportsRestored++;
      }
    }
  }

  let comparisonsRestored = 0;
  if (Array.isArray(rawPayload.comparisons)) {
    for (const item of rawPayload.comparisons) {
      if (!item || typeof item !== "object") continue;
      const rec = item as BackupComparisonItem;
      const id = safeFileId(String(rec.id || ""));
      if (!isValidComparisonId(id)) continue;
      if (!rec.data || typeof rec.data !== "object" || Array.isArray(rec.data)) continue;
      writeFileAtomic(
        resolve(REPORTS_DIR, `${id}.json`),
        JSON.stringify(rec.data, null, 2) + "\n"
      );
      comparisonsRestored++;
    }
  }

  return {
    restoredSettings,
    restoredAlerts,
    restoredStage2,
    reportsRestored,
    comparisonsRestored,
  };
}
