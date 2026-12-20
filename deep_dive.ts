import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const saveFile = process.argv.includes("--file");
const rawArgs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const tickers = [
  ...new Set(
    rawArgs
      .flatMap((arg) => arg.split(/[,\s;]+/))
      .map((t) => t.trim().toUpperCase())
      .filter((t) => /^[A-Z0-9.=^/-]{1,20}$/.test(t))
  ),
];

if (tickers.length === 0) {
  console.error("Usage: node deep_dive.ts <TICKER> [TICKER2 ...] [--file]");
  process.exit(1);
}

const isBatch = tickers.length > 1;
const primaryTicker = tickers[0];
const today = new Date().toISOString().slice(0, 10);

const sharedRules = `================================================================================
MANDATORY RESEARCH & CALCULATION RULES
================================================================================
1. WORKFLOW ORDER (SYNTHESIZE SECTION 1 LAST${isBatch ? " FOR EACH COMPANY" : ""}):
   - Research and complete SECTIONS 2 THROUGH 9 FIRST with verified, current market data (exact exchange, trading currency, split-adjusted prices, and primary-filing dividend/split status).
   - Write a crisp 1–2 sentence "conclusion" for each of Sections 2–9.
   - ONLY AFTER Sections 2–9 are complete, synthesize Section 1 ("verdict") from the evidence without confirmation bias.
   - Keep text concise and information-dense (designed to fit cleanly onto 4 A4 portrait pages when rendered).${
     isBatch
       ? `\n   - Give EVERY company the exact same full institutional depth — NEVER abbreviate, summarize, skip fields, or write "similar to above" for later companies.`
       : ""
   }

2. SECTION-BY-SECTION RULES:
   - Section 2 (Valuation, Peer Multiples & Action Zones):
     * Volatility Tier (5Y Beta; note realized vol if higher): Low (<1.0): 10–15% off | Moderate (1.0–1.5): 15–25% off | High (>1.5): 25–35%+ off.
     * Fair Value Anchor: Conservative intrinsic/fair-value anchor (cross-check Street targets, historical multiples, EV/EBIT, Owner Earnings; haircut aggressive consensus).
     * targetPrice = fairValueAnchor * (1 - discountPct / 100) as a plain number in native currency.
     * currentVsTargetPct = ((currentPrice / targetPrice) - 1) * 100 (1 decimal).
     * Enterprise Value = Market Cap + Total Debt - Cash & Equivalents.
     * Implied Growth (Reverse DCF): 5–10Y annual FCF / Owner Earnings growth rate priced in at current share price for a 10–12% hurdle return.
     * B&M Owner Earnings Yield = (Normalized Owner Earnings ex-SBC / Market Cap) vs. 10Y Treasury Yield (+ local 10Y if non-US).
     * Multiples Table (4 rows): Row 1 = Target Company (isTarget: true), Row 2 = 5-Year Historical Avg / Med, Rows 3–4 = 2 closest direct peers. Include TTM P/E, Fwd P/E, EV/EBIT, P/S, P/FCF, and Margin / ROIC & Relative Context.
     * Action Zones: Buy <= Target | Watch = Target to Target * 1.10 (+10%) | Wait > Target * 1.10.
   - Section 3 (Technicals):
     * Primary Trendline (Holding / Broken), 50-DMA & 200-DMA + 14-day RSI (Bullish / Bearish), Support Gate (Green / Yellow / Red), Trend Momentum (compare 1M% vs 3M/3 & 6M/6: Accel. Up / Decel. Up / Decel. Down / Accel. Down), 1Y/3Y/5Y Returns, and Price Action Summary (ATH + date, 52W High/Low, % off ATH).
   - Section 4 (Business):
     * Business model, maturity stage, key sector unit KPIs (NRR, SSS, DIO, etc.), single 5-year Core Question, B&M Circle of Competence & 10-Year Durability Gate (Yes/No), top 3 segments, and Optional ETF Check ("N/A — Individual Stock (Skipped)" for stocks).
   - Section 5 (Thesis & Inversion):
     * 4 concrete Bull catalysts, 4 concrete Bear risks, and Munger's Inversion Test (realistic path to permanently lose 50%+ earning power in 5–10 years).
   - Section 6 (Financial Health & B&M Scorecard):
     * Fill all 9 financial metric rows (latest figure + YoY/QoQ context) AND all 4 B&M Quality Scorecard rows (PASS / BORDERLINE / WATCH / FAIL + concrete metrics): (1) ROE, ROIC & Incremental ROIC (15% hurdle), (2) Owner Earnings Ex-SBC, (3) Financial Fortress (Net Debt/EBITDA < 2.0–2.5x, D/E <= 0.5, maturity wall), (4) 10-Year Earnings Consistency.
   - Section 7 (Capital Allocation):
     * 3–5Y share count trend, splits, buyback price discipline, dividend status/yield/payout, SBC % of OCF/FCF, and B&M $1 Retained Earnings Test & M&A discipline.
   - Section 8 (Earnings & Drawdowns):
     * Last 5 quarterly prints (newest first: quarter + date, post-earnings move %, primary trigger) and major historical drawdowns & recovery time.
   - Section 9 (Moat, Sentiment, Governance & External Risks):
     * Moat sources (Brand, Switching Costs, Network, Cost/Scale), rivals, >10% concentration & bubble check; real user sentiment from Reddit/Trustpilot/App Store/G2 (Beloved / Mixed / Utility / Resented + praise & complaints); management candor, dropped disclosures, insider ownership % & TTM open-market buys vs sales; top institutional holders, Street Buy/Hold/Sell & 12M target, Short Interest % of float & Days to Cover; geopolitical/tariff/tax/regulatory risks.`;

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
    "choice": "Buy Now | Buy in Tranches (DCA) | Watchlist | Pass | B&M \\"Too Hard\\" Pile",
    "polarity": "buy | watch | wait",
    "regime": "Real Floor Is Forming | Confirmed Uptrend & Reclaim | Falling Knife | Wonderful Business, Overpriced | Value Trap / Peak-Cycle Risk | Too Hard Pile / Thesis Broken",
    "synthesis": "Decisive 2–4 sentence master conclusion synthesized from Sections 2–9.",
    "plannedAllocation": "Position size % & tranche plan",
    "timeHorizon": "5–10+ Years",
    "nextCatalyst": "Next earnings date / major milestone",
    "thesisBrokenTriggers": [
      "Objective trigger 1",
      "Objective trigger 2",
      "Objective trigger 3"
    ],
    "gates": {
      "tenYearClosure": { "answer": "Yes | No", "note": "Brief rationale" },
      "drop20Sanity": { "answer": "Yes | No", "note": "Brief rationale" },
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
    "modelAndCoreQuestion": "How it makes money, key sector KPIs & the central 5-year question",
    "circleSimple": "Yes | No",
    "circleSimpleNote": "Why simple or too hard",
    "circleDurable": "Yes | No",
    "circleDurableNote": "10-year predictability / disruption assessment",
    "segments": [
      { "name": "Segment 1", "status": "Share / YoY / Margin", "reality": "Operational reality, customers & milestones" },
      { "name": "Segment 2", "status": "Share / YoY / Margin", "reality": "Operational reality, customers & milestones" },
      { "name": "Segment 3", "status": "Share / YoY / Margin", "reality": "Operational reality, customers & milestones" }
    ],
    "etfCheck": "N/A — Individual Stock (Skipped)",
    "conclusion": "1–2 sentence business engine & durability takeaway."
  },
  "thesis": {
    "bull": ["Bull catalyst 1", "Bull catalyst 2", "Bull catalyst 3", "Bull catalyst 4"],
    "bear": ["Bear risk 1", "Bear risk 2", "Bear risk 3", "Bear risk 4"],
    "inversionTest": "Realistic failure path that could permanently destroy 50%+ of earning power over 5–10 years.",
    "conclusion": "1–2 sentence risk/reward asymmetry & #1 swing variable."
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
      "debtAndMaturity": { "figure": "ND/EBITDA 0.0x", "context": "Total debt, equity, IFRS 16 leases & maturity wall" },
      "nextReportRevisions": { "figure": "YYYY-MM-DD (↑/↓)", "context": "Consensus est. & 3M/6M EPS/revenue revisions" }
    },
    "bmScorecard": [
      { "criterion": "ROE, ROIC & Incremental ROIC (ROIIC)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "ROIC 00%", "detail": "Return on capital & incremental CapEx returns" },
      { "criterion": "Owner Earnings (Ex-SBC)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "$0.0B", "detail": "NI + D&A - Maint CapEx - SBC vs reported FCF" },
      { "criterion": "Financial Fortress (Debt Check)", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "D/E 0.0x", "detail": "Net Debt/EBITDA, LT Debt/NI & interest coverage" },
      { "criterion": "10-Year Earnings Consistency", "grade": "PASS | BORDERLINE | WATCH | FAIL", "figure": "Steady / Cyclical", "detail": "Multi-year EPS/FCF consistency across cycles" }
    ],
    "conclusion": "1–2 sentence financial strength, cash conversion & revisions takeaway."
  },
  "capitalAllocation": {
    "shareStructureAndSbc": "3–5Y share count trend, splits, buyback spend/avg price, dividend yield/payout & SBC % of OCF/FCF",
    "retainedEarningsAndMa": "B&M $1 Retained Earnings Test & M&A / buyback price discipline",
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
    "moatDetail": "Rivals, >10% customer/supplier concentration & bubble check",
    "sentimentRating": "Beloved | Mixed / Utility | Resented",
    "sentimentDetail": "Reddit / Trustpilot / App Store / G2 praise & complaints",
    "governanceAndInsiders": "Candor, dropped disclosures, M&A discipline, insider ownership % & TTM open-market buys vs sales",
    "streetAndShorts": "Top holders, Street Buy/Hold/Sell & 12M target mean/range, Short Interest % of float & Days to Cover",
    "regulatoryRisk": "Subsidies, contracts, tariffs, taxes, geopolitics & regulatory headwinds",
    "conclusion": "1–2 sentence moat, sentiment & position-sizing cap takeaway."
  }
}`;

const prompt = isBatch
  ? `Conduct independent, institutional-grade Pre-Investment Deep-Dive research analyses for ALL ${tickers.length} companies below using verified, up-to-date market data as of ${today}:
${tickers.map((t, idx) => `${idx + 1}. **${t}**`).join("\n")}

${sharedRules}

================================================================================
OUTPUT FORMAT (STRICT — MY APP IMPORTS ALL ${tickers.length} REPORTS DIRECTLY)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block containing ALL ${tickers.length} complete company reports in the "reports" array (in the order listed above: ${tickers.join(", ")}).
- Do NOT output HTML, CSS, or any prose before or after the JSON block.
- Do NOT include citation brackets like [1] or placeholder tokens.
- Use plain numbers (no "$" or "%") for: currentPrice, fairValueAnchor, discountPct, targetPrice, currentVsTargetPct.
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
  : `Conduct an institutional-grade Pre-Investment Deep-Dive research analysis for **${primaryTicker}** using verified, up-to-date market data as of ${today}.

${sharedRules}

================================================================================
OUTPUT FORMAT (STRICT — MY APP RENDERS THIS DIRECTLY INTO THE WORKSHEET)
================================================================================
Return ONLY a single valid JSON object inside one \`\`\`json code block.
- Do NOT output HTML, CSS, or any prose before or after the JSON block.
- Do NOT include citation brackets like [1] or placeholder tokens.
- Use plain numbers (no "$" or "%") for: currentPrice, fairValueAnchor, discountPct, targetPrice, currentVsTargetPct.

\`\`\`json
${singleReportSchema}
\`\`\`
`;

execFileSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::In.ReadToEnd() | Set-Clipboard",
  ],
  { input: prompt, encoding: "utf-8" }
);

const label = isBatch ? `${tickers.length} stocks (${tickers.join(", ")})` : primaryTicker;
if (saveFile) {
  const outFile = isBatch
    ? `deep_dive_batch_${tickers.slice(0, 4).join("_")}_${today}.md`
    : `deep_dive_${primaryTicker}.md`;
  writeFileSync(outFile, prompt, "utf-8");
  console.log(`Done! Saved ${outFile} AND copied to your clipboard.`);
} else {
  console.log(`Done! Deep-dive research prompt for ${label} copied to your clipboard.`);
}
console.log("Paste into Gemini, then paste Gemini's JSON response back into Stonks.");
