# Stonks

A local-first desktop app for finding quality stocks, running AI-assisted deep dives, comparing finalists, and tracking buy targets. Everything runs locally on your PC using Node.js with a single npm dependency (`yahoo-finance2`) and no cloud accounts or paid APIs.

## What it does

- **Scan the market** — Filters global stocks (World ETF, US, EU, Asia, South America) locally on ROIC, owner earnings yield, net debt, revenue growth, share dilution, and stock-based comp. Builds a Stage 2 prompt for Gemini (or any AI) to cut value traps, and displays the returned shortlist in-app.
- **Deep-dive a stock** — Builds a compact research prompt for any ticker and renders the AI's JSON response into a printable 4-page worksheet inside a PDF-style viewer (with independent zoom and full-screen focus mode).
- **Compare stocks** — Bundles 2+ of your saved deep-dive reports into a head-to-head comparison prompt focused on 5-year upside, downside risk, and tradeoffs, then displays the ranked verdict.
- **Check market & alerts** — Monitors S&P 500 pullbacks, CNN Fear & Greed sentiment, and your price targets on demand or automatically in the background (Mon–Fri via Windows Task Scheduler), with optional Discord notifications and scheduled background market scans.
- **Price watchlist** — Tracks your buy/sell target prices in each stock's native currency.

## Install (Windows 10 / 11)

1. Click **Code → Download ZIP** on GitHub and extract the folder (or run `git clone <repo-url>`).
2. Double-click **`Install.bat`**.
   - Checks for Node.js v22+ and installs Node.js LTS automatically via `winget` if missing.
   - Installs npm packages (`yahoo-finance2`).
   - Creates a **Stonks** shortcut on your Desktop.
   - Optionally asks for a Discord webhook URL and sets up the daily background alert check in Windows Task Scheduler.
3. Launch anytime from the Desktop shortcut or **`Stonks.bat`**.

## Notes

- **Customize everything in Settings:** Scanner cutoffs (including Financial Services & REIT exclusion and fundamentals cache TTL), S&P 500 alert thresholds, cooldowns, automatic scan interval, notification sounds, and Discord webhook can all be managed in **Settings**, plus full JSON **Backup & Restore**.
- **Watchlist live tracking:** Click **`↻ Live prices`** on the Price Watchlist to pull current quotes and inline 3-month sparklines without triggering Discord alerts, and sort by **Closest to target** to spot actionable buys first.
- **1-click updates (keeps your data):** Stonks automatically checks GitHub for new updates on `main` and shows an **`↑ Update available`** button when a newer version is ready (or click **Settings → App updates → Update & restart**). You can also run **`Update.bat`** anytime. Your watchlist, settings, and reports are always preserved (Git dev folders use `git pull` instead so local commits aren't overwritten).
- **Local data stays local:** Your watchlist (`alerts.json`), settings & Discord webhook (`settings.json`), fundamentals cache (`reports/fundamentals_cache.json`), and saved reports (`reports/`) are gitignored and never leave your machine.
- **CLI / Task Scheduler / macOS & Linux:** Running `Stonks.bat --auto` (Windows) or `./stonks.sh --auto` (macOS/Linux) runs the alert check headlessly without opening a browser window. Startup errors from the launcher are logged to `stonks.log`.
- **Tests:** Run `node --test test/*.test.ts` (or `npm test`) to execute the zero-dependency unit and integration test suite.
