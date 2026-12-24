import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { request as httpRequest } from "node:http";

const PORT = 38471;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const tempDir = mkdtempSync(join(tmpdir(), "stonks-srv-"));
let serverProc: ChildProcess | null = null;

async function waitForHealth(timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error("Server did not become healthy in time");
}

function rawHttp(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolveP, rejectP) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: PORT,
        method,
        path,
        headers,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf-8");
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => resolveP({ status: res.statusCode ?? 0, body: data }));
      }
    );
    req.on("error", rejectP);
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  serverProc = spawn(process.execPath, [resolve("gui.ts")], {
    env: {
      ...process.env,
      PORT: String(PORT),
      STONKS_DATA_DIR: tempDir,
      STONKS_SKIP_LIVE_FETCH: "1",
    },
    stdio: "pipe",
  });
  await waitForHealth();
});

after(async () => {
  try {
    await fetch(`${BASE_URL}/api/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Stonks-Client": "1" },
      body: "{}",
    });
  } catch {
    // ignore
  }
  if (serverProc && serverProc.exitCode === null) {
    await new Promise<void>((resolveP) => {
      const t = setTimeout(() => {
        serverProc?.kill("SIGKILL");
        resolveP();
      }, 1500);
      serverProc?.once("exit", () => {
        clearTimeout(t);
        resolveP();
      });
    });
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe("gui.ts server integration", () => {
  it("serves static html, css, js, and health", async () => {
    const htmlRes = await fetch(`${BASE_URL}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('href="/app.css"'));
    assert.ok(html.includes('src="/app.js"'));
    assert.ok(html.includes('sandbox="allow-same-origin allow-modals"'));

    const cssRes = await fetch(`${BASE_URL}/app.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("content-type") ?? "", /text\/css/);

    const jsRes = await fetch(`${BASE_URL}/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get("content-type") ?? "", /javascript/);
  });

  it("blocks DNS rebinding, cross-origin POST, and text/plain CSRF", async () => {
    const badHost = await rawHttp("GET", "/api/settings", {
      Host: "evil.example:38471",
    });
    assert.equal(badHost.status, 403);

    const badOrigin = await rawHttp(
      "POST",
      "/api/settings",
      {
        Host: `127.0.0.1:${PORT}`,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      "{}"
    );
    assert.equal(badOrigin.status, 403);

    const textPlainCsrf = await rawHttp(
      "POST",
      "/api/settings",
      {
        Host: `127.0.0.1:${PORT}`,
        "Content-Type": "text/plain",
      },
      "{}"
    );
    assert.equal(textPlainCsrf.status, 403);
  });

  it("supports settings CRUD, reset, and cache clear", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };
    const getRes = await fetch(`${BASE_URL}/api/settings`);
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as any;
    assert.equal(getJson.settings.scanner.cacheTtlDays, 7);
    assert.deepEqual(getJson.cacheInfo, { entries: 0, sizeBytes: 0 });

    const postRes = await fetch(`${BASE_URL}/api/settings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ scanner: { minRoicPct: 16.5, cacheTtlDays: 3 } }),
    });
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as any;
    assert.equal(postJson.settings.scanner.minRoicPct, 16.5);
    assert.equal(postJson.settings.scanner.cacheTtlDays, 3);

    const clearRes = await fetch(`${BASE_URL}/api/cache/clear`, {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(clearRes.status, 200);
  });

  it("supports alerts CRUD including convertToEur", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };
    const addRes = await fetch(`${BASE_URL}/api/alerts`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        symbol: "CPRT",
        label: "Copart",
        target: 40,
        direction: "below",
        convertToEur: true,
      }),
    });
    assert.equal(addRes.status, 200);
    const addJson = (await addRes.json()) as any;
    assert.equal(addJson.alert.convertToEur, true);

    const delRes = await fetch(`${BASE_URL}/api/alerts/CPRT`, {
      method: "DELETE",
      headers: { "X-Stonks-Client": "1" },
    });
    assert.equal(delRes.status, 200);
  });

  it("supports multiple alerts per stock (add, edit by originalKey, delete by alertKey)", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };

    // Add NFLX below 56
    const addBelow = (await (
      await fetch(`${BASE_URL}/api/alerts`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          symbol: "NFLX",
          label: "Netflix",
          target: 56,
          direction: "below",
        }),
      })
    ).json()) as any;
    assert.equal(addBelow.action, "added");
    assert.equal(addBelow.alert.alertKey, "NFLX|below|56|NATIVE");
    assert.equal(addBelow.alerts.length, 1);

    // Add NFLX above 64 — should coexist alongside NFLX below 56
    const addAbove = (await (
      await fetch(`${BASE_URL}/api/alerts`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          symbol: "NFLX",
          target: 64,
          direction: "above",
        }),
      })
    ).json()) as any;
    assert.equal(addAbove.action, "added");
    assert.equal(addAbove.alert.alertKey, "NFLX|above|64|NATIVE");
    assert.equal(addAbove.alert.label, "Netflix");
    assert.equal(addAbove.alerts.length, 2);

    // Inline-edit only the below alert via originalKey -> 54
    const editBelow = (await (
      await fetch(`${BASE_URL}/api/alerts`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          originalKey: "NFLX|below|56|NATIVE",
          symbol: "NFLX",
          label: "Netflix",
          target: 54,
          direction: "below",
        }),
      })
    ).json()) as any;
    assert.equal(editBelow.action, "updated");
    assert.equal(editBelow.alerts.length, 2);
    assert.deepEqual(
      editBelow.alerts.map((a: any) => a.alertKey),
      ["NFLX|below|54|NATIVE", "NFLX|above|64|NATIVE"]
    );

    // Delete only the above alert via alertKey; below alert must remain
    const delAboveRes = await fetch(
      `${BASE_URL}/api/alerts/${encodeURIComponent("NFLX|above|64|NATIVE")}`,
      {
        method: "DELETE",
        headers: { "X-Stonks-Client": "1" },
      }
    );
    assert.equal(delAboveRes.status, 200);
    const delAbove = (await delAboveRes.json()) as any;
    assert.equal(delAbove.removedKey, "NFLX|above|64|NATIVE");
    assert.equal(delAbove.alerts.length, 1);
    assert.equal(delAbove.alerts[0].alertKey, "NFLX|below|54|NATIVE");

    // Clean up remaining alert
    const delBelowRes = await fetch(
      `${BASE_URL}/api/alerts/${encodeURIComponent("NFLX|below|54|NATIVE")}`,
      {
        method: "DELETE",
        headers: { "X-Stonks-Client": "1" },
      }
    );
    assert.equal(delBelowRes.status, 200);
    const delBelow = (await delBelowRes.json()) as any;
    assert.equal(delBelow.alerts.length, 0);
  });

  it("sanitizes pasted HTML reports and sets strict CSP header", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };
    const rawHtml = `<!DOCTYPE html><html><body><h1>ACME (ACME)</h1><script>alert(1)</script></body></html>`;
    const saveRes = await fetch(`${BASE_URL}/api/reports`, {
      method: "POST",
      headers,
      body: JSON.stringify({ rawText: rawHtml }),
    });
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()) as any;

    const htmlRes = await fetch(`${BASE_URL}/api/reports/${saved.id}/html`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    const served = await htmlRes.text();
    assert.equal(/<script/i.test(served), false);
  });

  it("saves same-day comparisons with different focuses under distinct IDs", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };
    const makeCmp = (focus: string) =>
      JSON.stringify({
        date: "2026-12-21",
        focus,
        verdict: { decisionType: "Single winner", winnerSymbol: "CPRT", headline: focus },
        rankings: [
          { rank: 1, symbol: "CPRT" },
          { rank: 2, symbol: "MSFT" },
        ],
      });

    const r1 = (await (
      await fetch(`${BASE_URL}/api/comparisons`, {
        method: "POST",
        headers,
        body: JSON.stringify({ rawText: makeCmp("Balanced") }),
      })
    ).json()) as any;

    const r2 = (await (
      await fetch(`${BASE_URL}/api/comparisons`, {
        method: "POST",
        headers,
        body: JSON.stringify({ rawText: makeCmp("Maximum 5Y upside") }),
      })
    ).json()) as any;

    assert.notEqual(r1.id, r2.id);
    assert.equal(r2.comparisons.length, 2);
  });

  it("enforces Host validation uniformly and blocks invalid report/comparison IDs", async () => {
    const badHostHealth = await rawHttp("GET", "/api/health", {
      Host: "evil.example:38471",
    });
    assert.equal(badHostHealth.status, 403);

    const badHostRoot = await rawHttp("GET", "/", {
      Host: "evil.example:38471",
    });
    assert.equal(badHostRoot.status, 403);

    const badCmp = await fetch(`${BASE_URL}/api/comparisons/latest_stage2`);
    assert.equal(badCmp.status, 400);

    const badDel = await fetch(`${BASE_URL}/api/reports/fundamentals_cache`, {
      method: "DELETE",
      headers: { "X-Stonks-Client": "1" },
    });
    assert.equal(badDel.status, 400);

    const badEncode = await fetch(`${BASE_URL}/api/reports/%E0%A4%A`);
    assert.equal(badEncode.status, 400);
  });

  it("supports backup export/import round-trip", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };

    const expCrossSite = await rawHttp("GET", "/api/backup/export", {
      Host: `127.0.0.1:${PORT}`,
      "Sec-Fetch-Site": "cross-site",
    });
    assert.equal(expCrossSite.status, 403);

    const expRes = await fetch(`${BASE_URL}/api/backup/export`);
    assert.equal(expRes.status, 200);
    assert.match(expRes.headers.get("content-disposition") ?? "", /attachment/);
    const bundle = (await expRes.json()) as any;
    assert.equal(bundle.type, "stonks_backup");

    const impRes = await fetch(`${BASE_URL}/api/backup/import`, {
      method: "POST",
      headers,
      body: JSON.stringify(bundle),
    });
    assert.equal(impRes.status, 200);
    const impJson = (await impRes.json()) as any;
    assert.equal(impJson.ok, true);
    assert.equal(impJson.restoredSettings, true);
  });

  it("supports watchlist export, cross-site guard, preview diff, and merge/replace apply", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };

    // Seed initial alerts
    await fetch(`${BASE_URL}/api/alerts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ symbol: "CPRT", label: "Copart", target: 45, direction: "below" }),
    });
    await fetch(`${BASE_URL}/api/alerts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ symbol: "V", label: "Visa", target: 250, direction: "below" }),
    });

    // Cross-site export blocked
    const crossSite = await rawHttp("GET", "/api/alerts/export", {
      Host: `127.0.0.1:${PORT}`,
      "Sec-Fetch-Site": "cross-site",
    });
    assert.equal(crossSite.status, 403);

    // Export returns clean downloadable bundle
    const expRes = await fetch(`${BASE_URL}/api/alerts/export`);
    assert.equal(expRes.status, 200);
    assert.match(expRes.headers.get("content-disposition") ?? "", /stonks-watchlist-.*\.json/);
    const exported = (await expRes.json()) as any;
    assert.equal(exported.type, "stonks_watchlist");
    assert.equal(exported.version, 1);
    assert.equal(exported.alerts.length, 2);

    // Preview does not mutate disk
    const friendText = "```json\n" + JSON.stringify({
      type: "stonks_watchlist",
      version: 1,
      alerts: [
        { symbol: "CPRT", label: "Copart", target: 45, direction: "below" },
        { symbol: "V", label: "Visa", target: 240, direction: "below", convertToEur: true },
        { symbol: "COST", label: "Costco", target: 700, direction: "below" },
      ],
    }) + "\n```";
    const prevRes = await fetch(`${BASE_URL}/api/alerts/import/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ rawText: friendText }),
    });
    assert.equal(prevRes.status, 200);
    const prev = (await prevRes.json()) as any;
    assert.equal(prev.ok, true);
    assert.equal(prev.added.length, 1);
    assert.equal(prev.conflicts.length, 1);
    assert.equal(prev.identical.length, 1);

    const stillTwo = (await (await fetch(`${BASE_URL}/api/alerts`)).json()) as any;
    assert.equal(stillTwo.alerts.length, 2);

    // Apply merge (add COST, update V)
    const mergeRes = await fetch(`${BASE_URL}/api/alerts/import/apply`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        mode: "merge",
        items: [prev.added[0], prev.conflicts[0].incoming],
      }),
    });
    assert.equal(mergeRes.status, 200);
    const merged = (await mergeRes.json()) as any;
    assert.equal(merged.addedCount, 1);
    assert.equal(merged.updatedCount, 1);
    assert.equal(merged.totalCount, 3);

    // Apply replace
    const repRes = await fetch(`${BASE_URL}/api/alerts/import/apply`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        mode: "replace",
        items: [{ symbol: "MSFT", label: "Microsoft", target: 350, direction: "below" }],
      }),
    });
    assert.equal(repRes.status, 200);
    const replaced = (await repRes.json()) as any;
    assert.equal(replaced.totalCount, 1);
    assert.equal(replaced.removedCount, 3);
    assert.equal(replaced.alerts[0].symbol, "MSFT");

    // Guard invalid inputs
    const badPrev = await fetch(`${BASE_URL}/api/alerts/import/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ rawText: "not valid json" }),
    });
    assert.equal(badPrev.status, 400);

    const badApplyMode = await fetch(`${BASE_URL}/api/alerts/import/apply`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "destroy", items: [{ symbol: "A", target: 1 }] }),
    });
    assert.equal(badApplyMode.status, 400);

    const badApplyEmpty = await fetch(`${BASE_URL}/api/alerts/import/apply`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "merge", items: [] }),
    });
    assert.equal(badApplyEmpty.status, 400);
  });

  it("serves persistent market scan results, copy, delete, and fast deep-dive prompt generation", async () => {
    const headers = { "Content-Type": "application/json", "X-Stonks-Client": "1" };

    // Initially empty
    const emptyRes = await fetch(`${BASE_URL}/api/scan-results`);
    assert.equal(emptyRes.status, 200);
    const emptyJson = (await emptyRes.json()) as any;
    assert.equal(emptyJson.report, null);

    // Seed saved scan results in isolated temp data dir
    const reportsDir = join(tempDir, "reports");
    mkdirSync(reportsDir, { recursive: true });
    writeFileSync(
      join(reportsDir, "latest_scan_results.json"),
      JSON.stringify({
        date: "2026-12-21",
        scannedAt: "2026-12-21T10:20:01.404Z",
        region: "all",
        regionLabel: "World ETF",
        includeDividends: false,
        totalScanned: 2114,
        passedCount: 2,
        newCount: 1,
        hasPriorHistory: true,
        skippedCount: 1,
        passedCompanies: [
          {
            symbol: "ADBE",
            region: "US",
            name: "Adobe Inc.",
            price: "205.09 USD",
            roic: "51.4%",
            oeYield: "10.68%",
            netDebtToOe: "0.28x",
            isNew: true,
          },
          {
            symbol: "CPRT",
            region: "US",
            name: "Copart, Inc.",
            price: "32.31 USD",
            roic: "18.3%",
            oeYield: "4.36%",
            netDebtToOe: "-1.48x",
          },
        ],
        promptText: "# Stage 2 Qualitative Filter\n\n## Stage 1 Survivors (2)\n- **ADBE** [US | NEW] (Adobe)\n- **CPRT** [US] (Copart)\n",
      }),
      "utf-8"
    );

    const getRes = await fetch(`${BASE_URL}/api/scan-results`);
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as any;
    assert.equal(getJson.report.passedCount, 2);
    assert.equal(getJson.report.newCount, 1);
    assert.equal(getJson.report.hasPriorHistory, true);
    assert.equal(getJson.report.scannedAt, "2026-12-21T10:20:01.404Z");
    assert.equal(getJson.report.hasPrompt, true);
    assert.equal(getJson.report.passedCompanies.length, 2);
    assert.equal(getJson.report.passedCompanies[0].isNew, true);

    const copyRes = await fetch(`${BASE_URL}/api/scan-results/copy`, {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(copyRes.status, 200);
    const copyJson = (await copyRes.json()) as any;
    assert.equal(copyJson.ok, true);
    assert.ok(copyJson.text.includes("ADBE"));

    const copyNewRes = await fetch(`${BASE_URL}/api/scan-results/copy`, {
      method: "POST",
      headers,
      body: JSON.stringify({ newOnly: true }),
    });
    assert.equal(copyNewRes.status, 200);
    const copyNewJson = (await copyNewRes.json()) as any;
    assert.equal(copyNewJson.ok, true);
    assert.equal(copyNewJson.newOnly, true);
    assert.equal(copyNewJson.passedCount, 1);
    assert.ok(copyNewJson.text.includes("ADBE"));
    assert.equal(copyNewJson.text.includes("CPRT"), false);

    const delRes = await fetch(`${BASE_URL}/api/scan-results`, {
      method: "DELETE",
      headers: { "X-Stonks-Client": "1" },
    });
    assert.equal(delRes.status, 200);

    const afterDel = (await (await fetch(`${BASE_URL}/api/scan-results`)).json()) as any;
    assert.equal(afterDel.report, null);

    // Fast deep-dive prompt endpoint (batches of 3 — standalone vs Stage 2 reuse)
    const ddPromptRes = await fetch(`${BASE_URL}/api/deep-dive/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tickers: ["adbe", "cprt", "nflx"] }),
    });
    assert.equal(ddPromptRes.status, 200);
    const ddPromptJson = (await ddPromptRes.json()) as any;
    assert.equal(ddPromptJson.ok, true);
    assert.deepEqual(ddPromptJson.tickers, ["ADBE", "CPRT", "NFLX"]);
    assert.ok(ddPromptJson.prompt.includes("ALL 3 companies"));
    assert.ok(ddPromptJson.prompt.includes("FULL FRESH RESEARCH (STANDALONE DEEP-DIVE — FETCH ALL DATA)"));

    const ddStage2Res = await fetch(`${BASE_URL}/api/deep-dive/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tickers: ["adbe", "cprt", "nflx"], fromStage2: true, stage2Tickers: ["ADBE", "CPRT"] }),
    });
    assert.equal(ddStage2Res.status, 200);
    const ddStage2Json = (await ddStage2Res.json()) as any;
    assert.ok(ddStage2Json.prompt.includes("DATA REUSE VS. TARGETED FETCH (CONTINUING FROM STAGE 2)"));
    assert.ok(ddStage2Json.prompt.includes("NOT evaluated in Stage 2 (NFLX)"));

    const badDdPrompt = await fetch(`${BASE_URL}/api/deep-dive/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tickers: ["bad ticker!!!"] }),
    });
    assert.equal(badDdPrompt.status, 400);

    // Compare -> Watchlist alerts file prompt endpoint & 10-Year Market Closure + Buffett gate filter
    const saveReport = async (
      symbol: string,
      company: string,
      targetPrice: number,
      tenYearAnswer?: "Yes" | "No",
      buffettAnswer?: "Yes" | "At right price" | "No"
    ) => {
      const gates: Record<string, unknown> = {};
      if (tenYearAnswer) {
        gates.tenYearClosure = { answer: tenYearAnswer, note: "Test rationale" };
      }
      if (buffettAnswer) {
        gates.wouldBuffettBuy = { answer: buffettAnswer, note: "Buffett test rationale" };
      }
      const r = await fetch(`${BASE_URL}/api/reports`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          rawText: JSON.stringify({
            snapshot: { symbol, company, currency: "USD", asOfDate: "2026-12-21", currentPrice: targetPrice + 10 },
            verdict: {
              choice: "Watchlist",
              polarity: "watch",
              ...(Object.keys(gates).length ? { gates } : {}),
            },
            valuation: { targetPrice, fairValueAnchor: targetPrice + 15, discountPct: 15 },
          }),
        }),
      });
      assert.equal(r.status, 200);
      return ((await r.json()) as any).id as string;
    };

    const id1 = await saveReport("CPRT", "Copart, Inc.", 35, "Yes", "Yes");
    const id2 = await saveReport("NFLX", "Netflix, Inc.", 58.5, "Yes", "At right price");
    const idFail10y = await saveReport("SNDK", "SanDisk", 80, "No", "No");
    const idFailBuffett = await saveReport("XYZ", "Hyped Corp", 50, "Yes", "No");

    // Re-run prompt with refresh flag automatically attaches previous report diff context
    const rerunPromptRes = await fetch(`${BASE_URL}/api/deep-dive/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tickers: ["CPRT"], refresh: true, previousAsOfDate: "2026-10-01" }),
    });
    assert.equal(rerunPromptRes.status, 200);
    const rerunJson = (await rerunPromptRes.json()) as any;
    assert.equal(rerunJson.refresh, true);
    assert.ok(rerunJson.prompt.includes("FRESH DATA REFRESH"));
    assert.ok(rerunJson.prompt.includes("PRIOR REPORT BASELINE"));
    assert.ok(rerunJson.prompt.includes("Target=35 USD"));
    assert.ok(rerunJson.prompt.includes("2026-10-01"));

    // /api/reports exposes tenYearClosurePassed & wouldBuffettBuy
    const listRes = (await (await fetch(`${BASE_URL}/api/reports`)).json()) as any;
    const cprtRep = listRes.reports.find((r: any) => r.symbol === "CPRT");
    const sndkRep = listRes.reports.find((r: any) => r.symbol === "SNDK");
    const xyzRep = listRes.reports.find((r: any) => r.symbol === "XYZ");
    assert.equal(cprtRep.tenYearClosurePassed, true);
    assert.equal(cprtRep.wouldBuffettBuy, "Yes");
    assert.equal(sndkRep.tenYearClosurePassed, false);
    assert.equal(xyzRep.tenYearClosurePassed, true);
    assert.equal(xyzRep.wouldBuffettBuy, "No");

    // /api/compare/prompt excludes stocks failing 10Y test OR Would Buffett buy = No
    const cmpPromptRes = await fetch(`${BASE_URL}/api/compare/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reportIds: [id1, id2, idFail10y, idFailBuffett], focus: "balanced" }),
    });
    assert.equal(cmpPromptRes.status, 200);
    const cmpPromptJson = (await cmpPromptRes.json()) as any;
    assert.deepEqual(cmpPromptJson.symbols, ["CPRT", "NFLX"]);
    assert.deepEqual(cmpPromptJson.excludedSymbols, ["SNDK", "XYZ"]);
    assert.equal(cmpPromptJson.prompt.includes("FINALIST 3: SNDK"), false);
    assert.equal(cmpPromptJson.prompt.includes("XYZ"), false);

    // /api/compare/prompt supports Evaluate all ("all") category mode
    const cmpAllRes = await fetch(`${BASE_URL}/api/compare/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reportIds: [id1, id2], focus: "all" }),
    });
    assert.equal(cmpAllRes.status, 200);
    const cmpAllJson = (await cmpAllRes.json()) as any;
    assert.equal(cmpAllJson.focus, "all");
    assert.ok(cmpAllJson.prompt.includes("Evaluate all categories"));
    assert.ok(cmpAllJson.prompt.includes('"categoryVerdicts"'));
    assert.ok(cmpAllJson.prompt.includes("Max 5Y upside"));
    assert.ok(cmpAllJson.prompt.includes("Lowest risk"));
    assert.ok(cmpAllJson.prompt.includes("All-in single stock"));
    assert.ok(cmpAllJson.prompt.includes("Balanced"));

    // /api/stage2 drops stocks with bullCase5yPct < 85 and preserves competitorShareAccel
    const s2Res = await fetch(`${BASE_URL}/api/stage2`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        rawText: JSON.stringify({
          type: "stonks_stage2",
          date: "2026-12-24",
          survivors: [
            {
              symbol: "CPRT",
              name: "Copart",
              field: "Industrials",
              verdict: "PASS",
              bullCase5yPct: 110,
              competitorShareAccel: "No — holding/gaining share vs IAA",
              reason: "Wide salvage duopoly moat.",
            },
            {
              symbol: "SLOW",
              name: "Slow Corp",
              field: "Consumer",
              verdict: "PASS",
              bullCase5yPct: 70,
              competitorShareAccel: "Watch — rivals edging up",
              reason: "Solid business but upside below 85%.",
            },
          ],
        }),
      }),
    });
    assert.equal(s2Res.status, 200);
    const s2Json = (await s2Res.json()) as any;
    assert.equal(s2Json.report.survivors.length, 1);
    assert.equal(s2Json.report.survivors[0].symbol, "CPRT");
    assert.equal(s2Json.report.survivors[0].bullCase5yPct, 110);
    assert.equal(s2Json.report.survivors[0].competitorShareAccel, "No — holding/gaining share vs IAA");

    // Rejects comparison when fewer than 2 stocks pass both gates
    const cmpTooFew = await fetch(`${BASE_URL}/api/compare/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reportIds: [id1, idFailBuffett], focus: "balanced" }),
    });
    assert.equal(cmpTooFew.status, 400);

    const alertsPromptRes = await fetch(`${BASE_URL}/api/compare/alerts-prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reportIds: [id1, id2] }),
    });
    assert.equal(alertsPromptRes.status, 200);
    const alertsPromptJson = (await alertsPromptRes.json()) as any;
    assert.equal(alertsPromptJson.ok, true);
    assert.deepEqual(alertsPromptJson.symbols, ["CPRT", "NFLX"]);
    assert.ok(alertsPromptJson.prompt.includes("under 35 USD"));
    assert.ok(alertsPromptJson.prompt.includes("under 58.5 USD"));
    assert.ok(alertsPromptJson.prompt.includes('"direction": "below"'));
    assert.ok(alertsPromptJson.prompt.includes('"type": "stonks_watchlist"'));

    const emptyAlertsPrompt = await fetch(`${BASE_URL}/api/compare/alerts-prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reportIds: [] }),
    });
    assert.equal(emptyAlertsPrompt.status, 400);
  });

  it("guards /api/update/apply against cross-origin requests and Git repo overwrites", async () => {
    const badOrigin = await rawHttp(
      "POST",
      "/api/update/apply",
      {
        Host: `127.0.0.1:${PORT}`,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      "{}"
    );
    assert.equal(badOrigin.status, 403);

    const gitGuard = await fetch(`${BASE_URL}/api/update/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Stonks-Client": "1" },
      body: "{}",
    });
    assert.equal(gitGuard.status, 400);
    const body = (await gitGuard.json()) as any;
    assert.match(body.error ?? "", /Git repository/i);
  });
});
