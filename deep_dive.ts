import { LATEST_DEEP_DIVE_PROMPT_FILE } from "./src/config.ts";
import {
  fetchDeepDiveMarketPack,
  formatLocalMarketDataPack,
} from "./src/market_data.ts";
import { writeClipboardUtf8, writeFileAtomic } from "./src/platform.ts";
import {
  buildDeepDivePrompt,
  loadStage1AndStage2Context,
} from "./src/reports.ts";

const saveFile = process.argv.includes("--file");
const fromStage2 = process.argv.includes("--from-stage2");
const rawArgs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const tickers = [
  ...new Set(
    rawArgs
      .flatMap((arg) => arg.split(/[,\s;]+/))
      .map((t) => t.trim().toUpperCase())
      .filter((t) => /^[A-Z0-9.=^/-]{1,20}$/.test(t))
  ),
];

if (tickers.length === 0) {
  console.error("Usage: node deep_dive.ts <TICKER> [TICKER2 ...] [--file]");
  process.exit(1);
}

const isBatch = tickers.length > 1;
const primaryTicker = tickers[0];
const today = new Date().toISOString().slice(0, 10);
const localPack = await fetchDeepDiveMarketPack(tickers);
const localDataPackText = formatLocalMarketDataPack(localPack);
const stage12ContextText = fromStage2
  ? loadStage1AndStage2Context(tickers)
  : undefined;
const prompt = buildDeepDivePrompt(tickers, today, {
  fromStage2,
  localDataPackText,
  stage12ContextText,
});

// Always persist latest prompt so the GUI never races the OS clipboard
writeFileAtomic(LATEST_DEEP_DIVE_PROMPT_FILE, prompt);
writeClipboardUtf8(prompt);

const label = isBatch ? `${tickers.length} stocks (${tickers.join(", ")})` : primaryTicker;
if (saveFile) {
  const outFile = isBatch
    ? `deep_dive_batch_${tickers.slice(0, 4).join("_")}_${today}.md`
    : `deep_dive_${primaryTicker}.md`;
  writeFileAtomic(outFile, prompt);
  console.log(`Done! Saved ${outFile} AND copied to your clipboard.`);
} else {
  console.log(`Done! Deep-dive research prompt for ${label} copied to your clipboard.`);
}
console.log("Paste into Gemini, then paste Gemini's JSON response back into Stonks.");
