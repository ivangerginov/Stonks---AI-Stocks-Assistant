    (function () {
      "use strict";

      var ALL_REGION_SLICES = ["us", "eu", "asia", "sa", "other"];
      var REGION_DISPLAY_NAMES = {
        us: "US",
        eu: "EU",
        asia: "Asia",
        sa: "South America",
        other: "Other World"
      };

      var state = {
        view: "menu",
        settingsReturnView: "menu",
        libraryReturnView: "menu",
        reportReturnView: "library",
        selectedRegions: { us: true, eu: true, asia: true, sa: true, other: true },
        mode: "clipboard",
        running: false,
        runningAction: null,
        runningStartedAt: null,
        timerInterval: null,
        lastPhase: "idle",
        lastProgress: null,
        alerts: [],
        settings: null,
        editingAlertKey: null,
        deletingAlertKey: null,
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
      var themeModeGroup = document.getElementById("themeModeGroup");

      var menuWatchlistBadge = document.getElementById("menuWatchlistBadge");
      var menuLibraryBadge = document.getElementById("menuLibraryBadge");
      var miniRunner = document.getElementById("miniRunner");
      var miniRunnerTitle = document.getElementById("miniRunnerTitle");
      var miniRunnerSub = document.getElementById("miniRunnerSub");
      var miniRunnerPct = document.getElementById("miniRunnerPct");

      var regionGroup = document.getElementById("regionGroup");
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
      var lastSkippedExpandLabel = document.getElementById("lastSkippedExpandLabel");
      var lastSkippedCopyBtn = document.getElementById("lastSkippedCopyBtn");
      var lastSkippedDismissBtn = document.getElementById("lastSkippedDismissBtn");
      var lastSkippedMeta = document.getElementById("lastSkippedMeta");
      var lastSkippedGrid = document.getElementById("lastSkippedGrid");
      var lastScanSkippedData = null;

      var savedScanResultsPanel = document.getElementById("savedScanResultsPanel");
      var savedScanCountPill = document.getElementById("savedScanCountPill");
      var savedScanNewPill = document.getElementById("savedScanNewPill");
      var savedScanAgeBadge = document.getElementById("savedScanAgeBadge");
      var savedScanMeta = document.getElementById("savedScanMeta");
      var savedScanCopyNewPromptBtn = document.getElementById("savedScanCopyNewPromptBtn");
      var savedScanCopyPromptBtn = document.getElementById("savedScanCopyPromptBtn");
      var savedScanClearBtn = document.getElementById("savedScanClearBtn");
      var savedScanTelemetry = document.getElementById("savedScanTelemetry");
      var savedScanPassedList = document.getElementById("savedScanPassedList");
      var savedScanNextStep = document.getElementById("savedScanNextStep");
      var lastScanResultsData = null;

      var ddQueuePanel = document.getElementById("ddQueuePanel");
      var ddStep1Panel = document.getElementById("ddStep1Panel");
      var ddStep1Status = document.getElementById("ddStep1Status");
      var ddPastePanel = document.getElementById("ddPastePanel");
      var savedReportsCountPill = document.getElementById("savedReportsCountPill");
      var cmpStep1Panel = document.getElementById("cmpStep1Panel");
      var cmpPastePanel = document.getElementById("cmpPastePanel");
      var savedComparisonsCountPill = document.getElementById("savedComparisonsCountPill");
      var settingsScannerSummary = document.getElementById("settingsScannerSummary");
      var settingsAlertsSummary = document.getElementById("settingsAlertsSummary");
      var settingsAutoScanSummary = document.getElementById("settingsAutoScanSummary");
      var settingsNotifSummary = document.getElementById("settingsNotifSummary");
      var updateSummaryBadge = document.getElementById("updateSummaryBadge");

      function setCollapsibleOpen(panelOrId, open) {
        var panel = typeof panelOrId === "string" ? document.getElementById(panelOrId) : panelOrId;
        if (!panel) return;
        var next = Boolean(open);
        panel.classList.toggle("open", next);
        var btn = panel.querySelector(".collapsible-toggle");
        if (btn) {
          btn.setAttribute("aria-expanded", next ? "true" : "false");
          var hint = btn.querySelector(".collapsible-action-hint");
          if (hint) hint.textContent = next ? "Hide" : "Expand";
        }
      }

      document.querySelectorAll("[data-collapsible-toggle]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var targetId = btn.getAttribute("data-collapsible-toggle");
          var panel = document.getElementById(targetId);
          if (!panel) return;
          setCollapsibleOpen(panel, !panel.classList.contains("open"));
        });
      });
      var runAlertsBtn = document.getElementById("runAlertsBtn");
      var alertsViewCount = document.getElementById("alertsViewCount");
      var alertsIdleCard = document.getElementById("alertsIdleCard");

      var scanInlineProgress = document.getElementById("scanInlineProgress");
      var scanEtaText = document.getElementById("scanEtaText");
      var scanCountText = document.getElementById("scanCountText");
      var scanInlinePct = document.getElementById("scanInlinePct");
      var scanInlineBar = document.getElementById("scanInlineBar");
      var scanInlineFill = document.getElementById("scanInlineFill");
      var scanInlineStopBtn = document.getElementById("scanInlineStopBtn");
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

      function getDataAgeInfo(isoOrDate) {
        var raw = String(isoOrDate || "").trim();
        if (!raw) {
          return { relative: "", exact: "", tier: "recent", ageDays: 0, badgeText: "" };
        }
        var dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        var ts = dateOnlyMatch
          ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]), 12, 0, 0).getTime()
          : new Date(raw).getTime();
        if (!Number.isFinite(ts)) {
          return { relative: "", exact: formatHumanDate(raw), tier: "recent", ageDays: 0, badgeText: "" };
        }
        var d = new Date(ts);
        var exact = dateOnlyMatch
          ? formatHumanDate(raw)
          : d.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit"
            });

        var diffMs = Math.max(0, Date.now() - ts);
        var mins = Math.floor(diffMs / 60000);
        var hours = Math.floor(diffMs / 3600000);
        var days = Math.floor(diffMs / 86400000);
        var relative = "";
        if (dateOnlyMatch && days === 0) {
          relative = "today";
        } else if (mins < 1) {
          relative = "just now";
        } else if (mins < 60) {
          relative = mins + (mins === 1 ? " minute ago" : " minutes ago");
        } else if (hours < 24) {
          relative = hours + (hours === 1 ? " hour ago" : " hours ago");
        } else if (days < 30) {
          relative = days + (days === 1 ? " day ago" : " days ago");
        } else if (days < 365) {
          var months = Math.floor(days / 30);
          relative = months + (months === 1 ? " month ago" : " months ago");
        } else {
          var years = Math.floor(days / 365);
          relative = years + (years === 1 ? " year ago" : " years ago");
        }

        var tier = days > 7 ? "stale" : hours < 24 ? "fresh" : "recent";
        var badgeText =
          tier === "stale"
            ? "Older data · " + relative
            : relative === "just now"
            ? "Scanned just now"
            : "Scanned " + relative;

        return {
          relative: relative,
          exact: exact,
          tier: tier,
          ageDays: days,
          badgeText: badgeText
        };
      }

      function syncSavedScanVisibility() {
        if (!savedScanResultsPanel) return;
        var shouldShow = Boolean(lastScanResultsData);
        savedScanResultsPanel.classList.toggle("visible", shouldShow);
      }

      function renderSavedScanResults(report) {
        lastScanResultsData = report || null;
        if (!savedScanResultsPanel) return;
        if (!report) {
          savedScanResultsPanel.classList.remove("visible");
          setCollapsibleOpen(savedScanResultsPanel, false);
          if (savedScanNewPill) savedScanNewPill.style.display = "none";
          if (savedScanCopyNewPromptBtn) savedScanCopyNewPromptBtn.style.display = "none";
          savedScanTelemetry.innerHTML = "";
          if (savedScanPassedList) savedScanPassedList.innerHTML = "";
          if (savedScanNextStep) savedScanNextStep.innerHTML = "";
          return;
        }

        var passedList = Array.isArray(report.passedCompanies) ? report.passedCompanies : [];
        var passedCount = Math.max(Number(report.passedCount || 0), passedList.length);
        var newCount =
          typeof report.newCount === "number" && Number.isFinite(report.newCount)
            ? report.newCount
            : passedList.filter(function (c) { return Boolean(c && c.isNew); }).length;
        var hasPriorHistory = Boolean(report.hasPriorHistory);

        savedScanCountPill.textContent = passedCount + " passed Stage 1";
        if (savedScanNewPill) {
          if (newCount > 0) {
            savedScanNewPill.style.display = "inline-flex";
            savedScanNewPill.textContent = newCount + " NEW";
            savedScanNewPill.title = "Never seen in any previous Stage 1 scan";
          } else {
            savedScanNewPill.style.display = "none";
          }
        }

        var age = getDataAgeInfo(report.scannedAt || report.date || "");
        if (age.badgeText) {
          savedScanAgeBadge.style.display = "inline-flex";
          savedScanAgeBadge.className = "scan-age-badge " + age.tier;
          savedScanAgeBadge.textContent = age.badgeText;
          savedScanAgeBadge.title = age.exact ? "Saved on " + age.exact : "";
        } else {
          savedScanAgeBadge.style.display = "none";
        }

        var metaBits = [];
        if (report.regionLabel) metaBits.push(report.regionLabel);
        if (age.exact) metaBits.push("Saved " + age.exact);
        metaBits.push(report.includeDividends ? "Dividends included" : "Dividends excluded");
        if (hasPriorHistory) {
          metaBits.push(
            newCount > 0
              ? newCount + (newCount === 1 ? " new company" : " new companies") + " vs. all previous Stage 1 scans"
              : "No new companies vs. previous Stage 1 scans"
          );
        }
        if (age.tier === "stale") {
          metaBits.push("Data is over a week old — consider running a fresh scan");
        }
        savedScanMeta.textContent = metaBits.join(" · ");

        savedScanCopyPromptBtn.style.display = report.hasPrompt ? "inline-flex" : "none";
        if (savedScanCopyNewPromptBtn) {
          if (report.hasPrompt && newCount > 0 && newCount < passedCount) {
            savedScanCopyNewPromptBtn.style.display = "inline-flex";
            savedScanCopyNewPromptBtn.textContent = "Copy Stage 2 (NEW only · " + newCount + ")";
          } else {
            savedScanCopyNewPromptBtn.style.display = "none";
          }
        }

        // Telemetry tiles
        var marketTag =
          report.regionLabel ||
          (String(report.region || "all").toLowerCase() === "all"
            ? "World ETF"
            : String(report.region || "all").toUpperCase());
        var tiles = [
          { label: "Market", value: marketTag, tone: "normal" },
          { label: "Scanned", value: report.totalScanned ? String(report.totalScanned) : "—", tone: "normal" },
          { label: "Passed Stage 1", value: String(passedCount), tone: passedCount > 0 ? "good" : "warn" },
          {
            label: "New vs. past scans",
            value: hasPriorHistory ? String(newCount) : "Baseline",
            tone: newCount > 0 ? "gold" : "normal"
          },
          { label: "Skipped (no data)", value: String(report.skippedCount || 0), tone: "normal" }
        ];
        savedScanTelemetry.innerHTML = "";
        tiles.forEach(function (m) {
          var pill = document.createElement("div");
          pill.className = "metric-pill";
          var lbl = document.createElement("span");
          lbl.className = "metric-label";
          lbl.textContent = m.label;
          var val = document.createElement("span");
          val.className = "metric-value mono" + (m.tone && m.tone !== "normal" ? " tone-" + m.tone : "");
          val.textContent = m.value;
          pill.appendChild(lbl);
          pill.appendChild(val);
          savedScanTelemetry.appendChild(pill);
        });

        if (savedScanPassedList) {
          savedScanPassedList.innerHTML = "";
          if (passedList.length > 0) {
            var ordered = passedList.slice().sort(function (a, b) {
              return (b && b.isNew ? 1 : 0) - (a && a.isNew ? 1 : 0);
            });
            ordered.forEach(function (c) {
              if (!c || !c.symbol) return;
              var card = document.createElement("div");
              card.className = "scan-passed-card" + (c.isNew ? " is-new" : "");

              var head = document.createElement("div");
              head.className = "scan-passed-head";

              var left = document.createElement("div");
              left.className = "scan-passed-title";
              if (c.isNew) {
                var nb = document.createElement("span");
                nb.className = "new-badge mono";
                nb.textContent = "NEW";
                nb.title = "First time passing Stage 1 across all saved scans";
                left.appendChild(nb);
              }
              var sym = document.createElement("strong");
              sym.className = "mono";
              sym.textContent = c.symbol;
              left.appendChild(sym);
              if (c.region) {
                var reg = document.createElement("span");
                reg.className = "cc-region";
                reg.textContent = c.region;
                left.appendChild(reg);
              }
              if (c.name && c.name !== c.symbol) {
                var nm = document.createElement("span");
                nm.className = "scan-passed-name";
                nm.textContent = c.name;
                left.appendChild(nm);
              }
              head.appendChild(left);

              if (c.price) {
                var pr = document.createElement("span");
                pr.className = "mono scan-passed-price";
                pr.textContent = c.price;
                head.appendChild(pr);
              }
              card.appendChild(head);

              var statsRow = document.createElement("div");
              statsRow.className = "scan-passed-metrics mono";
              var parts = [];
              if (c.roic) parts.push("ROIC " + c.roic);
              if (c.oeYield) parts.push("OE Yield " + c.oeYield);
              if (c.netDebtToOe) parts.push("NetDebt/OE " + c.netDebtToOe);
              statsRow.textContent = parts.join(" · ");
              if (parts.length > 0) card.appendChild(statsRow);

              var symUpper = String(c.symbol || "").trim().toUpperCase();
              var existingRep = Array.isArray(savedReportsCache)
                ? savedReportsCache.find(function (rep) {
                    return String(rep.symbol || "").trim().toUpperCase() === symUpper;
                  })
                : null;
              if (existingRep) {
                var repAge = getDataAgeInfo(existingRep.savedAt || existingRep.asOfDate || "");
                var repBtn = document.createElement("button");
                repBtn.type = "button";
                repBtn.className = "scan-saved-report-badge";
                repBtn.textContent =
                  "Report saved" + (repAge.relative ? " · " + repAge.relative : "");
                repBtn.title = "Open saved deep-dive report for " + symUpper;
                repBtn.addEventListener("click", (function (repToOpen) {
                  return function () {
                    state.reportReturnView = "scan";
                    openReportViewer(repToOpen);
                  };
                })(existingRep));
                card.appendChild(repBtn);
              }

              savedScanPassedList.appendChild(card);
            });
          }
        }

        if (savedScanNextStep) {
          savedScanNextStep.innerHTML = "";
          if (passedCount > 0 && report.hasPrompt) {
            var hintBar = document.createElement("div");
            hintBar.className = "handoff-bar visible";
            var txt = document.createElement("span");
            txt.className = "handoff-text";
            txt.textContent =
              "Next step: Copy the Stage 2 prompt into Gemini to filter these " +
              passedCount + (passedCount === 1 ? " company" : " companies") +
              (newCount > 0 ? " (" + newCount + " NEW)" : "") +
              ", then paste Gemini's JSON response in Step 3 below.";
            hintBar.appendChild(txt);
            savedScanNextStep.appendChild(hintBar);
          } else {
            var empty = document.createElement("div");
            empty.className = "empty-state";
            empty.textContent = "0 companies passed every quantitative threshold in that scan.";
            savedScanNextStep.appendChild(empty);
          }
        }

        syncSavedScanVisibility();
      }

      async function loadLastScanResults() {
        try {
          var res = await apiJson("/api/scan-results");
          renderSavedScanResults(res.report || null);
        } catch (e) {}
      }

      async function copySavedScanPrompt(newOnly) {
        try {
          var res = await apiJson("/api/scan-results/copy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ newOnly: Boolean(newOnly) })
          });
          if (res.text && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(res.text).catch(function () {});
          }
          setStage2PanelOpen(true);
          if (stage2Panel) {
            setTimeout(function () {
              stage2Panel.scrollIntoView({ behavior: "smooth", block: "start" });
            }, 60);
          }
          var cnt = Number(res.passedCount || 0);
          showToast(
            "Copied Stage 2 prompt (" +
              cnt +
              (newOnly ? " NEW " : " ") +
              (cnt === 1 ? "company" : "companies") +
              ") — paste into Gemini, then paste its reply in Step 3!"
          );
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      if (savedScanCopyPromptBtn) {
        savedScanCopyPromptBtn.addEventListener("click", function () {
          copySavedScanPrompt(false);
        });
      }

      if (savedScanCopyNewPromptBtn) {
        savedScanCopyNewPromptBtn.addEventListener("click", function () {
          copySavedScanPrompt(true);
        });
      }

      if (savedScanClearBtn) {
        savedScanClearBtn.addEventListener("click", async function () {
          try {
            await apiJson("/api/scan-results", { method: "DELETE" });
            renderSavedScanResults(null);
            showToast("Cleared saved market scan preview", "info");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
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
        var ageInfo = getDataAgeInfo(report.scannedAt || report.date || "");
        var metaBits = [];
        if (report.regionLabel) metaBits.push(report.regionLabel);
        if (ageInfo.relative) {
          metaBits.push(ageInfo.relative + (ageInfo.exact ? " (" + ageInfo.exact + ")" : ""));
        } else if (ageInfo.exact) {
          metaBits.push(ageInfo.exact);
        }
        if (report.totalScanned) metaBits.push(report.totalScanned + " scanned");
        if (report.fallbackResolvedCount > 0) metaBits.push(report.fallbackResolvedCount + " auto-resolved via symbol search");
        if (report.secFallbackCount > 0) metaBits.push(report.secFallbackCount + " rescued via SEC EDGAR");
        lastSkippedMeta.textContent = metaBits.join(" · ");

        if (list.length === 0) {
          lastSkippedSummaryText.textContent = "Last scan: 0 companies skipped — every ticker fetched cleanly";
          lastSkippedCopyBtn.style.display = "none";
          if (lastSkippedExpandLabel) lastSkippedExpandLabel.textContent = "Details";
          lastScanSkippedPanel.classList.remove("open");
          lastSkippedToggleBtn.setAttribute("aria-expanded", "false");
          lastSkippedGrid.innerHTML = "";
          return;
        }

        lastSkippedSummaryText.textContent =
          "Last scan skipped companies (" + list.length + ")";
        if (lastSkippedExpandLabel) {
          lastSkippedExpandLabel.textContent = lastScanSkippedPanel.classList.contains("open") ? "Hide" : "Expand";
        }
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
        if (!lastScanSkippedData) return;
        var nextOpen = !lastScanSkippedPanel.classList.contains("open");
        lastScanSkippedPanel.classList.toggle("open", nextOpen);
        lastSkippedToggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        if (lastSkippedExpandLabel) {
          lastSkippedExpandLabel.textContent = nextOpen ? "Hide" : "Expand";
        }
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
      function syncThemeControls() {
        var isLight = root.getAttribute("data-theme") === "light";
        if (themeModeGroup) {
          themeModeGroup.querySelectorAll("button[data-theme-opt]").forEach(function (b) {
            var opt = b.getAttribute("data-theme-opt");
            b.classList.toggle("active", isLight ? opt === "light" : opt === "dark");
          });
        }
      }

      function applyTheme(next) {
        if (next === "light") {
          root.setAttribute("data-theme", "light");
        } else {
          root.removeAttribute("data-theme");
        }
        try {
          localStorage.setItem("stonks-gui-theme", next);
        } catch (e) {}
        syncThemeControls();
        syncReportIframeTheme();
      }

      function toggleTheme() {
        var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
        applyTheme(next);
      }

      if (themeModeGroup) {
        themeModeGroup.addEventListener("click", function (e) {
          var btn = e.target.closest("button[data-theme-opt]");
          if (!btn) return;
          applyTheme(btn.getAttribute("data-theme-opt") === "light" ? "light" : "dark");
        });
      }
      syncThemeControls();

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
        if (viewName === "report") return state.reportReturnView || "library";
        if (viewName === "library") return state.libraryReturnView || "menu";
        if (viewName === "settings") return state.settingsReturnView || "menu";
        return "menu";
      }

      function navigate(viewName) {
        if (viewName === "settings" && state.view !== "settings") {
          state.settingsReturnView = state.view;
        }
        if (viewName === "library" && state.view !== "library" && state.view !== "report") {
          state.libraryReturnView = state.view;
        }
        state.view = viewName;
        if (viewName !== "report" && document.body.classList.contains("report-fullscreen")) {
          setReportFullscreen(false);
        }
        document.body.classList.toggle("view-is-report", viewName === "report");
        document.body.classList.toggle("view-is-compare", viewName === "compare");
        if (settingsNavBtn) {
          settingsNavBtn.classList.toggle("active", viewName === "settings");
        }
        document.querySelectorAll(".view").forEach(function (el) {
          el.classList.toggle("active", el.id === "view-" + viewName);
        });
        backBtn.classList.toggle("visible", viewName !== "menu");
        if (viewName === "help-scan") {
          backBtnLabel.textContent = "← Back to scan";
        } else if (viewName === "help-alerts") {
          backBtnLabel.textContent = "← Back to live pulse";
        } else if (viewName === "report") {
          backBtnLabel.textContent =
            state.reportReturnView === "library"
              ? "← Back to library"
              : state.reportReturnView === "compare"
              ? "← Back to comparison"
              : state.reportReturnView === "scan"
              ? "← Back to scan"
              : "← Back to deep-dive";
        } else if (viewName === "library") {
          backBtnLabel.textContent =
            state.libraryReturnView === "menu" ? "← Main menu" : "← Back";
        } else if (viewName === "settings") {
          backBtnLabel.textContent = state.settingsReturnView === "menu" ? "← Main menu" : "← Back";
        } else {
          backBtnLabel.textContent = "← Main menu";
        }
        window.scrollTo({ top: 0, behavior: "instant" });

        if (viewName === "scan") {
          loadLastScanResults();
          if (lastScanSkippedData) renderLastScanSkipped(lastScanSkippedData);
          if (lastStage2ReportCache) renderStage2Report(lastStage2ReportCache);
        } else if (viewName === "analyze") {
          setTimeout(function () {
            if (!ddQueue || (!ddQueue.active && !ddQueue.completed)) deepDiveTicker.focus();
          }, 50);
        } else if (viewName === "library") {
          renderSavedReportsList(savedReportsCache);
        } else if (viewName === "compare") {
          if (
            compareResultHost &&
            compareResultHost.style.display === "none" &&
            !(cmpPastePanel && cmpPastePanel.classList.contains("open") && compareState.lastPrompt)
          ) {
            setCollapsibleOpen(cmpStep1Panel, true);
          }
        } else if (viewName === "watchlist") {
          loadAlerts().then(function () {
            refreshWatchlistLivePrices(true);
          });
        }
        syncProgressMount();
        syncSavedScanVisibility();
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
          else if (e.key === "4") navigate("library");
          else if (e.key === "5") navigate("alerts");
          else if (e.key === "6") navigate("watchlist");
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

      function getAlertKey(item) {
        if (item && item.alertKey) return String(item.alertKey);
        var sym = String((item && item.symbol) || "").trim().toUpperCase();
        var dir = item && item.direction === "above" ? "above" : "below";
        var tgt = Number(item && item.target);
        var tgtStr = Number.isFinite(tgt) ? String(tgt) : String((item && item.target) || "").trim();
        var cur = Boolean(item && item.convertToEur) ? "EUR" : "NATIVE";
        return sym + "|" + dir + "|" + tgtStr + "|" + cur;
      }

      function findAlertsBySymbol(sym) {
        var target = String(sym || "").trim().toUpperCase();
        if (!target) return [];
        var matches = [];
        for (var i = 0; i < state.alerts.length; i++) {
          if (String(state.alerts[i].symbol || "").toUpperCase() === target) {
            matches.push(state.alerts[i]);
          }
        }
        return matches;
      }

      function findAlertByKey(key) {
        var target = String(key || "").trim().toUpperCase();
        if (!target) return null;
        for (var i = 0; i < state.alerts.length; i++) {
          if (getAlertKey(state.alerts[i]).toUpperCase() === target) {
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
          quickAddHint.textContent = "Tracked in the stock's native currency · Multiple alerts per stock supported";
          qaSubmitBtn.textContent = "Save target";
          return;
        }
        var sameSymAlerts = findAlertsBySymbol(sym);
        var targetNum = Number(qaTarget.value);
        var dirVal = qaDirection.value === "above" ? "above" : "below";
        var eurVal = Boolean(qaConvertToEur && qaConvertToEur.checked);
        var exactMatch =
          Number.isFinite(targetNum) && targetNum > 0
            ? findAlertByKey(
                getAlertKey({
                  symbol: sym,
                  direction: dirVal,
                  target: targetNum,
                  convertToEur: eurVal
                })
              )
            : null;

        if (exactMatch) {
          quickAddHint.textContent =
            "Exact alert already exists (" + formatAlertTargetBrief(exactMatch) + ") — saving updates it";
          qaSubmitBtn.textContent = "Update target";
        } else if (sameSymAlerts.length > 0) {
          var preview = sameSymAlerts.slice(0, 3).map(formatAlertTargetBrief).join(", ") +
            (sameSymAlerts.length > 3 ? ", …" : "");
          quickAddHint.textContent =
            sym + " already has " + sameSymAlerts.length +
            (sameSymAlerts.length === 1 ? " alert" : " alerts") +
            " (" + preview + ") — saving adds another alert";
          qaSubmitBtn.textContent = "Add alert";
        } else {
          quickAddHint.textContent = "New target for " + sym;
          qaSubmitBtn.textContent = "Save target";
        }
      }

      var DD_BATCH_SIZE = 3;
      var DD_QUEUE_STORAGE_KEY = "stonks-dd-batch-queue-v1";
      var ddBatchTickers = [];
      var ddStage2SingleSymbol = null;
      var ddQueue = null;

      function chunkTickers(list, size) {
        var chunkSize = Math.max(1, Number(size) || DD_BATCH_SIZE);
        var out = [];
        for (var i = 0; i < list.length; i += chunkSize) {
          out.push(list.slice(i, i + chunkSize));
        }
        return out;
      }

      function normalizeSymBase(sym) {
        return String(sym || "").trim().toUpperCase().split(".")[0];
      }

      function saveDdQueueState() {
        try {
          if (!ddQueue || (!ddQueue.active && !ddQueue.completed)) {
            localStorage.removeItem(DD_QUEUE_STORAGE_KEY);
            return;
          }
          localStorage.setItem(
            DD_QUEUE_STORAGE_KEY,
            JSON.stringify({
              active: Boolean(ddQueue.active),
              completed: Boolean(ddQueue.completed),
              fromStage2: Boolean(ddQueue.fromStage2),
              stage2Symbols: Array.isArray(ddQueue.stage2Symbols) ? ddQueue.stage2Symbols : [],
              allTickers: ddQueue.allTickers || [],
              batches: (ddQueue.batches || []).map(function (b) {
                return {
                  index: b.index,
                  tickers: b.tickers,
                  status: b.status,
                  savedIds: b.savedIds || [],
                  savedSymbols: b.savedSymbols || [],
                  missingTickers: b.missingTickers || []
                };
              }),
              activeIdx: Number(ddQueue.activeIdx || 0)
            })
          );
        } catch (e) {}
      }

      function clearDdQueue() {
        ddQueue = null;
        saveDdQueueState();
        renderDeepDiveQueuePanel();
      }

      function getQueueTotals() {
        if (!ddQueue || !Array.isArray(ddQueue.batches)) {
          return { totalStocks: 0, savedIds: [], savedSymbols: [], doneBatches: 0, totalBatches: 0 };
        }
        var idSeen = {};
        var savedIds = [];
        var symSeen = {};
        var savedSymbols = [];
        var doneBatches = 0;
        ddQueue.batches.forEach(function (b) {
          if (b.status === "done" || b.status === "skipped") doneBatches++;
          (b.savedIds || []).forEach(function (id) {
            if (id && !idSeen[id]) {
              idSeen[id] = true;
              savedIds.push(id);
            }
          });
          (b.savedSymbols || []).forEach(function (s) {
            var u = String(s || "").toUpperCase();
            if (u && !symSeen[u]) {
              symSeen[u] = true;
              savedSymbols.push(u);
            }
          });
        });
        return {
          totalStocks: (ddQueue.allTickers || []).length,
          savedIds: savedIds,
          savedSymbols: savedSymbols,
          doneBatches: doneBatches,
          totalBatches: ddQueue.batches.length
        };
      }

      function findNextPendingBatchIndex(afterIdx) {
        if (!ddQueue || !Array.isArray(ddQueue.batches)) return -1;
        for (var i = afterIdx + 1; i < ddQueue.batches.length; i++) {
          var st = ddQueue.batches[i].status;
          if (st !== "done" && st !== "skipped") return i;
        }
        for (var j = 0; j < afterIdx; j++) {
          var st2 = ddQueue.batches[j].status;
          if (st2 !== "done" && st2 !== "skipped") return j;
        }
        return -1;
      }

      async function copyQueueBatchPrompt(batchIdx, overrideTickers, silentToast) {
        if (!ddQueue || !ddQueue.batches || !ddQueue.batches[batchIdx]) return false;
        var batch = ddQueue.batches[batchIdx];
        var tickersToUse =
          Array.isArray(overrideTickers) && overrideTickers.length > 0
            ? overrideTickers
            : batch.tickers;

        ddQueue.busy = true;
        renderDeepDiveQueuePanel();
        try {
          var payload = { tickers: tickersToUse };
          if (ddQueue.fromStage2) {
            payload.fromStage2 = true;
            if (Array.isArray(ddQueue.stage2Symbols) && ddQueue.stage2Symbols.length > 0) {
              payload.stage2Tickers = ddQueue.stage2Symbols;
            }
          }
          var res = await apiJson("/api/deep-dive/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (res.prompt && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(res.prompt).catch(function () {});
          }
          ddQueue.activeIdx = batchIdx;
          if (batch.status === "pending" || batch.status === "skipped") {
            batch.status = "copied";
          }
          ddQueue.manualOpen = false;
          saveDdQueueState();
          if (!silentToast) {
            showToast(
              "Batch " + (batchIdx + 1) + " of " + ddQueue.batches.length +
              " copied to clipboard — paste into Gemini!"
            );
          }
          return true;
        } catch (err) {
          showToast(err.message, "error");
          return false;
        } finally {
          if (ddQueue) ddQueue.busy = false;
          renderDeepDiveQueuePanel();
        }
      }

      async function advanceOrFinishQueue(fromIdx, toastPrefix) {
        if (!ddQueue) return;
        var nextIdx = findNextPendingBatchIndex(fromIdx);
        if (nextIdx >= 0) {
          ddQueue.activeIdx = nextIdx;
          ddQueue.manualOpen = false;
          saveDdQueueState();
          var copiedOk = await copyQueueBatchPrompt(nextIdx, null, true);
          if (copiedOk) {
            showToast(
              (toastPrefix ? toastPrefix + " " : "") +
              "Batch " + (nextIdx + 1) + " of " + ddQueue.batches.length +
              " copied — paste into Gemini!"
            );
          }
        } else {
          ddQueue.active = false;
          ddQueue.completed = true;
          ddQueue.manualOpen = false;
          saveDdQueueState();
          var totals = getQueueTotals();
          renderDeepDiveQueuePanel();
          showToast(
            "All " + totals.totalBatches + (totals.totalBatches === 1 ? " batch" : " batches") + " complete!"
          );
          if (!state.settings || state.settings.notifications.soundOnScanComplete) {
            playCompletionChime();
          }
        }
      }

      async function submitQueueBatchResponse(rawText) {
        if (!ddQueue || !ddQueue.active || ddQueue.completed) return;
        var idx = ddQueue.activeIdx;
        var batch = ddQueue.batches[idx];
        if (!batch) return;

        ddQueue.busy = true;
        renderDeepDiveQueuePanel();
        try {
          var res = await apiJson("/api/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: rawText })
          });
          renderSavedReportsList(res.reports || []);
          var summaries = Array.isArray(res.summaries)
            ? res.summaries
            : res.summary
            ? [res.summary]
            : [];
          if (summaries.length === 0) {
            throw new Error("No valid deep-dive reports found in that response.");
          }

          summaries.forEach(function (s) {
            if (s.id && batch.savedIds.indexOf(s.id) === -1) batch.savedIds.push(s.id);
            var uSym = String(s.symbol || "").toUpperCase();
            if (uSym && batch.savedSymbols.indexOf(uSym) === -1) batch.savedSymbols.push(uSym);
          });

          // Determine if all tickers in this batch are covered (exact or base symbol match, or count satisfied)
          var targetTickers =
            batch.status === "partial" && batch.missingTickers && batch.missingTickers.length > 0
              ? batch.missingTickers
              : batch.tickers;

          var missing = batch.tickers.filter(function (expected) {
            var expUp = expected.toUpperCase();
            var expBase = normalizeSymBase(expected);
            return !batch.savedSymbols.some(function (got) {
              return got === expUp || normalizeSymBase(got) === expBase;
            });
          });

          var countSatisfied =
            batch.savedSymbols.length >= batch.tickers.length ||
            summaries.length >= targetTickers.length;

          if (missing.length === 0 || countSatisfied) {
            batch.status = "done";
            batch.missingTickers = [];
            saveDdQueueState();
            ddQueue.busy = false;
            await advanceOrFinishQueue(
              idx,
              "Batch " + (idx + 1) + " saved!"
            );
          } else {
            batch.status = "partial";
            batch.missingTickers = missing;
            ddQueue.busy = false;
            ddQueue.manualOpen = false;
            saveDdQueueState();
            renderDeepDiveQueuePanel();
            showToast(
              "Batch " + (idx + 1) + " is missing " + missing.length +
              (missing.length === 1 ? " stock" : " stocks") + " — copy the follow-up prompt below.",
              "info"
            );
          }
        } catch (err) {
          ddQueue.busy = false;
          renderDeepDiveQueuePanel();
          showToast(err.message, "error");
        }
      }

      async function startDeepDiveBatchQueue(tickers, opts) {
        var options = opts || {};
        var clean = parseTickersInput(Array.isArray(tickers) ? tickers.join(",") : String(tickers || ""));
        if (clean.length === 0) {
          showToast("Select or add companies first", "error");
          return;
        }
        var chunks = chunkTickers(clean, DD_BATCH_SIZE);
        ddQueue = {
          active: true,
          completed: false,
          fromStage2: Boolean(options.fromStage2),
          stage2Symbols: Array.isArray(options.stage2Symbols) ? options.stage2Symbols.slice() : [],
          allTickers: clean,
          batches: chunks.map(function (group, idx) {
            return {
              index: idx,
              tickers: group,
              status: "pending",
              savedIds: [],
              savedSymbols: [],
              missingTickers: []
            };
          }),
          activeIdx: 0,
          manualOpen: false,
          busy: false
        };
        ddBatchSavedBar.classList.remove("visible");
        analyzeHandoff.classList.remove("visible");
        saveDdQueueState();
        navigate("analyze");
        renderDeepDiveQueuePanel();
        if (ddQueuePanel) {
          setTimeout(function () {
            ddQueuePanel.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 60);
        }
        await copyQueueBatchPrompt(0);
      }

      var analyzeView = document.getElementById("view-analyze");

      function isReportEligibleForCompare(item) {
        return Boolean(
          item &&
          item.tenYearClosurePassed === true &&
          item.wouldBuffettBuy !== "No"
        );
      }

      function getEligibleIdsFromSavedList(idList) {
        var byId = {};
        (savedReportsCache || []).forEach(function (r) {
          byId[r.id] = r;
        });
        return (idList || []).filter(function (id) {
          return isReportEligibleForCompare(byId[id]);
        });
      }

      function syncDeepDiveStagePanels() {
        var queueFocus = Boolean(ddQueue && (ddQueue.active || ddQueue.completed));
        if (analyzeView) {
          analyzeView.classList.toggle("queue-focus-mode", queueFocus);
        }
        if (ddStep1Panel) {
          if (queueFocus) {
            setCollapsibleOpen(ddStep1Panel, false);
          } else {
            setCollapsibleOpen(ddStep1Panel, true);
            if (ddStep1Status) ddStep1Status.textContent = "1–3 stocks in one prompt, or 4+ in batches of 3";
          }
        }
        if (queueFocus && ddPastePanel) {
          setCollapsibleOpen(ddPastePanel, false);
        }
      }

      function renderDeepDiveQueuePanel() {
        if (!ddQueuePanel) return;
        syncDeepDiveStagePanels();
        if (!ddQueue || (!ddQueue.active && !ddQueue.completed)) {
          ddQueuePanel.classList.remove("visible", "complete");
          ddQueuePanel.innerHTML = "";
          return;
        }

        ddQueuePanel.classList.add("visible");
        ddQueuePanel.classList.toggle("complete", Boolean(ddQueue.completed));
        ddQueuePanel.innerHTML = "";

        var totals = getQueueTotals();

        // Completed State — No progress bar, no company list; guide straight to pasting comparison prompt into AI
        if (ddQueue.completed) {
          var eligibleIds = getEligibleIdsFromSavedList(totals.savedIds);
          var allEligibleCount = getEligibleCompareReports().length;

          var doneHead = el("div", "dd-queue-head");
          var doneTitleBlock = el("div", "dd-queue-title-block");
          var doneKicker = el("div", "dd-queue-kicker-row");
          doneKicker.appendChild(el("span", "phase-chip done", "All batches complete"));
          doneTitleBlock.appendChild(doneKicker);
          doneTitleBlock.appendChild(
            el(
              "h3",
              "prog-headline",
              eligibleIds.length >= 2
                ? "Next step: Compare " + eligibleIds.length + " eligible stocks in AI"
                : "All batches complete"
            )
          );
          doneTitleBlock.appendChild(
            el(
              "p",
              "prog-detail",
              eligibleIds.length >= 2
                ? 'Only stocks that passed the 10-Year Market Closure Test and did not fail "Would Buffett buy this?" move forward. Copy the comparison prompt below, paste it into Gemini, then paste Gemini\'s reply to see your final verdict.'
                : eligibleIds.length === 1
                ? 'Only 1 stock from these batches passed both the 10-Year Market Closure Test and the "Would Buffett buy this?" gate (at least 2 are needed to compare).'
                : 'No stocks from these batches passed both the 10-Year Market Closure Test and the "Would Buffett buy this?" gate.'
            )
          );

          var doneHeadActions = el("div", "prog-actions");
          var dismissBtn = el("button", "btn btn-ghost btn-sm", "Done");
          dismissBtn.type = "button";
          dismissBtn.addEventListener("click", function () {
            clearDdQueue();
          });
          doneHeadActions.appendChild(dismissBtn);
          doneHead.appendChild(doneTitleBlock);
          doneHead.appendChild(doneHeadActions);
          ddQueuePanel.appendChild(doneHead);

          var doneBox = el("div", "dd-queue-complete-box");

          if (eligibleIds.length >= 2) {
            var focusRow = el("div", "dd-complete-focus-row");
            focusRow.appendChild(el("span", "field-label", "Decision focus"));
            var focusPills = el("div", "pill-group");
            [
              { key: "balanced", label: "Balanced" },
              { key: "upside", label: "Max 5Y upside" },
              { key: "safety", label: "Lowest risk" },
              { key: "allin", label: "All-in single stock" },
              { key: "all", label: "Evaluate all" }
            ].forEach(function (opt) {
              var b = el("button", "pill-opt" + (compareState.focus === opt.key ? " active" : ""), opt.label);
              b.type = "button";
              b.addEventListener("click", function () {
                setCompareFocus(opt.key);
                renderDeepDiveQueuePanel();
              });
              focusPills.appendChild(b);
            });
            focusRow.appendChild(focusPills);
            doneBox.appendChild(focusRow);
          }

          var doneActRow = el("div", "dd-queue-complete-actions");
          var btnGroup = el("div", "prog-actions");

          if (eligibleIds.length >= 2) {
            var cmpPromptBtn = el(
              "button",
              "btn btn-primary",
              "Copy comparison prompt & paste into AI →"
            );
            cmpPromptBtn.type = "button";
            cmpPromptBtn.addEventListener("click", async function () {
              cmpPromptBtn.disabled = true;
              cmpPromptBtn.textContent = "Preparing prompt...";
              var ok = await generateAndCopyComparisonPrompt(eligibleIds, compareState.focus, {
                fromBatchComplete: true
              });
              if (!ok) {
                cmpPromptBtn.disabled = false;
                cmpPromptBtn.textContent = "Copy comparison prompt & paste into AI →";
              }
            });
            btnGroup.appendChild(cmpPromptBtn);
          } else if (allEligibleCount >= 2) {
            var goCmpBtn = el("button", "btn btn-gold btn-sm", "Compare eligible stocks in library →");
            goCmpBtn.type = "button";
            goCmpBtn.addEventListener("click", function () {
              navigate("compare");
            });
            btnGroup.appendChild(goCmpBtn);
          }

          var viewLibBtn = el("button", "btn btn-ghost btn-sm", "View all reports in Library →");
          viewLibBtn.type = "button";
          viewLibBtn.addEventListener("click", function () {
            navigate("library");
          });
          btnGroup.appendChild(viewLibBtn);

          doneActRow.appendChild(btnGroup);
          doneBox.appendChild(doneActRow);
          ddQueuePanel.appendChild(doneBox);
          return;
        }

        // Active Batch Focused View — No stock details, no next/previous steps, no skip, no paste manually
        var activeBatch = ddQueue.batches[ddQueue.activeIdx];
        if (!activeBatch) return;
        var nextPendingIdx = findNextPendingBatchIndex(ddQueue.activeIdx);
        var hasMoreAfterThis = nextPendingIdx >= 0;
        var isCopied = activeBatch.status === "copied" || activeBatch.status === "partial";
        var isPartial =
          activeBatch.status === "partial" &&
          Array.isArray(activeBatch.missingTickers) &&
          activeBatch.missingTickers.length > 0;
        var pct = Math.min(
          100,
          Math.round((totals.doneBatches / Math.max(1, totals.totalBatches)) * 100)
        );

        var head = el("div", "dd-queue-head");
        var titleBlock = el("div", "dd-queue-title-block");
        var kickerRow = el("div", "dd-queue-kicker-row");
        kickerRow.appendChild(
          el("span", "phase-chip running", "Batch " + (ddQueue.activeIdx + 1) + " of " + totals.totalBatches)
        );
        titleBlock.appendChild(kickerRow);

        var titleEl = el(
          "h3",
          "prog-headline",
          isPartial
            ? "Batch " + (ddQueue.activeIdx + 1) + " is missing " + activeBatch.missingTickers.length +
              (activeBatch.missingTickers.length === 1 ? " stock" : " stocks")
            : isCopied
            ? "Batch " + (ddQueue.activeIdx + 1) + " prompt is on your clipboard"
            : "Ready for Batch " + (ddQueue.activeIdx + 1) + " of " + totals.totalBatches
        );
        titleBlock.appendChild(titleEl);

        var subEl = el(
          "p",
          "prog-detail",
          isPartial
            ? "Copy the follow-up prompt, paste it into Gemini, then paste Gemini's JSON reply below."
            : isCopied
            ? "Paste it into Gemini, copy Gemini's full JSON reply, then click the button below."
            : "Copy this batch's prompt and paste it into Gemini."
        );
        titleBlock.appendChild(subEl);

        var headActions = el("div", "prog-actions");
        var cancelBtn = el("button", "btn btn-ghost btn-sm", "Exit");
        cancelBtn.type = "button";
        cancelBtn.disabled = Boolean(ddQueue.busy);
        cancelBtn.addEventListener("click", function () {
          clearDdQueue();
          showToast("Exited batch queue", "info");
        });
        headActions.appendChild(cancelBtn);

        head.appendChild(titleBlock);
        head.appendChild(headActions);
        ddQueuePanel.appendChild(head);

        // Simple batch progress bar (batch counts only — no stock info)
        var progWrap = el("div", "loading-wrap");
        var progMeta = el("div", "loading-meta");
        progMeta.appendChild(
          el("span", null, "Completed " + totals.doneBatches + " of " + totals.totalBatches +
            (totals.totalBatches === 1 ? " batch" : " batches"))
        );
        progMeta.appendChild(el("span", "mono", pct + "%"));
        var track = el("div", "loading-track");
        var fill = el("div", "loading-fill running");
        fill.style.width = Math.max(6, pct) + "%";
        track.appendChild(fill);
        progWrap.appendChild(progMeta);
        progWrap.appendChild(track);
        ddQueuePanel.appendChild(progWrap);

        // Single focused action card for the current batch only
        var actionBox = el("div", "dd-queue-focus-box");
        var actionBtns = el("div", "dd-queue-focus-actions");

        if (isPartial) {
          var retryMissBtn = el(
            "button",
            "btn btn-primary",
            "Copy follow-up prompt"
          );
          retryMissBtn.type = "button";
          retryMissBtn.disabled = Boolean(ddQueue.busy);
          retryMissBtn.addEventListener("click", function () {
            copyQueueBatchPrompt(ddQueue.activeIdx, activeBatch.missingTickers);
          });

          var pasteRetryBtn = el(
            "button",
            "btn btn-gold",
            ddQueue.busy ? "Saving..." : "Paste AI response"
          );
          pasteRetryBtn.type = "button";
          pasteRetryBtn.disabled = Boolean(ddQueue.busy);
          pasteRetryBtn.addEventListener("click", async function () {
            try {
              var cb = await apiJson("/api/clipboard");
              if (!cb.text || !cb.text.trim()) {
                showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
                return;
              }
              await submitQueueBatchResponse(cb.text);
            } catch (err) {
              showToast(err.message, "error");
            }
          });

          actionBtns.appendChild(pasteRetryBtn);
          actionBtns.appendChild(retryMissBtn);
        } else if (isCopied) {
          var pasteNextBtn = el(
            "button",
            "btn btn-gold",
            ddQueue.busy
              ? "Saving..."
              : hasMoreAfterThis
              ? "Paste AI response & copy next batch →"
              : "Paste AI response & finish"
          );
          pasteNextBtn.type = "button";
          pasteNextBtn.disabled = Boolean(ddQueue.busy);
          pasteNextBtn.addEventListener("click", async function () {
            try {
              var cb = await apiJson("/api/clipboard");
              if (!cb.text || !cb.text.trim()) {
                showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
                return;
              }
              await submitQueueBatchResponse(cb.text);
            } catch (err) {
              showToast(err.message, "error");
            }
          });

          var recopyBtn = el("button", "btn btn-ghost btn-sm", "Copy prompt again");
          recopyBtn.type = "button";
          recopyBtn.disabled = Boolean(ddQueue.busy);
          recopyBtn.addEventListener("click", function () {
            copyQueueBatchPrompt(ddQueue.activeIdx);
          });

          actionBtns.appendChild(pasteNextBtn);
          actionBtns.appendChild(recopyBtn);
        } else {
          var copyNowBtn = el(
            "button",
            "btn btn-primary",
            "Copy Batch " + (ddQueue.activeIdx + 1) + " prompt"
          );
          copyNowBtn.type = "button";
          copyNowBtn.disabled = Boolean(ddQueue.busy);
          copyNowBtn.addEventListener("click", function () {
            copyQueueBatchPrompt(ddQueue.activeIdx);
          });
          actionBtns.appendChild(copyNowBtn);
        }

        actionBox.appendChild(actionBtns);
        ddQueuePanel.appendChild(actionBox);
      }

      function restoreDdQueueState() {
        try {
          var raw = localStorage.getItem(DD_QUEUE_STORAGE_KEY);
          if (!raw) return;
          var parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.batches) && parsed.batches.length > 0) {
            ddQueue = {
              active: Boolean(parsed.active),
              completed: Boolean(parsed.completed),
              fromStage2: Boolean(parsed.fromStage2),
              stage2Symbols: Array.isArray(parsed.stage2Symbols) ? parsed.stage2Symbols : [],
              allTickers: Array.isArray(parsed.allTickers) ? parsed.allTickers : [],
              batches: parsed.batches,
              activeIdx: Math.max(0, Math.min(Number(parsed.activeIdx || 0), parsed.batches.length - 1)),
              manualOpen: false,
              busy: false
            };
            renderDeepDiveQueuePanel();
          }
        } catch (e) {}
      }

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

        if (total > DD_BATCH_SIZE) {
          var batchCount = Math.ceil(total / DD_BATCH_SIZE);
          ddBatchHint.className = "batch-hint";
          ddBatchHint.textContent =
            total + " stocks queued · Will run as " + batchCount +
            " streamlined batches of 3 (copy prompt → Gemini → paste back, repeat until done).";
        } else if (total > 1) {
          ddBatchHint.className = "batch-hint";
          ddBatchHint.textContent = total + " stocks selected · Runs in 1 prompt (sweet spot is up to 3 companies per prompt).";
        } else {
          ddBatchHint.className = "batch-hint";
          ddBatchHint.textContent = "Research 1–3 stocks in one prompt, or add 4+ to run streamlined batches of 3 automatically.";
        }

        if (total > DD_BATCH_SIZE) {
          var btnBatches = Math.ceil(total / DD_BATCH_SIZE);
          runDeepDiveBtn.textContent = "Start " + btnBatches + " batches of 3 (" + total + " stocks)";
        } else if (total > 1) {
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
        setCollapsibleOpen(cmpStep1Panel, true);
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

      function openAnalyzeFor(symbol, companyName, opts) {
        var options = opts || {};
        var clean = String(symbol || "").trim().toUpperCase();
        ddBatchTickers = [];
        ddStage2SingleSymbol = options.fromStage2 ? clean : null;
        ddBatchSavedBar.classList.remove("visible");
        deepDiveTicker.value = clean;
        qaSymbol.value = clean;
        var existingList = findAlertsBySymbol(clean);
        var firstExisting = existingList[0] || null;
        qaTarget.value = "";
        qaDirection.value = "below";
        qaLabel.value = (firstExisting && firstExisting.label) || companyName || "";
        if (qaConvertToEur) qaConvertToEur.checked = false;
        renderDeepDiveBatchTray();
        syncQuickAddHint();
        syncAnalyzeHandoff();
        navigate("analyze");
      }

      function openAnalyzeBatch(tickers, autoRun, opts) {
        var cleanList = parseTickersInput(Array.isArray(tickers) ? tickers.join(",") : String(tickers || ""));
        if (cleanList.length === 0) {
          showToast("Select or add at least 1 company first", "error");
          return;
        }
        ddStage2SingleSymbol = null;
        ddBatchSavedBar.classList.remove("visible");
        ddBatchTickers = cleanList.slice();
        deepDiveTicker.value = "";
        renderDeepDiveBatchTray();
        syncQuickAddHint();
        syncAnalyzeHandoff();
        startDeepDiveBatchQueue(cleanList, opts);
      }

      function openTargetFor(symbol) {
        var clean = String(symbol || "").trim().toUpperCase();
        qaSymbol.value = clean;
        var existingList = findAlertsBySymbol(clean);
        var firstExisting = existingList[0] || null;
        qaTarget.value = "";
        qaDirection.value = "below";
        qaLabel.value = (firstExisting && firstExisting.label) || "";
        if (qaConvertToEur) qaConvertToEur.checked = false;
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
      qaTarget.addEventListener("input", syncQuickAddHint);
      qaDirection.addEventListener("change", syncQuickAddHint);
      if (qaConvertToEur) qaConvertToEur.addEventListener("change", syncQuickAddHint);

      handoffBtn.addEventListener("click", function () {
        var list = getEffectiveDeepDiveTickers();
        openTargetFor(list[0] || deepDiveTicker.value);
      });

      // --- Region Multi-Select Checkmark Toggles & Pill Controls ---
      function getSelectedRegionKeys() {
        return ALL_REGION_SLICES.filter(function (k) {
          return Boolean(state.selectedRegions[k]);
        });
      }

      function syncRegionUI() {
        if (!regionGroup) return;
        var selected = getSelectedRegionKeys();
        var allChecked = selected.length === ALL_REGION_SLICES.length;
        var allBtn = regionGroup.querySelector("[data-region-all]");
        if (allBtn) {
          allBtn.classList.toggle("active", allChecked);
          allBtn.setAttribute("aria-pressed", allChecked ? "true" : "false");
        }
        regionGroup.querySelectorAll("button[data-region]").forEach(function (b) {
          var key = b.getAttribute("data-region");
          var on = Boolean(state.selectedRegions[key]);
          b.classList.toggle("active", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        });
        if (runScanBtn) {
          runScanBtn.disabled = state.running || selected.length === 0;
        }
      }

      regionGroup.addEventListener("click", function (e) {
        var allBtn = e.target.closest("button[data-region-all]");
        if (allBtn) {
          var allChecked = getSelectedRegionKeys().length === ALL_REGION_SLICES.length;
          ALL_REGION_SLICES.forEach(function (k) {
            state.selectedRegions[k] = !allChecked;
          });
          syncRegionUI();
          return;
        }
        var btn = e.target.closest("button[data-region]");
        if (!btn) return;
        var key = btn.getAttribute("data-region");
        if (!key) return;
        state.selectedRegions[key] = !state.selectedRegions[key];
        syncRegionUI();
      });
      syncRegionUI();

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
        if (!p || p.phase === "idle" || !p.action || p.action === "screen") {
          progressPanel.classList.remove("visible");
          if (progressPanel.parentNode !== sharedProgressStorage) {
            sharedProgressStorage.appendChild(progressPanel);
          }
          syncSavedScanVisibility();
          return;
        }

        var targetHost = null;
        if (p.action === "deep_dive") targetHost = analyzeProgressHost;
        else if (p.action === "alerts") targetHost = alertsProgressHost;

        if (targetHost && progressPanel.parentNode !== targetHost) {
          targetHost.appendChild(progressPanel);
        }
        if (targetHost) {
          progressPanel.classList.add("visible");
        }
        syncSavedScanVisibility();
      }

      // --- Stage 2 Shortlist Multi-Company Selection State ---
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

        if (selectedList.length === 0 && baseSymbols.length > 0) {
          var allBatchCount = Math.ceil(baseSymbols.length / DD_BATCH_SIZE);
          var runAllBatchesBtn = document.createElement("button");
          runAllBatchesBtn.type = "button";
          runAllBatchesBtn.className = "btn btn-primary btn-sm";
          runAllBatchesBtn.disabled = state.running;
          runAllBatchesBtn.textContent =
            allBatchCount > 1
              ? "Deep-dive all " + baseSymbols.length + " (" + allBatchCount + " batches) →"
              : "Deep-dive all " + baseSymbols.length + " →";
          runAllBatchesBtn.addEventListener("click", function () {
            openAnalyzeBatch(baseSymbols, true, { fromStage2: true, stage2Symbols: baseSymbols });
          });
          right.appendChild(runAllBatchesBtn);
        }

        if (selectedList.length > 0) {
          var runBatchBtn = document.createElement("button");
          runBatchBtn.type = "button";
          runBatchBtn.className = "btn btn-primary btn-sm";
          runBatchBtn.disabled = state.running;
          var selBatches = Math.ceil(selectedList.length / DD_BATCH_SIZE);
          runBatchBtn.textContent =
            selBatches > 1
              ? "Deep-dive selected (" + selectedList.length + " · " + selBatches + " batches) →"
              : "Deep-dive selected (" + selectedList.length + ") →";
          runBatchBtn.addEventListener("click", function () {
            openAnalyzeBatch(selectedList, true, { fromStage2: true, stage2Symbols: baseSymbols });
          });
          right.appendChild(runBatchBtn);
        }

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
        if (selectedList.length > DD_BATCH_SIZE) {
          var hintBatches = Math.ceil(selectedList.length / DD_BATCH_SIZE);
          hint.className = "batch-hint";
          hint.textContent =
            selectedList.length + " selected · Will run in " + hintBatches +
            " streamlined batches of 3 — Stonks guides each copy-paste cycle with Gemini until all " +
            selectedList.length + " are saved.";
        } else if (selectedList.length > 1) {
          hint.className = "batch-hint";
          hint.textContent =
            selectedList.length + " selected: " + selectedList.join(", ") + " · Runs in 1 prompt (sweet spot is up to 3 companies per prompt).";
        } else if (selectedList.length === 1) {
          hint.className = "batch-hint";
          hint.textContent =
            "1 selected: " + selectedList[0] + " · Select 4+ to automatically split into guided batches of 3.";
        } else {
          hint.className = "batch-hint";
          hint.textContent =
            "Select companies to deep-dive — 1–3 run in a single prompt, and 4+ run as guided batches of 3.";
        }
        bottom.appendChild(hint);
        bar.appendChild(bottom);

        return bar;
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

      function formatEtaDuration(ms) {
        var totalSec = Math.max(1, Math.round(ms / 1000));
        if (totalSec < 60) return "~" + totalSec + "s";
        var hrs = Math.floor(totalSec / 3600);
        var mins = Math.floor((totalSec % 3600) / 60);
        var secs = totalSec % 60;
        if (hrs > 0) return "~" + hrs + "h " + mins + "m";
        if (mins >= 10) return "~" + mins + "m";
        return "~" + mins + "m " + String(secs).padStart(2, "0") + "s";
      }

      function computeScanEtaLabel(p) {
        if (!p || p.action !== "screen") return "";
        if (p.phase === "cancelled") return "Scan stopped — progress saved";
        if (p.phase === "error") return p.detail || "Scan failed";
        if (p.phase !== "running") return "";
        if (p.headline && /^Cooling down/i.test(p.headline)) {
          return p.headline;
        }
        var cur = Number(p.scanCurrent || 0);
        var tot = Number(p.scanTotal || 0);
        var base = Number(p.scanStartCurrent || 0);
        var doneThisRun = Math.max(0, cur - base);
        var elapsed = p.startedAt ? Date.now() - p.startedAt : 0;
        if (tot <= 0 || doneThisRun < 5 || elapsed < 2000) {
          return "Estimated time remaining: calculating...";
        }
        var remaining = Math.max(0, tot - cur);
        if (remaining === 0) return "Estimated time remaining: finishing...";
        var msPerStock = elapsed / doneThisRun;
        return "Estimated time remaining: " + formatEtaDuration(remaining * msPerStock);
      }

      function renderInlineScanProgress(p) {
        if (!scanInlineProgress) return;
        var show = Boolean(
          p &&
          p.action === "screen" &&
          (p.phase === "running" || p.phase === "cancelled" || p.phase === "error")
        );
        scanInlineProgress.classList.toggle("visible", show);
        scanInlineProgress.classList.toggle("phase-error", Boolean(p && p.phase === "error"));
        if (!show) return;

        if (scanEtaText) scanEtaText.textContent = computeScanEtaLabel(p);
        var cur = Number(p.scanCurrent || 0);
        var tot = Number(p.scanTotal || 0);
        if (scanCountText) {
          scanCountText.textContent = tot > 0 ? cur + " / " + tot : "";
        }
        var isIndet = p.phase === "running" && p.percent === null;
        var nextFillCls = "loading-fill " + p.phase + (isIndet ? " indeterminate" : "");
        if (scanInlineFill && scanInlineFill.className !== nextFillCls) {
          scanInlineFill.className = nextFillCls;
        }
        if (isIndet) {
          if (scanInlineFill) scanInlineFill.style.width = "34%";
          if (scanInlinePct) scanInlinePct.textContent = "";
          if (scanInlineBar) scanInlineBar.removeAttribute("aria-valuenow");
        } else {
          var pct = typeof p.percent === "number" ? Math.max(0, Math.min(100, p.percent)) : 0;
          if (scanInlineFill) scanInlineFill.style.width = pct + "%";
          if (scanInlinePct) scanInlinePct.textContent = pct + "%";
          if (scanInlineBar) scanInlineBar.setAttribute("aria-valuenow", String(pct));
        }
        if (scanInlineStopBtn) {
          scanInlineStopBtn.style.display = p.phase === "running" ? "inline-flex" : "none";
          scanInlineStopBtn.disabled = p.phase !== "running";
        }
      }

      if (scanInlineStopBtn) {
        scanInlineStopBtn.addEventListener("click", async function () {
          scanInlineStopBtn.disabled = true;
          try {
            await apiJson("/api/cancel", { method: "POST" });
          } catch (err) {
            showToast(err.message, "error");
          }
        });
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
        syncRegionUI();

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

        // Elapsed timer (and live scan ETA refresh)
        renderInlineScanProgress(p);
        if (state.running && p.startedAt) {
          state.runningStartedAt = p.startedAt;
          progTimer.textContent = formatElapsed(Date.now() - state.runningStartedAt);
          if (!state.timerInterval) {
            state.timerInterval = setInterval(function () {
              progTimer.textContent = formatElapsed(Date.now() - state.runningStartedAt);
              if (state.lastProgress && state.lastProgress.action === "screen" && scanEtaText) {
                scanEtaText.textContent = computeScanEtaLabel(state.lastProgress);
              }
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

        // Live Watchlist Snapshot Showcase (Stage 1 scan stocks stay hidden until Stage 2 AI shortlist is pasted)
        var checkedAlerts = Array.isArray(p.checkedAlerts) ? p.checkedAlerts : [];

        if (p.action === "alerts" && checkedAlerts.length > 0) {
          showcase.classList.add("visible");
          showcaseTitle.firstChild.textContent = "Live watchlist snapshot ";
          showcaseBadge.textContent = String(checkedAlerts.length);
          showcaseNote.textContent = "Latest prices compared against your targets";
          var alertsKey = "alerts:" + checkedAlerts.map(function (a) { return a.name + ":" + a.direction + ":" + a.target + ":" + a.price; }).join(",");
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
            loadLastScanResults().then(function () {
              if (savedScanResultsPanel && lastScanResultsData) {
                setCollapsibleOpen(savedScanResultsPanel, true);
                setTimeout(function () {
                  savedScanResultsPanel.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 60);
              }
            });
            loadLastScanSkipped();
            loadSettings();
            if (!state.settings || state.settings.notifications.soundOnScanComplete) {
              playCompletionChime();
            }
          } else if (p.action === "deep_dive") {
            if (!ddQueue || !ddQueue.active) {
              setCollapsibleOpen(ddPastePanel, true);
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
        var selected = getSelectedRegionKeys();
        if (selected.length === 0) {
          showToast("Select at least one market region first", "error");
          return;
        }
        startTask({
          action: "screen",
          regions: selected,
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
        if (list.length > DD_BATCH_SIZE) {
          ddBatchTickers = list.slice();
          deepDiveTicker.value = "";
          renderDeepDiveBatchTray();
          syncAnalyzeHandoff();
          startDeepDiveBatchQueue(list);
          return;
        }
        if (ddQueue && ddQueue.completed) {
          clearDdQueue();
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
        var useStage2Reuse = Boolean(
          list.length === 1 &&
          ddStage2SingleSymbol &&
          list[0] === ddStage2SingleSymbol
        );
        ddStage2SingleSymbol = null;
        startTask({
          action: "deep_dive",
          tickers: list,
          ticker: list[0],
          saveFile: false,
          fromStage2: useStage2Reuse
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
          if (state.lastProgress && state.lastProgress.action === "screen") {
            setStage2PanelOpen(true);
            if (stage2Panel) {
              setTimeout(function () {
                stage2Panel.scrollIntoView({ behavior: "smooth", block: "start" });
              }, 60);
            }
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
            var symCmp = String(a.symbol || "").localeCompare(String(b.symbol || ""));
            if (symCmp !== 0) return symCmp;
            if (a.direction !== b.direction) return a.direction === "below" ? -1 : 1;
            return Number(a.target || 0) - Number(b.target || 0);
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

      function getConflictKey(c) {
        return (c && c.key) || getAlertKey(c && c.incoming);
      }

      function getSelectedMergePayload() {
        var p = mergeState.preview;
        if (!p) return { items: [], newCount: 0, updateCount: 0, keepIdenticalCount: 0 };
        var items = [];
        var newCount = 0;
        var updateCount = 0;
        var keepIdenticalCount = 0;

        (p.added || []).forEach(function (item) {
          var key = getAlertKey(item);
          if (mergeState.selectedNew[key]) {
            items.push(item);
            newCount++;
          }
        });
        (p.conflicts || []).forEach(function (c) {
          var key = getConflictKey(c);
          if (mergeState.selectedConflicts[key]) {
            items.push(
              Object.assign({}, c.incoming, {
                originalKey: c.currentKey || getAlertKey(c.current)
              })
            );
            updateCount++;
          } else if (mergeState.mode === "replace") {
            items.push(c.current);
          }
        });
        (p.identical || []).forEach(function (item) {
          if (mergeState.mode === "replace") {
            var key = getAlertKey(item);
            if (mergeState.selectedIdentical[key]) {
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
            var keepKeys = {};
            sel.items.forEach(function (it) {
              keepKeys[getAlertKey(it)] = true;
              if (it.originalKey) keepKeys[String(it.originalKey)] = true;
            });
            var droppedLabels = [];
            (state.alerts || []).forEach(function (cur) {
              var k = getAlertKey(cur);
              if (k && !keepKeys[k]) {
                droppedLabels.push(cur.symbol + " " + formatAlertTargetBrief(cur));
              }
            });
            if (droppedLabels.length > 0) {
              var shownLabels = droppedLabels.slice(0, 6).join(", ") + (droppedLabels.length > 6 ? ", …" : "");
              mergeReplaceWarning.style.display = "block";
              mergeReplaceWarning.textContent =
                "Warning: Replace mode will remove " + droppedLabels.length +
                " alert" + (droppedLabels.length === 1 ? "" : "s") +
                " (" + shownLabels + ") from your current watchlist.";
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
                : "Select at least 1 alert";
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
            mergeSelectionHint.textContent = "Your watchlist will contain " + sel.items.length + " selected alert(s).";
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
          mergeState.selectedNew[getAlertKey(item)] = true;
        });
        (p.conflicts || []).forEach(function (c) {
          mergeState.selectedConflicts[getConflictKey(c)] = preset === "add_and_update" || preset === "replace";
        });
        (p.identical || []).forEach(function (item) {
          mergeState.selectedIdentical[getAlertKey(item)] = true;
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

        // 1. New alerts
        if (added.length > 0) {
          var newSec = document.createElement("div");
          newSec.className = "merge-section";
          var newHead = document.createElement("div");
          newHead.className = "merge-section-head";
          newHead.textContent = "New alerts (" + added.length + ")";
          newSec.appendChild(newHead);

          added.forEach(function (item) {
            var itemKey = getAlertKey(item);
            var checked = Boolean(mergeState.selectedNew[itemKey]);
            var row = document.createElement("label");
            row.className = "merge-item-row" + (checked ? " selected-new" : "");

            var chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = checked;
            chk.addEventListener("change", function () {
              mergeState.selectedNew[itemKey] = chk.checked;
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

        // 2. Conflicts (same symbol + direction, different target/EUR/label)
        if (conflicts.length > 0) {
          var confSec = document.createElement("div");
          confSec.className = "merge-section";
          var confHead = document.createElement("div");
          confHead.className = "merge-section-head";
          confHead.textContent = "Conflicts — check to update to incoming (" + conflicts.length + ")";
          confSec.appendChild(confHead);

          conflicts.forEach(function (c) {
            var confKey = getConflictKey(c);
            var checked = Boolean(mergeState.selectedConflicts[confKey]);
            var row = document.createElement("label");
            row.className = "merge-item-row" + (checked ? " selected-conflict" : "");

            var chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = checked;
            chk.addEventListener("change", function () {
              mergeState.selectedConflicts[confKey] = chk.checked;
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

        // 3. Identical alerts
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
              var itemKey = getAlertKey(item);
              var checked = Boolean(mergeState.selectedIdentical[itemKey]);
              var row = document.createElement("label");
              row.className = "merge-item-row";
              var chk = document.createElement("input");
              chk.type = "checkbox";
              chk.checked = checked;
              chk.addEventListener("change", function () {
                mergeState.selectedIdentical[itemKey] = chk.checked;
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

      async function deleteAlert(alert) {
        var alertKey = getAlertKey(alert);
        try {
          var res = await apiJson("/api/alerts/" + encodeURIComponent(alertKey), {
            method: "DELETE"
          });
          state.alerts = res.alerts;
          state.deletingAlertKey = null;
          renderAlerts();
          syncQuickAddHint();
          showToast(
            "Removed " + alert.symbol + " (" + formatAlertTargetBrief(alert) + ") from watchlist",
            "info"
          );
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      function buildEditRow(alert) {
        var alertKey = getAlertKey(alert);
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
              originalKey: alertKey,
              originalSymbol: alert.symbol,
              symbol: sym,
              label: lblInput.value.trim(),
              direction: dirSelect.value,
              target: targetNum,
              convertToEur: eurChk.checked
            },
            function () {
              state.editingAlertKey = null;
            }
          );
        }

        function cancelRow() {
          state.editingAlertKey = null;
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
          var alertKey = getAlertKey(alert);
          if (state.editingAlertKey === alertKey) {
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

          if (state.deletingAlertKey === alertKey) {
            var confirmBtn = document.createElement("button");
            confirmBtn.type = "button";
            confirmBtn.className = "btn btn-danger-solid btn-sm";
            confirmBtn.textContent = "Confirm";
            confirmBtn.addEventListener("click", function () {
              deleteAlert(alert);
            });

            var cancelDelBtn = document.createElement("button");
            cancelDelBtn.type = "button";
            cancelDelBtn.className = "btn btn-ghost btn-sm";
            cancelDelBtn.textContent = "Cancel";
            cancelDelBtn.addEventListener("click", function () {
              state.deletingAlertKey = null;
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
              state.deletingAlertKey = null;
              state.editingAlertKey = alertKey;
              renderAlerts();
              var inp = document.getElementById("editSymInput");
              if (inp) inp.focus();
            });

            var delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "btn btn-danger btn-sm";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", function () {
              state.editingAlertKey = null;
              state.deletingAlertKey = alertKey;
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

        // Concise 1-line summaries for collapsed Settings sections
        if (settingsScannerSummary) {
          settingsScannerSummary.textContent =
            "ROIC ≥ " + Number(cfg.scanner.minRoicPct).toFixed(1) + "% · OE ≥ " +
            Number(cfg.scanner.minOeYieldPct).toFixed(1) + "% · Cache " +
            (cfg.scanner.cacheTtlDays !== undefined ? cfg.scanner.cacheTtlDays : 7) + "d";
        }
        if (settingsAlertsSummary) {
          settingsAlertsSummary.textContent =
            "S&P −" + Math.abs(Number(cfg.alerts.sp5001dDropPct)).toFixed(0) + "% / −" +
            Math.abs(Number(cfg.alerts.sp5001wDropPct)).toFixed(0) + "% / −" +
            Math.abs(Number(cfg.alerts.sp5001mDropPct)).toFixed(0) + "% · F&G " +
            (cfg.alerts.enableFearAndGreed ? "on" : "off");
        }
        if (settingsAutoScanSummary) {
          var regLabels = { all: "World ETF", us: "US", eu: "EU", jp: "Japan", asia: "Asia", sa: "South America" };
          settingsAutoScanSummary.textContent = asCfg.enabled
            ? "Every " + asCfg.intervalDays + (Number(asCfg.intervalDays) === 1 ? " day" : " days") +
              " · " + (regLabels[asCfg.region] || "World ETF")
            : "Paused";
        }
        if (settingsNotifSummary) {
          settingsNotifSummary.textContent =
            "Chime " + (cfg.notifications.soundOnScanComplete ? "on" : "off") +
            " · Win notify " + (cfg.notifications.windowsNotifyOnScanComplete ? "on" : "off") +
            " · Discord " + (cfg.notifications.discordWebhookUrl ? "connected" : "off");
        }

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
        var invalidField = settingsForm.querySelector(":invalid");
        if (invalidField) {
          var parentPanel = invalidField.closest(".collapsible-panel");
          if (parentPanel) setCollapsibleOpen(parentPanel, true);
          if (typeof settingsForm.reportValidity === "function") {
            settingsForm.reportValidity();
          }
          return;
        }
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
      var stage2Panel = document.getElementById("stage2Panel");
      var stage2ToggleBtn = document.getElementById("stage2ToggleBtn");
      var stage2StatusPill = document.getElementById("stage2StatusPill");
      var stage2HeaderAgeBadge = document.getElementById("stage2HeaderAgeBadge");
      var stage2ExpandLabel = document.getElementById("stage2ExpandLabel");
      var stage2ClipboardBtn = document.getElementById("stage2ClipboardBtn");
      var stage2ManualToggleBtn = document.getElementById("stage2ManualToggleBtn");
      var stage2ClearBtn = document.getElementById("stage2ClearBtn");
      var stage2PasteBox = document.getElementById("stage2PasteBox");
      var stage2Textarea = document.getElementById("stage2Textarea");
      var stage2RenderBtn = document.getElementById("stage2RenderBtn");
      var stage2ResultsHost = document.getElementById("stage2ResultsHost");

      function setStage2PanelOpen(open) {
        if (!stage2Panel) return;
        var next = Boolean(open);
        stage2Panel.classList.toggle("open", next);
        if (stage2ToggleBtn) stage2ToggleBtn.setAttribute("aria-expanded", next ? "true" : "false");
        if (stage2ExpandLabel) stage2ExpandLabel.textContent = next ? "Hide" : "Expand";
      }

      if (stage2ToggleBtn) {
        stage2ToggleBtn.addEventListener("click", function () {
          setStage2PanelOpen(!stage2Panel.classList.contains("open"));
        });
      }

      function renderStage2Report(report) {
        lastStage2ReportCache = report || null;
        stage2ResultsHost.innerHTML = "";
        if (!report) {
          stage2ClearBtn.style.display = "none";
          if (stage2StatusPill) {
            stage2StatusPill.className = "setting-hint";
            stage2StatusPill.textContent = "Click to expand after running Stage 2 prompt in Gemini";
          }
          if (stage2HeaderAgeBadge) stage2HeaderAgeBadge.style.display = "none";
          return;
        }
        stage2ClearBtn.style.display = "inline-flex";
        var survivors = Array.isArray(report.survivors) ? report.survivors : [];
        var s2Age = getDataAgeInfo(report.savedAt || report.date || "");
        if (stage2HeaderAgeBadge) {
          if (s2Age.relative) {
            stage2HeaderAgeBadge.style.display = "inline-flex";
            stage2HeaderAgeBadge.className = "scan-age-badge " + s2Age.tier;
            stage2HeaderAgeBadge.textContent =
              s2Age.tier === "stale" ? "Older data · " + s2Age.relative : "Updated " + s2Age.relative;
            stage2HeaderAgeBadge.title = s2Age.exact ? "Saved on " + s2Age.exact : "";
          } else {
            stage2HeaderAgeBadge.style.display = "none";
          }
        }
        if (survivors.length === 0) {
          if (stage2StatusPill) {
            stage2StatusPill.className = "setting-hint";
            stage2StatusPill.textContent = "0 survivors";
          }
          var empty = document.createElement("div");
          empty.className = "empty-state";
          empty.textContent = "No companies survived Stage 2 review" + (report.date ? " (" + formatHumanDate(report.date) + ")" : "") + ".";
          stage2ResultsHost.appendChild(empty);
          return;
        }

        var passCount = survivors.filter(function (s) { return s.verdict === "PASS"; }).length;
        var watchCount = survivors.length - passCount;
        if (stage2StatusPill) {
          stage2StatusPill.className = "count-pill mono";
          stage2StatusPill.textContent = passCount + " PASS · " + watchCount + " WATCH";
        }
        var metaRow = document.createElement("div");
        metaRow.className = "saved-scan-title-row";
        metaRow.style.marginBottom = "10px";
        var meta = document.createElement("span");
        meta.className = "setting-hint";
        meta.textContent =
          passCount + " PASS · " + watchCount + " WATCH" +
          (s2Age.exact ? " · Saved " + s2Age.exact : report.date ? " · " + formatHumanDate(report.date) : "") +
          " · Select stocks below to deep-dive (4+ run in streamlined batches of 3)";
        metaRow.appendChild(meta);
        if (s2Age.relative) {
          var ageBadge = document.createElement("span");
          ageBadge.className = "scan-age-badge " + s2Age.tier;
          ageBadge.textContent =
            s2Age.tier === "stale" ? "Older data · " + s2Age.relative : "Updated " + s2Age.relative;
          if (s2Age.exact) ageBadge.title = "Saved on " + s2Age.exact;
          metaRow.appendChild(ageBadge);
        }
        stage2ResultsHost.appendChild(metaRow);

        var baseSyms = survivors.map(function (s) { return s.symbol; });
        var batchBar = buildBatchSelectionBar(stage2Sel, baseSyms, function () {
          renderStage2Report(lastStage2ReportCache);
        });
        stage2ResultsHost.appendChild(batchBar);

        var newScanSyms = {};
        if (lastScanResultsData && Array.isArray(lastScanResultsData.passedCompanies)) {
          lastScanResultsData.passedCompanies.forEach(function (pc) {
            if (pc && pc.isNew && pc.symbol) {
              newScanSyms[String(pc.symbol).toUpperCase()] = true;
            }
          });
        }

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
          if (newScanSyms[String(item.symbol || "").toUpperCase()]) {
            var s2New = document.createElement("span");
            s2New.className = "new-badge mono";
            s2New.textContent = "NEW";
            s2New.title = "First time passing Stage 1 across all saved scans";
            top.appendChild(s2New);
          }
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
          var bullNum = Number(item.bullCase5yPct);
          if (item.bullCase5yPct !== undefined && item.bullCase5yPct !== null && Number.isFinite(bullNum)) {
            var bullPill = document.createElement("span");
            bullPill.className = "stage2-bull-pill mono";
            bullPill.textContent = "5Y Bull: " + (bullNum >= 0 ? "+" : "") + Math.round(bullNum) + "%";
            top.appendChild(bullPill);
          }
          main.appendChild(top);

          if (item.reason) {
            var r = document.createElement("p");
            r.className = "stage2-reason";
            r.textContent = item.reason;
            main.appendChild(r);
          }

          if (item.competitorShareAccel) {
            var csLine = document.createElement("div");
            csLine.className = "competitor-share-line share-" + competitorShareTone(item.competitorShareAccel);
            var csLbl = document.createElement("strong");
            csLbl.textContent = "Competitors taking share: ";
            csLine.appendChild(csLbl);
            csLine.appendChild(document.createTextNode(String(item.competitorShareAccel)));
            main.appendChild(csLine);
          }

          var ddBtn = document.createElement("button");
          ddBtn.type = "button";
          ddBtn.className = "btn btn-primary btn-sm";
          ddBtn.textContent = "Deep-dive →";
          ddBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            openAnalyzeFor(item.symbol, item.name, { fromStage2: true });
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
      var savedReportsList = document.getElementById("savedReportsList");
      var savedReportsEmpty = document.getElementById("savedReportsEmpty");
      var libraryFilterGroup = document.getElementById("libraryFilterGroup");
      var librarySearchInput = document.getElementById("librarySearchInput");
      var libraryRefreshBar = document.getElementById("libraryRefreshBar");
      var libraryRefreshText = document.getElementById("libraryRefreshText");
      var libraryPasteRefreshBtn = document.getElementById("libraryPasteRefreshBtn");
      var libraryRecopyRefreshBtn = document.getElementById("libraryRecopyRefreshBtn");
      var libraryDismissRefreshBtn = document.getElementById("libraryDismissRefreshBtn");
      var rvSymbol = document.getElementById("rvSymbol");
      var rvCompany = document.getElementById("rvCompany");
      var rvDate = document.getElementById("rvDate");
      var rvZoomOut = document.getElementById("rvZoomOut");
      var rvZoomReset = document.getElementById("rvZoomReset");
      var rvZoomIn = document.getElementById("rvZoomIn");
      var rvRerunBtn = document.getElementById("rvRerunBtn");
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
                toggleTheme();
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

      if (rvRerunBtn) {
        rvRerunBtn.addEventListener("click", function () {
          if (!activeReportSummary || !activeReportSummary.symbol) return;
          rerunCompanyInAi(
            activeReportSummary.symbol,
            activeReportSummary.company,
            activeReportSummary.asOfDate
          );
        });
      }

      rvSetTargetBtn.addEventListener("click", function () {
        if (!activeReportSummary || !activeReportSummary.symbol) return;
        qaSymbol.value = String(activeReportSummary.symbol).toUpperCase();
        var tNum = Number(activeReportSummary.targetPrice);
        if (Number.isFinite(tNum) && tNum > 0) qaTarget.value = String(tNum);
        qaDirection.value = "below";
        qaLabel.value = activeReportSummary.company || activeReportSummary.symbol;
        if (qaConvertToEur) qaConvertToEur.checked = false;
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
        if (state.view !== "report") {
          state.reportReturnView =
            state.view === "library"
              ? "library"
              : state.view === "compare"
              ? "compare"
              : state.view === "scan"
              ? "scan"
              : "analyze";
        }

        rvSymbol.textContent = summary.symbol || "";
        rvCompany.textContent = summary.company && summary.company !== summary.symbol ? summary.company : "";
        rvDate.textContent = formatHumanDate(summary.asOfDate);

        if (rvRerunBtn) {
          rvRerunBtn.style.display = summary.symbol ? "inline-flex" : "none";
        }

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
      var libraryFilter = "all";
      var librarySearch = "";
      var libraryRefreshState = null;

      function getEligibleCompareReports() {
        return savedReportsCache.filter(isReportEligibleForCompare);
      }

      function hideLibraryRefreshBar() {
        libraryRefreshState = null;
        if (libraryRefreshBar) libraryRefreshBar.classList.remove("visible");
      }

      async function rerunCompanyInAi(symbol, company, previousAsOfDate) {
        var cleanSym = String(symbol || "").trim().toUpperCase();
        if (!cleanSym) return;
        try {
          var res = await apiJson("/api/deep-dive/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tickers: [cleanSym],
              refresh: true,
              previousAsOfDate: previousAsOfDate || ""
            })
          });
          var promptTxt = res.prompt || "";
          if (promptTxt && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(promptTxt).catch(function () {});
          }
          libraryRefreshState = {
            symbol: cleanSym,
            company: company || cleanSym,
            prompt: promptTxt
          };
          if (libraryRefreshText) {
            libraryRefreshText.textContent =
              "Fresh AI prompt copied for " + cleanSym +
              (company && company !== cleanSym ? " (" + company + ")" : "") +
              " — paste into Gemini, copy its JSON reply, then click below to update your report.";
          }
          if (libraryRefreshBar) libraryRefreshBar.classList.add("visible");
          if (state.view !== "library") {
            navigate("library");
          }
          showToast("Copied fresh re-run prompt for " + cleanSym + " — paste into Gemini!");
        } catch (err) {
          showToast(err.message, "error");
        }
      }

      if (libraryFilterGroup) {
        libraryFilterGroup.addEventListener("click", function (e) {
          var btn = e.target.closest("button[data-lib-filter]");
          if (!btn) return;
          libraryFilter = btn.getAttribute("data-lib-filter") || "all";
          libraryFilterGroup.querySelectorAll(".pill-opt").forEach(function (b) {
            b.classList.toggle("active", b === btn);
          });
          renderSavedReportsList(savedReportsCache);
        });
      }

      if (librarySearchInput) {
        librarySearchInput.addEventListener("input", function () {
          librarySearch = String(librarySearchInput.value || "").trim().toLowerCase();
          renderSavedReportsList(savedReportsCache);
        });
      }

      if (libraryRecopyRefreshBtn) {
        libraryRecopyRefreshBtn.addEventListener("click", function () {
          if (!libraryRefreshState || !libraryRefreshState.prompt) return;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(libraryRefreshState.prompt).catch(function () {});
          }
          showToast("Copied fresh prompt for " + libraryRefreshState.symbol + "!");
        });
      }

      if (libraryDismissRefreshBtn) {
        libraryDismissRefreshBtn.addEventListener("click", hideLibraryRefreshBar);
      }

      if (libraryPasteRefreshBtn) {
        libraryPasteRefreshBtn.addEventListener("click", async function () {
          try {
            var cb = await apiJson("/api/clipboard");
            if (!cb.text || !cb.text.trim()) {
              showToast("Clipboard is empty — copy Gemini's JSON response first", "error");
              return;
            }
            var res = await apiJson("/api/reports", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ rawText: cb.text })
            });
            renderSavedReportsList(res.reports || []);
            hideLibraryRefreshBar();
            if (res.summary) {
              openReportViewer(res.summary);
              showToast("Updated & opened fresh report for " + res.summary.symbol + "!");
            } else {
              showToast("Saved updated report to Research library!");
            }
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      function renderSavedReportsList(list) {
        savedReportsCache = Array.isArray(list) ? list : [];
        var eligibleCount = getEligibleCompareReports().length;
        var failedCount = savedReportsCache.filter(function (item) {
          return item.tenYearClosurePassed === false;
        }).length;

        if (menuLibraryBadge) {
          menuLibraryBadge.textContent =
            savedReportsCache.length + (savedReportsCache.length === 1 ? " report" : " reports");
        }
        if (libraryCompareBtn) {
          libraryCompareBtn.style.display = eligibleCount >= 2 ? "inline-flex" : "none";
          libraryCompareBtn.textContent = "Compare " + eligibleCount + " eligible stocks →";
        }
        if (menuCompareBadge) {
          menuCompareBadge.textContent =
            eligibleCount >= 2
              ? eligibleCount + " eligible"
              : "Decide";
        }
        renderComparePicker();
        if (lastScanResultsData) {
          renderSavedScanResults(lastScanResultsData);
        }
        if (ddQueue && ddQueue.completed) {
          renderDeepDiveQueuePanel();
        }

        if (savedReportsCountPill) {
          savedReportsCountPill.textContent =
            savedReportsCache.length + (savedReportsCache.length === 1 ? " report" : " reports");
        }

        if (libraryFilterGroup) {
          var btnAll = libraryFilterGroup.querySelector('[data-lib-filter="all"]');
          var btnPass = libraryFilterGroup.querySelector('[data-lib-filter="passed10y"]');
          var btnFail = libraryFilterGroup.querySelector('[data-lib-filter="failed10y"]');
          if (btnAll) btnAll.textContent = "All (" + savedReportsCache.length + ")";
          if (btnPass) btnPass.textContent = "Passed 10Y (" + eligibleCount + ")";
          if (btnFail) btnFail.textContent = "Failed 10Y (" + failedCount + ")";
        }

        if (!savedReportsList) return;
        savedReportsList.innerHTML = "";

        var filtered = savedReportsCache.filter(function (item) {
          if (libraryFilter === "passed10y" && item.tenYearClosurePassed !== true) return false;
          if (libraryFilter === "failed10y" && item.tenYearClosurePassed !== false) return false;
          if (librarySearch) {
            var hay = (String(item.symbol || "") + " " + String(item.company || "")).toLowerCase();
            if (hay.indexOf(librarySearch) === -1) return false;
          }
          return true;
        });

        if (savedReportsEmpty) {
          if (filtered.length === 0) {
            savedReportsEmpty.style.display = "block";
            savedReportsEmpty.textContent =
              savedReportsCache.length === 0
                ? "No saved deep-dive reports yet. Run a market scan or deep-dive a stock to build your library."
                : "No saved reports match the current filter.";
          } else {
            savedReportsEmpty.style.display = "none";
          }
        }

        filtered.forEach(function (item) {
          var card = el("div", "lib-card");
          var top = el("div", "lib-top");
          var topLeft = el("div", "lib-top-left");
          var sym = el("strong", "mono", item.symbol);
          sym.style.fontSize = "15px";
          topLeft.appendChild(sym);
          if (item.tenYearClosurePassed === true) {
            topLeft.appendChild(el("span", "gate10-badge pass", "✓ 10Y Pass"));
          } else if (item.tenYearClosurePassed === false) {
            topLeft.appendChild(el("span", "gate10-badge fail", "✕ 10Y Fail"));
          }
          if (item.wouldBuffettBuy === "Yes") {
            topLeft.appendChild(el("span", "gate10-badge pass", "Buffett: Yes"));
          } else if (item.wouldBuffettBuy === "At right price") {
            topLeft.appendChild(el("span", "gate10-badge price", "Buffett: Right price"));
          } else if (item.wouldBuffettBuy === "No") {
            topLeft.appendChild(el("span", "gate10-badge fail", "Buffett: No"));
          }
          var vp = el("span", "verdict-pill " + (item.polarity || "watch"), item.verdict || "Review");
          top.appendChild(topLeft);
          top.appendChild(vp);
          card.appendChild(top);

          var comp = el("div", "cc-name", item.company || item.symbol);
          card.appendChild(comp);

          var dateLabel = formatHumanDate(item.asOfDate);
          var ageInfo = getDataAgeInfo(item.asOfDate || item.savedAt || "");
          var metaTxt =
            dateLabel +
            (item.targetPrice ? (dateLabel ? " · " : "") + "Target " + item.targetPrice + (item.currency ? " " + item.currency : "") : "") +
            (ageInfo.tier === "stale" && ageInfo.relative ? " · " + ageInfo.relative : "");
          var metaEl = el("div", "setting-hint", metaTxt);
          if (ageInfo.tier === "stale") metaEl.style.color = "var(--gold-ink)";
          card.appendChild(metaEl);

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

            var rerunBtn = el("button", "btn btn-ghost btn-sm", "↻ Re-run AI");
            rerunBtn.type = "button";
            rerunBtn.title = "Copy a fresh AI deep-dive prompt to update " + item.symbol + " with recent data";
            rerunBtn.addEventListener("click", function () {
              rerunCompanyInAi(item.symbol, item.company, item.asOfDate);
            });

            var delBtn = el("button", "btn btn-danger btn-sm", "Delete");
            delBtn.type = "button";
            delBtn.addEventListener("click", function () {
              state.deletingReportId = item.id;
              renderSavedReportsList(savedReportsCache);
            });

            acts.appendChild(openBtn);
            acts.appendChild(rerunBtn);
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
        if (ddQueue && ddQueue.active && !ddQueue.completed) {
          ddPasteBox.classList.remove("open");
          ddTextarea.value = "";
          await submitQueueBatchResponse(rawText);
          return;
        }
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
            var eligibleSaved = summaries.filter(isReportEligibleForCompare);
            lastBatchSavedIds = eligibleSaved.map(function (s) { return s.id; });
            var syms = summaries.map(function (s) { return s.symbol; }).join(", ");
            ddBatchSavedText.textContent =
              "Saved " + summaries.length + " deep-dive reports (" + syms + ") to your Research library.";
            if (eligibleSaved.length >= 2) {
              ddBatchCompareBtn.style.display = "inline-flex";
              ddBatchCompareBtn.textContent = "Compare " + eligibleSaved.length + " eligible stocks →";
            } else {
              ddBatchCompareBtn.style.display = "none";
            }
            ddBatchSavedBar.classList.add("visible");
            setCollapsibleOpen(ddPastePanel, false);
            showToast("Saved " + summaries.length + " deep-dive reports to Research library!");
          } else {
            ddBatchSavedBar.classList.remove("visible");
            setCollapsibleOpen(ddPastePanel, false);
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
      var compareEligibilityNote = document.getElementById("compareEligibilityNote");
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
      var cmpRecopyStep2Btn = document.getElementById("cmpRecopyStep2Btn");
      var cmpPasteHint = document.getElementById("cmpPasteHint");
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

      function setCompareFocus(nextFocus) {
        compareState.focus = nextFocus || "balanced";
        if (compareFocusGroup) {
          compareFocusGroup.querySelectorAll(".pill-opt").forEach(function (b) {
            b.classList.toggle("active", b.getAttribute("data-focus") === compareState.focus);
          });
        }
      }

      function getSelectedCompareIds() {
        return getEligibleCompareReports()
          .filter(function (item) { return Boolean(compareState.selectedIds[item.id]); })
          .map(function (item) { return item.id; });
      }

      function syncCompareButtonState() {
        var eligible = getEligibleCompareReports();
        var ids = getSelectedCompareIds();
        var count = ids.length;
        generateCompareBtn.disabled = count < 2;
        if (count >= 2) {
          generateCompareBtn.textContent = "Copy comparison prompt (" + count + " stocks)";
          compareSelectionHint.textContent = count + " eligible finalists selected — ready to paste into AI";
        } else if (count === 1) {
          generateCompareBtn.textContent = "Copy comparison prompt for AI";
          compareSelectionHint.textContent = "1 selected — pick at least 1 more stock to compare";
        } else if (eligible.length >= 2) {
          generateCompareBtn.textContent = "Copy comparison prompt for AI";
          compareSelectionHint.textContent = "Pick at least 2 stocks that passed the 10-Year Test";
        } else if (eligible.length === 1) {
          generateCompareBtn.textContent = "Copy comparison prompt for AI";
          compareSelectionHint.textContent = "1 eligible stock saved — need at least 1 more that passed the 10-Year Test";
        } else {
          generateCompareBtn.textContent = "Copy comparison prompt for AI";
          compareSelectionHint.textContent = "No stocks have passed the 10-Year Market Closure Test yet";
        }
      }

      function renderComparePicker() {
        if (!comparePickerGrid) return;
        comparePickerGrid.innerHTML = "";

        var eligible = getEligibleCompareReports();
        var excludedCount = Math.max(0, savedReportsCache.length - eligible.length);

        if (compareEligibilityNote) {
          compareEligibilityNote.textContent =
            excludedCount > 0
              ? 'Only stocks passing the 10-Year Market Closure Test & "Would Buffett buy this?" gate appear here (' +
                excludedCount + (excludedCount === 1 ? " other report" : " other reports") +
                " excluded — view all in Research library)."
              : 'Only stocks passing the 10-Year Market Closure Test & "Would Buffett buy this?" gate appear here.';
        }

        // Prune deleted or ineligible IDs
        var validMap = {};
        eligible.forEach(function (item) { validMap[item.id] = true; });
        Object.keys(compareState.selectedIds).forEach(function (k) {
          if (!validMap[k]) delete compareState.selectedIds[k];
        });

        if (eligible.length < 2) {
          compareEmptyHint.style.display = "flex";
          compareEmptyHint.classList.add("visible");
          compareEmptyText.textContent =
            eligible.length === 1
              ? "Only 1 saved report (" + eligible[0].symbol + ") passed the 10-Year Market Closure Test. Save at least 1 more passing report to compare."
              : "No saved reports have passed the 10-Year Market Closure Test yet. Complete deep-dive research first.";
        } else {
          compareEmptyHint.style.display = "none";
          compareEmptyHint.classList.remove("visible");
        }

        eligible.forEach(function (item) {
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
        getEligibleCompareReports().forEach(function (item) {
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
        setCompareFocus(btn.getAttribute("data-focus"));
      });

      async function generateAndCopyComparisonPrompt(ids, focus, opts) {
        var options = opts || {};
        if (!Array.isArray(ids) || ids.length < 2) {
          showToast("At least 2 stocks that passed the 10-Year Market Closure Test are needed to compare", "error");
          return false;
        }
        generateCompareBtn.disabled = true;
        try {
          var res = await apiJson("/api/compare/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reportIds: ids, focus: focus || compareState.focus })
          });
          compareState.lastPrompt = res.prompt || "";
          compareState.selectedIds = {};
          ids.forEach(function (id) {
            compareState.selectedIds[id] = true;
          });
          if (compareState.lastPrompt && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(compareState.lastPrompt).catch(function () {});
          }
          renderComparePicker();
          var symCount = Array.isArray(res.symbols) ? res.symbols.length : ids.length;
          compareCopiedText.textContent =
            "Comparison prompt copied (" + symCount + " stocks) — paste into Gemini, then paste its JSON verdict below.";
          compareCopiedBar.classList.add("visible");
          if (cmpRecopyStep2Btn) cmpRecopyStep2Btn.style.display = "inline-flex";
          if (cmpPasteHint) {
            cmpPasteHint.textContent = "Prompt on clipboard (" + symCount + " stocks) — paste into Gemini, then click below";
          }
          setCollapsibleOpen(cmpStep1Panel, false);
          setCollapsibleOpen(cmpPastePanel, true);
          if (options.fromBatchComplete) {
            clearDdQueue();
            navigate("compare");
          }
          if (cmpPastePanel) {
            setTimeout(function () {
              cmpPastePanel.scrollIntoView({ behavior: "smooth", block: "start" });
            }, 60);
          }
          showToast("Comparison prompt copied (" + symCount + " stocks) — paste into Gemini, then paste its reply here!");
          return true;
        } catch (err) {
          showToast(err.message, "error");
          return false;
        } finally {
          syncCompareButtonState();
        }
      }

      generateCompareBtn.addEventListener("click", function () {
        var ids = getSelectedCompareIds();
        generateAndCopyComparisonPrompt(ids, compareState.focus);
      });

      function recopyLastComparePrompt() {
        if (!compareState.lastPrompt) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(compareState.lastPrompt).catch(function () {});
        }
        showToast("Copied comparison prompt to clipboard!");
      }

      compareRecopyBtn.addEventListener("click", recopyLastComparePrompt);
      if (cmpRecopyStep2Btn) {
        cmpRecopyStep2Btn.addEventListener("click", recopyLastComparePrompt);
      }

      function riskClass(level) {
        var s = String(level || "").toLowerCase();
        if (s.indexOf("low") >= 0) return "risk-low";
        if (s.indexOf("high") >= 0) return "risk-high";
        if (s.indexOf("elev") >= 0) return "risk-elevated";
        return "risk-moderate";
      }

      function competitorShareTone(text) {
        var s = String(text || "").trim().toLowerCase();
        if (!s) return "neutral";
        if (/^yes\b/.test(s) || (s.indexOf("accelerat") >= 0 && !/^no\b/.test(s))) {
          return "accel";
        }
        if (/^watch\b/.test(s) || s.indexOf("edg") >= 0 || s.indexOf("mixed") >= 0) {
          return "watch";
        }
        if (/^no\b/.test(s) || s.indexOf("holding") >= 0 || s.indexOf("gaining") >= 0 || s.indexOf("stable") >= 0) {
          return "safe";
        }
        return "neutral";
      }

      function cashCheckTone(cc) {
        if (!cc) return "caution";
        var rec = String(typeof cc === "string" ? cc : (cc.recommendation || "")).toLowerCase();
        var worth = String(typeof cc === "string" ? "" : (cc.worthTheReturn || "")).toLowerCase();
        if (
          rec.indexOf("keep cash") >= 0 ||
          rec.indexOf("do nothing") >= 0 ||
          rec.indexOf("hold cash") >= 0 ||
          worth.indexOf("too slow") >= 0 ||
          worth === "no" ||
          worth.indexOf("no ") === 0 ||
          worth.indexOf("no—") === 0 ||
          worth.indexOf("no-") === 0
        ) {
          return "wait";
        }
        if (
          rec.indexOf("wait") >= 0 ||
          rec.indexOf("staged") >= 0 ||
          rec.indexOf("dca") >= 0 ||
          worth.indexOf("borderline") >= 0
        ) {
          return "caution";
        }
        if (rec.indexOf("deploy") >= 0 || rec.indexOf("invest") >= 0 || rec.indexOf("buy") >= 0 || worth.indexOf("yes") === 0) {
          return "deploy";
        }
        return "caution";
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
        var certNum = Number(verd.certaintyPct);
        if (verd.certaintyPct !== undefined && verd.certaintyPct !== null && Number.isFinite(certNum)) {
          badgeRow.appendChild(
            el("span", "compare-certainty-badge mono", "Certainty: " + Math.round(certNum) + "%")
          );
        }
        var cashCheck = verd.cashCheck && typeof verd.cashCheck === "object"
          ? verd.cashCheck
          : (typeof verd.cashCheck === "string" && verd.cashCheck.trim()
            ? { recommendation: verd.cashCheck.trim(), worthTheReturn: "", rationale: "" }
            : null);
        var ccTone = cashCheck ? cashCheckTone(cashCheck) : "";
        if (cashCheck && cashCheck.recommendation) {
          badgeRow.appendChild(
            el("span", "cash-check-badge cash-" + ccTone, "Cash check: " + cashCheck.recommendation)
          );
        }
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

        if (verd.certaintyRationale) {
          var certStrip = el("div", "pick-if-strip");
          var certPrefix =
            verd.certaintyPct !== undefined && verd.certaintyPct !== null && Number.isFinite(certNum)
              ? "All-in certainty (" + Math.round(certNum) + "%): "
              : "Conviction note: ";
          var certStrong = el("strong", null, certPrefix);
          certStrip.appendChild(certStrong);
          certStrip.appendChild(document.createTextNode(String(verd.certaintyRationale)));
          left.appendChild(certStrip);
        }

        var printBtn = el("button", "btn btn-ghost btn-sm no-print", "Print / save PDF");
        printBtn.type = "button";
        printBtn.addEventListener("click", function () { window.print(); });
        topRow.appendChild(left);
        topRow.appendChild(printBtn);
        banner.appendChild(topRow);

        if (cashCheck && (cashCheck.recommendation || cashCheck.worthTheReturn || cashCheck.rationale)) {
          var ccBox = el("div", "cash-check-box cash-" + ccTone);
          var ccHead = el("div", "cash-check-head");
          ccHead.appendChild(el("span", "cash-check-title", "Cash vs. Invest — Should you keep cash & wait?"));
          var ccPills = el("div", "cash-check-pills");
          if (cashCheck.recommendation) {
            ccPills.appendChild(el("span", "cash-check-badge cash-" + ccTone, cashCheck.recommendation));
          }
          if (cashCheck.worthTheReturn) {
            ccPills.appendChild(el("span", "cash-check-worth", "Return worth it: " + cashCheck.worthTheReturn));
          }
          ccHead.appendChild(ccPills);
          ccBox.appendChild(ccHead);
          if (cashCheck.rationale) {
            ccBox.appendChild(el("p", "cash-check-rationale", String(cashCheck.rationale)));
          }
          banner.appendChild(ccBox);
        }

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

        // 1B. All-Category Simple Verdicts (when "Evaluate all" focus is used)
        var catVerdicts = Array.isArray(cmp.categoryVerdicts)
          ? cmp.categoryVerdicts
          : (Array.isArray(verd.categoryVerdicts) ? verd.categoryVerdicts : []);
        if (catVerdicts.length) {
          var catPanel = el("div", "panel compare-categories-panel");
          var catPanelHead = el("div", "settings-panel-head");
          var catPanelCopy = el("div");
          catPanelCopy.appendChild(el("h3", "help-section-title", "Simple answers across all 4 categories"));
          catPanelCopy.appendChild(
            el("span", "setting-hint", "Direct winner for Max 5Y upside, Lowest risk, All-in single stock, and Balanced")
          );
          catPanelHead.appendChild(catPanelCopy);
          catPanel.appendChild(catPanelHead);

          var catGrid = el("div", "compare-categories-grid");
          catVerdicts.forEach(function (cv) {
            if (!cv || typeof cv !== "object") return;
            var card = el("div", "compare-category-card");
            var head = el("div", "compare-category-head");
            head.appendChild(el("span", "compare-category-label", String(cv.category || cv.key || "Category")));

            var badges = el("div", "compare-category-badges");
            if (cv.winnerSymbol) {
              badges.appendChild(
                el("span", "compare-winner-badge mono", "★ " + String(cv.winnerSymbol).toUpperCase())
              );
            }
            var cvCert = Number(cv.certaintyPct);
            if (cv.certaintyPct !== undefined && cv.certaintyPct !== null && Number.isFinite(cvCert)) {
              badges.appendChild(
                el("span", "compare-certainty-badge mono", Math.round(cvCert) + "% certainty")
              );
            }
            if (cv.timing) {
              var tLow = String(cv.timing).toLowerCase();
              var tCls =
                tLow.indexOf("buy") >= 0
                  ? "timing-buy"
                  : tLow.indexOf("dca") >= 0 || tLow.indexOf("staged") >= 0
                  ? "timing-dca"
                  : "timing-wait";
              badges.appendChild(
                el("span", "compare-timing-badge " + tCls, String(cv.timing))
              );
            }
            head.appendChild(badges);
            card.appendChild(head);

            if (cv.keyMetric) {
              card.appendChild(el("div", "compare-category-metric mono", String(cv.keyMetric)));
            }
            if (cv.answer) {
              card.appendChild(el("p", "compare-category-answer", String(cv.answer)));
            }
            catGrid.appendChild(card);
          });
          catPanel.appendChild(catGrid);
          compareResultHost.appendChild(catPanel);
        }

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

          var hRight = el("div", "rank-head-right");
          if (r.riskLevel) {
            hRight.appendChild(el("span", "risk-badge " + riskClass(r.riskLevel), r.riskLevel + " risk"));
          }
          var tNum = Number(r.targetPrice);
          if (r.symbol) {
            var symUpper = String(r.symbol).trim().toUpperCase();
            var matchedReport = savedReportsCache.find(function (rep) {
              return String(rep.symbol || "").trim().toUpperCase() === symUpper;
            });
            var cardBtns = el("div", "rank-head-actions no-print");

            if (matchedReport) {
              var openDdBtn = el("button", "btn btn-primary btn-sm", "Open deep-dive →");
              openDdBtn.type = "button";
              openDdBtn.title = "Open the full deep-dive worksheet for " + symUpper;
              openDdBtn.addEventListener("click", (function (reportToOpen) {
                return function () {
                  openReportViewer(reportToOpen);
                };
              })(matchedReport));
              cardBtns.appendChild(openDdBtn);
            }

            var setBtn = el(
              "button",
              "btn btn-gold btn-sm",
              Number.isFinite(tNum) && tNum > 0
                ? "★ Set target (" + tNum + (r.currency ? " " + r.currency : "") + ")"
                : "★ Set target"
            );
            setBtn.type = "button";
            setBtn.addEventListener("click", function () {
              qaSymbol.value = symUpper;
              if (Number.isFinite(tNum) && tNum > 0) qaTarget.value = String(tNum);
              qaDirection.value = "below";
              qaLabel.value = r.company || r.symbol;
              if (qaConvertToEur) qaConvertToEur.checked = false;
              syncQuickAddHint();
              navigate("watchlist");
              setTargetDrawer(true);
              setTimeout(function () { qaTarget.focus(); }, 60);
            });
            cardBtns.appendChild(setBtn);
            hRight.appendChild(cardBtns);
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
          if (r.competitorShareAccel) {
            var csCmp = el("div", "competitor-share-line share-" + competitorShareTone(r.competitorShareAccel));
            var csCmpStrong = el("strong", null, "Competitors taking share: ");
            csCmp.appendChild(csCmpStrong);
            csCmp.appendChild(document.createTextNode(String(r.competitorShareAccel)));
            card.appendChild(csCmp);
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
          var hasCompetitorCol = rankings.some(function (r) { return Boolean(r.competitorShareAccel); });
          var tbl = el("table", "watchlist-table");
          tbl.innerHTML =
            "<thead><tr><th>Stock</th><th>Price &amp; margin of safety</th><th>5Y base / bull</th><th>Downside &amp; risk</th><th>Moat &amp; quality</th>" +
            (hasCompetitorCol ? "<th>Rivals taking share?</th>" : "") +
            "<th>Entry readiness</th></tr></thead>";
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
            if (hasCompetitorCol) {
              var csTd = el("td", "competitor-share-cell share-" + competitorShareTone(r.competitorShareAccel), r.competitorShareAccel || "—");
              tr.appendChild(csTd);
            }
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

        // 5. Next Step: Generate Alerts File Prompt (offered AFTER verdict is ready)
        var matchedReportIds = [];
        var seenSym = {};
        rankings.forEach(function (r) {
          var symUp = String(r.symbol || "").trim().toUpperCase();
          if (!symUp || seenSym[symUp]) return;
          seenSym[symUp] = true;
          var match = savedReportsCache.find(function (rep) {
            return String(rep.symbol || "").toUpperCase() === symUp;
          });
          if (match && match.id) matchedReportIds.push(match.id);
        });

        if (matchedReportIds.length > 0) {
          var alertsNextPanel = el("div", "panel no-print");
          var alertsHead = el("div", "settings-panel-head");
          var alertsCopy = el("div");
          alertsCopy.appendChild(el("h3", "help-section-title", "Next step · Track buy prices"));
          alertsCopy.appendChild(
            el(
              "span",
              "setting-hint",
              "Ready to monitor these " + matchedReportIds.length + " finalists? Copy an AI prompt to build an importable Stonks price-alerts JSON file."
            )
          );
          var alertsActs = el("div", "prog-actions");
          var alertsPromptBtn = el("button", "btn btn-gold btn-sm", "Copy alerts file prompt");
          alertsPromptBtn.type = "button";
          var openImportBtn = el("button", "btn btn-primary btn-sm", "Open Watchlist Import →");
          openImportBtn.type = "button";
          openImportBtn.style.display = "none";
          openImportBtn.addEventListener("click", function () {
            navigate("watchlist");
            setShareDrawer(true);
          });
          alertsPromptBtn.addEventListener("click", async function () {
            alertsPromptBtn.disabled = true;
            try {
              var res = await apiJson("/api/compare/alerts-prompt", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reportIds: matchedReportIds })
              });
              if (res.prompt && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(res.prompt).catch(function () {});
              }
              openImportBtn.style.display = "inline-flex";
              alertsPromptBtn.textContent = "Copy alerts file prompt again";
              showToast("Alerts file prompt copied — paste into Gemini, then import in Price watchlist!");
            } catch (err) {
              showToast(err.message, "error");
            } finally {
              alertsPromptBtn.disabled = false;
            }
          });
          alertsActs.appendChild(alertsPromptBtn);
          alertsActs.appendChild(openImportBtn);
          alertsHead.appendChild(alertsCopy);
          alertsHead.appendChild(alertsActs);
          alertsNextPanel.appendChild(alertsHead);
          compareResultHost.appendChild(alertsNextPanel);
        }
      }

      var savedComparisonsCache = [];

      function renderSavedComparisonsList(list) {
        savedComparisonsCache = Array.isArray(list) ? list : [];
        if (savedComparisonsCountPill) {
          savedComparisonsCountPill.textContent =
            savedComparisonsCache.length + (savedComparisonsCache.length === 1 ? " verdict" : " verdicts");
        }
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
                setCollapsibleOpen(cmpStep1Panel, false);
                setCollapsibleOpen(cmpPastePanel, false);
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
          setCollapsibleOpen(cmpStep1Panel, false);
          setCollapsibleOpen(cmpPastePanel, false);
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

        if (updateSummaryBadge) {
          if (info.updateAvailable) {
            updateSummaryBadge.className = "scan-age-badge stale";
            updateSummaryBadge.textContent = "Update available (" + info.latestShortSha + ")";
          } else {
            updateSummaryBadge.className = "scan-age-badge fresh";
            updateSummaryBadge.textContent =
              "Up to date (v" + (info.currentVersion || "1.0.0") + ")";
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
            if (updateSummaryBadge) {
              updateSummaryBadge.className = "setting-hint";
              updateSummaryBadge.textContent = "Offline";
            }
          } else {
            if (updateStatusText) {
              updateStatusText.textContent = "Could not check for updates: " + err.message;
              updateStatusText.style.color = "var(--danger)";
            }
            if (updateSummaryBadge) {
              updateSummaryBadge.className = "setting-hint";
              updateSummaryBadge.textContent = "Check failed";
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
            setCollapsibleOpen(updatesPanel, true);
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
      loadLastScanResults();
      loadLastScanSkipped();
      loadStage2();
      loadSavedReports();
      loadComparisons();
      loadAlerts();
      restoreDdQueueState();
      connectSSE();
      checkForUpdates(false, true);

      // Keep saved scan / Stage 2 relative age labels fresh while app stays open
      setInterval(function () {
        if (state.view === "scan") {
          if (lastScanResultsData) {
            renderSavedScanResults(lastScanResultsData);
          }
          if (lastScanSkippedData) {
            renderLastScanSkipped(lastScanSkippedData);
          }
          if (lastStage2ReportCache) {
            renderStage2Report(lastStage2ReportCache);
          }
        }
      }, 60000);
    })();
