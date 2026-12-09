// Pure keepalive decision, pricing, cache-state, wait-capping, and config logic.
// Zero I/O — every function here is deterministic and covered by selftest.mjs.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import {
  ARM_CHOICES,
  COMPACT_INSTRUCTIONS,
  DEFAULTS,
  EST_COMPACT_OUTPUT_TOKENS,
  MIN_QUIET_MS,
  NANO_AIU_PER_USD,
  TAG,
  TASK_BACKGROUND_BELOW_MS,
  WAIT_ARGS,
} from "./constants.mjs";

const PRICE_KEYS = Object.freeze({ cache_read: "read", cache_write: "write", input: "input", output: "output" });
const EMPTY_PRICES = Object.freeze({ read: null, write: null, input: null, output: null });
export const emptyPrices = () => ({ ...EMPTY_PRICES });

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

export function stopLimitUsd({ context, prices, capUsd }) {
  const write = rebuildPrice(prices);
  if (!(context > 0) || prices?.read == null || write == null) return null;
  return Math.min(capUsd, Math.max(0, context * (write - prices.read)));
}

// Auto-compacting at the stop rule only makes sense when a cold rebuild would
// cost more than the compaction call itself (warm cache read + summary output).
export function worthAutoCompacting({ context, prices }) {
  const write = rebuildPrice(prices);
  if (!(context > 0) || prices?.read == null || write == null || write <= prices.read) return false;
  const rebuildSaved = context * (write - prices.read);
  const estCompactCost = context * prices.read + EST_COMPACT_OUTPUT_TOKENS * (prices.output ?? 0);
  return rebuildSaved > estCompactCost;
}

export function nextCostUsd({ context, prices, lastKeepaliveUsd }) {
  if (lastKeepaliveUsd > 0) return lastKeepaliveUsd;
  if (!(context > 0) || prices.read == null) return null;
  return context * prices.read;
}

// A keepalive that wrote more cache than it read found the prompt prefix changed
// (a new canvas, tool or instruction), so it paid the rebuild your return would
// have paid anyway. On an explicit server expiry, leave that rebuild out of the
// stop-rule spend once per away period and estimate the next keepalive as a warm
// read; a second cold keepalive counts in full. On an estimated implicit TTL
// (no server cacheExpiresAt), a cold keepalive means the cache is not holding
// for that TTL, so count it immediately and let the stop rule trip.
export function settleKeepaliveTurn({ turnUsd, readTokens, writeTokens, forgivenUsd, explicitExpiry = true }) {
  if (explicitExpiry && writeTokens > readTokens && !(forgivenUsd > 0)) return { forgivenUsd: turnUsd, lastKeepaliveUsd: null };
  return { forgivenUsd, lastKeepaliveUsd: turnUsd };
}

// Returns "wait" | "lapsed" | "missed" | "no-price" | "stop" | "send".
// "lapsed": the cache expired between turns while paused or off, so nothing was sent.
export function decide(s) {
  if (s.sending) return "wait";
  if (!s.expiresAtMs || s.expiresAtMs === s.handledExpiryMs) return "wait";
  if (s.off || s.paused) return s.betweenTurns && s.now >= s.expiresAtMs ? "lapsed" : "wait";
  if (!s.betweenTurns) return "wait";
  if (s.now >= s.expiresAtMs) return "missed";
  if (s.now < s.expiresAtMs - s.leadMs || s.now - s.lastTurnEnd < MIN_QUIET_MS) return "wait";
  if (s.limit == null || s.next == null) return "no-price";
  return s.spent + s.next > s.limit ? "stop" : "send";
}

export function effectiveExpiryMs(expiresAtMs, nowMs, ttlSeconds) {
  return ttlSeconds > 0 ? Math.min(expiresAtMs, nowMs + ttlSeconds * 1000) : expiresAtMs;
}

// Control arm: account for the keepalive that wasn't sent (its estimated cost and
// the cache life it would have bought) so the shadow run keeps deciding.
export function shadowKeepalive({ spent, next, now, ttlMs }) {
  return { spent: spent + next, keepaliveTurnUsd: next, lastKeepaliveUsd: next, expiresAtMs: now + ttlMs };
}

// Returns { kind, args } when a main-agent tool call would block past the cache
// expiry, else null. No note goes with it: hook additionalContext arrives as a
// steering message, which interrupts read_bash at once and looks like human input.
// The tools' own results already say "still running" or "started in background".
export function shortenBlockingWait({ toolName, toolArgs, remainingMs, leadMs, implicitExpiry = false }) {
  if (!(remainingMs > 0) || !toolArgs || typeof toolArgs !== "object") return null;
  if (toolName === "task") {
    if (implicitExpiry || (toolArgs.mode ?? "sync") !== "sync" || remainingMs >= TASK_BACKGROUND_BELOW_MS) return null;
    return { kind: "to-background", args: { ...toolArgs, mode: "background" } };
  }
  const spec = WAIT_ARGS[toolName];
  if (!spec) return null;
  if (toolName === "bash" && (toolArgs.mode ?? "sync") !== "sync") return null;
  if (toolName === "read_agent" && toolArgs.wait !== true) return null;
  const limit = Math.floor((remainingMs - leadMs) / 1000);
  const requested = Number(toolArgs[spec.key] ?? spec.fallback);
  if (limit < spec.min || !(requested > limit)) return null;
  return { kind: "clamp", args: { ...toolArgs, [spec.key]: limit } };
}

export function isHumanMessage(data) {
  const source = data?.source;
  if (source && source !== "user") return false;
  if (data?.isAutopilotContinuation) return false;
  return !String(data?.content ?? "").startsWith(TAG);
}

// Copilot emits memory-context injections (`source: "memory"`) 1ms before human
// prompts, and steering system notices mid-turn. Neither is a turn boundary.
export function isPassiveUserMessage(data) {
  if (data?.source === "memory") return true;
  if (data?.source === "system" && data?.delivery === "steering") return true;
  return false;
}

// Events that prove real work took over during a keepalive turn: a background
// shell/subagent notification or any tool call other than task_complete.
export function exitsKeepalive(event) {
  if (event?.type === "system.notification") return event.data?.kind?.type !== "instruction_discovered";
  if (event?.type === "tool.execution_start") return Boolean(event.data?.toolName && event.data.toolName !== "task_complete");
  return false;
}

export function modelChanged(prevModel, nextModel) {
  return Boolean(prevModel && nextModel && prevModel !== nextModel);
}

export function isSyntheticModel(model) {
  return Boolean(model && /^(auto|hydrafusion(-max)?)$/i.test(model));
}

// Non-root usage events (compaction, subagent, auxiliary calls, or HydraFusion's
// isolated read-only review phases) never own the root conversation's cache.
export function isNonRootUsage(data) {
  if (data?.interactionType && data.interactionType !== "conversation-agent") return true;
  const fusion = data?.fusion;
  if (fusion?.conversationScope === "review") return true;
  if (fusion?.phaseKind === "critic" || fusion?.phaseKind === "judge") return true;
  return false;
}

function saveModelSlot(st) {
  if (!st.modelCache || !st.model) return;
  st.modelCache[st.model] = {
    expiresAtMs: st.expiresAtMs, realExpiresAtMs: st.realExpiresAtMs, ttlMs: st.ttlMs,
    implicitExpiry: Boolean(st.implicitExpiry), handledExpiryMs: st.handledExpiryMs,
    context: st.context, lastKeepaliveUsd: st.lastKeepaliveUsd, prices: { ...st.prices },
  };
}

export function activateModel(st, nextModel) {
  if (!nextModel || !modelChanged(st.model, nextModel)) {
    if (!st.model && nextModel) st.model = nextModel;
    return false;
  }
  saveModelSlot(st);
  const cached = st.modelCache?.[nextModel];
  st.model = nextModel;
  if (cached) {
    Object.assign(st, {
      expiresAtMs: cached.expiresAtMs ?? null,
      realExpiresAtMs: cached.realExpiresAtMs ?? null,
      ttlMs: cached.ttlMs ?? null,
      implicitExpiry: Boolean(cached.implicitExpiry),
      handledExpiryMs: cached.handledExpiryMs ?? null,
      context: cached.context > 0 ? cached.context : st.context,
      lastKeepaliveUsd: cached.lastKeepaliveUsd ?? null,
      prices: cached.prices ? { ...emptyPrices(), ...cached.prices } : emptyPrices(),
    });
  } else {
    Object.assign(st, {
      expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, implicitExpiry: false,
      handledExpiryMs: null, lastKeepaliveUsd: null, prices: emptyPrices(),
    });
  }
  return true;
}

// Updates cached model, expiry, context and prices from a main-agent
// assistant.usage (or replayed session.usage_record) event. Returns false for
// compaction, subagent, or HydraFusion review-phase usage.
export function applyUsage(st, data, { now, ttlSeconds, implicitTtlSeconds = 0 }) {
  if (isNonRootUsage(data)) return false;
  if (data?.model && modelChanged(st.model, data.model)) activateModel(st, data.model);
  else if (data?.model && !st.model) st.model = data.model;
  if (data?.inputTokens > 0) st.context = data.inputTokens;
  const p = tokenPrices(data?.copilotUsage);
  for (const [k, v] of Object.entries(p)) if (v != null) st.prices[k] = v;
  const expires = Date.parse(data?.cacheExpiresAt ?? "");
  if (Number.isFinite(expires)) {
    st.realExpiresAtMs = expires;
    st.expiresAtMs = effectiveExpiryMs(expires, now, ttlSeconds);
    st.ttlMs = st.expiresAtMs - now;
    st.implicitExpiry = false;
  } else if (data && ("cacheExpiresAt" in data ? data.cacheExpiresAt == null : !st.realExpiresAtMs)) {
    st.realExpiresAtMs = null;
    if (implicitTtlSeconds > 0 && hasCacheSavings(st.prices)) {
      const estimated = now + implicitTtlSeconds * 1000;
      st.expiresAtMs = effectiveExpiryMs(estimated, now, ttlSeconds);
      st.ttlMs = st.expiresAtMs - now;
      st.implicitExpiry = true;
    } else {
      st.expiresAtMs = null;
      st.ttlMs = null;
      st.implicitExpiry = false;
    }
  }
  saveModelSlot(st);
  return true;
}

// Applies Copilot's authoritative per-model cache state from session.usage_checkpoint.
export function applyUsageCheckpoint(st, data, { now, ttlSeconds }) {
  const entries = data?.modelCacheState;
  if (!Array.isArray(entries) || !entries.length) return false;
  let updated = false;
  for (const entry of entries) {
    const id = entry?.modelId;
    const expires = Date.parse(entry?.cacheExpiresAt ?? "");
    if (!id || !Number.isFinite(expires)) continue;
    const eff = effectiveExpiryMs(expires, now, ttlSeconds);
    if (st.modelCache) {
      const prev = st.modelCache[id] ?? { context: 0, prices: emptyPrices(), lastKeepaliveUsd: null, handledExpiryMs: null };
      if (!prev.realExpiresAtMs || expires >= prev.realExpiresAtMs) {
        st.modelCache[id] = { ...prev, realExpiresAtMs: expires, expiresAtMs: eff, ttlMs: eff - now, implicitExpiry: false };
      }
    }
    if (id === st.model && (!st.realExpiresAtMs || expires >= st.realExpiresAtMs)) {
      st.realExpiresAtMs = expires;
      st.expiresAtMs = eff;
      st.ttlMs = eff - now;
      st.implicitExpiry = false;
      updated = true;
    }
  }
  return updated;
}

// Returns "compacted" | "nothing" | "failed".
export function compactOutcome(result) {
  if (result?.success !== true || result.aborted || result.cancelled) return "failed";
  return result.tokensRemoved > 0 ? "compacted" : "nothing";
}

// Whether a compaction now would fold away real work. Keepalive turns don't
// count; any completed compaction, including a manual /compact, clears it.
export function changedSinceCompaction(changed, { type, data, inKeepalive }) {
  if (type === "session.compaction_complete") return data?.success === true ? false : changed;
  if (type === "assistant.turn_start") return changed || !inKeepalive;
  return changed;
}

// True when a compaction completion belongs to keepalive itself rather than a
// user-invoked /compact (survives reloads via customInstructions and persisted
// activeCompaction).
export function isOwnCompaction(data, st) {
  return Boolean(st?.ownCompacting || st?.activeCompaction || data?.customInstructions === COMPACT_INSTRUCTIONS);
}

// A finished user /compact means the user is stepping away; the summary turn
// would otherwise re-arm keepalives on a fresh cache. Automatic compactions
// and our own compactions never trigger this pause.
export function pausesAfterCompaction({ type, data, own = false }) {
  return type === "session.compaction_complete" && data?.success === true && data?.trigger === "manual" && !own;
}

export function loadConfig(env = {}, fileText = null) {
  let file = {};
  try { file = fileText ? JSON.parse(fileText) ?? {} : {}; } catch { file = {}; }
  const pick = (envKey, fileKey, fallback, min, max) => {
    const raw = env[envKey] ?? file[fileKey];
    const n = Number(raw);
    return raw != null && raw !== "" && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  const rawArm = env.PRIVATE_AI_HARNESS_KEEPALIVE_ARM ?? file.arm;
  const arm = ARM_CHOICES.find((a) => a === String(rawArm ?? "").toLowerCase());
  return {
    enabled: String(env.PRIVATE_AI_HARNESS_KEEPALIVE ?? "").toLowerCase() !== "off",
    capUsd: pick("PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD", "capUsd", DEFAULTS.capUsd, 0, 1000),
    leadSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS", "leadSeconds", DEFAULTS.leadSeconds, 1, 3600),
    ttlSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS", "ttlSeconds", DEFAULTS.ttlSeconds, 1, 86_400),
    implicitTtlSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_IMPLICIT_TTL_SECONDS", "implicitTtlSeconds", DEFAULTS.implicitTtlSeconds, 0, 86_400),
    arm: arm ?? DEFAULTS.arm,
    armSource: !arm ? "default" : env.PRIVATE_AI_HARNESS_KEEPALIVE_ARM != null ? "env" : "file",
  };
}

// Short stable id of the settings that shape decisions, so a log line can be tied
// to the config in force when it was written (the file is re-read every 15s).
export function configVersion({ capUsd, leadSeconds, ttlSeconds, implicitTtlSeconds = DEFAULTS.implicitTtlSeconds, arm }) {
  return createHash("sha256").update(JSON.stringify({ capUsd, leadSeconds, ttlSeconds, implicitTtlSeconds, arm })).digest("hex").slice(0, 12);
}

// The session's arm and why: requestedArm and armSource (env | file | default) from
// config, plus the coin in [0, 1) that picked the arm when "random" was requested.
export function assignArm({ arm, armSource }, coin) {
  if (arm !== "random") return { arm, requestedArm: arm, armSource, coin: null };
  return { arm: coin < 0.5 ? "challenger" : "control", requestedArm: arm, armSource, coin };
}

// What a finished compaction did and cost, from session.compaction_complete.
export function compactionRecord(data) {
  const used = data?.compactionTokensUsed;
  return {
    trigger: data?.trigger ?? null,
    success: data?.success === true,
    model: used?.model ?? data?.model ?? null,
    costUsd: callCostUsd(used?.copilotUsage),
    inputTokens: used?.inputTokens ?? null,
    outputTokens: used?.outputTokens ?? null,
    cacheReadTokens: used?.cacheReadTokens ?? null,
    cacheWriteTokens: used?.cacheWriteTokens ?? null,
    tokensRemoved: data?.tokensRemoved ?? null,
    preCompactionTokens: data?.preCompactionTokens ?? null,
    postCompactionTokens: data?.postCompactionTokens ?? null,
  };
}

// What the human's first reply after an away period actually cost. A warm cache
// mostly reads; a cold one rewrites the context. avoidedUsd is the rebuild a warm
// return skipped, rebuildUsd the rebuild a cold return paid, both at this call's
// write − read price spread.
export function returnRecord({ away, usage, prices }) {
  const read = usage?.cacheReadTokens ?? 0;
  const write = usage?.cacheWriteTokens ?? 0;
  const rebuilt = rebuiltTokens(usage, prices);
  const writePrice = rebuildPrice(prices);
  const spread = prices?.read != null && writePrice != null ? Math.max(0, writePrice - prices.read) : null;
  return {
    ...away,
    model: usage?.model ?? null,
    warm: read + rebuilt > 0 ? read >= rebuilt : null,
    cacheReadTokens: read,
    cacheWriteTokens: write,
    inputTokens: usage?.inputTokens ?? null,
    costUsd: callCostUsd(usage?.copilotUsage),
    avoidedUsd: spread == null ? null : read * spread,
    rebuildUsd: spread == null ? null : rebuilt * spread,
    ttftMs: usage?.timeToFirstTokenMs ?? null,
    prices: { read: prices?.read ?? null, write: prices?.write ?? null, input: prices?.input ?? null, output: prices?.output ?? null },
  };
}

// Whether a process command name (ps -o comm=) is Copilot CLI, so /break:exit
// never signals anything else.
export function isCopilotCommand(comm) {
  return /^copilot(\.exe)?$/i.test(basename(String(comm ?? "").trim()));
}
