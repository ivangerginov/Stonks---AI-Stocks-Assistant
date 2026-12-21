import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "stonks-cfg-"));
process.env.STONKS_DATA_DIR = tempDir;

const {
  ALERTS_FILE,
  DEFAULT_SETTINGS,
  loadSettings,
  mergeSettingsPatch,
  parseRegionSelection,
  regionDisplay,
  regionShortLabel,
  resetSettingsSection,
  saveSettings,
} = await import("../src/config.ts");
const {
  applyWatchlistMerge,
  diffWatchlistImport,
  exportWatchlistBundle,
  getAlertKey,
  getQuoteCacheKey,
  loadAlerts,
  normalizeAlertResponse,
  parseSharedWatchlistInput,
  saveAlerts,
} = await import("../src/alerts_store.ts");
const { writeFileAtomic } = await import("../src/platform.ts");

after(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("config & settings", () => {
  it("loads defaults, merges patches, accepts jp region, and resets sections", () => {
    const d = loadSettings();
    assert.deepEqual(d, DEFAULT_SETTINGS);

    const updated = mergeSettingsPatch(d, {
      scanner: { minRoicPct: 18, cacheTtlDays: 14 },
      alerts: { sp5001dDropPct: 3.5 },
      autoScan: { region: "jp", intervalDays: 7 },
      notifications: { discordWebhookUrl: "https://discord.com/api/webhooks/1/abc" },
    });
    assert.equal(updated.scanner.minRoicPct, 18);
    assert.equal(updated.scanner.cacheTtlDays, 14);
    assert.equal(updated.alerts.sp5001dDropPct, -3.5);
    assert.equal(updated.autoScan.region, "jp");
    saveSettings(updated);

    const reloaded = loadSettings();
    assert.equal(reloaded.scanner.minRoicPct, 18);
    assert.equal(reloaded.autoScan.region, "jp");

    // Resetting notifications preserves discordWebhookUrl
    const resetNotif = resetSettingsSection(reloaded, "notifications");
    assert.equal(
      resetNotif.notifications.discordWebhookUrl,
      "https://discord.com/api/webhooks/1/abc"
    );
    const resetAll = resetSettingsSection(reloaded, "all");
    assert.equal(resetAll.scanner.minRoicPct, DEFAULT_SETTINGS.scanner.minRoicPct);
    assert.equal(
      resetAll.notifications.discordWebhookUrl,
      "https://discord.com/api/webhooks/1/abc"
    );
  });

  it("parses multi-region selections and canonicalizes full World ETF", () => {
    const subset = parseRegionSelection(["us", "sa", "other"]);
    assert.equal(subset.ok, true);
    if (subset.ok) {
      assert.equal(subset.canonical, "us,sa,other");
      assert.deepEqual(subset.regions, ["us", "sa", "other"]);
    }
    assert.equal(regionShortLabel("us,sa,other"), "US + South America + Other World");
    assert.equal(regionDisplay("us,sa,other"), "US + South America + Other World");

    // Selecting all 5 slices canonicalizes to full World ETF ("all")
    const full = parseRegionSelection(["us", "eu", "asia", "sa", "other"]);
    assert.equal(full.ok, true);
    if (full.ok) {
      assert.equal(full.canonical, "all");
    }

    // Empty or invalid region lists fail cleanly
    const empty = parseRegionSelection([]);
    assert.equal(empty.ok, false);
    const bad = parseRegionSelection(["us", "mars"]);
    assert.equal(bad.ok, false);
  });
});

describe("alerts store & atomic writes", () => {
  it("preserves object schema sibling keys and attaches lastQuote", () => {
    const payload = {
      note: "keep-me",
      priceAlerts: [{ symbol: "CPRT", target: 45, direction: "below", convertToEur: true }],
    };
    writeFileAtomic(ALERTS_FILE, JSON.stringify(payload, null, 2));

    const store = loadAlerts({ throwOnCorrupt: true });
    assert.equal(store.format, "object");
    if (store.format === "object") {
      store.list.push({ symbol: "MSFT", target: 350, direction: "below" });
      saveAlerts(store);
    }

    const raw = JSON.parse(readFileSync(ALERTS_FILE, "utf-8"));
    assert.equal(raw.note, "keep-me");
    assert.equal(raw.priceAlerts.length, 2);

    const normalized = normalizeAlertResponse(raw.priceAlerts, {
      CPRT: { price: 42.5, currency: "EUR", checkedAt: "2026-12-21T00:00:00Z", convertedToEur: true },
    });
    assert.equal(normalized[0].alertKey, "CPRT|below|45|EUR");
    assert.equal(normalized[0].lastQuote?.price, 42.5);
    assert.equal(normalized[1].alertKey, "MSFT|below|350|NATIVE");
    assert.equal(normalized[1].lastQuote, undefined);

    // Multiple alerts for the same stock get distinct alertKeys and separate native/EUR quotes
    const multiNormalized = normalizeAlertResponse(
      [
        { symbol: "NFLX", label: "Netflix", target: 56, direction: "below" },
        { symbol: "NFLX", label: "Netflix", target: 64, direction: "above" },
        { symbol: "NFLX", label: "Netflix EUR", target: 50, direction: "below", convertToEur: true },
      ],
      {
        [getQuoteCacheKey("NFLX", false)]: {
          price: 60,
          currency: "USD",
          checkedAt: "2026-12-21T00:00:00Z",
          convertedToEur: false,
        },
        [getQuoteCacheKey("NFLX", true)]: {
          price: 55,
          currency: "EUR",
          checkedAt: "2026-12-21T00:00:00Z",
          convertedToEur: true,
        },
      }
    );
    assert.equal(multiNormalized[0].alertKey, "NFLX|below|56|NATIVE");
    assert.equal(multiNormalized[1].alertKey, "NFLX|above|64|NATIVE");
    assert.equal(multiNormalized[2].alertKey, "NFLX|below|50|EUR");
    assert.equal(multiNormalized[0].lastQuote?.price, 60);
    assert.equal(multiNormalized[1].lastQuote?.price, 60);
    assert.equal(multiNormalized[2].lastQuote?.price, 55);
    assert.equal(multiNormalized[2].lastQuote?.currency, "EUR");
  });

  it("handles corrupt alerts.json gracefully by default and throws when requested", () => {
    writeFileSync(ALERTS_FILE, "{not valid json", "utf-8");
    const safe = loadAlerts();
    assert.deepEqual(safe.list, []);
    assert.throws(() => loadAlerts({ throwOnCorrupt: true }));
  });
});

describe("watchlist share, parse, diff & merge", () => {
  it("exports only safe shareable alert fields", () => {
    const bundle = exportWatchlistBundle([
      {
        symbol: " cprt ",
        label: "Copart",
        target: 45,
        direction: "below",
        convertToEur: true,
        secretNote: "never-export-this",
        lastQuote: { price: 44 },
      },
      {
        symbol: "MSFT",
        target: 350,
        direction: "above",
        convertToEur: false,
      },
    ]);
    assert.equal(bundle.type, "stonks_watchlist");
    assert.equal(bundle.version, 1);
    assert.equal(bundle.alerts.length, 2);
    assert.deepEqual(bundle.alerts[0], {
      symbol: "CPRT",
      label: "Copart",
      target: 45,
      direction: "below",
      convertToEur: true,
    });
    assert.deepEqual(bundle.alerts[1], {
      symbol: "MSFT",
      label: "MSFT",
      target: 350,
      direction: "above",
    });
    assert.equal("secretNote" in (bundle.alerts[0] as any), false);
    assert.equal("lastQuote" in (bundle.alerts[0] as any), false);
  });

  it("parses fenced JSON, raw arrays, priceAlerts objects, and stonks_backup bundles preserving multiple alerts per stock", () => {
    const fenced = [
      "Here is my watchlist:",
      "```json",
      JSON.stringify({
        type: "stonks_watchlist",
        version: 1,
        alerts: [
          { symbol: "nflx", label: "Netflix Dip", target: "$56", direction: "below" },
          { symbol: "NFLX", label: "Netflix", target: 56, direction: "below" },
          { symbol: "NFLX", label: "Netflix Breakout", target: 64, direction: "above" },
          { symbol: "BAD", target: -5, direction: "below" },
          { symbol: "", target: 10, direction: "below" },
        ],
      }),
      "```",
    ].join("\n");
    const r1 = parseSharedWatchlistInput({ rawText: fenced });
    assert.equal(r1.skippedInvalid, 2);
    assert.equal(r1.alerts.length, 2);
    assert.deepEqual(r1.alerts[0], {
      symbol: "NFLX",
      label: "Netflix",
      target: 56,
      direction: "below",
    });
    assert.deepEqual(r1.alerts[1], {
      symbol: "NFLX",
      label: "Netflix Breakout",
      target: 64,
      direction: "above",
    });

    const r2 = parseSharedWatchlistInput({
      rawText: '[{ "symbol": "AAPL", "target": 180, },]',
    });
    assert.equal(r2.alerts.length, 1);
    assert.equal(r2.alerts[0].direction, "below");

    const r3 = parseSharedWatchlistInput({
      bundle: {
        priceAlerts: [{ symbol: "GOOGL", label: "Alphabet", target: 150, direction: "below" }],
      },
    });
    assert.equal(r3.alerts[0].symbol, "GOOGL");

    const r4 = parseSharedWatchlistInput({
      bundle: {
        type: "stonks_backup",
        alerts: {
          priceAlerts: [{ symbol: "NVDA", target: 100, direction: "above" }],
        },
      },
    });
    assert.equal(r4.alerts[0].symbol, "NVDA");

    assert.throws(() => parseSharedWatchlistInput({ rawText: "not json" }));
    assert.throws(() => parseSharedWatchlistInput({ rawText: JSON.stringify([{ symbol: "X", target: 0 }]) }));
  });

  it("diffs new (including opposite direction on same stock), conflicts, identical, and existingOnlyCount", () => {
    const current = [
      { symbol: "CPRT", label: "Copart", target: 45, direction: "below" as const },
      { symbol: "MSFT", label: "Microsoft", target: 350, direction: "below" as const },
      { symbol: "NFLX", label: "Netflix", target: 56, direction: "below" as const },
      { symbol: "V", label: "Visa", target: 250, direction: "above" as const, convertToEur: true },
    ];
    const incoming = [
      { symbol: "CPRT", label: "Copart", target: 45, direction: "below" as const },
      { symbol: "MSFT", label: "Microsoft Corp", target: 340, direction: "below" as const, convertToEur: true },
      { symbol: "NFLX", label: "Netflix", target: 64, direction: "above" as const },
      { symbol: "COST", label: "Costco", target: 700, direction: "below" as const },
    ];
    const diff = diffWatchlistImport(current, incoming);
    assert.equal(diff.added.length, 2);
    assert.deepEqual(
      diff.added.map((a) => getAlertKey(a)),
      ["NFLX|above|64|NATIVE", "COST|below|700|NATIVE"]
    );
    assert.equal(diff.identical.length, 1);
    assert.equal(diff.identical[0].symbol, "CPRT");
    assert.equal(diff.conflicts.length, 1);
    assert.equal(diff.conflicts[0].symbol, "MSFT");
    assert.equal(diff.conflicts[0].currentKey, "MSFT|below|350|NATIVE");
    assert.equal(diff.conflicts[0].key, "MSFT|below|340|EUR");
    assert.deepEqual(diff.conflicts[0].changes, ["target", "currency", "label"]);
    assert.equal(diff.existingCount, 4);
    assert.equal(diff.existingOnlyCount, 2);
  });

  it("merges and replaces in object-schema alerts.json while preserving sibling keys", () => {
    const payload = {
      customMeta: "keep-intact",
      priceAlerts: [
        { symbol: "CPRT", label: "Copart", target: 45, direction: "below", note: "mine" },
        { symbol: "V", label: "Visa", target: 250, direction: "below" },
      ],
    };
    writeFileAtomic(ALERTS_FILE, JSON.stringify(payload, null, 2));

    const store = loadAlerts({ throwOnCorrupt: true });
    const mergeRes = applyWatchlistMerge(store, {
      mode: "merge",
      items: [
        { symbol: "CPRT", label: "Copart Inc", target: 42, direction: "below", convertToEur: true },
        { symbol: "COST", label: "Costco", target: 700, direction: "below" },
      ],
    });
    saveAlerts(store);

    assert.deepEqual(mergeRes, { addedCount: 1, updatedCount: 1, removedCount: 0, totalCount: 3 });
    const afterMerge = JSON.parse(readFileSync(ALERTS_FILE, "utf-8"));
    assert.equal(afterMerge.customMeta, "keep-intact");
    assert.equal(afterMerge.priceAlerts.length, 3);
    assert.equal(afterMerge.priceAlerts[0].note, "mine");
    assert.equal(afterMerge.priceAlerts[0].convertToEur, true);

    const store2 = loadAlerts({ throwOnCorrupt: true });
    const replaceRes = applyWatchlistMerge(store2, {
      mode: "replace",
      items: [
        { symbol: "CPRT", label: "Copart Inc", target: 42, direction: "below" },
        { symbol: "MSFT", label: "Microsoft", target: 350, direction: "below" },
      ],
    });
    saveAlerts(store2);

    assert.deepEqual(replaceRes, { addedCount: 1, updatedCount: 1, removedCount: 2, totalCount: 2 });
    const afterReplace = JSON.parse(readFileSync(ALERTS_FILE, "utf-8"));
    assert.equal(afterReplace.customMeta, "keep-intact");
    assert.equal(afterReplace.priceAlerts.length, 2);
    assert.equal(afterReplace.priceAlerts[0].convertToEur, undefined);
    assert.equal(afterReplace.priceAlerts[0].note, "mine");
    assert.equal(afterReplace.priceAlerts[1].symbol, "MSFT");

    // Multi-alert merge & replace on the same stock
    const store3 = loadAlerts({ throwOnCorrupt: true });
    const multiMerge = applyWatchlistMerge(store3, {
      mode: "merge",
      items: [
        { symbol: "NFLX", label: "Netflix", target: 56, direction: "below" },
        { symbol: "NFLX", label: "Netflix", target: 64, direction: "above" },
      ],
    });
    assert.deepEqual(multiMerge, { addedCount: 2, updatedCount: 0, removedCount: 0, totalCount: 4 });

    // Update only the NFLX below alert via originalKey without touching NFLX above 64
    const updateOne = applyWatchlistMerge(store3, {
      mode: "merge",
      items: [
        {
          symbol: "NFLX",
          label: "Netflix",
          target: 54,
          direction: "below",
          originalKey: "NFLX|below|56|NATIVE",
        },
      ],
    });
    assert.deepEqual(updateOne, { addedCount: 0, updatedCount: 1, removedCount: 0, totalCount: 4 });
    const nflxRows = store3.list.filter((a) => a.symbol === "NFLX");
    assert.equal(nflxRows.length, 2);
    assert.deepEqual(
      nflxRows.map((a) => getAlertKey(a)),
      ["NFLX|below|54|NATIVE", "NFLX|above|64|NATIVE"]
    );
  });
});
