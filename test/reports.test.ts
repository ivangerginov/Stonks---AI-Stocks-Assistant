import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "stonks-reports-"));
process.env.STONKS_DATA_DIR = tempDir;

const {
  exportBackupBundle,
  extractDeepDiveObjectsFromAiText,
  extractJsonObjectFromAiText,
  importBackupBundle,
  isValidComparisonId,
  isValidReportId,
  listComparisons,
  renderDeepDiveJsonAsHtml,
  safeFileId,
  sanitizeRawHtmlReport,
  saveComparison,
} = await import("../src/reports.ts");
const { cloneDefaultSettings } = await import("../src/config.ts");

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
      rmSync(tempDir, { recursive: true, force: true });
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
