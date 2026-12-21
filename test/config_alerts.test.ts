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
  resetSettingsSection,
  saveSettings,
} = await import("../src/config.ts");
const { loadAlerts, normalizeAlertResponse, saveAlerts } = await import(
  "../src/alerts_store.ts"
);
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
    assert.equal(normalized[0].lastQuote?.price, 42.5);
    assert.equal(normalized[1].lastQuote, undefined);
  });

  it("handles corrupt alerts.json gracefully by default and throws when requested", () => {
    writeFileSync(ALERTS_FILE, "{not valid json", "utf-8");
    const safe = loadAlerts();
    assert.deepEqual(safe.list, []);
    assert.throws(() => loadAlerts({ throwOnCorrupt: true }));
  });
});
