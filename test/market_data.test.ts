import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeTechnicalsFromDailyCloses,
  downsampleSeries,
  formatLocalMarketDataPack,
} from "../src/market_data.ts";

describe("downsampleSeries", () => {
  it("preserves endpoints and respects maxPoints", () => {
    const input = Array.from({ length: 65 }, (_, i) => 100 + i * 0.5);
    const out = downsampleSeries(input, 24);
    assert.equal(out.length, 24);
    assert.equal(out[0], 100);
    assert.equal(out[out.length - 1], 132);
  });

  it("handles short and dirty arrays cleanly", () => {
    assert.deepEqual(downsampleSeries([], 24), []);
    assert.deepEqual(downsampleSeries([10.12345, NaN, 12.6789], 24), [10.123, 12.679]);
  });
});

describe("computeTechnicalsFromDailyCloses & formatLocalMarketDataPack", () => {
  it("computes SMAs, Wilder RSI(14), multi-horizon returns, momentum, and 5Y high", () => {
    // 260 days of steady uptrend from 100 to 164.75
    const startMs = new Date("2025-11-01T00:00:00Z").getTime();
    const pts = Array.from({ length: 260 }, (_, idx) => {
      const d = new Date(startMs + idx * 86_400_000).toISOString().slice(0, 10);
      const close = 100 + idx * 0.25;
      return { date: d, close, high: close + 0.5 };
    });
    const tech = computeTechnicalsFromDailyCloses(pts);
    assert.ok(tech);
    assert.equal(tech.smaStatus, "Bullish");
    assert.ok(tech.sma50 !== null && tech.sma200 !== null && tech.sma50 > tech.sma200);
    assert.equal(tech.rsi14, 100);
    assert.ok(tech.ret1mPct !== null && tech.ret1mPct > 0);
    assert.ok(tech.ret1yPct !== null && tech.ret1yPct > 50);
    assert.equal(tech.high5y, 165.25);

    const formatted = formatLocalMarketDataPack({
      asOfDate: "2026-12-24",
      fearAndGreed: { score: 38, rating: "fear", source: "live" },
      tenYearTreasuryYieldPct: 4.32,
      tickers: {
        CPRT: {
          symbol: "CPRT",
          company: "Copart, Inc.",
          exchange: "NASDAQ",
          currency: "USD",
          currentPrice: 48.5,
          low52w: 40,
          high52w: 62,
          marketCap: 46_800_000_000,
          beta5y: 1.05,
          ttmPe: 30.2,
          technicals: tech,
        },
      },
    });
    assert.ok(formatted.includes("CNN Fear & Greed (2026-12-24): 38 / 100 (fear)"));
    assert.ok(formatted.includes("US 10Y Treasury Yield (^TNX): 4.32%"));
    assert.ok(formatted.includes("--- CPRT (Copart, Inc.) ---"));
    assert.ok(formatted.includes("50-DMA:"));
    assert.ok(formatted.includes("RSI(14): 100"));
  });
});
