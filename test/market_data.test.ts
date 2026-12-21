import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { downsampleSeries } from "../src/market_data.ts";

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
