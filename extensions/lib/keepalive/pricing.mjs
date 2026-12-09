// Pure Copilot CLI pricing-API parsing and token-cost / savings calculations.
// Reads live per-call rates from `copilotUsage.tokenDetails` and billed totals
// from `copilotUsage.totalNanoAiu` (zero hardcoded model price tables).
import { NANO_AIU_PER_USD } from "./constants.mjs";

const PRICE_KEYS = Object.freeze({ cache_read: "read", cache_write: "write", input: "input", output: "output" });
const EMPTY_PRICES = Object.freeze({ read: null, write: null, input: null, output: null });

export const emptyPrices = () => ({ ...EMPTY_PRICES });

export function hasKnownPrices(prices) {
  return Boolean(prices && (prices.read != null || prices.write != null || prices.input != null || prices.output != null));
}

// USD per token for each billing category Copilot reports; null when absent.
// On 1-hour caches (e.g. Claude `cache_write_1h`), the active 1h write tier
// supersedes the 5-minute `cache_write` entry.
export function tokenPrices(copilotUsage) {
  const prices = emptyPrices();
  let write5m = null;
  let write5mTokens = 0;
  let write1h = null;
  let write1hTokens = 0;
  for (const d of copilotUsage?.tokenDetails ?? []) {
    if (!(d?.batchSize > 0) || typeof d.costPerBatch !== "number") continue;
    const rate = d.costPerBatch / d.batchSize / NANO_AIU_PER_USD;
    if (d.tokenType === "cache_write") {
      write5m = rate;
      write5mTokens = d.tokenCount ?? 0;
    } else if (d.tokenType === "cache_write_1h") {
      write1h = rate;
      write1hTokens = d.tokenCount ?? 0;
    } else {
      const key = PRICE_KEYS[d.tokenType];
      if (key) prices[key] = rate;
    }
  }
  if (write1h != null && (write1hTokens > 0 || (write5mTokens === 0 && write1h > 0))) prices.write = write1h;
  else if (write5m != null) prices.write = write5m;
  return prices;
}

export function callCostUsd(copilotUsage) {
  if (typeof copilotUsage?.totalNanoAiu === "number") return copilotUsage.totalNanoAiu / NANO_AIU_PER_USD;
  const details = copilotUsage?.tokenDetails;
  if (!Array.isArray(details) || !details.length) return null;
  const nano = details.reduce((sum, d) => sum + (d.batchSize > 0 ? d.tokenCount * d.costPerBatch / d.batchSize : 0), 0);
  return nano / NANO_AIU_PER_USD;
}

// Price per token to rebuild a cold prompt: cache_write when the model bills
// cache writes (Anthropic, OpenAI), else standard input (implicit caches like
// Gemini/MAI with cache_write = 0 or Grok where cache_write is omitted).
export function rebuildPrice(prices) {
  if (prices?.write > 0) return prices.write;
  if ((prices?.write === 0 || prices?.write == null) && prices?.input > 0) return prices.input;
  return null;
}

export function priceSpread(prices) {
  const write = rebuildPrice(prices);
  return prices?.read != null && write != null ? Math.max(0, write - prices.read) : null;
}

export function hasCacheSavings(prices) {
  const write = rebuildPrice(prices);
  return prices?.read != null && write != null && write > prices.read;
}

// Tokens that paid the rebuild price on a call: cacheWriteTokens for explicit
// caches, or uncached input tokens (inputTokens − cacheReadTokens) for implicit
// caches where cache_write is 0 or absent and misses appear in inputTokens.
export function rebuiltTokens(usage, prices) {
  const write = usage?.cacheWriteTokens ?? 0;
  if (!(prices?.write > 0) && write === 0) {
    return Math.max(0, (usage?.inputTokens ?? 0) - (usage?.cacheReadTokens ?? 0));
  }
  return write;
}

// Cold-rebuild cost skipped by a warm cache read (e.g. a kept-warm return or
// a manual /compact that read warm after keepalives).
export function warmReadSavedUsd({ cacheReadTokens, prices }) {
  const spread = priceSpread(prices);
  if (spread == null || !(cacheReadTokens > 0)) return spread == null ? null : 0;
  return cacheReadTokens * spread;
}

// Rebuild cost avoided when a break compaction shrinks context and the user
// actually returns (or resumes):
//   - cold return (or warm return past original expiry with keepalives > 0):
//     baseline would have rebuilt full pre-compact context cold -> tokensRemoved * write.
//   - warm return before expiry (keepalives === 0):
//     baseline would have read full pre-compact context warm -> tokensRemoved * read.
export function compactionShrinkSavedUsd({ tokensRemoved, prices, warm = false, keepalives = 0 }) {
  if (!(tokensRemoved > 0)) return 0;
  if (!warm || keepalives > 0) {
    const write = rebuildPrice(prices);
    return write == null ? null : tokensRemoved * write;
  }
  return prices?.read == null ? null : tokensRemoved * prices.read;
}
