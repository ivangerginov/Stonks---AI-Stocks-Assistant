    (function () {
      "use strict";

      var state = {
        view: "menu",
        settingsReturnView: "menu",
        region: "all",
        mode: "clipboard",
        running: false,
        runningAction: null,
        runningStartedAt: null,
        timerInterval: null,
        lastPhase: "idle",
        lastProgress: null,
        alerts: [],
        settings: null,
        editingSymbol: null,
        deletingSymbol: null,
        deletingReportId: null,
        deletingComparisonId: null,
        watchlistSort: "default",
        refreshingLivePrices: false,
        targetDrawerOpen: false,
        shareDrawerOpen: false,
        restartingForUpdate: false,
        updateInfo: null,
        shuttingDown: false
      };

      var root = document.documentElement;
      var backBtn = document.getElementById("backBtn");
      var backBtnLabel = document.getElementById("backBtnLabel");
      var settingsNavBtn = document.getElementById("settingsNavBtn");
      var themeToggle = document.getElementById("themeToggle");
      var themeIcon = document.getElementById("themeIcon");
      var themeLabel = document.getElementById("themeLabel");

      var menuWatchlistBadge = document.getElementById("menuWatchlistBadge");
      var miniRunner = document.getElementById("miniRunner");
      var miniRunnerTitle = document.getElementById("miniRunnerTitle");
      var miniRunnerSub = document.getElementById("miniRunnerSub");
      var miniRunnerPct = document.getElementById("miniRunnerPct");

      var regionGroup = document.getElementById("regionGroup");
      var outputModeGroup = document.getElementById("outputModeGroup");
      var includeDividendsToggle = document.getElementById("includeDividendsToggle");
      var dividendsToggleLabel = document.getElementById("dividendsToggleLabel");
      var bypassCacheToggle = document.getElementById("bypassCacheToggle");
      var bypassCacheLabel = document.getElementById("bypassCacheLabel");
      var runScanBtn = document.getElementById("runScanBtn");
      var resumeBanner = document.getElementById("resumeBanner");
      var resumeBannerText = document.getElementById("resumeBannerText");
      var resumeScanBtn = document.getElementById("resumeScanBtn");
      var discardCheckpointBtn = document.getElementById("discardCheckpointBtn");
      var deepDiveForm = document.getElementById("deepDiveForm");
      var deepDiveTicker = document.getElementById("deepDiveTicker");
      var addDeepDiveBatchBtn = document.getElementById("addDeepDiveBatchBtn");
      var runDeepDiveBtn = document.getElementById("runDeepDiveBtn");
      var ddBatchWrap = document.getElementById("ddBatchWrap");
      var ddBatchHint = document.getElementById("ddBatchHint");
      var ddBatchClearBtn = document.getElementById("ddBatchClearBtn");
      var ddBatchChips = document.getElementById("ddBatchChips");
      var ddBatchSavedBar = document.getElementById("ddBatchSavedBar");
      var ddBatchSavedText = document.getElementById("ddBatchSavedText");
      var ddBatchCompareBtn = document.getElementById("ddBatchCompareBtn");
      var lastBatchSavedIds = [];
      var analyzeHandoff = document.getElementById("analyzeHandoff");
      var handoffText = document.getElementById("handoffText");
      var handoffBtn = document.getElementById("handoffBtn");
      var lastScanSkippedPanel = document.getElementById("lastScanSkippedPanel");
      var lastSkippedToggleBtn = document.getElementById("lastSkippedToggleBtn");
      var lastSkippedSummaryText = document.getElementById("lastSkippedSummaryText");
      var lastSkippedCopyBtn = document.getElementById("lastSkippedCopyBtn");
      var lastSkippedDismissBtn = document.getElementById("lastSkippedDismissBtn");
      var lastSkippedMeta = document.getElementById("lastSkippedMeta");
      var lastSkippedGrid = document.getElementById("lastSkippedGrid");
      var lastScanSkippedData = null;
      var runAlertsBtn = document.getElementById("runAlertsBtn");
      var alertsViewCount = document.getElementById("alertsViewCount");
      var alertsIdleCard = document.getElementById("alertsIdleCard");

      var scanProgressHost = document.getElementById("scanProgressHost");
      var analyzeProgressHost = document.getElementById("analyzeProgressHost");
      var alertsProgressHost = document.getElementById("alertsProgressHost");
      var sharedProgressStorage = document.getElementById("sharedProgressStorage");

      var progressPanel = document.getElementById("progressPanel");
      var phaseChip = document.getElementById("phaseChip");
      var progTimer = document.getElementById("progTimer");
      var progHeadline = document.getElementById("progHeadline");
      var progDetail = document.getElementById("progDetail");
      var progressCaption = document.getElementById("progressCaption");
      var progressPct = document.getElementById("progressPct");
      var progressBar = document.getElementById("progressBar");
      var progressFill = document.getElementById("progressFill");
      var telemetryGrid = document.getElementById("telemetryGrid");
      var showcase = document.getElementById("showcase");
      var showcaseTitle = document.getElementById("showcaseTitle");
      var showcaseBadge = document.getElementById("showcaseBadge");
      var showcaseNote = document.getElementById("showcaseNote");
      var showcaseBody = document.getElementById("showcaseBody");
      var skippedPanel = document.getElementById("skippedPanel");
      var skippedToggleBtn = document.getElementById("skippedToggleBtn");
      var skippedToggleLabel = document.getElementById("skippedToggleLabel");
      var skippedGrid = document.getElementById("skippedGrid");
      var copySkippedBtn = document.getElementById("copySkippedBtn");
      var lastRenderedSkippedKey = "";
      var lastSkippedTickers = [];
      var copyResultBtn = document.getElementById("copyResultBtn");

      function renderSkippedChipCard(item) {
        var chip = document.createElement("div");
        chip.className = "skipped-chip-rich";
        var top = document.createElement("div");
        top.className = "skipped-chip-top";
        var left = document.createElement("span");
        left.className = "skipped-chip-left";
        var sym = document.createElement("strong");
        sym.className = "mono";
        sym.textContent = item.symbol;
        left.appendChild(sym);
        top.appendChild(left);
        if (item.region) {
          var reg = document.createElement("span");
          reg.className = "cc-region";
          reg.textContent = item.region;
          top.appendChild(reg);
        }
        chip.appendChild(top);
        if (item.name && item.name !== item.symbol) {
          var nm = document.createElement("div");
          nm.className = "skipped-chip-name";
          nm.textContent = item.name;
          nm.title = item.name;
          chip.appendChild(nm);
        }
        var rsn = document.createElement("div");
        rsn.className = "skipped-reason";
        rsn.textContent = item.reason || "No data";
        rsn.title = item.reason || "No data";
        chip.appendChild(rsn);
        return chip;
      }

      function formatSkippedCopyLines(list) {
        return list.map(function (s) {
          return (
            s.symbol +
            (s.region ? " [" + s.region + "]" : "") +
            (s.name ? " (" + s.name + ")" : "") +
            " — " +
            (s.reason || "No data")
          );
        }).join("\n");
      }

      function renderLastScanSkipped(report) {
        lastScanSkippedData = report || null;
        if (!report) {
          lastScanSkippedPanel.classList.remove("visible", "open");
          lastSkippedToggleBtn.setAttribute("aria-expanded", "false");
          lastSkippedGrid.innerHTML = "";
          return;
        }
        var list = Array.isArray(report.skipped) ? report.skipped : [];
        lastScanSkippedPanel.classList.add("visible");
        var dateLabel = formatHumanDate(report.date || "");
        var metaBits = [];
        if (report.regionLabel) metaBits.push(report.regionLabel);
        if (dateLabel) metaBits.push(dateLabel);
        if (report.totalScanned) metaBits.push(report.totalScanned + " scanned");
        if (report.fallbackResolvedCount > 0) metaBits.push(report.fallbackResolvedCount + " auto-resolved via symbol search");
        if (report.secFallbackCount > 0) metaBits.push(report.secFallbackCount + " rescued via SEC EDGAR");
        lastSkippedMeta.textContent = metaBits.join(" · ");

        if (list.length === 0) {
          lastSkippedSummaryText.textContent = "Last scan: 0 companies skipped — every ticker fetched cleanly";
          lastSkippedCopyBtn.style.display = "none";
          lastScanSkippedPanel.classList.remove("open");
          lastSkippedToggleBtn.setAttribute("aria-expanded", "false");
          lastSkippedGrid.innerHTML = "";
          return;
        }

        lastSkippedSummaryText.textContent =
          "Last scan skipped companies (" + list.length + ") — click to inspect why";
        lastSkippedCopyBtn.style.display = "inline-flex";
        lastSkippedGrid.innerHTML = "";
        list.forEach(function (item) {
          lastSkippedGrid.appendChild(renderSkippedChipCard(item));
        });
      }

      async function loadLastScanSkipped() {
        try {
          var res = await apiJson("/api/scan-skipped");
          renderLastScanSkipped(res.report || null);
        } catch (e) {}
      }

      lastSkippedToggleBtn.addEventListener("click", function () {
        if (!lastScanSkippedData || !lastScanSkippedData.skipped || lastScanSkippedData.skipped.length === 0) return;
        var nextOpen = !lastScanSkippedPanel.classList.contains("open");
        lastScanSkippedPanel.classList.toggle("open", nextOpen);
        lastSkippedToggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      });

      lastSkippedCopyBtn.addEventListener("click", function () {
        var list = (lastScanSkippedData && lastScanSkippedData.skipped) || [];
        if (!list.length) return;
        var txt = formatSkippedCopyLines(list);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            showToast("Copied " + list.length + " skipped companies!");
          }).catch(function () {
            showToast("Could not copy to clipboard", "error");
          });
        }
      });

      lastSkippedDismissBtn.addEventListener("click", async function () {
        try {
          await apiJson("/api/scan-skipped", { method: "DELETE" });
          renderLastScanSkipped(null);
          showToast("Dismissed skipped companies list", "info");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      skippedToggleBtn.addEventListener("click", function () {
        var nextOpen = !skippedPanel.classList.contains("open");
        skippedPanel.classList.toggle("open", nextOpen);
        skippedToggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      });

      copySkippedBtn.addEventListener("click", function () {
        if (!lastSkippedTickers.length) return;
        var txt = formatSkippedCopyLines(lastSkippedTickers);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            showToast("Copied " + lastSkippedTickers.length + " skipped tickers!");
          }).catch(function () {
            showToast("Could not copy to clipboard", "error");
          });
        }
      });
      var stopBtn = document.getElementById("stopBtn");

      var toggleTargetDrawerBtn = document.getElementById("toggleTargetDrawerBtn");
      var targetDrawer = document.getElementById("targetDrawer");
      var toggleShareDrawerBtn = document.getElementById("toggleShareDrawerBtn");
      var shareDrawer = document.getElementById("shareDrawer");
      var watchlistView = document.getElementById("view-watchlist");
      var watchlistDragOverlay = document.getElementById("watchlistDragOverlay");
      var exportWatchlistBtn = document.getElementById("exportWatchlistBtn");
      var copyWatchlistBtn = document.getElementById("copyWatchlistBtn");
      var watchlistDropzone = document.getElementById("watchlistDropzone");
      var importWatchlistFileBtn = document.getElementById("importWatchlistFileBtn");
      var importWatchlistFile = document.getElementById("importWatchlistFile");
      var importWatchlistClipboardBtn = document.getElementById("importWatchlistClipboardBtn");
      var toggleWatchlistPasteBtn = document.getElementById("toggleWatchlistPasteBtn");
      var watchlistPasteBox = document.getElementById("watchlistPasteBox");
      var watchlistPasteTextarea = document.getElementById("watchlistPasteTextarea");
      var previewWatchlistPasteBtn = document.getElementById("previewWatchlistPasteBtn");
      var watchlistMergePreview = document.getElementById("watchlistMergePreview");
      var mergePreviewSource = document.getElementById("mergePreviewSource");
      var mergePreviewSkipped = document.getElementById("mergePreviewSkipped");
      var mergePreviewSummary = document.getElementById("mergePreviewSummary");
      var closeMergePreviewBtn = document.getElementById("closeMergePreviewBtn");
      var mergePresetNewBtn = document.getElementById("mergePresetNewBtn");
      var mergePresetAllBtn = document.getElementById("mergePresetAllBtn");
      var mergePresetReplaceBtn = document.getElementById("mergePresetReplaceBtn");
      var mergeReplaceWarning = document.getElementById("mergeReplaceWarning");
      var mergePreviewBody = document.getElementById("mergePreviewBody");
      var mergeSelectionHint = document.getElementById("mergeSelectionHint");
      var cancelWatchlistMergeBtn = document.getElementById("cancelWatchlistMergeBtn");
      var applyWatchlistMergeBtn = document.getElementById("applyWatchlistMergeBtn");
      var quickAddForm = document.getElementById("quickAddForm");
      var qaSymbol = document.getElementById("qaSymbol");
      var qaTarget = document.getElementById("qaTarget");
      var qaDirection = document.getElementById("qaDirection");
      var qaLabel = document.getElementById("qaLabel");
      var qaConvertToEur = document.getElementById("qaConvertToEur");
      var qaSubmitBtn = document.getElementById("qaSubmitBtn");
      var quickAddHint = document.getElementById("quickAddHint");
      var alertsTbody = document.getElementById("alertsTbody");
      var toastStack = document.getElementById("toastStack");
      var shutdownOverlay = document.getElementById("shutdownOverlay");

      // --- Theme ---
      function syncThemeButton() {
        var isLight = root.getAttribute("data-theme") === "light";
        themeIcon.textContent = isLight ? "☾" : "☀";
        themeLabel.textContent = isLight ? "Dark" : "Light";
      }

      themeToggle.addEventListener("click", function () {
        var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
        if (next === "light") {
          root.setAttribute("data-theme", "light");
        } else {
          root.removeAttribute("data-theme");
        }
        try {
          localStorage.setItem("stonks-gui-theme", next);
        } catch (e) {}
        syncThemeButton();
        syncReportIframeTheme();
      });
      syncThemeButton();

      // --- Navigation ---
      function actionToView(action) {
        if (action === "screen") return "scan";
        if (action === "deep_dive") return "analyze";
        if (action === "alerts") return "alerts";
        return "menu";
      }

      function getParentView(viewName) {
        if (viewName === "help-scan") return "scan";
        if (viewName === "help-alerts") return "alerts";
        if (viewName === "report") return "analyze";
        if (viewName === "settings") return state.settingsReturnView || "menu";
        return "menu";
      }

      function navigate(viewName) {
        if (viewName === "settings" && state.view !== "settings") {
          state.settingsReturnView = state.view;
        }
        state.view = viewName;
        if (viewName !== "report" && document.body.classList.contains("report-fullscreen")) {
          setReportFullscreen(false);
        }
        document.body.classList.toggle("view-is-report", viewName === "report");
        document.body.classList.toggle("view-is-compare", viewName === "compare");
        document.querySelectorAll(".view").forEach(function (el) {
          el.classList.toggle("active", el.id === "view-" + viewName);
        });
        backBtn.classList.toggle("visible", viewName !== "menu");
        if (viewName === "help-scan") {
          backBtnLabel.textContent = "← Back to scan";
        } else if (viewName === "help-alerts") {
          backBtnLabel.textContent = "← Back to live pulse";
        } else if (viewName === "report") {
          backBtnLabel.textContent = "← Back to deep-dive";
        } else if (viewName === "settings") {
          backBtnLabel.textContent = state.settingsReturnView === "menu" ? "← Main menu" : "← Back";
        } else {
          backBtnLabel.textContent = "← Main menu";
        }
        window.scrollTo({ top: 0, behavior: "instant" });

        if (viewName === "analyze") {
          setTimeout(function () { deepDiveTicker.focus(); }, 50);
        } else if (viewName === "watchlist") {
          loadAlerts().then(function () {
            refreshWatchlistLivePrices(true);
          });
        }
        syncProgressMount();
      }

      settingsNavBtn.addEventListener("click", function () {
        if (state.view === "settings") {
          navigate(getParentView("settings"));
        } else {
          navigate("settings");
        }
      });

      document.querySelectorAll("[data-nav]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          navigate(btn.getAttribute("data-nav"));
        });
      });

      backBtn.addEventListener("click", function () {
        navigate(getParentView(state.view));
      });

      miniRunner.addEventListener("click", function () {
        if (state.runningAction) {
          navigate(actionToView(state.runningAction));
        }
      });

      miniRunner.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (state.runningAction) navigate(actionToView(state.runningAction));
        }
      });

      // Keyboard navigation: 1-4 on menu, ESC to return
      document.addEventListener("keydown", function (e) {
        var tag = (document.activeElement && document.activeElement.tagName) || "";
        var inInput = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";

        if (e.key === "Escape" && !inInput) {
          if (document.body.classList.contains("report-fullscreen")) {
            e.preventDefault();
            setReportFullscreen(false);
            return;
          }
          if (state.view !== "menu") {
            e.preventDefault();
            navigate(getParentView(state.view));
            return;
          }
        }

        if (!inInput && state.view === "menu") {
          if (e.key === "1") navigate("scan");
          else if (e.key === "2") navigate("analyze");
          else if (e.key === "3") navigate("compare");
          else if (e.key === "4") navigate("alerts");
          else if (e.key === "5") navigate("watchlist");
        }
      });

      // --- Toast ---
      function showToast(message, type) {
        var el = document.createElement("div");
        el.className = "toast" + (type ? " " + type : "");
        el.textContent = message;
        toastStack.appendChild(el);
        setTimeout(function () {
          el.style.opacity = "0";
          el.style.transition = "opacity 0.2s ease";
          setTimeout(function () {
            if (el.parentNode) el.parentNode.removeChild(el);
          }, 220);
        }, 3200);
      }

      // --- Helpers ---
      function formatElapsed(ms) {
        var totalSec = Math.max(0, Math.floor(ms / 1000));
        var m = String(Math.floor(totalSec / 60)).padStart(2, "0");
        var s = String(totalSec % 60).padStart(2, "0");
        return m + ":" + s;
      }

      function findAlertBySymbol(sym) {
        var target = String(sym || "").trim().toUpperCase();
        if (!target) return null;
        for (var i = 0; i < state.alerts.length; i++) {
          if (String(state.alerts[i].symbol || "").toUpperCase() === target) {
            return state.alerts[i];
          }
        }
        return null;
      }

      function setTargetDrawer(open) {
        if (open && state.shareDrawerOpen) {
          setShareDrawer(false);
        }
        state.targetDrawerOpen = open;
        targetDrawer.classList.toggle("open", open);
        toggleTargetDrawerBtn.textContent = open ? "✕ Close" : "+ Set target price";
      }

      function setShareDrawer(open) {
        if (open && state.targetDrawerOpen) {
          state.targetDrawerOpen = false;
          targetDrawer.classList.remove("open");
          toggleTargetDrawerBtn.textContent = "+ Set target price";
        }
        state.shareDrawerOpen = open;
        if (shareDrawer) shareDrawer.classList.toggle("open", open);
        if (toggleShareDrawerBtn) {
          toggleShareDrawerBtn.textContent = open ? "✕ Close share" : "⇄ Share / Import";
        }
      }

      toggleTargetDrawerBtn.addEventListener("click", function () {
        setTargetDrawer(!state.targetDrawerOpen);
        if (state.targetDrawerOpen) {
          qaSymbol.focus();
        }
      });

      if (toggleShareDrawerBtn) {
        toggleShareDrawerBtn.addEventListener("click", function () {
          setShareDrawer(!state.shareDrawerOpen);
        });
      }

      function syncQuickAddHint() {
        var sym = qaSymbol.value.trim().toUpperCase();
        if (!sym) {
          quickAddHint.textContent = "Tracked in the stock's native currency";
          qaSubmitBtn.textContent = "Save target";
          return;
        }
        var existing = findAlertBySymbol(sym);
        if (existing) {
          quickAddHint.textContent =
            "Already tracked (" + existing.direction + " " + existing.target + ") — saving updates it";
          qaSubmitBtn.textContent = "Update target";
        } else {
          quickAddHint.textContent = "New target for " + sym;
          qaSubmitBtn.textContent = "Save target";
        }
      }

      var ddBatchTickers = [];

      function parseTickersInput(raw) {
        var parts = String(raw || "").split(/[,\s;]+/);
        var seen = {};
        var out = [];
        for (var i = 0; i < parts.length; i++) {
          var t = parts[i].trim().toUpperCase();
          if (t && /^[A-Z0-9.=^/-]{1,20}$/.test(t) && !seen[t]) {
            seen[t] = true;
            out.push(t);
          }
        }
        return out;
      }

      function getEffectiveDeepDiveTickers() {
        var typed = parseTickersInput(deepDiveTicker.value);
        var seen = {};
        var merged = [];
        ddBatchTickers.concat(typed).forEach(function (t) {
          if (!seen[t]) {
            seen[t] = true;
            merged.push(t);
          }
        });
        return merged;
      }

      function renderDeepDiveBatchTray() {
        ddBatchChips.innerHTML = "";
        var total = getEffectiveDeepDiveTickers().length;
        if (ddBatchTickers.length > 0) {
          ddBatchWrap.classList.add("visible");
          ddBatchTickers.forEach(function (sym) {
            var chip = document.createElement("span");
            chip.className = "ticker-chip mono";
            chip.appendChild(document.createTextNode(sym));
            var rm = document.createElement("button");
            rm.type = "button";
            rm.className = "ticker-chip-remove";
            rm.textContent = "×";
            rm.title = "Remove " + sym;
            rm.addEventListener("click", function () {
              ddBatchTickers = ddBatchTickers.filter(function (x) { return x !== sym; });
              renderDeepDiveBatchTray();
              syncAnalyzeHandoff();
            });
            chip.appendChild(rm);
            ddBatchChips.appendChild(chip);
          });
        } else {
          ddBatchWrap.classList.remove("visible");
        }

        if (total > 4) {
          ddBatchHint.className = "batch-hint warn";
          ddBatchHint.textContent = total + " stocks selected — sweet spot is 2–3 companies per prompt (5+ risks shorter answers or JSON cutoff).";
        } else if (total === 4) {
          ddBatchHint.className = "batch-hint warn";
          ddBatchHint.textContent = "4 stocks selected — works well for large caps, though 2–3 companies per prompt is the sweet spot for maximum depth.";
        } else if (total > 1) {
          ddBatchHint.className = "batch-hint";
          ddBatchHint.textContent = total + " stocks selected · Right in the sweet spot (2–3 companies per prompt).";
        } else {
          ddBatchHint.className = "batch-hint";
          ddBatchHint.textContent = "Research 1 stock or batch multiple at once — sweet spot is 2–3 companies per prompt for full depth.";
        }

        if (total > 1) {
          runDeepDiveBtn.textContent = "Generate & copy prompt (" + total + " stocks)";
        } else {
          runDeepDiveBtn.textContent = "Generate & copy prompt";
        }
      }

      function addTickersToDeepDive(list) {
        var added = 0;
        list.forEach(function (sym) {
          if (ddBatchTickers.indexOf(sym) === -1) {
            ddBatchTickers.push(sym);
            added++;
          }
        });
        renderDeepDiveBatchTray();
        syncAnalyzeHandoff();
        return added;
      }

      addDeepDiveBatchBtn.addEventListener("click", function () {
        var parsed = parseTickersInput(deepDiveTicker.value);
        if (parsed.length === 0) {
          showToast("Type one or more tickers first (e.g. CPRT, NFLX)", "error");
          deepDiveTicker.focus();
          return;
        }
        addTickersToDeepDive(parsed);
        deepDiveTicker.value = "";
        deepDiveTicker.focus();
      });

      ddBatchClearBtn.addEventListener("click", function () {
        ddBatchTickers = [];
        renderDeepDiveBatchTray();
        syncAnalyzeHandoff();
      });

      ddBatchCompareBtn.addEventListener("click", function () {
        if (lastBatchSavedIds.length >= 2) {
          compareState.selectedIds = {};
          lastBatchSavedIds.forEach(function (id) {
            compareState.selectedIds[id] = true;
          });
          renderComparePicker();
        }
        navigate("compare");
      });

      function syncAnalyzeHandoff() {
        var list = getEffectiveDeepDiveTickers();
        if (list.length === 1) {
          var sym = list[0];
          analyzeHandoff.classList.add("visible");
          handoffText.textContent = "Done reviewing " + sym + " in Gemini? Save its target buy price.";
          handoffBtn.textContent = "Set target for " + sym + " →";
        } else {
          analyzeHandoff.classList.remove("visible");
        }
      }

      function openAnalyzeFor(symbol, companyName) {
        var clean = String(symbol || "").trim().toUpperCase();
        ddBatchTickers = [];
        ddBatchSavedBar.classList.remove("visible");
        deepDiveTicker.value = clean;
        qaSymbol.value = clean;
        var existing = findAlertBySymbol(clean);
        if (existing) {
          qaTarget.value = String(existing.target);
          qaDirection.value = existing.direction;
          qaLabel.value = existing.label || "";
          if (qaConvertToEur) qaConvertToEur.checked = Boolean(existing.convertToEur);
        } else if (companyName) {
          qaLabel.value = companyName;
          if (qaConvertToEur) qaConvertToEur.checked = false;
        }
        renderDeepDiveBatchTray();
        syncQuickAddHint();
        syncAnalyzeHandoff();
        navigate("analyze");
      }

      function openAnalyzeBatch(tickers, autoRun) {
        var cleanList = parseTickersInput(Array.isArray(tickers) ? tickers.join(",") : String(tickers || ""));
        if (cleanList.length === 0) {
          showToast("Select or add at least 1 company first", "error");
          return;
        }
        ddBatchSavedBar.classList.remove("visible");
        if (cleanList.length === 1) {
          ddBatchTickers = [];
          deepDiveTicker.value = cleanList[0];
          qaSymbol.value = cleanList[0];
        } else {
          ddBatchTickers = cleanList.slice();
          deepDiveTicker.value = "";
        }
        renderDeepDiveBatchTray();
        syncQuickAddHint();
        syncAnalyzeHandoff();
        navigate("analyze");
        if (autoRun) {
          startTask({
            action: "deep_dive",
            tickers: cleanList,
            ticker: cleanList[0],
            saveFile: false
          });
        }
      }

      function openTargetFor(symbol) {
        var clean = String(symbol || "").trim().toUpperCase();
        qaSymbol.value = clean;
        var existing = findAlertBySymbol(clean);
        if (existing) {
          qaTarget.value = String(existing.target);
          qaDirection.value = existing.direction;
          qaLabel.value = existing.label || "";
          if (qaConvertToEur) qaConvertToEur.checked = Boolean(existing.convertToEur);
        } else {
          qaTarget.value = "";
          if (qaConvertToEur) qaConvertToEur.checked = false;
        }
        syncQuickAddHint();
        navigate("watchlist");
        setTargetDrawer(true);
        setTimeout(function () { qaTarget.focus(); }, 60);
      }

      deepDiveTicker.addEventListener("input", function () {
        var list = parseTickersInput(deepDiveTicker.value);
        if (list.length === 1 && ddBatchTickers.length === 0) {
          qaSymbol.value = list[0];
          syncQuickAddHint();
        }
        renderDeepDiveBatchTray();
        syncAnalyzeHandoff();
      });

      qaSymbol.addEventListener("input", syncQuickAddHint);

      handoffBtn.addEventListener("click", function () {
        var list = getEffectiveDeepDiveTickers();
        openTargetFor(list[0] || deepDiveTicker.value);
      });

      // --- Pill Controls ---
      regionGroup.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-region]");
        if (!btn) return;
        state.region = btn.getAttribute("data-region");
        regionGroup.querySelectorAll(".pill-opt").forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
      });

      if (outputModeGroup) {
        outputModeGroup.addEventListener("click", function (e) {
          var btn = e.target.closest("button[data-mode]");
          if (!btn) return;
          state.mode = btn.getAttribute("data-mode");
          outputModeGroup.querySelectorAll(".pill-opt").forEach(function (b) {
            b.classList.toggle("active", b === btn);
          });
        });
      }

      if (bypassCacheToggle) {
        bypassCacheToggle.addEventListener("change", function () {
          if (bypassCacheLabel) {
            bypassCacheLabel.textContent = bypassCacheToggle.checked
              ? "Fresh data"
              : "Use cache";
          }
        });
      }

      // --- Progress Panel Mounting & Rendering ---
      var lastRenderedShowcaseKey = "";

      function syncProgressMount() {
        var p = state.lastProgress;
        if (!p || p.phase === "idle" || !p.action) {
          progressPanel.classList.remove("visible");
          if (progressPanel.parentNode !== sharedProgressStorage) {
            sharedProgressStorage.appendChild(progressPanel);
          }
          return;
        }

        var targetHost = null;
        if (p.action === "screen") targetHost = scanProgressHost;
        else if (p.action === "deep_dive") targetHost = analyzeProgressHost;
        else if (p.action === "alerts") targetHost = alertsProgressHost;

        if (targetHost && progressPanel.parentNode !== targetHost) {
          targetHost.appendChild(progressPanel);
        }
        if (targetHost) {
          progressPanel.classList.add("visible");
        }
      }

      // --- Scan Multi-Company Selection State (Stage 1 Passed & Stage 2 Shortlist) ---
      var scanPassedSel = { selected: {}, custom: [] };
      var stage2Sel = { selected: {}, custom: [] };
      var lastStage2ReportCache = null;

      function getCombinedSelection(selState, baseSymbols) {
        var seen = {};
        var out = [];
        baseSymbols.forEach(function (sym) {
          if (selState.selected[sym] && !seen[sym]) {
            seen[sym] = true;
            out.push(sym);
          }
        });
        selState.custom.forEach(function (sym) {
          if (!seen[sym]) {
            seen[sym] = true;
            out.push(sym);
          }
        });
        return out;
      }

      function buildBatchSelectionBar(selState, baseSymbols, onChange) {
        var bar = document.createElement("div");
        bar.className = "batch-toolbar";

        var selectedList = getCombinedSelection(selState, baseSymbols);
        var allBaseSelected =
          baseSymbols.length > 0 &&
          baseSymbols.every(function (s) { return Boolean(selState.selected[s]); });

        var top = document.createElement("div");
        top.className = "batch-toolbar-top";

        var left = document.createElement("div");
        left.className = "batch-toolbar-left";

        var selAllBtn = document.createElement("button");
        selAllBtn.type = "button";
        selAllBtn.className = "btn btn-ghost btn-sm";
        selAllBtn.textContent = allBaseSelected ? "Deselect all" : "Select all (" + baseSymbols.length + ")";
        selAllBtn.addEventListener("click", function () {
          if (allBaseSelected) {
            baseSymbols.forEach(function (s) { delete selState.selected[s]; });
          } else {
            baseSymbols.forEach(function (s) { selState.selected[s] = true; });
          }
          onChange();
        });
        left.appendChild(selAllBtn);

        if (selectedList.length > 0) {
          var clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "btn btn-ghost btn-sm";
          clearBtn.textContent = "Clear";
          clearBtn.addEventListener("click", function () {
            selState.selected = {};
            selState.custom = [];
            onChange();
          });
          left.appendChild(clearBtn);
        }

        // Inline "+ Add more" custom ticker control
        var addWrap = document.createElement("div");
        addWrap.className = "batch-add-inline";
        var addInput = document.createElement("input");
        addInput.type = "text";
        addInput.className = "mono";
        addInput.placeholder = "Add ticker...";
        addInput.setAttribute("aria-label", "Add extra ticker to deep-dive batch");
        addInput.autocomplete = "off";
        addInput.spellcheck = false;

        function commitExtra() {
          var parsed = parseTickersInput(addInput.value);
          if (parsed.length === 0) return;
          parsed.forEach(function (sym) {
            if (baseSymbols.indexOf(sym) >= 0) {
              selState.selected[sym] = true;
            } else if (selState.custom.indexOf(sym) === -1) {
              selState.custom.push(sym);
            }
          });
          addInput.value = "";
          onChange();
        }

        addInput.addEventListener("keydown", function (e) {
          if (e.key === "Enter") {
            e.preventDefault();
            commitExtra();
          }
        });

        var addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn-ghost btn-sm";
        addBtn.textContent = "+ Add more";
        addBtn.addEventListener("click", commitExtra);

        addWrap.appendChild(addInput);
        addWrap.appendChild(addBtn);
        left.appendChild(addWrap);

        var right = document.createElement("div");
        right.className = "batch-toolbar-right";

        var runBatchBtn = document.createElement("button");
        runBatchBtn.type = "button";
        runBatchBtn.className = "btn btn-primary btn-sm";
        runBatchBtn.disabled = selectedList.length === 0 || state.running;
        runBatchBtn.textContent =
          selectedList.length > 0
            ? "Deep-dive selected (" + selectedList.length + ") →"
            : "Select companies to deep-dive";
        runBatchBtn.addEventListener("click", function () {
          openAnalyzeBatch(selectedList, true);
        });
        right.appendChild(runBatchBtn);

        top.appendChild(left);
        top.appendChild(right);
        bar.appendChild(top);

        // Custom added chips + always-visible sweet-spot guidance
        var bottom = document.createElement("div");
        bottom.style.display = "flex";
        bottom.style.flexDirection = "column";
        bottom.style.gap = "6px";

        if (selState.custom.length > 0) {
          var tray = document.createElement("div");
          tray.className = "ticker-chip-tray";
          var lbl = document.createElement("span");
          lbl.className = "batch-hint";
          lbl.textContent = "Added extra:";
          tray.appendChild(lbl);
          selState.custom.forEach(function (sym) {
            var chip = document.createElement("span");
            chip.className = "ticker-chip custom mono";
            chip.appendChild(document.createTextNode(sym));
            var rm = document.createElement("button");
            rm.type = "button";
            rm.className = "ticker-chip-remove";
            rm.textContent = "×";
            rm.title = "Remove " + sym;
            rm.addEventListener("click", function () {
              selState.custom = selState.custom.filter(function (x) { return x !== sym; });
              onChange();
            });
            chip.appendChild(rm);
            tray.appendChild(chip);
          });
          bottom.appendChild(tray);
        }

        var hint = document.createElement("span");
        if (selectedList.length > 4) {
          hint.className = "batch-hint warn";
          hint.textContent =
            selectedList.length + " selected (" + selectedList.join(", ") + ") — sweet spot is 2–3 companies per prompt (5+ risks shorter answers or JSON cutoff).";
        } else if (selectedList.length === 4) {
          hint.className = "batch-hint warn";
          hint.textContent =
            "4 selected (" + selectedList.join(", ") + ") — works well, though 2–3 companies per prompt is the sweet spot for maximum depth.";
        } else if (selectedList.length > 1) {
          hint.className = "batch-hint";
          hint.textContent =
            selectedList.length + " selected: " + selectedList.join(", ") + " · Right in the sweet spot (2–3 companies per prompt).";
        } else if (selectedList.length === 1) {
          hint.className = "batch-hint";
          hint.textContent =
            "1 selected: " + selectedList[0] + " · Tip: sweet spot for batch research is 2–3 companies per prompt.";
        } else {
          hint.className = "batch-hint";
          hint.textContent =
            "Select companies to research together — sweet spot is 2–3 companies per prompt for full depth.";
        }
        bottom.appendChild(hint);
        bar.appendChild(bottom);

        return bar;
      }

      function renderPassedCompanyCard(c, isSelected, onToggleSelect) {
        var card = document.createElement("div");
        card.className = "company-card selectable" + (isSelected ? " selected" : "");

        var top = document.createElement("div");
        top.className = "cc-top";

        var left = document.createElement("div");
        left.className = "cc-sym-wrap";

        var chk = document.createElement("span");
        chk.className = "select-check" + (isSelected ? " checked" : "");
        chk.textContent = "✓";
        chk.setAttribute("role", "checkbox");
        chk.setAttribute("aria-checked", isSelected ? "true" : "false");
        left.appendChild(chk);

        var sym = document.createElement("span");
        sym.className = "cc-sym mono";
        sym.textContent = c.symbol;
        left.appendChild(sym);

        if (c.region) {
          var reg = document.createElement("span");
          reg.className = "cc-region";
          reg.textContent = c.region;
          left.appendChild(reg);
        }

        var analyzeBtn = document.createElement("button");
        analyzeBtn.type = "button";
        analyzeBtn.className = "btn btn-ghost btn-sm";
        analyzeBtn.textContent = "Deep-dive →";
        analyzeBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          openAnalyzeFor(c.symbol, c.name);
        });

        card.addEventListener("click", function () {
          if (onToggleSelect) onToggleSelect(c.symbol);
        });

        top.appendChild(left);
        top.appendChild(analyzeBtn);
        card.appendChild(top);

        if (c.name) {
          var name = document.createElement("div");
          name.className = "cc-name";
          name.textContent = c.name;
          name.title = c.name;
          card.appendChild(name);
        }

        if (c.roic || c.oeYield || c.price) {
          var stats = document.createElement("div");
          stats.className = "cc-stats mono";
          if (c.roic) {
            var s1 = document.createElement("span");
            s1.innerHTML = "ROIC <strong></strong>";
            s1.querySelector("strong").textContent = c.roic;
            stats.appendChild(s1);
          }
          if (c.oeYield) {
            var s2 = document.createElement("span");
            s2.innerHTML = "OE <strong></strong>";
            s2.querySelector("strong").textContent = c.oeYield;
            stats.appendChild(s2);
          }
          if (c.price) {
            var s3 = document.createElement("span");
            s3.textContent = c.price;
            stats.appendChild(s3);
          }
          card.appendChild(stats);
        }

        return card;
      }

      function renderCheckedAlertCard(item) {
        var card = document.createElement("div");
        card.className = "alert-check-card" + (item.hit ? " hit" : "");

        var top = document.createElement("div");
        top.className = "acc-top";
        var name = document.createElement("span");
        name.className = "acc-name";
        name.textContent = item.name;
        var price = document.createElement("span");
        price.className = "acc-price mono";
        price.textContent = item.price.toFixed(2);
        top.appendChild(name);
        top.appendChild(price);

        var sub = document.createElement("div");
        sub.className = "acc-sub mono";
        var tgt = document.createElement("span");
        tgt.textContent = (item.direction === "below" ? "↓ " : "↑ ") + item.target;
        var st = document.createElement("span");
        if (item.hit) {
          st.className = "acc-hit";
          st.textContent = "TRIGGERED";
        } else {
          var sign = item.gapPct >= 0 ? "+" : "";
          st.textContent = sign + item.gapPct.toFixed(1) + "% vs target";
        }
        sub.appendChild(tgt);
        sub.appendChild(st);

        card.appendChild(top);
        card.appendChild(sub);
        return card;
      }

      function renderPassedShowcase(passedCompanies, phase) {
        showcaseBody.innerHTML = "";
        var baseSyms = passedCompanies.map(function (c) { return c.symbol; });
        var bar = buildBatchSelectionBar(scanPassedSel, baseSyms, function () {
          renderPassedShowcase(passedCompanies, phase);
        });
        showcaseBody.appendChild(bar);

        var grid = document.createElement("div");
        grid.className = "company-cards";
        passedCompanies.forEach(function (c) {
          var isSel = Boolean(scanPassedSel.selected[c.symbol]);
          grid.appendChild(
            renderPassedCompanyCard(c, isSel, function (sym) {
              if (scanPassedSel.selected[sym]) delete scanPassedSel.selected[sym];
              else scanPassedSel.selected[sym] = true;
              renderPassedShowcase(passedCompanies, phase);
            })
          );
        });
        showcaseBody.appendChild(grid);
      }

      function renderProgress(p) {
        var wasRunning = state.lastPhase === "running";
        state.lastPhase = p.phase;
        state.lastProgress = p;
        state.running = p.phase === "running";
        state.runningAction = p.action || null;

        syncProgressMount();

        // Run triggers & stop button
        stopBtn.disabled = !state.running;
        document.querySelectorAll("[data-run-trigger]").forEach(function (btn) {
          btn.disabled = state.running;
        });

        // Saved Checkpoint Resume Banner
        if (!state.running && p.checkpoint) {
          var cp = p.checkpoint;
          var pctSaved = Math.round((cp.nextIndex / Math.max(1, cp.total)) * 100);
          resumeBannerText.textContent =
            "Saved " + cp.regionLabel + " scan at " + cp.nextIndex + " / " + cp.total +
            " (" + pctSaved + "%, " + cp.passedCount + " passed" +
            (cp.includeDividends ? ", incl. dividends" : "") + ")";
          resumeBanner.classList.add("visible");
        } else {
          resumeBanner.classList.remove("visible");
        }

        // Menu mini-runner banner
        if (state.running) {
          miniRunner.classList.add("visible");
          miniRunnerTitle.textContent = p.headline || "Running...";
          miniRunnerSub.textContent = p.detail || "Click to view progress";
          miniRunnerPct.textContent = typeof p.percent === "number" ? p.percent + "%" : "Working";
        } else {
          miniRunner.classList.remove("visible");
        }

        // Progress card state (only update className when changed to avoid re-triggering animations)
        var nextPanelClass = "progress-panel" + (p.phase !== "idle" && p.action ? " visible" : "") + " phase-" + p.phase;
        if (progressPanel.className !== nextPanelClass) {
          progressPanel.className = nextPanelClass;
        }
        var chipLabels = {
          idle: "Ready",
          running: "Currently doing",
          done: "Completed",
          cancelled: "Stopped",
          error: "Error"
        };
        var nextChipClass = "phase-chip " + p.phase;
        if (phaseChip.className !== nextChipClass) {
          phaseChip.className = nextChipClass;
        }
        phaseChip.textContent = chipLabels[p.phase] || "Ready";
        progHeadline.textContent = p.headline || "";
        progDetail.textContent = p.detail || "";

        // Elapsed timer
        if (state.running && p.startedAt) {
          state.runningStartedAt = p.startedAt;
          progTimer.textContent = formatElapsed(Date.now() - state.runningStartedAt);
          if (!state.timerInterval) {
            state.timerInterval = setInterval(function () {
              progTimer.textContent = formatElapsed(Date.now() - state.runningStartedAt);
            }, 500);
          }
        } else {
          if (state.timerInterval) {
            clearInterval(state.timerInterval);
            state.timerInterval = null;
          }
          progTimer.textContent = p.durationMs !== null ? formatElapsed(p.durationMs) : "00:00";
        }

        // Loading bar (preserve running sheen animation smoothly)
        var isIndeterminate = p.phase === "running" && p.percent === null;
        var nextFillClass = "loading-fill " + p.phase + (isIndeterminate ? " indeterminate" : "");
        if (progressFill.className !== nextFillClass) {
          progressFill.className = nextFillClass;
        }
        if (isIndeterminate) {
          progressFill.style.width = "34%";
          progressCaption.textContent = "Working...";
          progressPct.textContent = "In progress";
          progressBar.removeAttribute("aria-valuenow");
        } else {
          var pct = typeof p.percent === "number" ? Math.max(0, Math.min(100, p.percent)) : 0;
          progressFill.style.width = pct + "%";
          progressCaption.textContent =
            p.phase === "done" ? "Complete" :
            p.phase === "cancelled" ? "Stopped" :
            p.phase === "error" ? "Halted" : "Progress";
          progressPct.textContent = pct + "%";
          progressBar.setAttribute("aria-valuenow", String(pct));
        }

        // Telemetry (update values in place when labels match)
        var metrics = Array.isArray(p.metrics) ? p.metrics : [];
        if (metrics.length > 0) {
          telemetryGrid.style.display = "grid";
          var existingPills = telemetryGrid.children;
          var sameShape = existingPills.length === metrics.length;
          if (sameShape) {
            for (var mi = 0; mi < metrics.length; mi++) {
              if (existingPills[mi].getAttribute("data-label") !== metrics[mi].label) {
                sameShape = false;
                break;
              }
            }
          }
          if (sameShape) {
            for (var mj = 0; mj < metrics.length; mj++) {
              var valEl = existingPills[mj].querySelector(".metric-value");
              var toneClass = "metric-value mono" + (metrics[mj].tone && metrics[mj].tone !== "normal" ? " tone-" + metrics[mj].tone : "");
              if (valEl.className !== toneClass) valEl.className = toneClass;
              if (valEl.textContent !== metrics[mj].value) valEl.textContent = metrics[mj].value;
            }
          } else {
            telemetryGrid.innerHTML = "";
            metrics.forEach(function (m) {
              var pill = document.createElement("div");
              pill.className = "metric-pill";
              pill.setAttribute("data-label", m.label);
              var lbl = document.createElement("span");
              lbl.className = "metric-label";
              lbl.textContent = m.label;
              var val = document.createElement("span");
              val.className = "metric-value mono" + (m.tone && m.tone !== "normal" ? " tone-" + m.tone : "");
              val.textContent = m.value;
              pill.appendChild(lbl);
              pill.appendChild(val);
              telemetryGrid.appendChild(pill);
            });
          }
        } else {
          telemetryGrid.style.display = "none";
          telemetryGrid.innerHTML = "";
        }

        // Passed Companies / Checked Alerts Showcase (only re-render cards when items actually change)
        var passedCompanies = Array.isArray(p.passedCompanies) ? p.passedCompanies : [];
        var checkedAlerts = Array.isArray(p.checkedAlerts) ? p.checkedAlerts : [];

        if (p.action === "screen" && (p.phase === "running" || p.phase === "done" || p.phase === "cancelled")) {
          showcase.classList.add("visible");
          var count = Math.max(Number(p.passedCount || 0), passedCompanies.length);
          showcaseTitle.firstChild.textContent = "Passed companies ";
          showcaseBadge.textContent = String(count);

          if (passedCompanies.length > 0) {
            showcaseNote.textContent =
              p.phase === "running"
                ? "Live matches — select companies or click Deep-dive on any match"
                : "Select companies to research together, or click Deep-dive on any survivor";
            var screenKey = "screen:" + p.phase + ":" + passedCompanies.map(function (c) { return c.symbol; }).join(",");
            if (lastRenderedShowcaseKey !== screenKey) {
              lastRenderedShowcaseKey = screenKey;
              renderPassedShowcase(passedCompanies, p.phase);
            }
          } else if (p.phase === "running") {
            showcaseNote.textContent = "Watching for companies that pass every filter...";
            if (lastRenderedShowcaseKey !== "screen:empty") {
              lastRenderedShowcaseKey = "screen:empty";
              showcaseBody.innerHTML = "";
            }
          } else {
            showcaseNote.textContent = "No companies passed every threshold in this scan.";
            if (lastRenderedShowcaseKey !== "screen:none") {
              lastRenderedShowcaseKey = "screen:none";
              showcaseBody.innerHTML = "";
            }
          }
        } else if (p.action === "alerts" && checkedAlerts.length > 0) {
          showcase.classList.add("visible");
          showcaseTitle.firstChild.textContent = "Live watchlist snapshot ";
          showcaseBadge.textContent = String(checkedAlerts.length);
          showcaseNote.textContent = "Latest prices compared against your targets";
          var alertsKey = "alerts:" + checkedAlerts.map(function (a) { return a.name + ":" + a.price; }).join(",");
          if (lastRenderedShowcaseKey !== alertsKey) {
            lastRenderedShowcaseKey = alertsKey;
            showcaseBody.innerHTML = "";
            var aGrid = document.createElement("div");
            aGrid.className = "alert-cards";
            checkedAlerts.forEach(function (item) {
              aGrid.appendChild(renderCheckedAlertCard(item));
            });
            showcaseBody.appendChild(aGrid);
          }
        } else {
          showcase.classList.remove("visible");
          if (lastRenderedShowcaseKey !== "") {
            lastRenderedShowcaseKey = "";
            showcaseBody.innerHTML = "";
          }
        }

        // Skipped Tickers (No Data) Disclosure
        var skippedTickers = Array.isArray(p.skippedTickers) ? p.skippedTickers : [];
        lastSkippedTickers = skippedTickers;
        if (p.action === "screen" && skippedTickers.length > 0) {
          skippedPanel.classList.add("visible");
          skippedToggleLabel.textContent =
            skippedTickers.length +
            (skippedTickers.length === 1 ? " company" : " companies") +
            " skipped (no data after fallback) — click to inspect";
          var skKey = skippedTickers.map(function (s) { return s.symbol; }).join(",");
          if (lastRenderedSkippedKey !== skKey) {
            lastRenderedSkippedKey = skKey;
            skippedGrid.innerHTML = "";
            skippedTickers.forEach(function (item) {
              skippedGrid.appendChild(renderSkippedChipCard(item));
            });
          }
        } else {
          skippedPanel.classList.remove("visible");
          skippedPanel.classList.remove("open");
          skippedToggleBtn.setAttribute("aria-expanded", "false");
          if (lastRenderedSkippedKey !== "") {
            lastRenderedSkippedKey = "";
            skippedGrid.innerHTML = "";
          }
        }

        // Copy result button
        copyResultBtn.disabled = !p.hasResult;
        copyResultBtn.textContent = p.resultButtonLabel || "Copy prompt & results";
        copyResultBtn.title = p.resultMeta || "";

        if (wasRunning && p.phase === "done") {
          showToast(p.headline);
          if (p.action === "screen") {
            loadLastScanSkipped();
            loadSettings();
            if (!state.settings || state.settings.notifications.soundOnScanComplete) {
              playCompletionChime();
            }
          } else if (p.action === "alerts") {
            loadAlerts();
          }
        } else if (wasRunning && p.phase === "cancelled") {
          showToast("Operation stopped", "info");
        } else if (wasRunning && p.phase === "error") {
          showToast(p.detail || "Operation failed", "error");
        }
      }

      // --- Completion Chime (Web Audio API, zero dependencies) ---
      function playCompletionChime() {
        try {
          var AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (!AudioCtx) return;
          var ctx = new AudioCtx();
          var now = ctx.currentTime;
          var notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5
          notes.forEach(function (freq, idx) {
            var osc = ctx.createOscillator();
            var gain = ctx.createGain();
            osc.type = "triangle";
            osc.frequency.setValueAtTime(freq, now + idx * 0.13);
            gain.gain.setValueAtTime(0.0001, now + idx * 0.13);
            gain.gain.exponentialRampToValueAtTime(0.16, now + idx * 0.13 + 0.025);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.13 + 0.36);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.13);
            osc.stop(now + idx * 0.13 + 0.38);
          });
          setTimeout(function () {
            try { ctx.close(); } catch (e) {}
          }, 900);
        } catch (e) {}
      }

      // --- API Helpers ---
      async function apiJson(url, options) {
        var opts = Object.assign({}, options || {});
        var headers = Object.assign({ "X-Stonks-Client": "1" }, opts.headers || {});
        opts.headers = headers;
        var res;
        try {
          res = await fetch(url, opts);
        } catch (netErr) {
          throw new Error("App isn't running — reopen Stonks to reconnect.");
        }
        var data = null;
        try { data = await res.json(); } catch (e) {}
        if (!res.ok) {
          throw new Error((data && data.error) || "Request failed (" + res.status + ")");
        }
        return data;
      }

      async function startTask(payload) {
        try {
          await apiJson("/api/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      includeDividendsToggle.addEventListener("change", function () {
        dividendsToggleLabel.textContent = includeDividendsToggle.checked
          ? "Include dividends"
          : "Exclude dividends";
      });

      runScanBtn.addEventListener("click", function () {
        startTask({
          action: "screen",
          region: state.region,
          mode: state.mode,
          includeDividends: includeDividendsToggle.checked,
          noCache: Boolean(bypassCacheToggle && bypassCacheToggle.checked)
        });
      });

      resumeScanBtn.addEventListener("click", function () {
        startTask({
          action: "screen",
          resume: true,
          mode: state.mode,
          noCache: Boolean(bypassCacheToggle && bypassCacheToggle.checked)
        });
      });

      discardCheckpointBtn.addEventListener("click", async function () {
        try {
          await apiJson("/api/checkpoint", { method: "DELETE" });
          showToast("Discarded saved scan checkpoint", "info");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      deepDiveForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var list = getEffectiveDeepDiveTickers();
        if (list.length === 0) {
          showToast("Enter one or more stock tickers first", "error");
          deepDiveTicker.focus();
          return;
        }
        if (list.length === 1) {
          deepDiveTicker.value = list[0];
          qaSymbol.value = list[0];
          syncQuickAddHint();
        } else {
          ddBatchTickers = list.slice();
          deepDiveTicker.value = "";
          renderDeepDiveBatchTray();
        }
        syncAnalyzeHandoff();
        startTask({
          action: "deep_dive",
          tickers: list,
          ticker: list[0],
          saveFile: false
        });
      });

      runAlertsBtn.addEventListener("click", function () {
        startTask({ action: "alerts" });
      });

      stopBtn.addEventListener("click", async function () {
        stopBtn.disabled = true;
        try {
          await apiJson("/api/cancel", { method: "POST" });
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      copyResultBtn.addEventListener("click", async function () {
        try {
          var res = await apiJson("/api/copy-result", { method: "POST" });
          if (res.text && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(res.text).catch(function () {});
          }
          var cleanLabel = String(res.label || "results").replace(/^Copy\s+/i, "");
          showToast("Copied " + cleanLabel + " to clipboard!");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      // --- Watchlist & Set Target ---
      quickAddForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var symbol = qaSymbol.value.trim().toUpperCase();
        var target = Number(qaTarget.value);
        var direction = qaDirection.value;
        var label = qaLabel.value.trim();

        if (!symbol || !Number.isFinite(target) || target <= 0) {
          showToast("Enter a valid ticker and positive target price", "error");
          return;
        }

        try {
          var res = await apiJson("/api/alerts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbol: symbol,
              label: label,
              target: target,
              direction: direction,
              convertToEur: Boolean(qaConvertToEur && qaConvertToEur.checked)
            })
          });
          state.alerts = res.alerts;
          renderAlerts();
          syncQuickAddHint();
          showToast(
            (res.action === "updated" ? "Updated " : "Saved ") +
            res.alert.symbol + " (" + res.alert.direction + " " + res.alert.target + ")"
          );
          qaSymbol.value = "";
          qaTarget.value = "";
          qaLabel.value = "";
          if (qaConvertToEur) qaConvertToEur.checked = false;
          setTargetDrawer(false);
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      var alertsLastSp500 = document.getElementById("alertsLastSp500");
      var alertsLastFg = document.getElementById("alertsLastFg");
      var alertsLastCheckedHint = document.getElementById("alertsLastCheckedHint");
      var refreshLivePricesBtn = document.getElementById("refreshLivePricesBtn");
      var watchlistSortSelect = document.getElementById("watchlistSortSelect");

      if (watchlistSortSelect) {
        watchlistSortSelect.addEventListener("change", function () {
          state.watchlistSort = watchlistSortSelect.value || "default";
          renderAlerts();
        });
      }

      function getSortedAlerts(list) {
        var copy = list.slice();
        if (state.watchlistSort === "symbol") {
          copy.sort(function (a, b) {
            return String(a.symbol || "").localeCompare(String(b.symbol || ""));
          });
          return copy;
        }
        if (state.watchlistSort === "closest") {
          var score = function (item) {
            if (!item.lastQuote || !Number.isFinite(Number(item.lastQuote.price))) {
              return { bucket: 2, dist: Infinity };
            }
            var price = Number(item.lastQuote.price);
            var target = Number(item.target);
            if (!Number.isFinite(target) || target <= 0) {
              return { bucket: 2, dist: Infinity };
            }
            var isHit =
              (item.direction === "below" && price <= target) ||
              (item.direction === "above" && price >= target);
            var dist =
              item.direction === "below"
                ? (price - target) / target
                : (target - price) / target;
            return { bucket: isHit ? 0 : 1, dist: dist };
          };
          copy.sort(function (a, b) {
            var sa = score(a);
            var sb = score(b);
            if (sa.bucket !== sb.bucket) return sa.bucket - sb.bucket;
            return sa.dist - sb.dist;
          });
        }
        return copy;
      }

      function buildSparklineSvg(points, target) {
        var w = 76;
        var h = 22;
        var pad = 2;
        var vals = points.filter(function (v) { return typeof v === "number" && Number.isFinite(v); });
        if (vals.length < 2) return null;

        var min = Math.min.apply(null, vals);
        var max = Math.max.apply(null, vals);
        var tNum = Number(target);
        var showTargetLine = Number.isFinite(tNum) && tNum >= min && tNum <= max;
        var span = max - min || 1;
        var toY = function (v) { return (pad + (1 - (v - min) / span) * (h - pad * 2)).toFixed(1); };
        var stepX = (w - pad * 2) / (vals.length - 1);

        var coords = vals.map(function (v, idx) {
          return (pad + idx * stepX).toFixed(1) + "," + toY(v);
        }).join(" ");

        var ns = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 " + w + " " + h);
        svg.setAttribute("class", "sparkline-svg");
        svg.setAttribute("aria-label", "3-month price trend");

        if (showTargetLine) {
          var tLine = document.createElementNS(ns, "line");
          tLine.setAttribute("x1", String(pad));
          tLine.setAttribute("x2", String(w - pad));
          tLine.setAttribute("y1", toY(tNum));
          tLine.setAttribute("y2", toY(tNum));
          tLine.setAttribute("stroke", "rgba(227, 170, 58, 0.65)");
          tLine.setAttribute("stroke-width", "1");
          tLine.setAttribute("stroke-dasharray", "2,2");
          svg.appendChild(tLine);
        }

        var poly = document.createElementNS(ns, "polyline");
        var isUp = vals[vals.length - 1] >= vals[0];
        poly.setAttribute("fill", "none");
        poly.setAttribute("stroke", isUp ? "#2fb37c" : "#f06e75");
        poly.setAttribute("stroke-width", "1.6");
        poly.setAttribute("stroke-linejoin", "round");
        poly.setAttribute("stroke-linecap", "round");
        poly.setAttribute("points", coords);
        svg.appendChild(poly);

        return svg;
      }

      function renderMarketPulse(pulse) {
        if (!alertsLastSp500 || !alertsLastFg) return;
        if (!pulse) {
          alertsLastSp500.textContent = "Not checked yet";
          alertsLastFg.textContent = "Not checked yet";
          return;
        }
        if (pulse.sp500 && Number.isFinite(Number(pulse.sp500.latest))) {
          var chg = Number(pulse.sp500.change1dPct);
          var sign = chg >= 0 ? "+" : "";
          alertsLastSp500.textContent = Number(pulse.sp500.latest).toFixed(2) + " (" + sign + chg.toFixed(2) + "%)";
        } else {
          alertsLastSp500.textContent = "Unavailable";
        }
        if (pulse.fearAndGreed && Number.isFinite(Number(pulse.fearAndGreed.score))) {
          alertsLastFg.textContent = Number(pulse.fearAndGreed.score).toFixed(0) + " · " + String(pulse.fearAndGreed.rating || "");
        } else {
          alertsLastFg.textContent = "Unavailable";
        }
        if (alertsLastCheckedHint && pulse.checkedAt) {
          var dt = formatHumanDate(pulse.checkedAt);
          if (dt) alertsLastCheckedHint.textContent = "Last market pulse: " + dt + ". Run check again to refresh and send Discord alerts on trigger.";
        }
      }

      async function loadAlerts() {
        try {
          var data = await apiJson("/api/alerts");
          state.alerts = data.alerts || [];
          renderMarketPulse(data.lastMarketPulse || null);
          renderAlerts();
          syncQuickAddHint();
        } catch (err) {
          alertsTbody.innerHTML = "";
          var tr = document.createElement("tr");
          var td = document.createElement("td");
          td.colSpan = 5;
          td.className = "empty-state";
          td.textContent = "Could not load watchlist: " + err.message;
          tr.appendChild(td);
          alertsTbody.appendChild(tr);
        }
      }

      async function refreshWatchlistLivePrices(silent) {
        if (state.refreshingLivePrices) return;
        if (!state.alerts || state.alerts.length === 0) return;
        state.refreshingLivePrices = true;
        if (refreshLivePricesBtn) {
          refreshLivePricesBtn.disabled = true;
          refreshLivePricesBtn.textContent = "↻ Updating...";
        }
        try {
          var res = await apiJson("/api/alerts/refresh-prices", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}"
          });
          state.alerts = res.alerts || state.alerts;
          renderAlerts();
          if (!silent) {
            showToast("Refreshed live prices for " + (res.refreshedCount || 0) + " stock(s)!");
          }
        } catch (err) {
          if (!silent) {
            showToast(err.message, "error");
          }
        } finally {
          state.refreshingLivePrices = false;
          if (refreshLivePricesBtn) {
            refreshLivePricesBtn.disabled = false;
            refreshLivePricesBtn.textContent = "↻ Live prices";
          }
        }
      }

      if (refreshLivePricesBtn) {
        refreshLivePricesBtn.addEventListener("click", function () {
          refreshWatchlistLivePrices(false);
        });
      }

      // --- Watchlist Share / Export / Drag & Drop / Copy-Paste with Smart Merge ---
      var mergeState = {
        sourceLabel: "",
        preview: null,
        mode: "merge",
        preset: "new_only",
        selectedNew: {},
        selectedConflicts: {},
        selectedIdentical: {}
      };

      function formatAlertTargetBrief(item) {
        var dir = item.direction === "above" ? "↑ " : "↓ ";
        var cur = item.convertToEur ? " EUR" : "";
        return dir + String(item.target) + cur;
      }

      function clearWatchlistMergePreview() {
        mergeState.sourceLabel = "";
        mergeState.preview = null;
        mergeState.mode = "merge";
        mergeState.preset = "new_only";
        mergeState.selectedNew = {};
        mergeState.selectedConflicts = {};
        mergeState.selectedIdentical = {};
        if (watchlistMergePreview) watchlistMergePreview.style.display = "none";
        if (mergePreviewBody) mergePreviewBody.innerHTML = "";
        if (mergeReplaceWarning) mergeReplaceWarning.style.display = "none";
      }

      function getSelectedMergePayload() {
        var p = mergeState.preview;
        if (!p) return { items: [], newCount: 0, updateCount: 0, keepIdenticalCount: 0 };
        var items = [];
        var newCount = 0;
        var updateCount = 0;
        var keepIdenticalCount = 0;

        (p.added || []).forEach(function (item) {
          if (mergeState.selectedNew[item.symbol]) {
            items.push(item);
            newCount++;
          }
        });
        (p.conflicts || []).forEach(function (c) {
          if (mergeState.selectedConflicts[c.symbol]) {
            items.push(c.incoming);
            updateCount++;
          } else if (mergeState.mode === "replace") {
            items.push(c.current);
          }
        });
        (p.identical || []).forEach(function (item) {
          if (mergeState.mode === "replace") {
            if (mergeState.selectedIdentical[item.symbol]) {
              items.push(item);
              keepIdenticalCount++;
            }
          }
        });

        return {
          items: items,
          newCount: newCount,
          updateCount: updateCount,
          keepIdenticalCount: keepIdenticalCount
        };
      }

      function updateMergeFooterAndPresets() {
        var p = mergeState.preview;
        if (!p) return;

        if (mergePresetNewBtn) mergePresetNewBtn.classList.toggle("active", mergeState.preset === "new_only");
        if (mergePresetAllBtn) mergePresetAllBtn.classList.toggle("active", mergeState.preset === "add_and_update");
        if (mergePresetReplaceBtn) mergePresetReplaceBtn.classList.toggle("active", mergeState.preset === "replace");

        var sel = getSelectedMergePayload();

        if (mergeReplaceWarning) {
          if (mergeState.mode === "replace") {
            var keepSyms = {};
            sel.items.forEach(function (it) { keepSyms[String(it.symbol || "").toUpperCase()] = true; });
            var droppedSyms = [];
            (state.alerts || []).forEach(function (cur) {
              var sym = String(cur.symbol || "").toUpperCase();
              if (sym && !keepSyms[sym]) droppedSyms.push(sym);
            });
            if (droppedSyms.length > 0) {
              var shownSyms = droppedSyms.slice(0, 6).join(", ") + (droppedSyms.length > 6 ? ", …" : "");
              mergeReplaceWarning.style.display = "block";
              mergeReplaceWarning.textContent =
                "Warning: Replace mode will remove " + droppedSyms.length +
                " stock" + (droppedSyms.length === 1 ? "" : "s") +
                " (" + shownSyms + ") from your current watchlist.";
            } else {
              mergeReplaceWarning.style.display = "none";
            }
          } else {
            mergeReplaceWarning.style.display = "none";
          }
        }

        if (applyWatchlistMergeBtn) {
          if (mergeState.mode === "replace") {
            applyWatchlistMergeBtn.disabled = sel.items.length === 0;
            applyWatchlistMergeBtn.textContent =
              sel.items.length > 0
                ? "Replace watchlist (" + sel.items.length + ")"
                : "Select at least 1 stock";
            applyWatchlistMergeBtn.className = "btn btn-danger-solid btn-sm";
          } else {
            var totalChanges = sel.newCount + sel.updateCount;
            applyWatchlistMergeBtn.disabled = totalChanges === 0;
            if (totalChanges === 0) {
              applyWatchlistMergeBtn.textContent = "No changes selected";
            } else {
              var parts = [];
              if (sel.newCount > 0) parts.push(sel.newCount + " new");
              if (sel.updateCount > 0) parts.push(sel.updateCount + " update" + (sel.updateCount === 1 ? "" : "s"));
              applyWatchlistMergeBtn.textContent = "Apply merge (" + parts.join(", ") + ")";
            }
            applyWatchlistMergeBtn.className = "btn btn-gold btn-sm";
          }
        }

        if (mergeSelectionHint) {
          if (mergeState.mode === "replace") {
            mergeSelectionHint.textContent = "Your watchlist will contain " + sel.items.length + " selected stock(s).";
          } else if ((p.added || []).length === 0 && (p.conflicts || []).length === 0) {
            mergeSelectionHint.textContent = "Everything in this import already matches your watchlist.";
          } else {
            mergeSelectionHint.textContent =
              sel.newCount + " to add · " + sel.updateCount + " to update · " +
              ((p.conflicts || []).length - sel.updateCount) + " kept as yours";
          }
        }
      }

      function applyMergePreset(preset) {
        var p = mergeState.preview;
        if (!p) return;
        mergeState.preset = preset;
        mergeState.mode = preset === "replace" ? "replace" : "merge";
        mergeState.selectedNew = {};
        mergeState.selectedConflicts = {};
        mergeState.selectedIdentical = {};

        (p.added || []).forEach(function (item) {
          mergeState.selectedNew[item.symbol] = true;
        });
        (p.conflicts || []).forEach(function (c) {
          mergeState.selectedConflicts[c.symbol] = preset === "add_and_update" || preset === "replace";
        });
        (p.identical || []).forEach(function (item) {
          mergeState.selectedIdentical[item.symbol] = true;
        });

        renderMergePreview();
      }

      function renderMergePreview() {
        var p = mergeState.preview;
        if (!p || !watchlistMergePreview || !mergePreviewBody) return;

        watchlistMergePreview.style.display = "flex";
        if (mergePreviewSource) {
          mergePreviewSource.textContent = mergeState.sourceLabel || "Import preview";
        }
        if (mergePreviewSkipped) {
          if (p.skippedInvalid > 0) {
            mergePreviewSkipped.style.display = "inline";
            mergePreviewSkipped.textContent = "(" + p.skippedInvalid + " invalid skipped)";
          } else {
            mergePreviewSkipped.style.display = "none";
          }
        }

        var added = p.added || [];
        var conflicts = p.conflicts || [];
        var identical = p.identical || [];
        if (mergePreviewSummary) {
          mergePreviewSummary.textContent =
            added.length + " new · " +
            conflicts.length + " conflict" + (conflicts.length === 1 ? "" : "s") + " · " +
            identical.length + " already identical";
        }

        mergePreviewBody.innerHTML = "";

        // 1. New stocks
        if (added.length > 0) {
          var newSec = document.createElement("div");
          newSec.className = "merge-section";
          var newHead = document.createElement("div");
          newHead.className = "merge-section-head";
          newHead.textContent = "New stocks (" + added.length + ")";
          newSec.appendChild(newHead);

          added.forEach(function (item) {
            var checked = Boolean(mergeState.selectedNew[item.symbol]);
            var row = document.createElement("label");
            row.className = "merge-item-row" + (checked ? " selected-new" : "");

            var chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = checked;
            chk.addEventListener("change", function () {
              mergeState.selectedNew[item.symbol] = chk.checked;
              row.classList.toggle("selected-new", chk.checked);
              tag.className = "merge-status-tag " + (chk.checked ? "add" : "keep");
              tag.textContent = chk.checked ? "Will add" : "Skip";
              updateMergeFooterAndPresets();
            });

            var main = document.createElement("div");
            main.className = "merge-item-main";
            var title = document.createElement("div");
            title.className = "merge-item-title";
            var symEl = document.createElement("strong");
            symEl.className = "mono";
            symEl.textContent = item.symbol;
            title.appendChild(symEl);
            if (item.label && item.label !== item.symbol) {
              var lblEl = document.createElement("span");
              lblEl.style.color = "var(--ink-secondary)";
              lblEl.textContent = item.label;
              title.appendChild(lblEl);
            }
            var detail = document.createElement("div");
            detail.className = "merge-diff mono";
            detail.textContent = formatAlertTargetBrief(item);
            main.appendChild(title);
            main.appendChild(detail);

            var tag = document.createElement("span");
            tag.className = "merge-status-tag " + (checked ? "add" : "keep");
            tag.textContent = checked ? "Will add" : "Skip";

            row.appendChild(chk);
            row.appendChild(main);
            row.appendChild(tag);
            newSec.appendChild(row);
          });
          mergePreviewBody.appendChild(newSec);
        }

        // 2. Conflicts (same symbol, different target/direction/EUR/label)
        if (conflicts.length > 0) {
          var confSec = document.createElement("div");
          confSec.className = "merge-section";
          var confHead = document.createElement("div");
          confHead.className = "merge-section-head";
          confHead.textContent = "Conflicts — check to update to incoming (" + conflicts.length + ")";
          confSec.appendChild(confHead);

          conflicts.forEach(function (c) {
            var checked = Boolean(mergeState.selectedConflicts[c.symbol]);
            var row = document.createElement("label");
            row.className = "merge-item-row" + (checked ? " selected-conflict" : "");

            var chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = checked;
            chk.addEventListener("change", function () {
              mergeState.selectedConflicts[c.symbol] = chk.checked;
              row.classList.toggle("selected-conflict", chk.checked);
              tag.className = "merge-status-tag " + (chk.checked ? "update" : "keep");
              tag.textContent = chk.checked ? "Update to theirs" : "Keep mine";
              updateMergeFooterAndPresets();
            });

            var main = document.createElement("div");
            main.className = "merge-item-main";
            var title = document.createElement("div");
            title.className = "merge-item-title";
            var symEl = document.createElement("strong");
            symEl.className = "mono";
            symEl.textContent = c.symbol;
            title.appendChild(symEl);
            if (Array.isArray(c.changes) && c.changes.length > 0) {
              var chgEl = document.createElement("span");
              chgEl.className = "setting-hint";
              chgEl.textContent = "differs: " + c.changes.join(", ");
              title.appendChild(chgEl);
            }

            var diffLine = document.createElement("div");
            diffLine.className = "merge-diff mono";
            var mine = document.createElement("span");
            mine.className = "merge-diff-mine";
            mine.textContent = "Yours: " + formatAlertTargetBrief(c.current) +
              ((c.changes || []).indexOf("label") >= 0 ? " (" + (c.current.label || c.symbol) + ")" : "");
            var arrow = document.createElement("span");
            arrow.textContent = "→";
            var inc = document.createElement("span");
            inc.className = "merge-diff-incoming";
            inc.textContent = "Incoming: " + formatAlertTargetBrief(c.incoming) +
              ((c.changes || []).indexOf("label") >= 0 ? " (" + (c.incoming.label || c.symbol) + ")" : "");
            diffLine.appendChild(mine);
            diffLine.appendChild(arrow);
            diffLine.appendChild(inc);

            main.appendChild(title);
            main.appendChild(diffLine);

            var tag = document.createElement("span");
            tag.className = "merge-status-tag " + (checked ? "update" : "keep");
            tag.textContent = checked ? "Update to theirs" : "Keep mine";

            row.appendChild(chk);
            row.appendChild(main);
            row.appendChild(tag);
            confSec.appendChild(row);
          });
          mergePreviewBody.appendChild(confSec);
        }

        // 3. Identical stocks
        if (identical.length > 0) {
          var idSec = document.createElement("div");
          idSec.className = "merge-section";
          var idHead = document.createElement("div");
          idHead.className = "merge-section-head";
          idHead.textContent =
            mergeState.mode === "replace"
              ? "Already identical — uncheck to remove (" + identical.length + ")"
              : "Already identical — skipped (" + identical.length + ")";
          idSec.appendChild(idHead);

          if (mergeState.mode === "replace") {
            identical.forEach(function (item) {
              var checked = Boolean(mergeState.selectedIdentical[item.symbol]);
              var row = document.createElement("label");
              row.className = "merge-item-row";
              var chk = document.createElement("input");
              chk.type = "checkbox";
              chk.checked = checked;
              chk.addEventListener("change", function () {
                mergeState.selectedIdentical[item.symbol] = chk.checked;
                tag.textContent = chk.checked ? "Keep" : "Remove";
                updateMergeFooterAndPresets();
              });
              var main = document.createElement("div");
              main.className = "merge-item-main";
              var t = document.createElement("div");
              t.className = "merge-item-title";
              var s = document.createElement("strong");
              s.className = "mono";
              s.textContent = item.symbol;
              t.appendChild(s);
              var d = document.createElement("span");
              d.className = "setting-hint mono";
              d.textContent = formatAlertTargetBrief(item);
              t.appendChild(d);
              main.appendChild(t);
              var tag = document.createElement("span");
              tag.className = "merge-status-tag keep";
              tag.textContent = checked ? "Keep" : "Remove";
              row.appendChild(chk);
              row.appendChild(main);
              row.appendChild(tag);
              idSec.appendChild(row);
            });
          } else {
            var chips = document.createElement("div");
            chips.className = "merge-identical-chips";
            identical.forEach(function (item) {
              var chip = document.createElement("span");
              chip.className = "merge-identical-chip mono";
              chip.textContent = item.symbol + " " + formatAlertTargetBrief(item);
              chips.appendChild(chip);
            });
            idSec.appendChild(chips);
          }
          mergePreviewBody.appendChild(idSec);
        }

        updateMergeFooterAndPresets();
      }

      async function previewWatchlistImport(rawText, sourceLabel) {
        if (!String(rawText || "").trim()) {
          showToast("No watchlist JSON provided to import", "error");
          return;
        }
        try {
          var preview = await apiJson("/api/alerts/import/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: rawText })
          });
          setShareDrawer(true);
          mergeState.sourceLabel = sourceLabel || "Imported watchlist";
          mergeState.preview = preview;
          applyMergePreset("new_only");
          if (watchlistPasteBox) watchlistPasteBox.classList.remove("open");
          if (watchlistPasteTextarea) watchlistPasteTextarea.value = "";
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      async function handleWatchlistFileImport(file) {
        if (!file) return;
        try {
          var text = await file.text();
          await previewWatchlistImport(text, "File: " + (file.name || "watchlist.json"));
        } catch (err) {
          showToast("Could not read file: " + err.message, "error");
        }
      }

      if (exportWatchlistBtn) {
        exportWatchlistBtn.addEventListener("click", async function () {
          try {
            var res = await fetch("/api/alerts/export", {
              headers: { "X-Stonks-Client": "1" }
            });
            if (!res.ok) throw new Error("Export failed (" + res.status + ")");
            var blob = await res.blob();
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "stonks-watchlist-" + new Date().toISOString().slice(0, 10) + ".json";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            showToast("Downloaded watchlist JSON!");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      if (copyWatchlistBtn) {
        copyWatchlistBtn.addEventListener("click", async function () {
          if (!state.alerts || state.alerts.length === 0) {
            showToast("Your watchlist is empty — add a stock target first", "info");
            return;
          }
          try {
            var res = await fetch("/api/alerts/export", {
              headers: { "X-Stonks-Client": "1" }
            });
            if (!res.ok) throw new Error("Export failed (" + res.status + ")");
            var text = await res.text();
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(text);
              showToast("Copied watchlist (" + state.alerts.length + " stocks) — paste it to a friend!");
            } else {
              showToast("Clipboard unavailable — use Download .json instead", "error");
            }
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      if (importWatchlistFileBtn && importWatchlistFile) {
        importWatchlistFileBtn.addEventListener("click", function () {
          importWatchlistFile.click();
        });
        importWatchlistFile.addEventListener("change", function () {
          var file = importWatchlistFile.files && importWatchlistFile.files[0];
          importWatchlistFile.value = "";
          handleWatchlistFileImport(file);
        });
      }

      if (importWatchlistClipboardBtn) {
        importWatchlistClipboardBtn.addEventListener("click", async function () {
          try {
            var cb = await apiJson("/api/clipboard");
            if (!cb.text || !cb.text.trim()) {
              showToast("Clipboard is empty — copy a shared watchlist JSON first", "error");
              return;
            }
            await previewWatchlistImport(cb.text, "Pasted from clipboard");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      if (toggleWatchlistPasteBtn && watchlistPasteBox) {
        toggleWatchlistPasteBtn.addEventListener("click", function () {
          watchlistPasteBox.classList.toggle("open");
          if (watchlistPasteBox.classList.contains("open") && watchlistPasteTextarea) {
            watchlistPasteTextarea.focus();
          }
        });
      }

      if (previewWatchlistPasteBtn && watchlistPasteTextarea) {
        previewWatchlistPasteBtn.addEventListener("click", function () {
          previewWatchlistImport(watchlistPasteTextarea.value, "Pasted JSON");
        });
      }

      // Drag & drop anywhere on the Watchlist view (and inside the dropzone)
      function isFileDragEvent(e) {
        if (!e.dataTransfer || !e.dataTransfer.types) return false;
        for (var i = 0; i < e.dataTransfer.types.length; i++) {
          if (e.dataTransfer.types[i] === "Files") return true;
        }
        return false;
      }

      if (watchlistView) {
        var dragDepth = 0;
        watchlistView.addEventListener("dragenter", function (e) {
          if (!isFileDragEvent(e)) return;
          e.preventDefault();
          dragDepth++;
          if (watchlistDragOverlay) watchlistDragOverlay.classList.add("visible");
        });
        watchlistView.addEventListener("dragover", function (e) {
          if (!isFileDragEvent(e)) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        });
        watchlistView.addEventListener("dragleave", function (e) {
          if (!isFileDragEvent(e)) return;
          dragDepth = Math.max(0, dragDepth - 1);
          if (dragDepth === 0 && watchlistDragOverlay) {
            watchlistDragOverlay.classList.remove("visible");
          }
        });
        watchlistView.addEventListener("drop", function (e) {
          if (!isFileDragEvent(e)) return;
          e.preventDefault();
          dragDepth = 0;
          if (watchlistDragOverlay) watchlistDragOverlay.classList.remove("visible");
          if (watchlistDropzone) watchlistDropzone.classList.remove("drag-over");
          var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          handleWatchlistFileImport(file);
        });
      }

      if (watchlistDropzone) {
        watchlistDropzone.addEventListener("dragover", function (e) {
          if (!isFileDragEvent(e)) return;
          e.preventDefault();
          watchlistDropzone.classList.add("drag-over");
        });
        watchlistDropzone.addEventListener("dragleave", function () {
          watchlistDropzone.classList.remove("drag-over");
        });
        watchlistDropzone.addEventListener("drop", function (e) {
          watchlistDropzone.classList.remove("drag-over");
        });
      }

      if (mergePresetNewBtn) {
        mergePresetNewBtn.addEventListener("click", function () { applyMergePreset("new_only"); });
      }
      if (mergePresetAllBtn) {
        mergePresetAllBtn.addEventListener("click", function () { applyMergePreset("add_and_update"); });
      }
      if (mergePresetReplaceBtn) {
        mergePresetReplaceBtn.addEventListener("click", function () { applyMergePreset("replace"); });
      }
      if (closeMergePreviewBtn) {
        closeMergePreviewBtn.addEventListener("click", clearWatchlistMergePreview);
      }
      if (cancelWatchlistMergeBtn) {
        cancelWatchlistMergeBtn.addEventListener("click", clearWatchlistMergePreview);
      }
      if (applyWatchlistMergeBtn) {
        applyWatchlistMergeBtn.addEventListener("click", async function () {
          var sel = getSelectedMergePayload();
          if (sel.items.length === 0) return;
          applyWatchlistMergeBtn.disabled = true;
          try {
            var res = await apiJson("/api/alerts/import/apply", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: mergeState.mode,
                items: sel.items
              })
            });
            state.alerts = res.alerts || [];
            renderAlerts();
            syncQuickAddHint();
            clearWatchlistMergePreview();
            setShareDrawer(false);
            if (res.mode === "replace") {
              showToast(
                "Replaced watchlist (" + res.totalCount + " stock" + (res.totalCount === 1 ? "" : "s") +
                (res.removedCount > 0 ? ", removed " + res.removedCount : "") + ")"
              );
            } else {
              var summaryParts = [];
              if (res.addedCount > 0) summaryParts.push("added " + res.addedCount);
              if (res.updatedCount > 0) summaryParts.push("updated " + res.updatedCount);
              showToast("Watchlist updated: " + (summaryParts.join(", ") || "no changes"));
            }
          } catch (err) {
            showToast(err.message, "error");
            updateMergeFooterAndPresets();
          }
        });
      }

      function createInput(id, type, value, placeholder, extraClass) {
        var inp = document.createElement("input");
        if (id) inp.id = id;
        inp.type = type;
        inp.className = "inline-input" + (extraClass ? " " + extraClass : "");
        if (value !== undefined && value !== null) inp.value = String(value);
        if (placeholder) inp.placeholder = placeholder;
        if (type === "number") {
          inp.step = "any";
          inp.min = "0.0001";
        }
        return inp;
      }

      function createDirectionSelect(value) {
        var sel = document.createElement("select");
        sel.className = "inline-input";
        [
          { v: "below", text: "Drops below" },
          { v: "above", text: "Rises above" }
        ].forEach(function (item) {
          var opt = document.createElement("option");
          opt.value = item.v;
          opt.textContent = item.text;
          if (item.v === value) opt.selected = true;
          sel.appendChild(opt);
        });
        return sel;
      }

      async function saveInlineAlert(payload, onSuccess) {
        try {
          var res = await apiJson("/api/alerts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          state.alerts = res.alerts;
          if (onSuccess) onSuccess();
          renderAlerts();
          syncQuickAddHint();
          showToast(
            (res.action === "updated" ? "Updated " : "Added ") +
            res.alert.symbol + " (" + res.alert.direction + " " + res.alert.target + ")"
          );
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      async function deleteAlert(symbol) {
        try {
          var res = await apiJson("/api/alerts/" + encodeURIComponent(symbol), {
            method: "DELETE"
          });
          state.alerts = res.alerts;
          state.deletingSymbol = null;
          renderAlerts();
          syncQuickAddHint();
          showToast("Removed " + symbol + " from watchlist", "info");
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      function buildEditRow(alert) {
        var tr = document.createElement("tr");
        tr.className = "editing-row";

        var symInput = createInput("editSymInput", "text", alert.symbol, "Symbol", "mono");
        symInput.style.fontWeight = "700";
        symInput.style.textTransform = "uppercase";
        var lblInput = createInput(null, "text", alert.label || "", "Company label");
        var dirSelect = createDirectionSelect(alert.direction || "below");
        var tgtWrap = document.createElement("div");
        tgtWrap.style.display = "flex";
        tgtWrap.style.flexDirection = "column";
        tgtWrap.style.gap = "6px";
        var tgtInput = createInput(null, "number", alert.target, "Target", "mono");
        var eurWrap = document.createElement("label");
        eurWrap.className = "inline-check";
        eurWrap.style.fontSize = "11px";
        var eurChk = document.createElement("input");
        eurChk.type = "checkbox";
        eurChk.checked = Boolean(alert.convertToEur);
        eurWrap.appendChild(eurChk);
        eurWrap.appendChild(document.createTextNode("EUR"));
        tgtWrap.appendChild(tgtInput);
        tgtWrap.appendChild(eurWrap);

        function submitRow() {
          var sym = symInput.value.trim().toUpperCase();
          var targetNum = Number(tgtInput.value);
          if (!sym || !Number.isFinite(targetNum) || targetNum <= 0) {
            showToast("Symbol and positive target price are required", "error");
            return;
          }
          saveInlineAlert(
            {
              originalSymbol: alert.symbol,
              symbol: sym,
              label: lblInput.value.trim(),
              direction: dirSelect.value,
              target: targetNum,
              convertToEur: eurChk.checked
            },
            function () {
              state.editingSymbol = null;
            }
          );
        }

        function cancelRow() {
          state.editingSymbol = null;
          renderAlerts();
        }

        [symInput, lblInput, tgtInput].forEach(function (inp) {
          inp.addEventListener("keydown", function (e) {
            if (e.key === "Enter") { e.preventDefault(); submitRow(); }
            else if (e.key === "Escape") { e.preventDefault(); cancelRow(); }
          });
        });

        [symInput, lblInput, dirSelect, tgtWrap].forEach(function (el) {
          var td = document.createElement("td");
          td.appendChild(el);
          tr.appendChild(td);
        });

        var actTd = document.createElement("td");
        actTd.className = "actions-col";
        var actWrap = document.createElement("div");
        actWrap.className = "row-actions";

        var saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "btn btn-primary btn-sm";
        saveBtn.textContent = "Save";
        saveBtn.addEventListener("click", submitRow);

        var cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-ghost btn-sm";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", cancelRow);

        actWrap.appendChild(saveBtn);
        actWrap.appendChild(cancelBtn);
        actTd.appendChild(actWrap);
        tr.appendChild(actTd);

        return tr;
      }

      function renderAlerts() {
        var n = state.alerts.length;
        menuWatchlistBadge.textContent = n + (n === 1 ? " target" : " targets");
        alertsViewCount.textContent = String(n);
        alertsTbody.innerHTML = "";

        if (n === 0) {
          var emptyTr = document.createElement("tr");
          var emptyTd = document.createElement("td");
          emptyTd.colSpan = 5;
          emptyTd.className = "empty-state";
          emptyTd.textContent = "No price targets yet. Click + Set target price to add your first stock.";
          emptyTr.appendChild(emptyTd);
          alertsTbody.appendChild(emptyTr);
          return;
        }

        getSortedAlerts(state.alerts).forEach(function (alert) {
          var symKey = String(alert.symbol || "").toUpperCase();
          if (state.editingSymbol === symKey) {
            alertsTbody.appendChild(buildEditRow(alert));
            return;
          }

          var tr = document.createElement("tr");

          var tdSym = document.createElement("td");
          tdSym.className = "sym-strong mono";
          tdSym.textContent = alert.symbol;
          tr.appendChild(tdSym);

          var tdLbl = document.createElement("td");
          tdLbl.textContent = alert.label || "—";
          tr.appendChild(tdLbl);

          var tdDir = document.createElement("td");
          var dirSpan = document.createElement("span");
          dirSpan.className = "cond-pill " + (alert.direction === "above" ? "cond-above" : "cond-below");
          dirSpan.textContent = alert.direction === "above" ? "↑ Above" : "↓ Below";
          tdDir.appendChild(dirSpan);
          tr.appendChild(tdDir);

          var tdTgt = document.createElement("td");
          tdTgt.className = "target-num mono";
          tdTgt.appendChild(document.createTextNode(String(alert.target)));
          if (alert.convertToEur) {
            var eurTag = document.createElement("span");
            eurTag.className = "eur-badge";
            eurTag.textContent = "EUR";
            tdTgt.appendChild(eurTag);
          }
          if (alert.lastQuote && Number.isFinite(Number(alert.lastQuote.price))) {
            var qPrice = Number(alert.lastQuote.price);
            var qCurr = alert.lastQuote.currency || "";
            var tgtVal = Number(alert.target);
            var hit =
              (alert.direction === "below" && qPrice <= tgtVal) ||
              (alert.direction === "above" && qPrice >= tgtVal);
            var gap = tgtVal > 0 ? ((qPrice - tgtVal) / tgtVal) * 100 : 0;
            var sub = document.createElement("div");
            sub.className = "quote-sub mono";
            sub.appendChild(document.createTextNode("Last: " + qPrice.toFixed(2) + (qCurr ? " " + qCurr : "")));
            var gapSpan = document.createElement("span");
            gapSpan.className = "quote-gap" + (hit ? " hit" : "");
            gapSpan.textContent = hit ? "TRIGGERED" : (gap >= 0 ? "+" : "") + gap.toFixed(1) + "%";
            sub.appendChild(gapSpan);
            tdTgt.appendChild(sub);
            if (Array.isArray(alert.lastQuote.sparkline) && alert.lastQuote.sparkline.length >= 2) {
              var spWrap = document.createElement("div");
              spWrap.className = "sparkline-wrap";
              var spSvg = buildSparklineSvg(alert.lastQuote.sparkline, tgtVal);
              if (spSvg) {
                spWrap.appendChild(spSvg);
                var spLbl = document.createElement("span");
                spLbl.className = "setting-hint";
                spLbl.style.fontSize = "10px";
                spLbl.textContent = "3M";
                spWrap.appendChild(spLbl);
                tdTgt.appendChild(spWrap);
              }
            }
          }
          tr.appendChild(tdTgt);

          var tdAct = document.createElement("td");
          tdAct.className = "actions-col";
          var actWrap = document.createElement("div");
          actWrap.className = "row-actions";

          if (state.deletingSymbol === symKey) {
            var confirmBtn = document.createElement("button");
            confirmBtn.type = "button";
            confirmBtn.className = "btn btn-danger-solid btn-sm";
            confirmBtn.textContent = "Confirm";
            confirmBtn.addEventListener("click", function () {
              deleteAlert(alert.symbol);
            });

            var cancelDelBtn = document.createElement("button");
            cancelDelBtn.type = "button";
            cancelDelBtn.className = "btn btn-ghost btn-sm";
            cancelDelBtn.textContent = "Cancel";
            cancelDelBtn.addEventListener("click", function () {
              state.deletingSymbol = null;
              renderAlerts();
            });

            actWrap.appendChild(confirmBtn);
            actWrap.appendChild(cancelDelBtn);
          } else {
            var analyzeBtn = document.createElement("button");
            analyzeBtn.type = "button";
            analyzeBtn.className = "btn btn-ghost btn-sm";
            analyzeBtn.textContent = "Deep-dive";
            analyzeBtn.addEventListener("click", function () {
              openAnalyzeFor(alert.symbol, alert.label);
            });

            var editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "btn btn-ghost btn-sm";
            editBtn.textContent = "Edit";
            editBtn.addEventListener("click", function () {
              state.deletingSymbol = null;
              state.editingSymbol = symKey;
              renderAlerts();
              var inp = document.getElementById("editSymInput");
              if (inp) inp.focus();
            });

            var delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "btn btn-danger btn-sm";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", function () {
              state.editingSymbol = null;
              state.deletingSymbol = symKey;
              renderAlerts();
            });

            actWrap.appendChild(analyzeBtn);
            actWrap.appendChild(editBtn);
            actWrap.appendChild(delBtn);
          }

          tdAct.appendChild(actWrap);
          tr.appendChild(tdAct);
          alertsTbody.appendChild(tr);
        });
      }

      // --- SSE Stream ---
      var eventSource = null;

      function connectSSE() {
        if (state.shuttingDown) return;
        eventSource = new EventSource("/api/events");

        eventSource.addEventListener("progress", function (e) {
          var data = JSON.parse(e.data);
          renderProgress(data);
        });

        eventSource.addEventListener("shutdown", function () {
          if (state.restartingForUpdate) return;
          state.shuttingDown = true;
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          shutdownOverlay.classList.add("visible");
        });
      }

      // --- Settings ---
      var settingsForm = document.getElementById("settingsForm");
      var setMinRoic = document.getElementById("setMinRoic");
      var setMinOeYield = document.getElementById("setMinOeYield");
      var setMaxNetDebt = document.getElementById("setMaxNetDebt");
      var setMinRevGrowth = document.getElementById("setMinRevGrowth");
      var setMaxDilution = document.getElementById("setMaxDilution");
      var setMaxSbc = document.getElementById("setMaxSbc");
      var setCacheTtlDays = document.getElementById("setCacheTtlDays");
      var setExcludeFinancials = document.getElementById("setExcludeFinancials");
      var exportBackupBtn = document.getElementById("exportBackupBtn");
      var importBackupBtn = document.getElementById("importBackupBtn");
      var importBackupFile = document.getElementById("importBackupFile");
      var updateNavBtn = document.getElementById("updateNavBtn");
      var updatesPanel = document.getElementById("updatesPanel");
      var updateStatusText = document.getElementById("updateStatusText");
      var updateMetaHint = document.getElementById("updateMetaHint");
      var checkUpdateBtn = document.getElementById("checkUpdateBtn");
      var applyUpdateBtn = document.getElementById("applyUpdateBtn");
      var updateOverlay = document.getElementById("updateOverlay");
      var updateOverlayTitle = document.getElementById("updateOverlayTitle");
      var updateOverlayDesc = document.getElementById("updateOverlayDesc");
      var clearCacheBtn = document.getElementById("clearCacheBtn");
      var cacheStatusHint = document.getElementById("cacheStatusHint");
      var setSp1d = document.getElementById("setSp1d");
      var setSp1w = document.getElementById("setSp1w");
      var setSp1m = document.getElementById("setSp1m");
      var setSp1wCd = document.getElementById("setSp1wCd");
      var setSp1mCd = document.getElementById("setSp1mCd");
      var setWatchCd = document.getElementById("setWatchCd");
      var setEnableFg = document.getElementById("setEnableFg");
      var setAutoScanEnabled = document.getElementById("setAutoScanEnabled");
      var setAutoScanDays = document.getElementById("setAutoScanDays");
      var setAutoScanRegion = document.getElementById("setAutoScanRegion");
      var setAutoScanDivs = document.getElementById("setAutoScanDivs");
      var setAutoScanDivsLabel = document.getElementById("setAutoScanDivsLabel");
      var autoScanStatusHint = document.getElementById("autoScanStatusHint");
      var setSoundDone = document.getElementById("setSoundDone");
      var setWinNotifyDone = document.getElementById("setWinNotifyDone");
      var setDiscordWebhook = document.getElementById("setDiscordWebhook");
      var testWebhookBtn = document.getElementById("testWebhookBtn");
      var resetScannerBtn = document.getElementById("resetScannerBtn");
      var resetAlertsBtn = document.getElementById("resetAlertsBtn");
      var resetAutoScanBtn = document.getElementById("resetAutoScanBtn");
      var resetAllSettingsBtn = document.getElementById("resetAllSettingsBtn");
      var testSoundBtn = document.getElementById("testSoundBtn");

      setAutoScanDivs.addEventListener("change", function () {
        setAutoScanDivsLabel.textContent = setAutoScanDivs.checked
          ? "Include dividends"
          : "Exclude dividends";
      });

      function syncHelpWithSettings(cfg) {
        if (!cfg) return;
        var s = cfg.scanner;
        var a = cfg.alerts;
        var asCfg = cfg.autoScan || { enabled: true, intervalDays: 30 };
        var setText = function (id, txt) {
          var el = document.getElementById(id);
          if (el) el.textContent = txt;
        };
        setText("helpRoic", "≥ " + Number(s.minRoicPct).toFixed(1) + "%");
        setText("helpOeYield", "≥ " + Number(s.minOeYieldPct).toFixed(1) + "%");
        setText("helpNetDebt", "≤ " + Number(s.maxNetDebtToOe).toFixed(1) + "×");
        setText("helpRevGrowth", "≥ " + Number(s.min1yRevGrowthPct).toFixed(1) + "%");
        setText("helpDilution", "≤ " + (s.max1yShareChgPct >= 0 ? "+" : "") + Number(s.max1yShareChgPct).toFixed(1) + "%");
        setText("helpSbc", "≤ " + Number(s.maxSbcToOcfPct).toFixed(1) + "%");

        setText("helpSp1d", "≤ −" + Math.abs(Number(a.sp5001dDropPct)).toFixed(1) + "%");
        setText("helpSp1w", "≤ −" + Math.abs(Number(a.sp5001wDropPct)).toFixed(1) + "%");
        setText("helpSp1m", "≤ −" + Math.abs(Number(a.sp5001mDropPct)).toFixed(1) + "%");
        setText("helpSp1wCd", a.sp5001wCooldownDays + " days");
        setText("helpSp1mCd", a.sp5001mCooldownDays + " days");
        setText("helpWatchCd", a.priceAlertCooldownDays + "-day cooldown");
        setText("helpFg", a.enableFearAndGreed ? "Fear entry" : "Paused");
        setText(
          "helpAutoScan",
          asCfg.enabled
            ? "Every " + asCfg.intervalDays + (Number(asCfg.intervalDays) === 1 ? " day" : " days")
            : "Paused"
        );
      }

      function syncCacheInfo(cacheInfo) {
        if (!cacheStatusHint) return;
        if (!cacheInfo || !cacheInfo.entries) {
          cacheStatusHint.textContent = "Default: 7 days (cache empty)";
          return;
        }
        var kb = Math.max(1, Math.round((cacheInfo.sizeBytes || 0) / 1024));
        cacheStatusHint.textContent =
          "Default: 7 days · " + cacheInfo.entries + " cached (" + kb + " KB)";
      }

      function populateSettingsForm(cfg, autoScanStatus, cacheInfo) {
        state.settings = cfg;
        setMinRoic.value = String(cfg.scanner.minRoicPct);
        setMinOeYield.value = String(cfg.scanner.minOeYieldPct);
        setMaxNetDebt.value = String(cfg.scanner.maxNetDebtToOe);
        setMinRevGrowth.value = String(cfg.scanner.min1yRevGrowthPct);
        setMaxDilution.value = String(cfg.scanner.max1yShareChgPct);
        setMaxSbc.value = String(cfg.scanner.maxSbcToOcfPct);
        if (setCacheTtlDays) {
          setCacheTtlDays.value = String(
            cfg.scanner.cacheTtlDays !== undefined ? cfg.scanner.cacheTtlDays : 7
          );
        }
        if (cacheInfo !== undefined) syncCacheInfo(cacheInfo);

        setSp1d.value = String(Math.abs(cfg.alerts.sp5001dDropPct));
        setSp1w.value = String(Math.abs(cfg.alerts.sp5001wDropPct));
        setSp1m.value = String(Math.abs(cfg.alerts.sp5001mDropPct));
        setSp1wCd.value = String(cfg.alerts.sp5001wCooldownDays);
        setSp1mCd.value = String(cfg.alerts.sp5001mCooldownDays);
        setWatchCd.value = String(cfg.alerts.priceAlertCooldownDays);
        setEnableFg.checked = Boolean(cfg.alerts.enableFearAndGreed);

        var asCfg = cfg.autoScan || { enabled: true, intervalDays: 30, region: "all", includeDividends: false };
        setAutoScanEnabled.checked = Boolean(asCfg.enabled);
        setAutoScanDays.value = String(asCfg.intervalDays);
        setAutoScanRegion.value = asCfg.region || "all";
        setAutoScanDivs.checked = Boolean(asCfg.includeDividends);
        setAutoScanDivsLabel.textContent = setAutoScanDivs.checked
          ? "Include dividends"
          : "Exclude dividends";

        if (autoScanStatus && autoScanStatusHint) {
          var statusParts = ["Runs via Windows Task Scheduler (Stock Alert Bot)"];
          if (autoScanStatus.lastAutoScanDate) {
            statusParts.push("Last auto-scan: " + formatHumanDate(autoScanStatus.lastAutoScanDate));
          } else {
            statusParts.push("Not run yet — will run on next scheduled check");
          }
          autoScanStatusHint.textContent = statusParts.join(" · ");
        }

        setSoundDone.checked = Boolean(cfg.notifications.soundOnScanComplete);
        setWinNotifyDone.checked = Boolean(cfg.notifications.windowsNotifyOnScanComplete);
        if (setExcludeFinancials) {
          setExcludeFinancials.checked = cfg.scanner.excludeFinancialsAndReits !== false;
        }
        setDiscordWebhook.value = String(cfg.notifications.discordWebhookUrl || "");
        syncHelpWithSettings(cfg);
      }

      async function loadSettings() {
        try {
          var data = await apiJson("/api/settings");
          if (data && data.settings) {
            populateSettingsForm(data.settings, data.autoScanStatus, data.cacheInfo);
          }
        } catch (e) {}
      }

      if (clearCacheBtn) {
        clearCacheBtn.addEventListener("click", async function () {
          try {
            var res = await apiJson("/api/cache/clear", { method: "POST" });
            syncCacheInfo(res.cacheInfo);
            showToast("Cleared fundamentals cache", "info");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      settingsForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        try {
          var payload = {
            scanner: {
              minRoicPct: Number(setMinRoic.value),
              minOeYieldPct: Number(setMinOeYield.value),
              maxNetDebtToOe: Number(setMaxNetDebt.value),
              min1yRevGrowthPct: Number(setMinRevGrowth.value),
              max1yShareChgPct: Number(setMaxDilution.value),
              maxSbcToOcfPct: Number(setMaxSbc.value),
              cacheTtlDays: setCacheTtlDays ? Math.max(0, Math.round(Number(setCacheTtlDays.value) || 0)) : 7,
              excludeFinancialsAndReits: setExcludeFinancials ? setExcludeFinancials.checked : true
            },
            alerts: {
              sp5001dDropPct: -Math.abs(Number(setSp1d.value)),
              sp5001wDropPct: -Math.abs(Number(setSp1w.value)),
              sp5001mDropPct: -Math.abs(Number(setSp1m.value)),
              sp5001wCooldownDays: Number(setSp1wCd.value),
              sp5001mCooldownDays: Number(setSp1mCd.value),
              priceAlertCooldownDays: Number(setWatchCd.value),
              enableFearAndGreed: setEnableFg.checked
            },
            autoScan: {
              enabled: setAutoScanEnabled.checked,
              intervalDays: Math.max(1, Math.round(Number(setAutoScanDays.value) || 30)),
              region: setAutoScanRegion.value,
              includeDividends: setAutoScanDivs.checked
            },
            notifications: {
              soundOnScanComplete: setSoundDone.checked,
              windowsNotifyOnScanComplete: setWinNotifyDone.checked,
              discordWebhookUrl: setDiscordWebhook.value.trim()
            }
          };
          var res = await apiJson("/api/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          populateSettingsForm(res.settings, res.autoScanStatus, res.cacheInfo);
          showToast("Settings saved!");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      async function resetSettingsSection(section, label) {
        try {
          var res = await apiJson("/api/settings/reset", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ section: section })
          });
          populateSettingsForm(res.settings, res.autoScanStatus, res.cacheInfo);
          showToast("Reset " + label + " to defaults", "info");
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      resetScannerBtn.addEventListener("click", function () {
        resetSettingsSection("scanner", "scanner cutoffs");
      });

      resetAlertsBtn.addEventListener("click", function () {
        resetSettingsSection("alerts", "alert thresholds");
      });

      resetAutoScanBtn.addEventListener("click", function () {
        resetSettingsSection("autoScan", "automatic scan schedule");
      });

      resetAllSettingsBtn.addEventListener("click", function () {
        resetSettingsSection("all", "all settings");
      });

      testSoundBtn.addEventListener("click", function () {
        playCompletionChime();
        showToast("Played completion chime", "info");
      });

      testWebhookBtn.addEventListener("click", async function () {
        var urlVal = setDiscordWebhook.value.trim();
        if (!urlVal) {
          showToast("Paste a Discord webhook URL first", "error");
          setDiscordWebhook.focus();
          return;
        }
        testWebhookBtn.disabled = true;
        try {
          await apiJson("/api/test-webhook", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: urlVal })
          });
          showToast("Test message sent to Discord!");
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          testWebhookBtn.disabled = false;
        }
      });

      // --- Stage 2 AI Shortlist Viewer ---
      var stage2ClipboardBtn = document.getElementById("stage2ClipboardBtn");
      var stage2ManualToggleBtn = document.getElementById("stage2ManualToggleBtn");
      var stage2ClearBtn = document.getElementById("stage2ClearBtn");
      var stage2PasteBox = document.getElementById("stage2PasteBox");
      var stage2Textarea = document.getElementById("stage2Textarea");
      var stage2RenderBtn = document.getElementById("stage2RenderBtn");
      var stage2ResultsHost = document.getElementById("stage2ResultsHost");

      function renderStage2Report(report) {
        lastStage2ReportCache = report || null;
        stage2ResultsHost.innerHTML = "";
        if (!report) {
          stage2ClearBtn.style.display = "none";
          return;
        }
        stage2ClearBtn.style.display = "inline-flex";
        var survivors = Array.isArray(report.survivors) ? report.survivors : [];
        if (survivors.length === 0) {
          var empty = document.createElement("div");
          empty.className = "empty-state";
          empty.textContent = "No companies survived Stage 2 review" + (report.date ? " (" + formatHumanDate(report.date) + ")" : "") + ".";
          stage2ResultsHost.appendChild(empty);
          return;
        }

        var passCount = survivors.filter(function (s) { return s.verdict === "PASS"; }).length;
        var watchCount = survivors.length - passCount;
        var meta = document.createElement("div");
        meta.className = "setting-hint";
        meta.style.marginBottom = "10px";
        meta.textContent = passCount + " PASS · " + watchCount + " WATCH" + (report.date ? " · " + formatHumanDate(report.date) : "") + " · Select companies below to generate one combined deep-dive prompt";
        stage2ResultsHost.appendChild(meta);

        var baseSyms = survivors.map(function (s) { return s.symbol; });
        var batchBar = buildBatchSelectionBar(stage2Sel, baseSyms, function () {
          renderStage2Report(lastStage2ReportCache);
        });
        stage2ResultsHost.appendChild(batchBar);

        var list = document.createElement("div");
        list.className = "stage2-list";
        survivors.forEach(function (item) {
          var isSel = Boolean(stage2Sel.selected[item.symbol]);
          var card = document.createElement("div");
          card.className =
            "stage2-card selectable " +
            (item.verdict === "PASS" ? "verdict-pass" : "verdict-watch") +
            (isSel ? " selected" : "");

          var main = document.createElement("div");
          main.className = "stage2-main";

          var top = document.createElement("div");
          top.className = "stage2-top";

          var chk = document.createElement("span");
          chk.className = "select-check" + (isSel ? " checked" : "");
          chk.textContent = "✓";
          chk.setAttribute("role", "checkbox");
          chk.setAttribute("aria-checked", isSel ? "true" : "false");
          top.appendChild(chk);

          var pill = document.createElement("span");
          pill.className = "verdict-pill " + (item.verdict === "PASS" ? "pass" : "watch");
          pill.textContent = item.verdict;
          var sym = document.createElement("strong");
          sym.className = "mono";
          sym.style.fontSize = "15px";
          sym.textContent = item.symbol;
          top.appendChild(pill);
          top.appendChild(sym);

          if (item.name) {
            var nm = document.createElement("span");
            nm.style.color = "var(--ink-secondary)";
            nm.style.fontWeight = "600";
            nm.textContent = item.name;
            top.appendChild(nm);
          }
          if (item.field) {
            var fld = document.createElement("span");
            fld.className = "cc-region";
            fld.textContent = item.field;
            top.appendChild(fld);
          }
          main.appendChild(top);

          if (item.reason) {
            var r = document.createElement("p");
            r.className = "stage2-reason";
            r.textContent = item.reason;
            main.appendChild(r);
          }

          var ddBtn = document.createElement("button");
          ddBtn.type = "button";
          ddBtn.className = "btn btn-primary btn-sm";
          ddBtn.textContent = "Deep-dive →";
          ddBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            openAnalyzeFor(item.symbol, item.name);
          });

          card.addEventListener("click", function () {
            if (stage2Sel.selected[item.symbol]) delete stage2Sel.selected[item.symbol];
            else stage2Sel.selected[item.symbol] = true;
            renderStage2Report(lastStage2ReportCache);
          });

          card.appendChild(main);
          card.appendChild(ddBtn);
          list.appendChild(card);
        });
        stage2ResultsHost.appendChild(list);
      }

      async function loadStage2() {
        try {
          var res = await apiJson("/api/stage2");
          renderStage2Report(res.report || null);
        } catch (e) {}
      }

      async function submitStage2Raw(rawText) {
        try {
          var res = await apiJson("/api/stage2", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: rawText })
          });
          renderStage2Report(res.report);
          stage2PasteBox.classList.remove("open");
          stage2Textarea.value = "";
          showToast("Loaded " + res.report.survivors.length + " Stage 2 survivors!");
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      stage2ManualToggleBtn.addEventListener("click", function () {
        stage2PasteBox.classList.toggle("open");
        if (stage2PasteBox.classList.contains("open")) stage2Textarea.focus();
      });

      stage2RenderBtn.addEventListener("click", function () {
        submitStage2Raw(stage2Textarea.value);
      });

      stage2ClipboardBtn.addEventListener("click", async function () {
        try {
          var cb = await apiJson("/api/clipboard");
          if (!cb.text || !cb.text.trim()) {
            showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
            return;
          }
          await submitStage2Raw(cb.text);
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      stage2ClearBtn.addEventListener("click", async function () {
        try {
          await apiJson("/api/stage2", { method: "DELETE" });
          renderStage2Report(null);
          showToast("Cleared Stage 2 shortlist", "info");
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      // --- Template v13 PDF-Style Report Viewer & Saved Library ---
      var ddClipboardBtn = document.getElementById("ddClipboardBtn");
      var ddManualToggleBtn = document.getElementById("ddManualToggleBtn");
      var ddPasteBox = document.getElementById("ddPasteBox");
      var ddTextarea = document.getElementById("ddTextarea");
      var ddRenderBtn = document.getElementById("ddRenderBtn");
      var savedReportsPanel = document.getElementById("savedReportsPanel");
      var savedReportsList = document.getElementById("savedReportsList");
      var rvSymbol = document.getElementById("rvSymbol");
      var rvCompany = document.getElementById("rvCompany");
      var rvDate = document.getElementById("rvDate");
      var rvZoomOut = document.getElementById("rvZoomOut");
      var rvZoomReset = document.getElementById("rvZoomReset");
      var rvZoomIn = document.getElementById("rvZoomIn");
      var rvSetTargetBtn = document.getElementById("rvSetTargetBtn");
      var rvPrintBtn = document.getElementById("rvPrintBtn");
      var rvFullscreenBtn = document.getElementById("rvFullscreenBtn");
      var fsZoomOut = document.getElementById("fsZoomOut");
      var fsZoomReset = document.getElementById("fsZoomReset");
      var fsZoomIn = document.getElementById("fsZoomIn");
      var fsPrintBtn = document.getElementById("fsPrintBtn");
      var fsExitBtn = document.getElementById("fsExitBtn");
      var reportIframe = document.getElementById("reportIframe");
      var activeReportSummary = null;
      var ZOOM_MIN = 60;
      var ZOOM_MAX = 220;
      var ZOOM_STEP = 10;
      var reportZoom = 100;
      try {
        var savedZoom = Number(localStorage.getItem("stonks-report-zoom"));
        if (Number.isFinite(savedZoom) && savedZoom >= ZOOM_MIN && savedZoom <= ZOOM_MAX) {
          reportZoom = Math.round(savedZoom);
        }
      } catch (e) {}

      function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      }

      function setReportFullscreen(enable) {
        var next = Boolean(enable);
        document.body.classList.toggle("report-fullscreen", next);
        if (next) {
          try {
            if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
              var p = document.documentElement.requestFullscreen();
              if (p && p.catch) p.catch(function () {});
            }
          } catch (e) {}
        } else {
          try {
            if (document.fullscreenElement && document.exitFullscreen) {
              var p2 = document.exitFullscreen();
              if (p2 && p2.catch) p2.catch(function () {});
            }
          } catch (e) {}
        }
      }

      document.addEventListener("fullscreenchange", function () {
        if (!document.fullscreenElement && document.body.classList.contains("report-fullscreen")) {
          document.body.classList.remove("report-fullscreen");
        }
      });

      function applyReportZoom(nextPct) {
        reportZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(nextPct)));
        var pctLabel = reportZoom + "%";
        rvZoomReset.textContent = pctLabel;
        rvZoomOut.disabled = reportZoom <= ZOOM_MIN;
        rvZoomIn.disabled = reportZoom >= ZOOM_MAX;
        fsZoomReset.textContent = pctLabel;
        fsZoomOut.disabled = reportZoom <= ZOOM_MIN;
        fsZoomIn.disabled = reportZoom >= ZOOM_MAX;
        try {
          localStorage.setItem("stonks-report-zoom", String(reportZoom));
        } catch (e) {}
        try {
          if (reportIframe && reportIframe.contentDocument && reportIframe.contentDocument.body) {
            reportIframe.contentDocument.body.style.zoom = reportZoom === 100 ? "" : String(reportZoom / 100);
          }
        } catch (e) {}
      }

      function handleZoomWheel(e) {
        if (!e.ctrlKey && !e.metaKey) return;
        if (state.view !== "report") return;
        e.preventDefault();
        var delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
        applyReportZoom(reportZoom + delta);
      }

      function handleZoomKeydown(e) {
        if (e.key === "Escape" && document.body.classList.contains("report-fullscreen")) {
          e.preventDefault();
          setReportFullscreen(false);
          return;
        }
        if (!e.ctrlKey && !e.metaKey) return;
        if (state.view !== "report") return;
        if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") {
          e.preventDefault();
          applyReportZoom(reportZoom + ZOOM_STEP);
        } else if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
          e.preventDefault();
          applyReportZoom(reportZoom - ZOOM_STEP);
        } else if (e.key === "0" || e.code === "Numpad0") {
          e.preventDefault();
          applyReportZoom(100);
        }
      }

      rvZoomOut.addEventListener("click", function () { applyReportZoom(reportZoom - ZOOM_STEP); });
      rvZoomIn.addEventListener("click", function () { applyReportZoom(reportZoom + ZOOM_STEP); });
      rvZoomReset.addEventListener("click", function () { applyReportZoom(100); });
      fsZoomOut.addEventListener("click", function () { applyReportZoom(reportZoom - ZOOM_STEP); });
      fsZoomIn.addEventListener("click", function () { applyReportZoom(reportZoom + ZOOM_STEP); });
      fsZoomReset.addEventListener("click", function () { applyReportZoom(100); });

      rvFullscreenBtn.addEventListener("click", function () {
        setReportFullscreen(true);
      });
      fsExitBtn.addEventListener("click", function () {
        setReportFullscreen(false);
      });

      window.addEventListener("wheel", handleZoomWheel, { passive: false });
      window.addEventListener("keydown", handleZoomKeydown);
      applyReportZoom(reportZoom);

      function syncReportIframeTheme() {
        try {
          if (!reportIframe || !reportIframe.contentDocument || !reportIframe.contentDocument.documentElement) return;
          var isLight = root.getAttribute("data-theme") === "light";
          var theme = isLight ? "light" : "dark";
          reportIframe.contentDocument.documentElement.setAttribute("data-theme", theme);
          var icon = reportIframe.contentDocument.getElementById("themeIcon");
          var label = reportIframe.contentDocument.getElementById("themeLabel");
          if (icon) icon.textContent = isLight ? "☾" : "☀";
          if (label) label.textContent = isLight ? "Dark Mode" : "Light Mode";
        } catch (e) {}
      }

      reportIframe.addEventListener("load", function () {
        syncReportIframeTheme();
        applyReportZoom(reportZoom);
        try {
          if (reportIframe.contentDocument) {
            var iframeThemeBtn = reportIframe.contentDocument.getElementById("themeToggle");
            if (iframeThemeBtn && !iframeThemeBtn.dataset.boundByParent) {
              iframeThemeBtn.dataset.boundByParent = "1";
              iframeThemeBtn.addEventListener("click", function () {
                themeToggle.click();
              });
            }
          }
          if (reportIframe.contentWindow) {
            reportIframe.contentWindow.addEventListener("wheel", handleZoomWheel, { passive: false });
            reportIframe.contentWindow.addEventListener("keydown", handleZoomKeydown);
          }
        } catch (e) {}
      });

      function printActiveReport() {
        try {
          if (reportIframe.contentWindow && reportIframe.contentDocument && reportIframe.contentDocument.body) {
            var prevZoom = reportIframe.contentDocument.body.style.zoom;
            reportIframe.contentDocument.body.style.zoom = "";
            var restore = function () {
              try { reportIframe.contentDocument.body.style.zoom = prevZoom; } catch (e) {}
            };
            reportIframe.contentWindow.addEventListener("afterprint", restore, { once: true });
            reportIframe.contentWindow.focus();
            reportIframe.contentWindow.print();
            setTimeout(restore, 1000);
          } else {
            window.print();
          }
        } catch (e) {
          window.print();
        }
      }

      rvPrintBtn.addEventListener("click", printActiveReport);
      fsPrintBtn.addEventListener("click", printActiveReport);

      rvSetTargetBtn.addEventListener("click", function () {
        if (!activeReportSummary || !activeReportSummary.symbol) return;
        qaSymbol.value = String(activeReportSummary.symbol).toUpperCase();
        var tNum = Number(activeReportSummary.targetPrice);
        if (Number.isFinite(tNum) && tNum > 0) qaTarget.value = String(tNum);
        qaDirection.value = "below";
        qaLabel.value = activeReportSummary.company || activeReportSummary.symbol;
        syncQuickAddHint();
        navigate("watchlist");
        setTargetDrawer(true);
        setTimeout(function () { qaTarget.focus(); }, 60);
      });

      function formatHumanDate(dateStr) {
        var s = String(dateStr || "").trim();
        if (!s) return "";
        var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) {
          var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
          var mon = months[Number(m[2]) - 1];
          var day = Number(m[3]);
          if (mon && day >= 1 && day <= 31) {
            return mon + " " + day + ", " + m[1];
          }
        }
        return s;
      }

      function openReportViewer(summary) {
        activeReportSummary = summary || null;
        if (!summary || !summary.id) return;

        rvSymbol.textContent = summary.symbol || "";
        rvCompany.textContent = summary.company && summary.company !== summary.symbol ? summary.company : "";
        rvDate.textContent = formatHumanDate(summary.asOfDate);

        var targetNum = Number(summary.targetPrice);
        if (summary.symbol) {
          rvSetTargetBtn.style.display = "inline-flex";
          rvSetTargetBtn.textContent =
            Number.isFinite(targetNum) && targetNum > 0
              ? "★ Set target (" + targetNum + (summary.currency ? " " + summary.currency : "") + ") →"
              : "★ Set target price →";
        } else {
          rvSetTargetBtn.style.display = "none";
        }

        reportIframe.src = "/api/reports/" + encodeURIComponent(summary.id) + "/html?t=" + Date.now();
        navigate("report");
      }

      var savedReportsCache = [];
      var libraryCompareBtn = document.getElementById("libraryCompareBtn");
      var menuCompareBadge = document.getElementById("menuCompareBadge");

      function renderSavedReportsList(list) {
        savedReportsCache = Array.isArray(list) ? list : [];
        if (libraryCompareBtn) {
          libraryCompareBtn.style.display = savedReportsCache.length >= 2 ? "inline-flex" : "none";
        }
        if (menuCompareBadge) {
          menuCompareBadge.textContent =
            savedReportsCache.length >= 2
              ? savedReportsCache.length + " reports"
              : "Decide";
        }
        renderComparePicker();

        savedReportsList.innerHTML = "";
        if (savedReportsCache.length === 0) {
          savedReportsPanel.style.display = "none";
          return;
        }
        savedReportsPanel.style.display = "flex";
        savedReportsCache.forEach(function (item) {
          var card = el("div", "lib-card");
          var top = el("div", "lib-top");
          var sym = el("strong", "mono", item.symbol);
          sym.style.fontSize = "15px";
          var vp = el("span", "verdict-pill " + (item.polarity || "watch"), item.verdict || "Review");
          top.appendChild(sym);
          top.appendChild(vp);
          card.appendChild(top);

          var comp = el("div", "cc-name", item.company || item.symbol);
          card.appendChild(comp);

          var dateLabel = formatHumanDate(item.asOfDate);
          var metaTxt = dateLabel + (item.targetPrice ? (dateLabel ? " · " : "") + "Target " + item.targetPrice + (item.currency ? " " + item.currency : "") : "");
          card.appendChild(el("div", "setting-hint", metaTxt));

          var acts = el("div", "lib-actions");
          if (state.deletingReportId === item.id) {
            var confirmDelBtn = el("button", "btn btn-danger-solid btn-sm", "Confirm delete");
            confirmDelBtn.type = "button";
            confirmDelBtn.addEventListener("click", async function () {
              try {
                var res = await apiJson("/api/reports/" + encodeURIComponent(item.id), { method: "DELETE" });
                state.deletingReportId = null;
                renderSavedReportsList(res.reports || []);
                showToast("Deleted report for " + item.symbol, "info");
              } catch (err) {
                showToast(err.message, "error");
              }
            });
            var cancelDelBtn = el("button", "btn btn-ghost btn-sm", "Cancel");
            cancelDelBtn.type = "button";
            cancelDelBtn.addEventListener("click", function () {
              state.deletingReportId = null;
              renderSavedReportsList(savedReportsCache);
            });
            acts.appendChild(confirmDelBtn);
            acts.appendChild(cancelDelBtn);
          } else {
            var openBtn = el("button", "btn btn-primary btn-sm", "Open report →");
            openBtn.type = "button";
            openBtn.addEventListener("click", function () {
              openReportViewer(item);
            });

            var delBtn = el("button", "btn btn-danger btn-sm", "Delete");
            delBtn.type = "button";
            delBtn.addEventListener("click", function () {
              state.deletingReportId = item.id;
              renderSavedReportsList(savedReportsCache);
            });

            acts.appendChild(openBtn);
            acts.appendChild(delBtn);
          }
          card.appendChild(acts);
          savedReportsList.appendChild(card);
        });
      }

      async function loadSavedReports() {
        try {
          var res = await apiJson("/api/reports");
          renderSavedReportsList(res.reports || []);
        } catch (e) {}
      }

      async function submitDeepDiveRaw(rawText) {
        try {
          var res = await apiJson("/api/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: rawText })
          });
          renderSavedReportsList(res.reports || []);
          ddPasteBox.classList.remove("open");
          ddTextarea.value = "";
          var summaries = Array.isArray(res.summaries) ? res.summaries : (res.summary ? [res.summary] : []);
          if (summaries.length > 1) {
            lastBatchSavedIds = summaries.map(function (s) { return s.id; });
            var syms = summaries.map(function (s) { return s.symbol; }).join(", ");
            ddBatchSavedText.textContent =
              "Saved " + summaries.length + " deep-dive reports (" + syms + ") to your research library below.";
            ddBatchCompareBtn.textContent = "Compare these " + summaries.length + " stocks →";
            ddBatchSavedBar.classList.add("visible");
            showToast("Saved " + summaries.length + " deep-dive reports (" + syms + ")!");
            savedReportsPanel.scrollIntoView({ behavior: "smooth", block: "start" });
          } else {
            ddBatchSavedBar.classList.remove("visible");
            if (res.summary) {
              openReportViewer(res.summary);
            }
            showToast("Saved & opened deep-dive report!");
          }
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      ddManualToggleBtn.addEventListener("click", function () {
        ddPasteBox.classList.toggle("open");
        if (ddPasteBox.classList.contains("open")) ddTextarea.focus();
      });

      ddRenderBtn.addEventListener("click", function () {
        submitDeepDiveRaw(ddTextarea.value);
      });

      ddClipboardBtn.addEventListener("click", async function () {
        try {
          var cb = await apiJson("/api/clipboard");
          if (!cb.text || !cb.text.trim()) {
            showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
            return;
          }
          await submitDeepDiveRaw(cb.text);
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      // --- Compare Stocks (Head-to-Head Finalists) ---
      var comparePickerGrid = document.getElementById("comparePickerGrid");
      var compareSelectionHint = document.getElementById("compareSelectionHint");
      var compareEmptyHint = document.getElementById("compareEmptyHint");
      var compareEmptyText = document.getElementById("compareEmptyText");
      var compareSelectAllBtn = document.getElementById("compareSelectAllBtn");
      var compareClearSelBtn = document.getElementById("compareClearSelBtn");
      var compareFocusGroup = document.getElementById("compareFocusGroup");
      var generateCompareBtn = document.getElementById("generateCompareBtn");
      var compareCopiedBar = document.getElementById("compareCopiedBar");
      var compareCopiedText = document.getElementById("compareCopiedText");
      var compareRecopyBtn = document.getElementById("compareRecopyBtn");
      var cmpClipboardBtn = document.getElementById("cmpClipboardBtn");
      var cmpManualToggleBtn = document.getElementById("cmpManualToggleBtn");
      var cmpPasteBox = document.getElementById("cmpPasteBox");
      var cmpTextarea = document.getElementById("cmpTextarea");
      var cmpRenderBtn = document.getElementById("cmpRenderBtn");
      var compareResultHost = document.getElementById("compareResultHost");
      var savedComparisonsPanel = document.getElementById("savedComparisonsPanel");
      var savedComparisonsList = document.getElementById("savedComparisonsList");

      var compareState = {
        selectedIds: {},
        focus: "balanced",
        lastPrompt: ""
      };

      function getSelectedCompareIds() {
        return savedReportsCache
          .filter(function (item) { return Boolean(compareState.selectedIds[item.id]); })
          .map(function (item) { return item.id; });
      }

      function syncCompareButtonState() {
        var ids = getSelectedCompareIds();
        var count = ids.length;
        generateCompareBtn.disabled = count < 2;
        if (count >= 2) {
          generateCompareBtn.textContent = "Compare " + count + " stocks & copy prompt";
          compareSelectionHint.textContent = count + " finalists selected — ready to build your head-to-head prompt";
        } else if (savedReportsCache.length >= 2) {
          generateCompareBtn.textContent = "Generate & copy comparison prompt";
          compareSelectionHint.textContent = "Pick at least 2 saved deep-dive reports (" + count + " selected)";
        } else {
          generateCompareBtn.textContent = "Generate & copy comparison prompt";
          compareSelectionHint.textContent = "You need at least 2 saved deep-dive reports to compare";
        }
      }

      function renderComparePicker() {
        if (!comparePickerGrid) return;
        comparePickerGrid.innerHTML = "";

        // Prune deleted IDs
        var validMap = {};
        savedReportsCache.forEach(function (item) { validMap[item.id] = true; });
        Object.keys(compareState.selectedIds).forEach(function (k) {
          if (!validMap[k]) delete compareState.selectedIds[k];
        });

        if (savedReportsCache.length < 2) {
          compareEmptyHint.style.display = "flex";
          compareEmptyHint.classList.add("visible");
          compareEmptyText.textContent =
            savedReportsCache.length === 1
              ? "You have 1 saved deep-dive report (" + savedReportsCache[0].symbol + "). Save at least 1 more deep-dive report to compare them head-to-head."
              : "No saved deep-dive reports yet. Run and save at least 2 deep-dive reports first so you can compare them head-to-head.";
        } else {
          compareEmptyHint.style.display = "none";
          compareEmptyHint.classList.remove("visible");
        }

        savedReportsCache.forEach(function (item) {
          var isSelected = Boolean(compareState.selectedIds[item.id]);
          var card = document.createElement("button");
          card.type = "button";
          card.className = "compare-pick-card" + (isSelected ? " selected" : "");

          var top = el("div", "lib-top");
          var left = el("div");
          left.style.display = "flex";
          left.style.alignItems = "center";
          left.style.gap = "8px";
          var chk = el("span", "pick-check", "✓");
          var sym = el("strong", "mono", item.symbol);
          sym.style.fontSize = "15px";
          left.appendChild(chk);
          left.appendChild(sym);
          var vp = el("span", "verdict-pill " + (item.polarity || "watch"), item.verdict || "Review");
          top.appendChild(left);
          top.appendChild(vp);
          card.appendChild(top);

          card.appendChild(el("div", "cc-name", item.company || item.symbol));
          var dateLbl = formatHumanDate(item.asOfDate);
          var metaTxt = dateLbl + (item.targetPrice ? (dateLbl ? " · " : "") + "Target " + item.targetPrice + (item.currency ? " " + item.currency : "") : "");
          card.appendChild(el("div", "setting-hint", metaTxt));

          card.addEventListener("click", function () {
            if (compareState.selectedIds[item.id]) {
              delete compareState.selectedIds[item.id];
            } else {
              compareState.selectedIds[item.id] = true;
            }
            renderComparePicker();
          });

          comparePickerGrid.appendChild(card);
        });

        syncCompareButtonState();
      }

      compareSelectAllBtn.addEventListener("click", function () {
        savedReportsCache.forEach(function (item) {
          compareState.selectedIds[item.id] = true;
        });
        renderComparePicker();
      });

      compareClearSelBtn.addEventListener("click", function () {
        compareState.selectedIds = {};
        renderComparePicker();
      });

      compareFocusGroup.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-focus]");
        if (!btn) return;
        compareState.focus = btn.getAttribute("data-focus");
        compareFocusGroup.querySelectorAll(".pill-opt").forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
      });

      generateCompareBtn.addEventListener("click", async function () {
        var ids = getSelectedCompareIds();
        if (ids.length < 2) {
          showToast("Select at least 2 saved deep-dive reports first", "error");
          return;
        }
        generateCompareBtn.disabled = true;
        try {
          var res = await apiJson("/api/compare/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reportIds: ids, focus: compareState.focus })
          });
          compareState.lastPrompt = res.prompt || "";
          if (compareState.lastPrompt && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(compareState.lastPrompt).catch(function () {});
          }
          var symJoin = Array.isArray(res.symbols) ? res.symbols.join(" vs. ") : ids.length + " stocks";
          compareCopiedText.textContent =
            "Copied comparison prompt for " + symJoin + " — paste into Gemini, then paste its JSON verdict below.";
          compareCopiedBar.classList.add("visible");
          showToast("Comparison prompt copied for " + symJoin + "!");
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          syncCompareButtonState();
        }
      });

      compareRecopyBtn.addEventListener("click", function () {
        if (!compareState.lastPrompt) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(compareState.lastPrompt).catch(function () {});
        }
        showToast("Copied comparison prompt to clipboard!");
      });

      function riskClass(level) {
        var s = String(level || "").toLowerCase();
        if (s.indexOf("low") >= 0) return "risk-low";
        if (s.indexOf("high") >= 0) return "risk-high";
        if (s.indexOf("elev") >= 0) return "risk-elevated";
        return "risk-moderate";
      }

      function renderComparisonResult(cmp) {
        compareResultHost.innerHTML = "";
        if (!cmp || !cmp.verdict) {
          compareResultHost.style.display = "none";
          return;
        }
        compareResultHost.style.display = "flex";

        var verd = cmp.verdict || {};
        var rankings = Array.isArray(cmp.rankings) ? cmp.rankings.slice() : [];
        rankings.sort(function (a, b) { return Number(a.rank || 99) - Number(b.rank || 99); });

        // 1. Verdict & Capital Allocation Banner
        var banner = el("div", "compare-verdict-banner");
        var topRow = el("div", "compare-verdict-top");
        var left = el("div");
        left.style.display = "flex";
        left.style.flexDirection = "column";
        left.style.gap = "8px";
        left.style.flex = "1";

        var badgeRow = el("div", "stage2-top");
        var decLabel = verd.decisionType || "Final verdict";
        var winSym = verd.winnerSymbol ? String(verd.winnerSymbol).toUpperCase() : "";
        badgeRow.appendChild(
          el("span", "compare-winner-badge", winSym ? "★ " + decLabel + ": " + winSym : "★ " + decLabel)
        );
        if (cmp.focus) badgeRow.appendChild(el("span", "cc-region", cmp.focus));
        if (cmp.date) badgeRow.appendChild(el("span", "setting-hint", formatHumanDate(cmp.date)));
        left.appendChild(badgeRow);

        var hl = el("h3", "subview-title", verd.headline || "Head-to-head comparison verdict");
        hl.style.fontSize = "20px";
        left.appendChild(hl);

        if (verd.rationale) {
          var rat = el("p", "rule-desc", verd.rationale);
          rat.style.fontSize = "13.5px";
          rat.style.color = "var(--ink)";
          left.appendChild(rat);
        }

        var printBtn = el("button", "btn btn-ghost btn-sm no-print", "Print / save PDF");
        printBtn.type = "button";
        printBtn.addEventListener("click", function () { window.print(); });
        topRow.appendChild(left);
        topRow.appendChild(printBtn);
        banner.appendChild(topRow);

        if (Array.isArray(verd.allocation) && verd.allocation.length) {
          var strip = el("div", "compare-alloc-strip");
          verd.allocation.forEach(function (a, idx) {
            var pct = Number(a.allocationPct);
            var chip = el("div", "alloc-chip" + (idx === 0 && pct > 0 ? " primary-pick" : ""));
            chip.appendChild(el("strong", "mono", String(a.symbol || "").toUpperCase()));
            chip.appendChild(el("span", "mono", Number.isFinite(pct) ? pct + "%" : "—"));
            var sub = [a.role, a.timing].filter(Boolean).join(" · ");
            if (sub) chip.appendChild(el("span", "setting-hint", sub));
            strip.appendChild(chip);
          });
          banner.appendChild(strip);
        }
        compareResultHost.appendChild(banner);

        // Compute scale max for upside/downside bars
        var maxUp = 50;
        var maxDown = 25;
        rankings.forEach(function (r) {
          var b = Math.abs(Number(r.upside5yBasePct || 0));
          var bl = Math.abs(Number(r.upside5yBullPct || 0));
          var dn = Math.abs(Number(r.downsideRiskPct || 0));
          if (b > maxUp) maxUp = b;
          if (bl > maxUp) maxUp = bl;
          if (dn > maxDown) maxDown = dn;
        });

        // 2. Ranked Finalist Cards (Upside vs Risk + Tradeoffs)
        var grid = el("div", "compare-rank-grid");
        rankings.forEach(function (r) {
          var rankNum = Number(r.rank || 0);
          var card = el("div", "compare-rank-card" + (rankNum === 1 ? " rank-1" : ""));

          var head = el("div", "rank-head");
          var hLeft = el("div");
          hLeft.style.display = "flex";
          hLeft.style.flexDirection = "column";
          hLeft.style.gap = "4px";
          var titleLine = el("div", "stage2-top");
          titleLine.appendChild(el("span", "rank-medal mono", "#" + (rankNum || "—")));
          var symEl = el("strong", "mono", String(r.symbol || "").toUpperCase());
          symEl.style.fontSize = "17px";
          titleLine.appendChild(symEl);
          if (r.scoreOutOf100 !== undefined && r.scoreOutOf100 !== null) {
            titleLine.appendChild(el("span", "cc-region mono", r.scoreOutOf100 + "/100"));
          }
          hLeft.appendChild(titleLine);
          if (r.company) hLeft.appendChild(el("div", "cc-name", r.company));
          if (r.bestFor) hLeft.appendChild(el("div", "setting-hint", "Best for: " + r.bestFor));

          var hRight = el("div");
          hRight.style.display = "flex";
          hRight.style.flexDirection = "column";
          hRight.style.alignItems = "flex-end";
          hRight.style.gap = "6px";
          if (r.riskLevel) {
            hRight.appendChild(el("span", "risk-badge " + riskClass(r.riskLevel), r.riskLevel + " risk"));
          }
          var tNum = Number(r.targetPrice);
          if (r.symbol) {
            var setBtn = el(
              "button",
              "btn btn-gold btn-sm no-print",
              Number.isFinite(tNum) && tNum > 0
                ? "★ Set target (" + tNum + (r.currency ? " " + r.currency : "") + ")"
                : "★ Set target"
            );
            setBtn.type = "button";
            setBtn.addEventListener("click", function () {
              qaSymbol.value = String(r.symbol).toUpperCase();
              if (Number.isFinite(tNum) && tNum > 0) qaTarget.value = String(tNum);
              qaDirection.value = "below";
              qaLabel.value = r.company || r.symbol;
              syncQuickAddHint();
              navigate("watchlist");
              setTargetDrawer(true);
              setTimeout(function () { qaTarget.focus(); }, 60);
            });
            hRight.appendChild(setBtn);
          }

          head.appendChild(hLeft);
          head.appendChild(hRight);
          card.appendChild(head);

          // Visual 5Y Upside vs. Downside Risk bars
          var bars = el("div", "upside-bars");
          var basePct = Number(r.upside5yBasePct);
          var baseCagr = Number(r.upside5yBaseCagrPct);
          var bullPct = Number(r.upside5yBullPct);
          var downPct = Number(r.downsideRiskPct);

          var addBar = function (label, val, maxScale, cls, valText) {
            var row = el("div", "ubar-row");
            row.appendChild(el("span", "setting-hint", label));
            var trk = el("div", "ubar-track");
            var fill = el("div", "ubar-fill " + cls);
            fill.style.width = Math.max(5, Math.min(100, Math.round((Math.abs(val) / maxScale) * 100))) + "%";
            trk.appendChild(fill);
            row.appendChild(trk);
            var numEl = el("strong", "mono", valText);
            numEl.style.textAlign = "right";
            row.appendChild(numEl);
            bars.appendChild(row);
          };

          if (Number.isFinite(basePct)) {
            addBar(
              "5Y base upside",
              basePct,
              maxUp,
              "base",
              (basePct >= 0 ? "+" : "") + basePct + "%" + (Number.isFinite(baseCagr) ? " (" + baseCagr + "%/y)" : "")
            );
          }
          if (Number.isFinite(bullPct)) {
            addBar("5Y bull upside", bullPct, maxUp, "bull", (bullPct >= 0 ? "+" : "") + bullPct + "%");
          }
          if (Number.isFinite(downPct)) {
            var negDown = downPct > 0 ? -downPct : downPct;
            addBar("Downside risk", negDown, maxDown, "bear", negDown + "%");
          }
          card.appendChild(bars);

          if (r.upsideDrivers) {
            var ud = el("p", "rule-desc", "Upside math: " + r.upsideDrivers);
            card.appendChild(ud);
          }
          if (r.biggestRisk) {
            var br = el("p", "rule-desc", "Biggest risk: " + r.biggestRisk);
            card.appendChild(br);
          }

          // Tradeoffs: What you gain vs. What you give up
          var tCols = el("div", "tradeoff-cols");
          var gainBox = el("div", "tradeoff-box gain");
          gainBox.appendChild(el("span", "rule-title", "What you gain"));
          var gUl = el("ul", "tradeoff-list");
          (Array.isArray(r.whatYouGain) ? r.whatYouGain : []).forEach(function (g) {
            gUl.appendChild(el("li", null, g));
          });
          gainBox.appendChild(gUl);

          var giveBox = el("div", "tradeoff-box giveup");
          giveBox.appendChild(el("span", "rule-title", "What you give up"));
          var guUl = el("ul", "tradeoff-list");
          (Array.isArray(r.whatYouGiveUp) ? r.whatYouGiveUp : []).forEach(function (g) {
            guUl.appendChild(el("li", null, g));
          });
          giveBox.appendChild(guUl);

          tCols.appendChild(gainBox);
          tCols.appendChild(giveBox);
          card.appendChild(tCols);

          if (r.pickThisIf) {
            card.appendChild(el("div", "pick-if-strip", r.pickThisIf));
          }

          grid.appendChild(card);
        });
        compareResultHost.appendChild(grid);

        // 3. Head-to-Head Matrix Table
        if (rankings.length) {
          var matPanel = el("div", "panel");
          matPanel.style.padding = "0";
          matPanel.style.overflow = "hidden";
          matPanel.style.borderColor = "var(--border-strong)";
          var tf = el("div", "table-frame");
          tf.style.border = "none";
          tf.style.borderRadius = "0";
          var tbl = el("table", "watchlist-table");
          tbl.innerHTML =
            "<thead><tr><th>Stock</th><th>Price &amp; margin of safety</th><th>5Y base / bull</th><th>Downside &amp; risk</th><th>Moat &amp; quality</th><th>Entry readiness</th></tr></thead>";
          var tb = el("tbody");
          rankings.forEach(function (r) {
            var tr = document.createElement("tr");
            var symTd = el("td", "sym-strong mono", "#" + (r.rank || "") + " " + String(r.symbol || "").toUpperCase());
            var priceTd = el("td", "", [r.currentPrice, r.marginOfSafety].filter(Boolean).join(" · ") || "—");
            var fmtSignedPct = function (v) {
              var n = Number(v);
              if (v === undefined || v === null || !Number.isFinite(n)) return "—";
              return (n >= 0 ? "+" : "") + n + "%";
            };
            var upTxt =
              fmtSignedPct(r.upside5yBasePct) +
              (r.upside5yBullPct !== undefined && r.upside5yBullPct !== null
                ? " / " + fmtSignedPct(r.upside5yBullPct)
                : "");
            var upTd = el("td", "mono", upTxt);
            upTd.style.color = "var(--emerald-ink)";
            upTd.style.fontWeight = "700";
            var dnTxt =
              (r.downsideRiskPct !== undefined ? (Number(r.downsideRiskPct) > 0 ? "-" : "") + r.downsideRiskPct + "%" : "—") +
              (r.riskLevel ? " · " + r.riskLevel : "");
            var dnTd = el("td", "", dnTxt);
            var moatTd = el("td", "", r.moatAndQuality || "—");
            var entryTd = el("td", "", r.entryReadiness || "—");
            tr.appendChild(symTd);
            tr.appendChild(priceTd);
            tr.appendChild(upTd);
            tr.appendChild(dnTd);
            tr.appendChild(moatTd);
            tr.appendChild(entryTd);
            tb.appendChild(tr);
          });
          tbl.appendChild(tb);
          tf.appendChild(tbl);
          matPanel.appendChild(tf);
          compareResultHost.appendChild(matPanel);
        }

        // 4. Flip Triggers
        if (Array.isArray(verd.flipTriggers) && verd.flipTriggers.length) {
          var flipPanel = el("div", "panel panel-gold");
          flipPanel.appendChild(el("h3", "help-section-title", "What would flip the verdict"));
          var fUl = el("ul", "tradeoff-list");
          verd.flipTriggers.forEach(function (t) {
            fUl.appendChild(el("li", null, t));
          });
          flipPanel.appendChild(fUl);
          compareResultHost.appendChild(flipPanel);
        }
      }

      var savedComparisonsCache = [];

      function renderSavedComparisonsList(list) {
        savedComparisonsCache = Array.isArray(list) ? list : [];
        savedComparisonsList.innerHTML = "";
        if (savedComparisonsCache.length === 0) {
          savedComparisonsPanel.style.display = "none";
          return;
        }
        savedComparisonsPanel.style.display = "flex";
        savedComparisonsCache.forEach(function (item) {
          var card = el("div", "lib-card");
          var top = el("div", "lib-top");
          var syms = el("strong", "mono", (item.symbols || []).join(" vs. ") || item.id);
          syms.style.fontSize = "14px";
          top.appendChild(syms);
          if (item.winnerSymbol) {
            top.appendChild(el("span", "verdict-pill buy", "★ " + item.winnerSymbol));
          }
          card.appendChild(top);

          if (item.headline) {
            card.appendChild(el("div", "cc-name", item.headline));
          }
          var metaTxt = [formatHumanDate(item.date), item.focus].filter(Boolean).join(" · ");
          card.appendChild(el("div", "setting-hint", metaTxt));

          var acts = el("div", "lib-actions");
          if (state.deletingComparisonId === item.id) {
            var confirmCmpBtn = el("button", "btn btn-danger-solid btn-sm", "Confirm delete");
            confirmCmpBtn.type = "button";
            confirmCmpBtn.addEventListener("click", async function () {
              try {
                var res = await apiJson("/api/comparisons/" + encodeURIComponent(item.id), { method: "DELETE" });
                state.deletingComparisonId = null;
                renderSavedComparisonsList(res.comparisons || []);
                showToast("Deleted saved comparison", "info");
              } catch (err) {
                showToast(err.message, "error");
              }
            });
            var cancelCmpBtn = el("button", "btn btn-ghost btn-sm", "Cancel");
            cancelCmpBtn.type = "button";
            cancelCmpBtn.addEventListener("click", function () {
              state.deletingComparisonId = null;
              renderSavedComparisonsList(savedComparisonsCache);
            });
            acts.appendChild(confirmCmpBtn);
            acts.appendChild(cancelCmpBtn);
          } else {
            var openBtn = el("button", "btn btn-primary btn-sm", "Open verdict →");
            openBtn.type = "button";
            openBtn.addEventListener("click", async function () {
              try {
                var res = await apiJson("/api/comparisons/" + encodeURIComponent(item.id));
                renderComparisonResult(res.comparison);
                compareResultHost.scrollIntoView({ behavior: "smooth", block: "start" });
              } catch (err) {
                showToast(err.message, "error");
              }
            });

            var delBtn = el("button", "btn btn-danger btn-sm", "Delete");
            delBtn.type = "button";
            delBtn.addEventListener("click", function () {
              state.deletingComparisonId = item.id;
              renderSavedComparisonsList(savedComparisonsCache);
            });

            acts.appendChild(openBtn);
            acts.appendChild(delBtn);
          }
          card.appendChild(acts);
          savedComparisonsList.appendChild(card);
        });
      }

      async function loadComparisons() {
        try {
          var res = await apiJson("/api/comparisons");
          renderSavedComparisonsList(res.comparisons || []);
        } catch (e) {}
      }

      async function submitComparisonRaw(rawText) {
        try {
          var res = await apiJson("/api/comparisons", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: rawText })
          });
          renderSavedComparisonsList(res.comparisons || []);
          renderComparisonResult(res.comparison);
          cmpPasteBox.classList.remove("open");
          cmpTextarea.value = "";
          showToast("Saved & displayed comparison verdict!");
          compareResultHost.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      cmpManualToggleBtn.addEventListener("click", function () {
        cmpPasteBox.classList.toggle("open");
        if (cmpPasteBox.classList.contains("open")) cmpTextarea.focus();
      });

      cmpRenderBtn.addEventListener("click", function () {
        submitComparisonRaw(cmpTextarea.value);
      });

      cmpClipboardBtn.addEventListener("click", async function () {
        try {
          var cb = await apiJson("/api/clipboard");
          if (!cb.text || !cb.text.trim()) {
            showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
            return;
          }
          await submitComparisonRaw(cb.text);
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      // --- Backup/Restore ---
      if (exportBackupBtn) {
        exportBackupBtn.addEventListener("click", async function () {
          try {
            var res = await fetch("/api/backup/export", {
              headers: { "X-Stonks-Client": "1" }
            });
            if (!res.ok) throw new Error("Export failed (" + res.status + ")");
            var blob = await res.blob();
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "stonks-backup-" + new Date().toISOString().slice(0, 10) + ".json";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            showToast("Downloaded backup JSON!");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      if (importBackupBtn && importBackupFile) {
        importBackupBtn.addEventListener("click", function () {
          importBackupFile.click();
        });
        importBackupFile.addEventListener("change", async function () {
          var file = importBackupFile.files && importBackupFile.files[0];
          importBackupFile.value = "";
          if (!file) return;
          try {
            var text = await file.text();
            var parsed = JSON.parse(text);
            var res = await apiJson("/api/backup/import", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(parsed)
            });
            showToast(
              "Restored backup (" +
              (res.reportsRestored || 0) + " reports, " +
              (res.comparisonsRestored || 0) + " comparisons)"
            );
            loadSettings();
            loadAlerts();
            loadStage2();
            loadSavedReports();
            loadComparisons();
          } catch (err) {
            showToast("Import failed: " + err.message, "error");
          }
        });
      }

      // --- In-App Updater (GitHub main branch) ---
      function renderUpdateInfo(info) {
        state.updateInfo = info || null;
        if (!info) return;

        var showBanner = Boolean(info.updateAvailable);
        if (updateNavBtn) {
          updateNavBtn.style.display = showBanner ? "inline-flex" : "none";
          if (showBanner && info.latestMessage) {
            updateNavBtn.title = "Update available: " + info.latestMessage;
          }
        }

        if (updateStatusText) {
          if (info.updateAvailable) {
            updateStatusText.textContent =
              "Update available (" + info.latestShortSha + "): " + (info.latestMessage || "New version on GitHub");
            updateStatusText.style.color = "var(--gold-ink)";
          } else {
            var tag = "v" + (info.currentVersion || "1.0.0") +
              (info.currentShortSha ? " · " + info.currentShortSha : "");
            updateStatusText.textContent = "Up to date (" + tag + ")";
            updateStatusText.style.color = "var(--emerald-ink)";
          }
        }

        if (updateMetaHint) {
          var metaParts = [];
          if (info.latestDate) metaParts.push("Latest commit: " + formatHumanDate(info.latestDate));
          if (info.isGitRepo) {
            metaParts.push("Git repository detected — run git pull (or Update.bat) to update");
          } else {
            metaParts.push("Your watchlist, settings, and reports are always preserved.");
          }
          updateMetaHint.textContent = metaParts.join(" · ");
        }

        if (applyUpdateBtn) {
          applyUpdateBtn.style.display =
            info.updateAvailable && !info.isGitRepo ? "inline-flex" : "none";
        }
      }

      async function checkForUpdates(force, quiet) {
        if (checkUpdateBtn) checkUpdateBtn.disabled = true;
        if (!quiet && updateStatusText) {
          updateStatusText.textContent = "Checking GitHub for updates...";
          updateStatusText.style.color = "";
        }
        try {
          var info = await apiJson("/api/update/check" + (force ? "?force=1" : ""));
          renderUpdateInfo(info);
          if (!quiet) {
            if (info.updateAvailable) {
              showToast("Update available (" + info.latestShortSha + "): " + info.latestMessage);
            } else {
              showToast("You're on the latest version!");
            }
          }
        } catch (err) {
          if (quiet) {
            if (updateStatusText) {
              updateStatusText.textContent = "Offline — click Check for updates anytime";
              updateStatusText.style.color = "";
            }
          } else {
            if (updateStatusText) {
              updateStatusText.textContent = "Could not check for updates: " + err.message;
              updateStatusText.style.color = "var(--danger)";
            }
            showToast("Update check failed: " + err.message, "error");
          }
        } finally {
          if (checkUpdateBtn) checkUpdateBtn.disabled = false;
        }
      }

      function pollForRestartAndReload() {
        var attempts = 0;
        var maxAttempts = 50; // ~25 seconds
        var timer = setInterval(async function () {
          attempts++;
          try {
            var res = await fetch("/api/health", { cache: "no-store" });
            if (res.ok) {
              clearInterval(timer);
              window.location.reload();
              return;
            }
          } catch (e) {
            // server still restarting
          }
          if (attempts >= maxAttempts) {
            clearInterval(timer);
            if (updateOverlayTitle) updateOverlayTitle.textContent = "Update complete";
            if (updateOverlayDesc) {
              updateOverlayDesc.textContent =
                "Reopen Stonks from your Desktop shortcut or refresh this tab if it doesn't load automatically.";
            }
          }
        }, 500);
      }

      if (updateNavBtn) {
        updateNavBtn.addEventListener("click", function () {
          navigate("settings");
          if (updatesPanel) {
            setTimeout(function () {
              updatesPanel.scrollIntoView({ behavior: "smooth", block: "center" });
            }, 80);
          }
        });
      }

      if (checkUpdateBtn) {
        checkUpdateBtn.addEventListener("click", function () {
          checkForUpdates(true, false);
        });
      }

      if (applyUpdateBtn) {
        applyUpdateBtn.addEventListener("click", async function () {
          applyUpdateBtn.disabled = true;
          state.restartingForUpdate = true;
          if (updateOverlayTitle) updateOverlayTitle.textContent = "Updating Stonks…";
          if (updateOverlayDesc) {
            updateOverlayDesc.textContent =
              "Downloading the latest version and restarting automatically. Your watchlist, settings, and reports are safe.";
          }
          if (updateOverlay) updateOverlay.classList.add("visible");
          try {
            var res = await apiJson("/api/update/apply", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}"
            });
            if (res && res.restarting) {
              if (updateOverlayTitle) updateOverlayTitle.textContent = "Restarting Stonks…";
              if (updateOverlayDesc) {
                updateOverlayDesc.textContent =
                  "Updated to " + (res.shortSha || "latest") + ". Reloading automatically…";
              }
              setTimeout(pollForRestartAndReload, 700);
            } else {
              window.location.reload();
            }
          } catch (err) {
            state.restartingForUpdate = false;
            if (updateOverlay) updateOverlay.classList.remove("visible");
            applyUpdateBtn.disabled = false;
            showToast("Update failed: " + err.message, "error");
          }
        });
      }

      // --- Init ---
      loadSettings();
      loadLastScanSkipped();
      loadStage2();
      loadSavedReports();
      loadComparisons();
      loadAlerts();
      connectSSE();
      checkForUpdates(false, true);
    })();
