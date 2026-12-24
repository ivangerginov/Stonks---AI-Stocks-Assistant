import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "stonks-reports-"));
process.env.STONKS_DATA_DIR = tempDir;

const {
  MAX_COMPARE_PROMPT_CHARS,
  buildComparisonPrompt,
  buildDeepDivePrompt,
  buildWatchlistAlertsPrompt,
  exportBackupBundle,
  extractDeepDiveObjectsFromAiText,
  extractJsonObjectFromAiText,
  importBackupBundle,
  isValidComparisonId,
  isValidReportId,
  listComparisons,
  loadLastScanResultsReport,
  parsePassedCompaniesFromPrompt,
  parseTenYearClosureFromHtml,
  parseTenYearClosureFromJson,
  parseWouldBuffettBuyFromHtml,
  parseWouldBuffettBuyFromJson,
  renderDeepDiveJsonAsHtml,
  safeFileId,
  sanitizeRawHtmlReport,
  saveComparison,
  saveLastScanResultsReport,
} = await import("../src/reports.ts");
const {
  LAST_SCAN_RESULTS_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  SKIPPED_REPORT_FILE,
  cloneDefaultSettings,
} = await import("../src/config.ts");

describe("AI JSON extraction", () => {
  it("parses fenced JSON, raw JSON, and trailing commas", () => {
    const fenced = 'Here you go:\n```json\n{"a": 1, "b": [2, 3,],}\n```\nEnjoy!';
    assert.deepEqual(extractJsonObjectFromAiText(fenced), { a: 1, b: [2, 3] });
    assert.deepEqual(extractJsonObjectFromAiText('{"x": 42}'), { x: 42 });
  });

  it("extracts both single and batch deep-dive reports", () => {
    const single = {
      snapshot: { symbol: "CPRT", company: "Copart" },
      verdict: { choice: "Watchlist" },
    };
    const batch = { reports: [single, { snapshot: { symbol: "NFLX" }, verdict: { choice: "Buy Now" } }] };
    assert.equal(extractDeepDiveObjectsFromAiText(JSON.stringify(single)).length, 1);
    assert.equal(extractDeepDiveObjectsFromAiText("```json\n" + JSON.stringify(batch) + "\n```").length, 2);
  });
});

describe("renderDeepDiveJsonAsHtml & XSS hardening", () => {
  it("escapes untrusted text and emits zero script tags", () => {
    const html = renderDeepDiveJsonAsHtml({
      snapshot: {
        symbol: "XSS",
        company: '<script>alert("boom")</script>',
        currency: "USD",
        asOfDate: "2026-12-21",
        currentPrice: 100,
      },
      verdict: {
        choice: "Watchlist",
        polarity: "watch",
        synthesis: "<img src=x onerror=alert(1)>",
      },
      valuation: {
        targetPrice: 90,
        fairValueAnchor: 105,
        discountPct: 15,
        currentVsTargetPct: 11.1,
      },
    });
    assert.equal(/<script/i.test(html), false);
    assert.ok(html.includes("&lt;script&gt;alert(&quot;boom&quot;)&lt;/script&gt;"));
    assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  });

  it("sanitizes raw pasted HTML reports", () => {
    const dirty = `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=evil"></head>
      <body onload="alert(1)">
      <h1>Safe Heading</h1>
      <script>fetch('/api/settings')</script>
      <iframe src="https://evil.test"></iframe>
      <a href="javascript:alert(2)" onclick="steal()">Click</a>
      </body></html>`;
    const clean = sanitizeRawHtmlReport(dirty);
    assert.equal(/<script/i.test(clean), false);
    assert.equal(/<iframe/i.test(clean), false);
    assert.equal(/http-equiv/i.test(clean), false);
    assert.equal(/\bonload=/i.test(clean), false);
    assert.equal(/\bonclick=/i.test(clean), false);
    assert.equal(/javascript:/i.test(clean), false);
    assert.ok(clean.includes("<h1>Safe Heading</h1>"));
  });
});

describe("ID hardening & backup round-trip", () => {
  it("blocks path traversal and enforces report/comparison prefixes", () => {
    assert.equal(safeFileId("../../settings.json"), "settings.json");
    assert.equal(safeFileId("...hidden..."), "hidden");
    assert.equal(isValidReportId("deep_dive_CPRT_2026-12-21"), true);
    assert.equal(isValidReportId("latest_stage2"), false);
    assert.equal(isValidComparisonId("compare_CPRT_NFLX_2026-12-21_balanced"), true);
    assert.equal(isValidComparisonId("fundamentals_cache"), false);
  });

  it("exports and imports backups while sanitizing HTML reports", () => {
    try {
      const defaults = cloneDefaultSettings();
      const bundle = exportBackupBundle(defaults, {
        format: "array",
        list: [{ symbol: "MSFT", target: 350, direction: "below" }],
      });
      bundle.reports.push({
        id: "deep_dive_XSS_2026-12-21",
        format: "html",
        html: "<!DOCTYPE html><html><body><h1>XSS</h1><script>evil()</script></body></html>",
      });
      // Non-prefixed report ID must be ignored on import
      bundle.reports.push({
        id: "latest_stage2",
        format: "json",
        data: { evil: true },
      });

      const res = importBackupBundle(bundle as unknown as Record<string, unknown>, defaults);
      assert.equal(res.restoredSettings, true);
      assert.equal(res.restoredAlerts, true);
      assert.equal(res.reportsRestored, 1);
    } finally {
      // tempDir cleaned up after all tests complete below
    }
  });
});

describe("comparison filename uniqueness", () => {
  it("stores same-day comparisons with different focuses under distinct IDs", () => {
    const base = {
      date: "2026-12-21",
      verdict: { decisionType: "Single winner", winnerSymbol: "CPRT", headline: "Pick CPRT" },
      rankings: [
        { rank: 1, symbol: "CPRT" },
        { rank: 2, symbol: "NFLX" },
      ],
    };
    const first = saveComparison({ ...base, focus: "Balanced (upside + safety)" });
    const second = saveComparison({ ...base, focus: "Maximum 5Y upside" });
    const third = saveComparison({ ...base, focus: "Balanced (upside + safety)" });

    assert.notEqual(first.id, second.id);
    assert.notEqual(first.id, third.id);
    assert.equal(listComparisons().length, 3);
  });
});

describe("persistent market scan results & deep-dive prompt builder", () => {
  it("saves and loads persistent market scan results and supports legacy prompt fallback", () => {
    try {
      const samplePrompt = `# Stage 2 Qualitative Filter (Global) - 2026-12-21

## Stage 1 Survivors (2)
- **ADBE** [US | TTM as of 2026-08-31] (Adobe Inc.) | Price: 205.09 USD | MktCap: 79.8B USD | ROIC: 51.4% | OE Yield: 10.68% | NetDebt/OE: 0.28x | 1Y Rev Growth: 10.8% | 1Y Share Chg: -6.9% | SBC/OCF: 19.2%
- **CPRT** [US | TTM as of 2026-07-31] (Copart, Inc.) | Price: 32.31 USD | MktCap: 28.2B USD | ROIC: 18.3% | OE Yield: 4.36% | NetDebt/OE: -1.48x | 1Y Rev Growth: 4.8% | 1Y Share Chg: -4.3% | SBC/OCF: 2.4%
`;

      const parsed = parsePassedCompaniesFromPrompt(samplePrompt);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0].symbol, "ADBE");
      assert.equal(parsed[0].roic, "51.4%");
      assert.equal(parsed[1].symbol, "CPRT");

      // Legacy fallback when latest_scan_results.json does not exist yet
      writeFileSync(LATEST_STAGE2_PROMPT_FILE, samplePrompt, "utf-8");
      writeFileSync(
        SKIPPED_REPORT_FILE,
        JSON.stringify({
          date: "2026-12-21",
          scannedAt: "2026-12-21T10:20:01.404Z",
          region: "all",
          regionLabel: "World ETF",
          totalScanned: 2114,
          passedCount: 2,
          skipped: [{ symbol: "FAB.AD", region: "EMEA", reason: "No data" }],
        }),
        "utf-8"
      );

      const fallbackLoaded = loadLastScanResultsReport();
      assert.ok(fallbackLoaded);
      assert.equal(fallbackLoaded.scannedAt, "2026-12-21T10:20:01.404Z");
      assert.equal(fallbackLoaded.regionLabel, "World ETF");
      assert.equal(fallbackLoaded.totalScanned, 2114);
      assert.equal(fallbackLoaded.skippedCount, 1);
      assert.equal(fallbackLoaded.passedCompanies.length, 2);

      // Direct save & load overrides legacy fallback
      saveLastScanResultsReport({
        date: "2026-12-21",
        scannedAt: "2026-12-21T12:00:00.000Z",
        region: "us",
        regionLabel: "US",
        includeDividends: true,
        totalScanned: 503,
        passedCount: 1,
        skippedCount: 0,
        passedCompanies: [parsed[1]],
        promptText: samplePrompt,
      });

      const savedLoaded = loadLastScanResultsReport();
      assert.ok(savedLoaded);
      assert.equal(savedLoaded.region, "us");
      assert.equal(savedLoaded.includeDividends, true);
      assert.equal(savedLoaded.passedCount, 1);
      assert.equal(savedLoaded.passedCompanies[0].symbol, "CPRT");
      unlinkSync(LAST_SCAN_RESULTS_FILE);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("builds single, batch-of-3, and fresh re-run deep-dive prompts with 10Y gate rule", () => {
    const single = buildDeepDivePrompt(["cprt"], "2026-12-21");
    assert.ok(single.includes("**CPRT**"));
    assert.ok(single.includes('"type": "stonks_deep_dive"'));
    assert.ok(single.includes("10-YEAR MARKET CLOSURE TEST"));
    assert.ok(single.includes("WOULD BUFFETT BUY THIS?"));
    assert.ok(single.includes('"wouldBuffettBuy"'));
    assert.ok(single.includes("GLASS CANNON"));
    assert.ok(single.includes("REAL PROFIT POOL"));
    assert.ok(single.includes("TEMPORARY BRUISE VS. PERMANENT MOAT DECAY"));
    assert.ok(single.includes("off-balance-sheet obligations"));
    assert.ok(single.includes("-30% TOMORROW"));
    assert.ok(single.includes("Sized Contrarian Bet Only"));
    assert.equal(single.includes('"stonks_deep_dive_batch"'), false);

    const batch = buildDeepDivePrompt(["adbe", "cprt", "nflx", "ADBE"], "2026-12-21");
    assert.ok(batch.includes("ALL 3 companies"));
    assert.ok(batch.includes('"type": "stonks_deep_dive_batch"'));
    assert.ok(batch.includes("ADBE, CPRT, NFLX"));

    const refresh = buildDeepDivePrompt(["cprt"], "2026-12-21", {
      refresh: true,
      previousAsOfDate: "2026-10-01",
    });
    assert.ok(refresh.includes("FRESH DATA REFRESH"));
    assert.ok(refresh.includes("2026-10-01"));
  });

  it("extracts 10-Year Market Closure Test result from JSON and rendered HTML", () => {
    assert.equal(
      parseTenYearClosureFromJson({ verdict: { gates: { tenYearClosure: { answer: "Yes", note: "Durable" } } } }),
      true
    );
    assert.equal(
      parseTenYearClosureFromJson({ verdict: { gates: { tenYearClosure: { answer: "No", note: "Cyclical" } } } }),
      false
    );
    assert.equal(parseTenYearClosureFromJson({ verdict: {} }), null);

    const htmlYes = renderDeepDiveJsonAsHtml({
      snapshot: { symbol: "CPRT", company: "Copart", asOfDate: "2026-12-21" },
      verdict: {
        choice: "Buy Now",
        polarity: "buy",
        gates: {
          wouldBuffettBuy: { answer: "Yes", note: "Toll-booth salvage duopoly at fair price" },
          tenYearClosure: { answer: "Yes", note: "Wide moat" },
        },
      },
    });
    const htmlNo = renderDeepDiveJsonAsHtml({
      snapshot: { symbol: "SNDK", company: "SanDisk", asOfDate: "2026-12-21" },
      verdict: {
        choice: "Watchlist",
        polarity: "watch",
        gates: {
          wouldBuffettBuy: { answer: "At right price", note: "Good business if cheaper" },
          tenYearClosure: { answer: "No", note: "Boom bust" },
        },
      },
    });
    assert.equal(parseTenYearClosureFromHtml(htmlYes), true);
    assert.equal(parseTenYearClosureFromHtml(htmlNo), false);
    assert.equal(parseWouldBuffettBuyFromHtml(htmlYes), "Yes");
    assert.equal(parseWouldBuffettBuyFromHtml(htmlNo), "At right price");
    assert.equal(
      parseWouldBuffettBuyFromJson({ verdict: { gates: { wouldBuffettBuy: { answer: "No", note: "Too hard" } } } }),
      "No"
    );
  });

  it("keeps comparison prompts strictly under context budget even for many verbose reports", () => {
    const bigBlob = "Detailed financial commentary and peer context. ".repeat(350);
    const dossiers = Array.from({ length: 12 }, (_, idx) => {
      const sym = `STK${idx + 1}`;
      return {
        summary: {
          id: `deep_dive_${sym}_2026-12-21`,
          symbol: sym,
          company: `Company ${idx + 1}`,
          asOfDate: "2026-12-21",
          verdict: "Watchlist",
          polarity: "watch" as const,
          targetPrice: 100 + idx,
          currency: "USD",
          format: "json" as const,
          savedAt: "2026-12-21T10:00:00.000Z",
          tenYearClosurePassed: true,
        },
        content: JSON.stringify({
          snapshot: { symbol: sym, company: `Company ${idx + 1}`, currency: "USD", currentPrice: 110 + idx, marketCap: "$20B" },
          verdict: { choice: "Watchlist", synthesis: bigBlob, gates: { tenYearClosure: { answer: "Yes", note: "Strong" } } },
          valuation: { targetPrice: 100 + idx, conclusion: bigBlob },
          financials: { conclusion: bigBlob },
          moatAndRisks: { moatSources: ["Brand", "Scale"], conclusion: bigBlob },
        }),
      };
    });

    const prompt = buildComparisonPrompt(dossiers, "balanced");
    assert.ok(prompt.length <= MAX_COMPARE_PROMPT_CHARS, `Expected <= ${MAX_COMPARE_PROMPT_CHARS}, got ${prompt.length}`);
    assert.ok(prompt.includes("OUTPUT LENGTH BUDGET (CRITICAL — 12 STOCKS)"));
    assert.ok(prompt.includes("STK1"));
    assert.ok(prompt.includes("STK12"));
    assert.ok(prompt.includes('"cashCheck"'));
    assert.ok(prompt.includes('"worthTheReturn"'));
    assert.ok(prompt.includes("Keep cash & wait"));
    assert.ok(prompt.includes("Should I keep my cash"));

    const allInPrompt = buildComparisonPrompt(dossiers.slice(0, 3), "allin");
    assert.ok(allInPrompt.includes("All-in single stock"));
    assert.ok(allInPrompt.includes('"certaintyPct"'));
    assert.ok(allInPrompt.includes('"certaintyRationale"'));
    assert.ok(allInPrompt.includes("100% all-in into ONE stock"));
    assert.ok(allInPrompt.includes("Would Buffett buy this?"));
    assert.ok(allInPrompt.includes('"cashCheck"'));
    assert.ok(allInPrompt.includes("No — too slow"));
  });

  it("builds a watchlist alerts file prompt using each stock's suggested under-X target price", () => {
    const prompt = buildWatchlistAlertsPrompt(
      [
        {
          summary: {
            id: "deep_dive_CPRT_2026-12-21",
            symbol: "CPRT",
            company: "Copart, Inc.",
            asOfDate: "2026-12-21",
            verdict: "Watchlist",
            polarity: "watch",
            targetPrice: 35,
            currency: "USD",
            format: "json",
            savedAt: "2026-12-21T10:00:00.000Z",
          },
          valuationExcerpt: '{"valuation":{"targetPrice":35}}',
        },
        {
          summary: {
            id: "deep_dive_ADBE_2026-12-21",
            symbol: "ADBE",
            company: "Adobe Inc.",
            asOfDate: "2026-12-21",
            verdict: "DCA",
            polarity: "buy",
            targetPrice: 195.5,
            currency: "USD",
            format: "json",
            savedAt: "2026-12-21T10:00:00.000Z",
          },
          valuationExcerpt: '{"valuation":{"targetPrice":195.5}}',
        },
      ],
      "2026-12-21"
    );

    assert.ok(prompt.includes("ALL 2 selected companies"));
    assert.ok(prompt.includes("CPRT, ADBE"));
    assert.ok(prompt.includes("under 35 USD"));
    assert.ok(prompt.includes("under 195.5 USD"));
    assert.ok(prompt.includes('"type": "stonks_watchlist"'));
    assert.ok(prompt.includes('"direction": "below"'));
    assert.ok(prompt.includes("stonks-watchlist-2026-12-21.json"));
  });
});
