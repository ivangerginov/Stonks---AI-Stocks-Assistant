import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildStage2Prompt,
  clearFundamentalsCache,
  evaluateFinancialMetrics,
  extractFromAnnual,
  extractSecFinancialsFromCompanyFacts,
  extractTtmFromQuarterly,
  filterAcwiByRegion,
  getCachedFinancials,
  isExcludedSector,
  isQuarterlySpanValid,
  loadFundamentalsCache,
  mapAcwiToYahooSymbol,
  mergeUniverse,
  normalizeCurrencyAndPrice,
  saveFundamentalsCache,
  setCachedFinancials,
  type ExtractedFinancials,
  type ScannerThresholds,
} from "../src/screener_core.ts";

const DEFAULT_THRESHOLDS: ScannerThresholds = {
  minRoicPct: 12,
  minOeYieldPct: 4,
  maxNetDebtToOe: 3,
  min1yRevGrowthPct: 0,
  max1yShareChgPct: 2,
  maxSbcToOcfPct: 20,
};

describe("normalizeCurrencyAndPrice", () => {
  it("normalizes subunit currencies to major units", () => {
    assert.deepEqual(normalizeCurrencyAndPrice("USD", 123.45), {
      currency: "USD",
      price: 123.45,
      factor: 1,
    });
    assert.deepEqual(normalizeCurrencyAndPrice("GBp", 2450), {
      currency: "GBP",
      price: 24.5,
      factor: 100,
    });
    assert.deepEqual(normalizeCurrencyAndPrice("GBX", 1000), {
      currency: "GBP",
      price: 10,
      factor: 100,
    });
    assert.deepEqual(normalizeCurrencyAndPrice("ILA", 5500), {
      currency: "ILS",
      price: 55,
      factor: 100,
    });
    assert.deepEqual(normalizeCurrencyAndPrice("ZAc", 12300), {
      currency: "ZAR",
      price: 123,
      factor: 100,
    });
  });

  it("handles null price cleanly", () => {
    assert.deepEqual(normalizeCurrencyAndPrice("GBp", null), {
      currency: "GBP",
      price: null,
      factor: 100,
    });
  });
});

describe("evaluateFinancialMetrics", () => {
  const baseFin: ExtractedFinancials = {
    periodLabel: "TTM",
    asOf: "2026-09-30",
    revGrowthPct: 12,
    opInc: 100,
    ocf: 120,
    capex: 20,
    sbc: 10,
    shares: 100,
    prevShares: 102,
    equity: 300,
    debt: 50,
    cash: 100,
    effectiveTaxRate: 0.2,
  };

  it("passes a healthy compounder and uses effectiveTaxRate", () => {
    const res = evaluateFinancialMetrics(baseFin, 1500, DEFAULT_THRESHOLDS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    // NOPAT = 100 * 0.8 = 80; IC = 300 + 50 - 100 = 250 -> ROIC = 32%
    assert.equal(res.metrics.roicPct, 32);
    assert.equal(res.metrics.roicAssetLight, false);
    // OE = 120 - 20 - 10 = 90; Yield = 90/1500 = 6%
    assert.equal(res.metrics.oeYieldPct, 6);
    assert.ok(res.metrics.netDebtToOe < 0);
  });

  it("rejects negative owner earnings", () => {
    const res = evaluateFinancialMetrics(
      { ...baseFin, ocf: 50, capex: 40, sbc: 20 },
      1500,
      DEFAULT_THRESHOLDS
    );
    assert.deepEqual(res, { ok: false, reason: "negOwnerEarnings" });
  });

  it("passes net-cash asset-light compounder with investedCapital <= 0", () => {
    const assetLight: ExtractedFinancials = {
      ...baseFin,
      equity: 150,
      debt: 10,
      cash: 250, // IC = 150 + 10 - 250 = -90
    };
    const res = evaluateFinancialMetrics(assetLight, 1500, DEFAULT_THRESHOLDS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.metrics.roicAssetLight, true);
    assert.ok(res.metrics.roicPct >= DEFAULT_THRESHOLDS.minRoicPct);
  });

  it("rejects heavily leveraged negative-equity business when investedCapital <= 0", () => {
    const leveragedNegEq: ExtractedFinancials = {
      ...baseFin,
      equity: -500,
      debt: 400,
      cash: 10, // IC = -110, netDebt = 390, netDebt/OE = 4.33 > 3
    };
    const res = evaluateFinancialMetrics(leveragedNegEq, 1500, DEFAULT_THRESHOLDS);
    assert.deepEqual(res, { ok: false, reason: "failedThresholds" });
  });

  it("clamps effectiveTaxRate between 10% and 35%", () => {
    const lowTax = evaluateFinancialMetrics(
      { ...baseFin, effectiveTaxRate: 0.01 },
      1500,
      DEFAULT_THRESHOLDS
    );
    assert.equal(lowTax.ok, true);
    if (lowTax.ok) assert.equal(lowTax.metrics.roicPct, (90 / 250) * 100);

    const highTax = evaluateFinancialMetrics(
      { ...baseFin, effectiveTaxRate: 0.65 },
      1500,
      DEFAULT_THRESHOLDS
    );
    assert.equal(highTax.ok, true);
    if (highTax.ok) assert.equal(highTax.metrics.roicPct, (65 / 250) * 100);
  });

  it("rejects companies failing thresholds", () => {
    const res = evaluateFinancialMetrics(
      { ...baseFin, sbc: 40 }, // SBC/OCF = 33.3% > 20%
      1500,
      DEFAULT_THRESHOLDS
    );
    assert.deepEqual(res, { ok: false, reason: "failedThresholds" });
  });

  it("catches MELI-style fast-growing reinvestors via the Reinvestor lane while rejecting slow/unprofitable traps", () => {
    // MELI-like profile: ROIC 10.4% (<12%), Rev +45.1%, OE Yield 16.3%, ND/OE 0.98x, 0% dilution, 0% SBC
    const meliLike: ExtractedFinancials = {
      periodLabel: "TTM",
      asOf: "2026-09-30",
      revGrowthPct: 45.1,
      opInc: 2_859_000_000,
      ocf: 13_896_000_000,
      capex: 1_642_000_000,
      sbc: 0,
      shares: 50_696_802,
      prevShares: 50_697_182,
      equity: 8_200_000_000,
      debt: 16_154_000_000,
      cash: 4_162_000_000,
      effectiveTaxRate: 0.2646,
    };
    const meliRes = evaluateFinancialMetrics(meliLike, 75_175_747_584, DEFAULT_THRESHOLDS);
    assert.equal(meliRes.ok, true);
    if (meliRes.ok) {
      assert.equal(meliRes.metrics.reinvestor, true);
      assert.ok(meliRes.metrics.roicPct > 10 && meliRes.metrics.roicPct < 11);
      assert.match(meliRes.metrics.reinvestorNote ?? "", /growth reinvestment/i);
    }

    // Heavy growth-CapEx compounder: CapEx = 80% of OCF compresses OE Yield below 4%,
    // but Rev +22%, ROIC 11%, and Pre-CapEx OCF ex-SBC Yield = 7.3%
    const heavyCapex: ExtractedFinancials = {
      ...baseFin,
      revGrowthPct: 22,
      opInc: 35,
      ocf: 120,
      capex: 96, // 80% of OCF -> OE = 14 -> OE Yield = 0.93% (<4%), Pre-CapEx Yield = 110/1500 = 7.3%
      sbc: 10,
      equity: 250,
      debt: 50,
      cash: 50, // IC = 250 -> NOPAT = 28 -> ROIC = 11.2%
    };
    const heavyRes = evaluateFinancialMetrics(heavyCapex, 1500, DEFAULT_THRESHOLDS);
    assert.equal(heavyRes.ok, true);
    if (heavyRes.ok) {
      assert.equal(heavyRes.metrics.reinvestor, true);
      assert.match(heavyRes.metrics.reinvestorNote ?? "", /Heavy CapEx/i);
    }

    // Slow grower with 10% ROIC must STILL fail (Rev Growth 6% < 15%)
    const slowLowRoic = evaluateFinancialMetrics(
      { ...meliLike, revGrowthPct: 6 },
      75_175_747_584,
      DEFAULT_THRESHOLDS
    );
    assert.deepEqual(slowLowRoic, { ok: false, reason: "failedThresholds" });

    // Low-ROIC capital burner (ROIC 5% < 8%) must STILL fail even with 30% rev growth
    const lowRoicBurner = evaluateFinancialMetrics(
      { ...heavyCapex, opInc: 15, revGrowthPct: 30 }, // ROIC = 4.8%
      1500,
      DEFAULT_THRESHOLDS
    );
    assert.deepEqual(lowRoicBurner, { ok: false, reason: "failedThresholds" });
  });
});

describe("mapAcwiToYahooSymbol", () => {
  it("maps global exchanges and zero-pads Asian codes", () => {
    assert.equal(mapAcwiToYahooSymbol("BRK.B", "NYSE"), "BRK-B");
    assert.equal(mapAcwiToYahooSymbol("AAPL", "NASDAQ"), "AAPL");
    assert.equal(mapAcwiToYahooSymbol("700", "Hong Kong Exchanges And Clearing Ltd"), "0700.HK");
    assert.equal(mapAcwiToYahooSymbol("5930", "Korea Exchange (Stock Market)"), "005930.KS");
    assert.equal(mapAcwiToYahooSymbol("91040", "Korea Exchange (KOSDAQ)"), "091040.KQ");
    assert.equal(mapAcwiToYahooSymbol("REL", "London Stock Exchange"), "REL.L");
    assert.equal(mapAcwiToYahooSymbol("ASML", "Euronext Amsterdam"), "ASML.AS");
    assert.equal(mapAcwiToYahooSymbol("SAP", "Xetra"), "SAP.DE");
    assert.equal(mapAcwiToYahooSymbol("WEGE3", "XBSP"), "WEGE3.SA");
    assert.equal(mapAcwiToYahooSymbol("DELTA.R", "Stock Exchange Of Thailand"), "DELTA.BK");
    assert.equal(mapAcwiToYahooSymbol("THYAO.E", "Istanbul Stock Exchange"), "THYAO.IS");
    assert.equal(mapAcwiToYahooSymbol("ATCO A", "Nasdaq Omx Nordic"), "ATCO-A.ST");
    assert.equal(mapAcwiToYahooSymbol("-", "NYSE"), null);
  });
});

describe("quarterly and annual extraction", () => {
  it("extracts TTM financials and validates quarterly span", () => {
    const quarters = [
      "2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31",
      "2025-09-30", "2025-06-30", "2025-03-31", "2024-12-31",
    ].map((date, idx) => ({
      date,
      totalRevenue: idx < 4 ? 110 : 100,
      operatingIncome: 25,
      operatingCashFlow: 30,
      capitalExpenditure: -5,
      stockBasedCompensation: 2,
      taxProvision: 5,
      pretaxIncome: 25,
      dilutedAverageShares: idx === 0 ? 98 : 100,
      stockholdersEquity: 200,
      totalDebt: 40,
      cashAndCashEquivalents: 80,
    }));

    assert.equal(isQuarterlySpanValid(quarters.slice(0, 4)), true);
    assert.equal(
      isQuarterlySpanValid([
        { date: "2026-09-30" },
        { date: "2026-03-31" },
        { date: "2025-09-30" },
        { date: "2025-03-31" },
      ]),
      false
    );

    const fin = extractTtmFromQuarterly(quarters, null);
    assert.ok(fin);
    assert.equal(fin.periodLabel, "TTM");
    assert.equal(fin.opInc, 100);
    assert.equal(fin.ocf, 120);
    assert.equal(fin.capex, 20);
    assert.equal(fin.sbc, 8);
    assert.ok(Math.abs(fin.revGrowthPct - 10) < 0.001);
    assert.ok(Math.abs((fin.effectiveTaxRate ?? 0) - 0.2) < 0.001);
  });

  it("extracts annual financials", () => {
    const annual = [
      {
        date: "2025-12-31",
        totalRevenue: 550,
        operatingIncome: 110,
        operatingCashFlow: 130,
        capitalExpenditure: -20,
        stockBasedCompensation: 10,
        dilutedAverageShares: 99,
        stockholdersEquity: 400,
        totalDebt: 50,
        cashAndCashEquivalents: 120,
      },
      {
        date: "2024-12-31",
        totalRevenue: 500,
        operatingIncome: 100,
        operatingCashFlow: 110,
        dilutedAverageShares: 100,
      },
    ];
    const fin = extractFromAnnual(annual, null);
    assert.ok(fin);
    assert.equal(fin.periodLabel, "FY");
    assert.ok(Math.abs(fin.revGrowthPct - 10) < 0.001);
  });
});

describe("extractSecFinancialsFromCompanyFacts", () => {
  it("aligns facts to the latest OCF fiscal year-end and combines LT + ST debt", () => {
    const facts = {
      facts: {
        "us-gaap": {
          NetCashProvidedByUsedInOperatingActivities: {
            units: {
              USD: [
                { val: 200, start: "2025-01-01", end: "2025-12-31", form: "10-K", filed: "2026-02-15" },
                { val: 160, start: "2024-01-01", end: "2024-12-31", form: "10-K", filed: "2025-02-15" },
              ],
            },
          },
          Revenues: {
            units: {
              USD: [
                { val: 1100, start: "2025-01-01", end: "2025-12-31", form: "10-K", filed: "2026-02-15" },
                { val: 1000, start: "2024-01-01", end: "2024-12-31", form: "10-K", filed: "2025-02-15" },
              ],
            },
          },
          OperatingIncomeLoss: {
            units: {
              USD: [
                { val: 150, start: "2025-01-01", end: "2025-12-31", form: "10-K", filed: "2026-02-15" },
              ],
            },
          },
          StockholdersEquity: {
            units: {
              USD: [{ val: 500, end: "2025-12-31", form: "10-K", filed: "2026-02-15" }],
            },
          },
          // Stale SBC from 2022 should NOT be mixed with 2025 OCF!
          ShareBasedCompensation: {
            units: {
              USD: [{ val: 999, start: "2022-01-01", end: "2022-12-31", form: "10-K", filed: "2023-02-15" }],
            },
          },
          LongTermDebtNoncurrent: {
            units: {
              USD: [{ val: 100, end: "2025-12-31", form: "10-K", filed: "2026-02-15" }],
            },
          },
          LongTermDebtCurrent: {
            units: {
              USD: [{ val: 25, end: "2025-12-31", form: "10-K", filed: "2026-02-15" }],
            },
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: {
              USD: [{ val: 80, end: "2025-12-31", form: "10-K", filed: "2026-02-15" }],
            },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                { val: 98, start: "2025-01-01", end: "2025-12-31", form: "10-K", filed: "2026-02-15" },
                { val: 100, start: "2024-01-01", end: "2024-12-31", form: "10-K", filed: "2025-02-15" },
              ],
            },
          },
        },
      },
    };

    const fin = extractSecFinancialsFromCompanyFacts(facts, null);
    assert.ok(fin);
    assert.equal(fin.asOf, "2025-12-31");
    assert.equal(fin.debt, 125); // 100 LT + 25 ST
    assert.equal(fin.sbc, 0); // stale 2022 SBC rejected
    assert.ok(Math.abs(fin.revGrowthPct - 10) < 0.001);
  });
});

describe("sector exclusion", () => {
  it("excludes Financial Services and Real Estate case-insensitively", () => {
    assert.equal(isExcludedSector("Financial Services"), true);
    assert.equal(isExcludedSector("real estate"), true);
    assert.equal(isExcludedSector("Technology"), false);
    assert.equal(isExcludedSector(undefined), false);
    assert.equal(isExcludedSector(""), false);
  });
});

describe("region filtering, stage 2 prompt, and fundamentals cache", () => {
  it("filters ACWI items by single or multi-region selections and merges without duplicates", () => {
    const acwi = [
      { symbol: "AAPL", region: "US" as const },
      { symbol: "ASML.AS", region: "EU" as const },
      { symbol: "7203.T", region: "JP" as const },
      { symbol: "2330.TW", region: "ASIA" as const },
      { symbol: "WEGE3.SA", region: "SA" as const },
      { symbol: "RY.TO", region: "CA" as const },
      { symbol: "CBA.AX", region: "AU" as const },
      { symbol: "NPN.JO", region: "EMEA" as const },
    ];
    assert.deepEqual(filterAcwiByRegion(acwi, "eu").map((x) => x.symbol), ["ASML.AS"]);
    assert.deepEqual(filterAcwiByRegion(acwi, "asia").map((x) => x.symbol), ["7203.T", "2330.TW"]);
    assert.deepEqual(filterAcwiByRegion(acwi, "sa").map((x) => x.symbol), ["WEGE3.SA"]);
    assert.deepEqual(filterAcwiByRegion(acwi, "other").map((x) => x.symbol), ["RY.TO", "CBA.AX", "NPN.JO"]);
    // World ETF minus EU & Asia
    assert.deepEqual(
      filterAcwiByRegion(acwi, "us,sa,other").map((x) => x.symbol),
      ["AAPL", "WEGE3.SA", "RY.TO", "CBA.AX", "NPN.JO"]
    );
    const merged = mergeUniverse(
      [{ symbol: "ASML.AS", region: "EU", name: "ASML Holding" }],
      [{ symbol: "asml.as", region: "EU" }, { symbol: "SAP.DE", region: "EU" }]
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0].name, "ASML Holding");
  });

  it("annotates asset-light and Reinvestor stocks in Stage 2 prompt", () => {
    const prompt = buildStage2Prompt(
      [
        {
          symbol: "ALIGHT",
          region: "US",
          name: "Asset Light Co",
          currency: "USD",
          price: 50,
          marketCapB: 10,
          periodLabel: "TTM",
          asOf: "2026-09-30",
          roicPct: 12,
          roicAssetLight: true,
          oeYieldPct: 6.5,
          netDebtToOe: -1.5,
          revGrowthPct: 14,
          shareChgPct: -2,
          sbcToOcfPct: 5,
        },
        {
          symbol: "MELI",
          region: "SA",
          name: "MercadoLibre",
          currency: "USD",
          price: 1482.85,
          marketCapB: 75.2,
          periodLabel: "TTM",
          asOf: "2026-09-30",
          roicPct: 10.4,
          oeYieldPct: 16.3,
          netDebtToOe: 0.98,
          revGrowthPct: 45.1,
          shareChgPct: 0,
          sbcToOcfPct: 0,
          capexToOcfPct: 12,
          reinvestor: true,
          reinvestorNote: "ROIC 10.4% (growth reinvestment) while Rev +45.1%",
          isNew: true,
        },
      ],
      "2026-12-21",
      false
    );
    assert.match(prompt, /Asset-Light/);
    assert.match(prompt, /\[SA \| TTM as of 2026-09-30 \| Reinvestor \| NEW\]/);
    assert.match(prompt, /1 standard, 1 Reinvestor/);
    assert.match(prompt, /DATA REUSE VS\. TARGETED LOOKUP/i);
    assert.match(prompt, /value-creating growth CapEx/i);
    assert.match(prompt, /Would Buffett buy this\?/i);
    assert.match(prompt, /85% Minimum 5-Year Bull Case/i);
    assert.match(prompt, /NO MULTIPLE-EXPANSION CHEATING/i);
    assert.match(prompt, /"bullCase5yPct"/);
    assert.match(prompt, /Competitor Market-Share Acceleration/i);
    assert.match(prompt, /"competitorShareAccel"/);
    assert.match(prompt, /Glass Cannon/i);
    assert.match(prompt, /Real Profit Pool/i);
    assert.match(prompt, /temporary solvable bruise/i);
    assert.match(prompt, /stonks_stage2/);
  });

  it("saves, loads, expires, and clears fundamentals cache", () => {
    const dir = mkdtempSync(join(tmpdir(), "stonks-cache-"));
    try {
      const file = join(dir, "cache.json");
      const cache = loadFundamentalsCache(file);
      const sample: ExtractedFinancials = {
        periodLabel: "TTM",
        asOf: "2026-09-30",
        revGrowthPct: 10,
        opInc: 100,
        ocf: 120,
        capex: 20,
        sbc: 5,
        shares: 100,
        prevShares: 100,
        equity: 300,
        debt: 10,
        cash: 50,
      };
      setCachedFinancials(cache, "CPRT", "USD", "yahoo_ttm", sample);
      saveFundamentalsCache(file, cache);

      const loaded = loadFundamentalsCache(file);
      assert.ok(getCachedFinancials(loaded, "cprt", "USD", 7));
      assert.equal(getCachedFinancials(loaded, "CPRT", "EUR", 7), null);
      assert.equal(getCachedFinancials(loaded, "CPRT", "USD", 0), null);

      loaded.entries.CPRT.fetchedAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
      assert.equal(getCachedFinancials(loaded, "CPRT", "USD", 7), null);

      clearFundamentalsCache(file);
      assert.deepEqual(loadFundamentalsCache(file), { version: 1, entries: {} });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
