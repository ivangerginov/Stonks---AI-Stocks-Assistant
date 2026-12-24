import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { URL } from "node:url";

import {
  CHECKPOINT_FILE,
  DEFAULT_SETTINGS,
  FUNDAMENTALS_CACHE_FILE,
  HTML_FILE,
  LAST_SCAN_RESULTS_FILE,
  LATEST_DEEP_DIVE_PROMPT_FILE,
  LATEST_STAGE2_PROMPT_FILE,
  PUBLIC_DIR,
  REPORTS_DIR,
  ROOT_DIR,
  SKIPPED_REPORT_FILE,
  STAGE2_FILE,
  VALID_REGIONS,
  loadSettings,
  mergeSettingsPatch,
  parseRegionSelection,
  resetSettingsSection,
  saveSettings,
} from "./src/config.ts";
import {
  fetchWithTimeout,
  openAppWindow,
  readClipboardUtf8,
  writeClipboardUtf8,
  writeFileAtomic,
} from "./src/platform.ts";
import {
  applyWatchlistMerge,
  diffWatchlistImport,
  exportWatchlistBundle,
  getAlertKey,
  loadAlertState,
  loadAlerts,
  normalizeAlertResponse,
  parseSharedWatchlistInput,
  sanitizeShareableAlert,
  saveAlertState,
  saveAlerts,
  type AlertDirection,
  type PriceAlert,
  type ShareableAlert,
  type WatchlistMergeItem,
} from "./src/alerts_store.ts";
import {
  fetchDeepDiveMarketPack,
  fetchLatestPrice,
  formatLocalMarketDataPack,
  refreshWatchlistPrices,
} from "./src/market_data.ts";
import { createJobManager } from "./src/job_runner.ts";
import {
  buildComparisonPrompt,
  buildDeepDivePrompt,
  buildNewOnlyStage2PromptFromReport,
  buildWatchlistAlertsPrompt,
  exportBackupBundle,
  extractDeepDiveObjectsFromAiText,
  extractHtmlDocumentFromAiText,
  extractJsonObjectFromAiText,
  importBackupBundle,
  isEligibleForComparison,
  isValidComparisonId,
  isValidReportId,
  listComparisons,
  listDeepDiveReports,
  loadAlertPromptDossier,
  loadComparisonDossier,
  loadLastScanResultsReport,
  loadLastScanSkippedReport,
  loadPreviousReportDiffContext,
  loadStage1AndStage2Context,
  loadStage2Report,
  renderDeepDiveJsonAsHtml,
  safeFileId,
  sanitizeRawHtmlReport,
  saveComparison,
  saveRawHtmlDeepDive,
  saveSingleDeepDiveJson,
  saveStage2Report,
  type Stage2Report,
  type Stage2Survivor,
} from "./src/reports.ts";
import {
  clearFundamentalsCache,
  getFundamentalsCacheInfo,
} from "./src/screener_core.ts";
import { validateLocalRequest } from "./src/security.ts";
import { applyZipUpdate, checkForUpdates } from "./src/updater.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 3333);
const SHOULD_OPEN = process.argv.includes("--open");

const REPORT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#133d2e"/><path d="M6 22l6.5-7 5 4L26 9" fill="none" stroke="#e2aa3b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function readAutoScanStatus(): {
  lastAutoScanDate: string | null;
  lastAlertRunDate: string | null;
} {
  const st = loadAlertState();
  return {
    lastAutoScanDate: st.lastAutoScanDate || st.lastMonthlyScanDate || null,
    lastAlertRunDate: st.lastRunDate || null,
  };
}

function safeDecodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(
  req: IncomingMessage,
  limitBytes = 2 * 1024 * 1024
): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    let bytes = 0;

    req.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limitBytes) {
        rejectBody(new Error("Request payload too large"));
        req.destroy();
        return;
      }
      raw += chunk.toString("utf-8");
    });

    req.on("end", () => {
      if (!raw.trim()) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          rejectBody(new Error("Expected JSON object"));
          return;
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        rejectBody(new Error("Invalid JSON body"));
      }
    });

    req.on("error", rejectBody);
  });
}

let isShuttingDown = false;
let updateInProgress = false;
const jobs = createJobManager({
  shouldOpen: SHOULD_OPEN,
  onShutdown: () => shutdownServer(),
});

const server = createServer(async (req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  try {
    // Enforce Host header validation on every request, plus CSRF checks on mutating & sensitive GET routes
    const check = validateLocalRequest(req, PORT, pathname);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return;
    }

    // Static assets
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(readFileSync(HTML_FILE, "utf-8"));
      return;
    }

    if (method === "GET" && pathname === "/app.css") {
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(readFileSync(resolve(PUBLIC_DIR, "app.css"), "utf-8"));
      return;
    }

    if (method === "GET" && pathname === "/app.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(readFileSync(resolve(PUBLIC_DIR, "app.js"), "utf-8"));
      return;
    }

    if (method === "GET" && pathname === "/favicon.ico") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
      });
      res.end(FAVICON_SVG);
      return;
    }

    if (method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, { ok: true, app: "stonks-gui", port: PORT });
      return;
    }

    if (method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.flushHeaders?.();
      jobs.addSseClient(res);
      req.on("close", () => jobs.removeSseClient(res));
      return;
    }

    if (method === "DELETE" && pathname === "/api/checkpoint") {
      try {
        if (existsSync(CHECKPOINT_FILE)) unlinkSync(CHECKPOINT_FILE);
      } catch {
        // ignore
      }
      jobs.updateProgress({ checkpoint: null });
      sendJson(res, 200, { ok: true });
      return;
    }

    // Settings & Cache
    if (method === "GET" && pathname === "/api/settings") {
      sendJson(res, 200, {
        settings: loadSettings(),
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const updated = mergeSettingsPatch(loadSettings(), body);
      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/settings/reset") {
      const body = await readJsonBody(req);
      const updated = resetSettingsSection(loadSettings(), String(body.section ?? "all"));
      saveSettings(updated);
      sendJson(res, 200, {
        ok: true,
        settings: updated,
        defaults: DEFAULT_SETTINGS,
        autoScanStatus: readAutoScanStatus(),
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/cache/clear") {
      clearFundamentalsCache(FUNDAMENTALS_CACHE_FILE);
      sendJson(res, 200, {
        ok: true,
        cacheInfo: getFundamentalsCacheInfo(FUNDAMENTALS_CACHE_FILE),
      });
      return;
    }

    // Backup Export & Import
    if (method === "GET" && pathname === "/api/backup/export") {
      const bundle = exportBackupBundle(loadSettings(), loadAlerts());
      const dateTag = bundle.exportedAt.slice(0, 10);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="stonks-backup-${dateTag}.json"`,
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(bundle, null, 2) + "\n");
      return;
    }

    if (method === "POST" && pathname === "/api/backup/import") {
      const body = await readJsonBody(req, 10 * 1024 * 1024);
      const result = importBackupBundle(body, loadSettings());
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    // In-App Updater (GitHub main branch)
    if (method === "GET" && pathname === "/api/update/check") {
      const force = url.searchParams.get("force") === "1";
      try {
        const result = await checkForUpdates({ force });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 502, {
          error:
            err instanceof Error
              ? err.message
              : "Could not check GitHub for updates.",
        });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/update/apply") {
      if (updateInProgress) {
        sendJson(res, 409, { error: "An update is already in progress." });
        return;
      }
      if (jobs.hasActiveJob()) {
        sendJson(res, 409, {
          error: "Stop the running scan or alert check before updating.",
        });
        return;
      }
      updateInProgress = true;
      try {
        const result = await applyZipUpdate();
        res.on("finish", () => {
          try {
            const helper = spawn(
              process.execPath,
              [
                resolve(ROOT_DIR, "update_cli.ts"),
                `--wait-pid=${process.pid}`,
                "--start-gui",
                `--port=${PORT}`,
              ],
              {
                cwd: ROOT_DIR,
                detached: true,
                stdio: "ignore",
              }
            );
            helper.unref();
          } catch {
            // user can reopen manually if spawn fails
          }
          setTimeout(shutdownServer, 80);
        });
        sendJson(res, 200, { ...result, restarting: true });
      } catch (err) {
        updateInProgress = false;
        const msg = err instanceof Error ? err.message : String(err);
        const isClientGuard = /git repository/i.test(msg);
        sendJson(res, isClientGuard ? 400 : 502, { error: msg });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/test-webhook") {
      const body = await readJsonBody(req);
      const webhookUrl = String(
        body.url ?? loadSettings().notifications.discordWebhookUrl ?? ""
      ).trim();
      if (!webhookUrl) {
        sendJson(res, 400, { error: "Enter a Discord webhook URL first." });
        return;
      }
      if (
        !/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(
          webhookUrl
        )
      ) {
        sendJson(res, 400, {
          error:
            "That does not look like a Discord webhook URL (https://discord.com/api/webhooks/...).",
        });
        return;
      }
      const resp = await fetchWithTimeout(
        webhookUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content:
              "✅ **Stonks** Discord webhook connected — daily market and price alerts are ready.",
          }),
        },
        10_000
      );
      if (!resp.ok) {
        sendJson(res, 502, {
          error: `Discord returned status ${resp.status}. Double-check the webhook URL.`,
        });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/api/copy-result") {
      const text = jobs.getLastResultText();
      if (!text.trim()) {
        sendJson(res, 404, { error: "Run an operation first to copy its result." });
        return;
      }
      const st = jobs.getProgressState();
      writeClipboardUtf8(text);
      sendJson(res, 200, {
        ok: true,
        label: st.resultButtonLabel,
        meta: st.resultMeta,
        text,
        chars: text.length,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/clipboard") {
      sendJson(res, 200, { text: readClipboardUtf8() });
      return;
    }

    // Stage 2 AI Shortlist
    if (method === "GET" && pathname === "/api/stage2") {
      sendJson(res, 200, { report: loadStage2Report() });
      return;
    }

    if (method === "POST" && pathname === "/api/stage2") {
      const body = await readJsonBody(req);
      const parsed = extractJsonObjectFromAiText(String(body.rawText ?? ""));
      if (!Array.isArray(parsed.survivors)) {
        sendJson(res, 400, {
          error: 'Expected a Stage 2 JSON object with a "survivors" array.',
        });
        return;
      }
      const survivors: Stage2Survivor[] = parsed.survivors
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object")
        )
        .map((item) => {
          const vRaw = String(item.verdict ?? "WATCH").trim().toUpperCase();
          const rawBull = item.bullCase5yPct;
          let bullCase5yPct: number | null = null;
          if (typeof rawBull === "number" && Number.isFinite(rawBull)) {
            bullCase5yPct = rawBull;
          } else if (typeof rawBull === "string" && rawBull.trim()) {
            const parsedBull = Number(rawBull.replace(/[+%,\s]/g, ""));
            if (Number.isFinite(parsedBull)) bullCase5yPct = parsedBull;
          }
          const competitorShareAccel = String(
            item.competitorShareAccel ?? ""
          ).trim();
          return {
            symbol: String(item.symbol ?? "").trim().toUpperCase(),
            name: String(item.name ?? "").trim(),
            field: String(item.field ?? "").trim(),
            verdict:
              vRaw === "PASS"
                ? ("PASS" as const)
                : vRaw === "FAIL"
                ? ("FAIL" as any)
                : ("WATCH" as const),
            ...(bullCase5yPct !== null ? { bullCase5yPct } : {}),
            ...(competitorShareAccel ? { competitorShareAccel } : {}),
            reason: String(item.reason ?? "").trim(),
          };
        })
        .filter(
          (s) =>
            Boolean(s.symbol) &&
            (s.verdict === "PASS" || s.verdict === "WATCH") &&
            (s.bullCase5yPct === undefined || s.bullCase5yPct >= 85)
        );

      survivors.sort((a, b) =>
        a.verdict === b.verdict ? 0 : a.verdict === "PASS" ? -1 : 1
      );

      const report: Stage2Report = {
        type: "stonks_stage2",
        date: String(parsed.date || new Date().toISOString().slice(0, 10)),
        savedAt: new Date().toISOString(),
        survivors,
      };
      saveStage2Report(report);
      sendJson(res, 200, { ok: true, report });
      return;
    }

    if (method === "DELETE" && pathname === "/api/stage2") {
      try {
        if (existsSync(STAGE2_FILE)) unlinkSync(STAGE2_FILE);
      } catch {
        // ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Persistent Market Scan Results (Passed Companies & Stage 2 Prompt)
    if (method === "GET" && pathname === "/api/scan-results") {
      const report = loadLastScanResultsReport();
      if (!report) {
        sendJson(res, 200, { report: null });
        return;
      }
      sendJson(res, 200, {
        report: {
          date: report.date,
          scannedAt: report.scannedAt,
          region: report.region,
          regionLabel: report.regionLabel,
          includeDividends: report.includeDividends,
          totalScanned: report.totalScanned,
          passedCount: report.passedCount,
          newCount:
            typeof report.newCount === "number"
              ? report.newCount
              : report.passedCompanies.filter((c) => Boolean(c.isNew)).length,
          hasPriorHistory: Boolean(report.hasPriorHistory),
          skippedCount: report.skippedCount,
          passedCompanies: report.passedCompanies,
          hasPrompt: Boolean(report.promptText && report.promptText.trim()),
        },
      });
      return;
    }

    if (method === "POST" && pathname === "/api/scan-results/copy") {
      const body = await readJsonBody(req);
      const newOnly = Boolean(body.newOnly);
      const report = loadLastScanResultsReport();
      const baseText = report?.promptText?.trim() ?? "";
      if (!report || !baseText) {
        sendJson(res, 404, {
          error: "No saved market scan prompt is available to copy.",
        });
        return;
      }

      let finalPrompt = report.promptText;
      let countToReport = report.passedCount;
      if (newOnly) {
        const filtered = buildNewOnlyStage2PromptFromReport(report);
        if (!filtered) {
          sendJson(res, 400, {
            error: "There are no NEW companies in the latest Stage 1 scan.",
          });
          return;
        }
        finalPrompt = filtered.prompt;
        countToReport = filtered.newCount;
      }

      let clipboardCopied = true;
      try {
        writeClipboardUtf8(finalPrompt);
      } catch {
        clipboardCopied = false;
      }
      sendJson(res, 200, {
        ok: true,
        newOnly,
        text: finalPrompt,
        chars: finalPrompt.length,
        passedCount: countToReport,
        scannedAt: report.scannedAt,
        clipboardCopied,
      });
      return;
    }

    if (method === "DELETE" && pathname === "/api/scan-results") {
      for (const file of [LAST_SCAN_RESULTS_FILE, LATEST_STAGE2_PROMPT_FILE]) {
        try {
          if (existsSync(file)) unlinkSync(file);
        } catch {
          // ignore
        }
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Fast Synchronous Deep-Dive Prompt Generation (used for Batches-of-3 Queue & quick prompts)
    if (method === "POST" && pathname === "/api/deep-dive/prompt") {
      const body = await readJsonBody(req);
      const rawList: string[] = [];
      if (Array.isArray(body.tickers)) {
        for (const item of body.tickers) rawList.push(String(item ?? ""));
      }
      if (typeof body.ticker === "string" && body.ticker.trim()) {
        rawList.push(body.ticker);
      }
      const tickers = [
        ...new Set(
          rawList
            .flatMap((s) => s.split(/[,\s;]+/))
            .map((t) => t.trim().toUpperCase())
            .filter(Boolean)
        ),
      ];
      if (
        tickers.length === 0 ||
        tickers.some((t) => !/^[A-Z0-9.=^/-]{1,20}$/.test(t))
      ) {
        sendJson(res, 400, {
          error: "Enter one or more valid ticker symbols.",
        });
        return;
      }

      const refresh = Boolean(body.refresh);
      const fromStage2 = !refresh && Boolean(body.fromStage2);
      const stage2Tickers = Array.isArray(body.stage2Tickers)
        ? body.stage2Tickers
            .map((t) => String(t ?? "").trim().toUpperCase())
            .filter(Boolean)
        : undefined;
      const previousAsOfDate =
        typeof body.previousAsOfDate === "string"
          ? body.previousAsOfDate.trim()
          : undefined;
      const localPack = await fetchDeepDiveMarketPack(tickers);
      const localDataPackText = formatLocalMarketDataPack(localPack);
      const stage12ContextText = fromStage2
        ? loadStage1AndStage2Context(stage2Tickers ?? tickers)
        : undefined;
      const previousReportContextText =
        refresh && tickers.length === 1
          ? loadPreviousReportDiffContext(tickers[0])
          : undefined;
      const prompt = buildDeepDivePrompt(tickers, undefined, {
        refresh,
        previousAsOfDate,
        fromStage2,
        stage2Tickers,
        localDataPackText,
        stage12ContextText,
        previousReportContextText,
      });
      writeFileAtomic(LATEST_DEEP_DIVE_PROMPT_FILE, prompt);
      let clipboardCopied = true;
      try {
        writeClipboardUtf8(prompt);
      } catch {
        clipboardCopied = false;
      }

      sendJson(res, 200, {
        ok: true,
        tickers,
        refresh,
        hasLocalDataPack: Boolean(localDataPackText),
        prompt,
        chars: prompt.length,
        clipboardCopied,
      });
      return;
    }

    // Persistent Skipped Tickers
    if (method === "GET" && pathname === "/api/scan-skipped") {
      sendJson(res, 200, { report: loadLastScanSkippedReport() });
      return;
    }

    if (method === "DELETE" && pathname === "/api/scan-skipped") {
      try {
        if (existsSync(SKIPPED_REPORT_FILE)) unlinkSync(SKIPPED_REPORT_FILE);
      } catch {
        // ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Deep-Dive Reports Library
    if (method === "GET" && pathname === "/api/reports") {
      sendJson(res, 200, { reports: listDeepDiveReports() });
      return;
    }

    if (
      method === "GET" &&
      pathname.startsWith("/api/reports/") &&
      pathname.endsWith("/html")
    ) {
      const decoded = safeDecodeSegment(
        pathname.slice("/api/reports/".length, -"/html".length)
      );
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid report ID encoding." });
        return;
      }
      const id = safeFileId(decoded);
      if (!isValidReportId(id)) {
        sendJson(res, 400, { error: "Invalid report ID." });
        return;
      }
      const htmlPath = resolve(REPORTS_DIR, `${id}.html`);
      const jsonPath = resolve(REPORTS_DIR, `${id}.json`);

      let htmlOut = "";
      if (existsSync(htmlPath)) {
        htmlOut = sanitizeRawHtmlReport(readFileSync(htmlPath, "utf-8"));
      } else if (existsSync(jsonPath)) {
        const data = JSON.parse(
          readFileSync(jsonPath, "utf-8")
        ) as Record<string, unknown>;
        htmlOut = renderDeepDiveJsonAsHtml(data);
      } else {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Report not found.");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": REPORT_CSP,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(htmlOut);
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/reports/")) {
      const decoded = safeDecodeSegment(pathname.slice("/api/reports/".length));
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid report ID encoding." });
        return;
      }
      const id = safeFileId(decoded);
      if (!isValidReportId(id)) {
        sendJson(res, 400, { error: "Invalid report ID." });
        return;
      }
      const summary = listDeepDiveReports().find((r) => r.id === id);
      if (!summary) {
        sendJson(res, 404, { error: "Report not found." });
        return;
      }
      sendJson(res, 200, { id, summary });
      return;
    }

    if (method === "POST" && pathname === "/api/reports") {
      const body = await readJsonBody(req);
      const rawText = String(body.rawText ?? "");

      let parsedList: Array<Record<string, unknown>> = [];
      try {
        parsedList = extractDeepDiveObjectsFromAiText(rawText);
      } catch {
        // fall through to HTML fallback
      }

      if (parsedList.length > 0) {
        const summaries = parsedList.map((item) => saveSingleDeepDiveJson(item));
        sendJson(res, 200, {
          ok: true,
          count: summaries.length,
          id: summaries[0].id,
          summary: summaries[0],
          summaries,
          reports: listDeepDiveReports(),
        });
        return;
      }

      const htmlDoc = extractHtmlDocumentFromAiText(rawText);
      if (htmlDoc) {
        const summary = saveRawHtmlDeepDive(htmlDoc);
        sendJson(res, 200, {
          ok: true,
          count: 1,
          id: summary.id,
          summary,
          summaries: [summary],
          reports: listDeepDiveReports(),
        });
        return;
      }

      sendJson(res, 400, {
        error:
          "Could not recognize a valid deep-dive response. Copy the full JSON code block from Gemini.",
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/reports/")) {
      const decoded = safeDecodeSegment(pathname.slice("/api/reports/".length));
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid report ID encoding." });
        return;
      }
      const id = safeFileId(decoded);
      if (!isValidReportId(id)) {
        sendJson(res, 400, { error: "Invalid report ID." });
        return;
      }
      for (const ext of [".html", ".meta.json", ".json"]) {
        const p = resolve(REPORTS_DIR, `${id}${ext}`);
        if (existsSync(p)) {
          try {
            unlinkSync(p);
          } catch {
            // ignore
          }
        }
      }
      sendJson(res, 200, { ok: true, reports: listDeepDiveReports() });
      return;
    }

    // Stock Comparisons
    if (method === "POST" && pathname === "/api/compare/prompt") {
      const body = await readJsonBody(req);
      const reportIds = Array.isArray(body.reportIds)
        ? body.reportIds.map((x) => String(x || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(reportIds)];
      if (uniqueIds.length < 2) {
        sendJson(res, 400, {
          error: "Select at least 2 saved deep-dive reports to compare.",
        });
        return;
      }

      const loadedDossiers = uniqueIds
        .map((id) => loadComparisonDossier(id))
        .filter((d): d is NonNullable<typeof d> => d !== null);
      const eligibleDossiers = loadedDossiers.filter((d) =>
        isEligibleForComparison(d.summary)
      );
      const excludedSymbols = loadedDossiers
        .filter((d) => !isEligibleForComparison(d.summary))
        .map((d) => d.summary.symbol);

      if (eligibleDossiers.length < 2) {
        sendJson(res, 400, {
          error:
            loadedDossiers.length < 2
              ? "Could not load at least 2 selected deep-dive reports."
              : 'At least 2 stocks that passed the 10-Year Market Closure Test and did not fail "Would Buffett buy this?" are required to compare.',
          excludedSymbols,
        });
        return;
      }

      const focus = String(body.focus ?? "balanced").toLowerCase();
      const livePrices: Record<string, { price: number; currency: string }> = {};
      if (process.env.STONKS_SKIP_LIVE_FETCH !== "1") {
        await Promise.all(
          eligibleDossiers.map(async (d) => {
            const sym = d.summary.symbol.toUpperCase();
            try {
              const latest = await fetchLatestPrice(sym, 5_000);
              if (latest && Number.isFinite(latest.price) && latest.price > 0) {
                livePrices[sym] = {
                  price: latest.price,
                  currency: latest.currency,
                };
              }
            } catch {
              // ignore individual quote failure
            }
          })
        );
      }
      const prompt = buildComparisonPrompt(eligibleDossiers, focus, {
        livePrices,
      });
      let clipboardCopied = true;
      try {
        writeClipboardUtf8(prompt);
      } catch {
        clipboardCopied = false;
      }

      sendJson(res, 200, {
        ok: true,
        prompt,
        chars: prompt.length,
        symbols: eligibleDossiers.map((d) => d.summary.symbol),
        excludedSymbols,
        livePriceCount: Object.keys(livePrices).length,
        focus,
        clipboardCopied,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/compare/alerts-prompt") {
      const body = await readJsonBody(req);
      const reportIds = Array.isArray(body.reportIds)
        ? body.reportIds.map((x) => String(x || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(reportIds)];
      if (uniqueIds.length < 1) {
        sendJson(res, 400, {
          error: "Select at least 1 saved deep-dive report to generate an alerts file prompt.",
        });
        return;
      }

      const dossiers = uniqueIds
        .map((id) => loadAlertPromptDossier(id))
        .filter((d): d is NonNullable<typeof d> => d !== null);
      if (dossiers.length < 1) {
        sendJson(res, 404, {
          error: "Could not load the selected deep-dive reports.",
        });
        return;
      }

      const prompt = buildWatchlistAlertsPrompt(dossiers);
      let clipboardCopied = true;
      try {
        writeClipboardUtf8(prompt);
      } catch {
        clipboardCopied = false;
      }

      sendJson(res, 200, {
        ok: true,
        prompt,
        chars: prompt.length,
        symbols: dossiers.map((d) => d.summary.symbol),
        clipboardCopied,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/comparisons") {
      sendJson(res, 200, { comparisons: listComparisons() });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/comparisons/")) {
      const decoded = safeDecodeSegment(
        pathname.slice("/api/comparisons/".length)
      );
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid comparison ID encoding." });
        return;
      }
      const id = safeFileId(decoded);
      if (!isValidComparisonId(id)) {
        sendJson(res, 400, { error: "Invalid comparison ID." });
        return;
      }
      const filePath = resolve(REPORTS_DIR, `${id}.json`);
      if (!existsSync(filePath)) {
        sendJson(res, 404, { error: "Comparison not found." });
        return;
      }
      const comparison = JSON.parse(
        readFileSync(filePath, "utf-8")
      ) as Record<string, unknown>;
      sendJson(res, 200, { id, comparison });
      return;
    }

    if (method === "POST" && pathname === "/api/comparisons") {
      const body = await readJsonBody(req);
      const parsed = extractJsonObjectFromAiText(String(body.rawText ?? ""));
      if (
        !parsed.verdict ||
        !Array.isArray(parsed.rankings) ||
        parsed.rankings.length < 2
      ) {
        sendJson(res, 400, {
          error:
            "Could not recognize a valid stock comparison response (expected verdict and at least 2 ranked companies).",
        });
        return;
      }

      const { id, comparison } = saveComparison(parsed);
      sendJson(res, 200, {
        ok: true,
        id,
        comparison,
        comparisons: listComparisons(),
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/comparisons/")) {
      const decoded = safeDecodeSegment(
        pathname.slice("/api/comparisons/".length)
      );
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid comparison ID encoding." });
        return;
      }
      const id = safeFileId(decoded);
      if (!isValidComparisonId(id)) {
        sendJson(res, 400, { error: "Invalid comparison ID." });
        return;
      }
      const filePath = resolve(REPORTS_DIR, `${id}.json`);
      if (existsSync(filePath)) {
        try {
          unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
      sendJson(res, 200, { ok: true, comparisons: listComparisons() });
      return;
    }

    // Watchlist & Price Alerts
    if (method === "GET" && pathname === "/api/alerts") {
      const store = loadAlerts({ throwOnCorrupt: true });
      const st = loadAlertState();
      const siblingKeys =
        store.format === "object"
          ? Object.keys(store.root).filter((k) => k !== store.key)
          : [];
      sendJson(res, 200, {
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
        lastMarketPulse: st.lastMarketPulse ?? null,
        format: store.format,
        siblingKeys,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/alerts/export") {
      const store = loadAlerts({ throwOnCorrupt: true });
      const bundle = exportWatchlistBundle(store.list);
      const dateTag = bundle.exportedAt.slice(0, 10);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="stonks-watchlist-${dateTag}.json"`,
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(bundle, null, 2) + "\n");
      return;
    }

    if (method === "POST" && pathname === "/api/alerts/import/preview") {
      const body = await readJsonBody(req, 2 * 1024 * 1024);
      let parsed: { alerts: ShareableAlert[]; skippedInvalid: number };
      try {
        parsed = parseSharedWatchlistInput({
          rawText: typeof body.rawText === "string" ? body.rawText : undefined,
          bundle: body.bundle,
        });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : "Invalid watchlist data.",
        });
        return;
      }
      const store = loadAlerts({ throwOnCorrupt: true });
      const diff = diffWatchlistImport(store.list, parsed.alerts);
      sendJson(res, 200, {
        ok: true,
        totalIncoming: parsed.alerts.length,
        skippedInvalid: parsed.skippedInvalid,
        ...diff,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/alerts/import/apply") {
      const body = await readJsonBody(req, 2 * 1024 * 1024);
      const mode = String(body.mode ?? "").trim().toLowerCase();
      if (mode !== "merge" && mode !== "replace") {
        sendJson(res, 400, { error: 'Mode must be "merge" or "replace".' });
        return;
      }
      if (!Array.isArray(body.items) || body.items.length === 0) {
        sendJson(res, 400, { error: "Select at least one stock to apply." });
        return;
      }
      const items: WatchlistMergeItem[] = [];
      for (const raw of body.items) {
        const clean = sanitizeShareableAlert(raw);
        if (!clean) {
          sendJson(res, 400, {
            error: "One or more selected watchlist entries are invalid.",
          });
          return;
        }
        const origKeyRaw =
          raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).originalKey === "string"
            ? String((raw as Record<string, unknown>).originalKey).trim()
            : "";
        items.push(origKeyRaw ? { ...clean, originalKey: origKeyRaw } : clean);
      }

      const store = loadAlerts({ throwOnCorrupt: true });
      const counts = applyWatchlistMerge(store, { mode, items });
      saveAlerts(store);
      const st = loadAlertState();
      sendJson(res, 200, {
        ok: true,
        mode,
        ...counts,
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/alerts/refresh-prices") {
      const store = loadAlerts({ throwOnCorrupt: true });
      const { updatedQuotes, refreshedCount } = await refreshWatchlistPrices(
        store.list
      );
      const st = loadAlertState();
      st.lastQuotes = { ...(st.lastQuotes ?? {}), ...updatedQuotes };
      saveAlertState(st);
      sendJson(res, 200, {
        ok: true,
        refreshedCount,
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/alerts") {
      const body = await readJsonBody(req);
      const symbol = String(body.symbol ?? "").trim().toUpperCase();
      if (!symbol) {
        sendJson(res, 400, { error: "Ticker symbol is required." });
        return;
      }

      const rawTarget = String(body.target ?? "").replace(/[$€£¥,\s]/g, "");
      const target = Number(rawTarget);
      if (!Number.isFinite(target) || target <= 0) {
        sendJson(res, 400, { error: "Target price must be a positive number." });
        return;
      }

      const directionRaw = String(body.direction ?? "below").trim().toLowerCase();
      if (directionRaw !== "below" && directionRaw !== "above") {
        sendJson(res, 400, { error: 'Direction must be "below" or "above".' });
        return;
      }
      const direction: AlertDirection = directionRaw;
      const labelInput = String(body.label ?? "").trim();
      const originalKey = String(body.originalKey ?? "").trim();
      const originalSymbol = String(body.originalSymbol ?? "").trim().toUpperCase();

      const store = loadAlerts({ throwOnCorrupt: true });
      let origIdx = -1;
      if (originalKey) {
        origIdx = store.list.findIndex(
          (a) => getAlertKey(a).toUpperCase() === originalKey.toUpperCase()
        );
      } else if (originalSymbol) {
        origIdx = store.list.findIndex(
          (a) => String(a.symbol ?? "").toUpperCase() === originalSymbol
        );
      }

      const effectiveConvertToEur =
        typeof body.convertToEur === "boolean"
          ? body.convertToEur
          : origIdx >= 0
          ? Boolean(store.list[origIdx].convertToEur)
          : false;
      const nextKey = getAlertKey({
        symbol,
        direction,
        target,
        convertToEur: effectiveConvertToEur,
      });
      const exactIdx = store.list.findIndex((a) => getAlertKey(a) === nextKey);

      const targetIdx = origIdx >= 0 ? origIdx : exactIdx;
      const existing = targetIdx >= 0 ? store.list[targetIdx] : null;
      const fallbackSameSymLabel = store.list.find(
        (a) => String(a.symbol ?? "").toUpperCase() === symbol && a.label
      )?.label;
      const label = labelInput || existing?.label || fallbackSameSymLabel || symbol;

      const updatedEntry: PriceAlert = {
        ...(existing ? { ...existing } : {}),
        label,
        symbol,
        target,
        direction,
      };
      if (effectiveConvertToEur) updatedEntry.convertToEur = true;
      else delete updatedEntry.convertToEur;

      let action: "added" | "updated";
      if (targetIdx >= 0) {
        store.list[targetIdx] = updatedEntry;
        if (origIdx >= 0 && exactIdx >= 0 && exactIdx !== origIdx) {
          store.list.splice(exactIdx, 1);
        }
        action = "updated";
      } else {
        store.list.push(updatedEntry);
        action = "added";
      }

      saveAlerts(store);
      const st = loadAlertState();
      sendJson(res, 200, {
        action,
        alert: {
          ...updatedEntry,
          alertKey: getAlertKey(updatedEntry),
          convertToEur: Boolean(updatedEntry.convertToEur),
        },
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    if (method === "DELETE" && pathname.startsWith("/api/alerts/")) {
      const decoded = safeDecodeSegment(pathname.slice("/api/alerts/".length));
      if (!decoded) {
        sendJson(res, 400, { error: "Invalid alert identifier encoding." });
        return;
      }
      const rawParam = decoded.trim();
      const upperParam = rawParam.toUpperCase();
      if (!rawParam) {
        sendJson(res, 400, { error: "Missing alert identifier." });
        return;
      }

      const store = loadAlerts({ throwOnCorrupt: true });
      let idx = store.list.findIndex(
        (a) => getAlertKey(a).toUpperCase() === upperParam
      );
      if (idx < 0) {
        idx = store.list.findIndex(
          (a) => String(a.symbol ?? "").toUpperCase() === upperParam
        );
      }
      if (idx < 0) {
        sendJson(res, 404, { error: `Alert ${rawParam} not found.` });
        return;
      }

      const [removed] = store.list.splice(idx, 1);
      saveAlerts(store);
      const st = loadAlertState();
      sendJson(res, 200, {
        removed: removed.symbol,
        removedKey: getAlertKey(removed),
        alerts: normalizeAlertResponse(store.list, st.lastQuotes),
      });
      return;
    }

    // Run Jobs
    if (method === "POST" && pathname === "/api/run") {
      if (jobs.hasActiveJob()) {
        sendJson(res, 409, {
          error: "An operation is already running. Stop it first.",
        });
        return;
      }

      const body = await readJsonBody(req);
      const action = String(body.action ?? "");

      if (action === "screen") {
        const resume = Boolean(body.resume);
        const noCache = Boolean(body.noCache);
        const excludeFinancials =
          typeof body.excludeFinancials === "boolean"
            ? body.excludeFinancials
            : undefined;
        const mode = String(body.mode ?? "clipboard").toLowerCase();
        if (!["clipboard", "file"].includes(mode)) {
          sendJson(res, 400, {
            error: "Invalid mode. Expected clipboard or file.",
          });
          return;
        }
        if (resume) {
          const cp = jobs.readCheckpointSummary();
          if (!cp) {
            sendJson(res, 404, {
              error: "No saved scan checkpoint found to resume.",
            });
            return;
          }
          const args = ["--resume", `--mode=${mode}`, "--json-events"];
          if (noCache) args.push("--no-cache");
          if (excludeFinancials === false) args.push("--include-financials");
          const job = jobs.startScriptJob("screen", args, {
            region: cp.region,
            mode,
            includeDividends: cp.includeDividends,
            excludeFinancials,
            noCache,
            resume: true,
          });
          sendJson(res, 200, { ok: true, id: job.id });
          return;
        }

        const regionParsed = parseRegionSelection(
          body.regions !== undefined ? body.regions : body.region ?? "all"
        );
        const includeDividends = Boolean(body.includeDividends);
        if (!regionParsed.ok) {
          sendJson(res, 400, {
            error: regionParsed.error,
          });
          return;
        }
        const region = regionParsed.canonical;
        const args = [`--mode=${mode}`, `--region=${region}`, "--json-events"];
        if (includeDividends) args.push("--include-dividends");
        if (noCache) args.push("--no-cache");
        if (excludeFinancials === false) args.push("--include-financials");
        const job = jobs.startScriptJob("screen", args, {
          region,
          mode,
          includeDividends,
          excludeFinancials,
          noCache,
        });
        sendJson(res, 200, { ok: true, id: job.id, region });
        return;
      }

      if (action === "deep_dive") {
        const rawList: string[] = [];
        if (Array.isArray(body.tickers)) {
          for (const item of body.tickers) rawList.push(String(item ?? ""));
        }
        if (typeof body.ticker === "string" && body.ticker.trim()) {
          rawList.push(body.ticker);
        }
        const tickers = [
          ...new Set(
            rawList
              .flatMap((s) => s.split(/[,\s;]+/))
              .map((t) => t.trim().toUpperCase())
              .filter(Boolean)
          ),
        ];
        if (
          tickers.length === 0 ||
          tickers.some((t) => !/^[A-Z0-9.=^/-]{1,20}$/.test(t))
        ) {
          sendJson(res, 400, {
            error: "Enter one or more valid ticker symbols.",
          });
          return;
        }
        const saveFile = Boolean(body.saveFile);
        const fromStage2 = Boolean(body.fromStage2);
        const args = [...tickers];
        if (saveFile) args.push("--file");
        if (fromStage2) args.push("--from-stage2");
        const job = jobs.startScriptJob("deep_dive", args, {
          ticker: tickers[0],
          tickers,
          saveFile,
        });
        sendJson(res, 200, { ok: true, id: job.id, tickers });
        return;
      }

      if (action === "alerts") {
        let totalAlerts = 0;
        try {
          totalAlerts = loadAlerts().list.length;
        } catch {
          totalAlerts = 0;
        }
        const job = jobs.startScriptJob("alerts", ["--manual", "--json-events"], {
          totalAlerts,
        });
        sendJson(res, 200, { ok: true, id: job.id });
        return;
      }

      sendJson(res, 400, { error: "Unknown action." });
      return;
    }

    if (method === "POST" && pathname === "/api/cancel") {
      sendJson(res, 200, { ok: true, cancelled: jobs.cancelActiveJob() });
      return;
    }

    if (method === "POST" && pathname === "/api/shutdown") {
      res.on("finish", () => {
        setTimeout(shutdownServer, 40);
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
  }
});

function shutdownServer(): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  jobs.cleanupOnShutdown();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(0);
  }, 250).unref();
}

process.on("SIGINT", shutdownServer);
process.on("SIGTERM", shutdownServer);

server.on("error", async (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE" && SHOULD_OPEN) {
    try {
      const res = await fetchWithTimeout(
        `http://${HOST}:${PORT}/api/health`,
        {},
        2_000
      );
      if (res.ok) {
        const data = (await res.json()) as { app?: string };
        if (data.app === "stonks-gui") {
          openAppWindow(`http://localhost:${PORT}`);
          process.exit(0);
        }
      }
    } catch {
      // fall through
    }
  }
  console.error(
    `Failed to start Stonks GUI server on port ${PORT}:`,
    err.message
  );
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Stonks GUI listening at ${url}`);
  if (SHOULD_OPEN) {
    openAppWindow(url);
  }
});
