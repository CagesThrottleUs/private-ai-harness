// Unit + end-to-end runtime selftest suite for the keepalive extension.
// Run via: node extensions/private-ai-harness-keepalive/extension.mjs --selftest
//      or: node extensions/lib/keepalive/selftest.mjs
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DAY_MS, createNsClock, eventNs, formatBytes, msToNs, nsToMs, openEventLog, parseEvents } from "../event-log.mjs";
import { summarize } from "./accounting.mjs";
import { COMPACT_INSTRUCTIONS, LIMIT_COMPACT_REASON, NANO_AIU_PER_USD, PROMPT, SOURCE } from "./constants.mjs";
import {
  applyUsage,
  applyUsageCheckpoint,
  assignArm,
  changedSinceCompaction,
  compactionRecord,
  compactOutcome,
  configVersion,
  decide,
  effectiveExpiryMs,
  emptyPrices,
  exitsKeepalive,
  isCopilotCommand,
  isHumanMessage,
  isNonRootUsage,
  isOwnCompaction,
  isPassiveUserMessage,
  loadConfig,
  nextCostUsd,
  pausesAfterCompaction,
  returnRecord,
  settleKeepaliveTurn,
  shadowKeepalive,
  shortenBlockingWait,
  stopLimitUsd,
  worthAutoCompacting,
} from "./policy.mjs";
import {
  callCostUsd,
  compactionShrinkSavedUsd,
  priceSpread,
  rebuildPrice,
  rebuiltTokens,
  tokenPrices,
  warmReadSavedUsd,
} from "./pricing.mjs";
import { cleanupMessage, formatSummary, parseFlags, savingsMessage } from "./report.mjs";
import { runKeepalive } from "./runtime.mjs";

export async function selftest() {
  const failures = [];
  let total = 0;
  const check = (name, cond) => { total += 1; if (!cond) failures.push(name); };
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // Opus 5.5 on Copilot, per token: cache read $0.20/M, cache write $5/M (measured 2026-10-30).
  const detail = (tokenType, tokenCount, usdPerMillion) =>
    ({ tokenType, tokenCount, batchSize: 1_000_000, costPerBatch: usdPerMillion * NANO_AIU_PER_USD });
  const usage = { totalNanoAiu: 4_198_960_000, tokenDetails: [detail("input", 4, 4), detail("cache_read", 193_218, 0.2), detail("cache_write", 166, 5), detail("output", 125, 20)] };
  const prices = tokenPrices(usage);

  // ── Policy & pricing unit tests ──────────────────────────────────────────────
  check("prices: cache read per token", near(prices.read, 0.2e-6));
  check("prices: cache write per token", near(prices.write, 5e-6));
  check("prices: input and output per token", near(prices.input, 4e-6) && near(prices.output, 20e-6));
  check("prices: missing details give nulls", tokenPrices(undefined).read === null && tokenPrices({}).write === null && tokenPrices({}).output === null);
  check("cost: totalNanoAiu converts to USD", near(callCostUsd(usage), 0.0419896));
  check("cost: falls back to token details", Math.abs(callCostUsd({ tokenDetails: usage.tokenDetails }) - 0.0419896) < 1e-5);
  check("cost: no usage or empty tokenDetails gives null", callCostUsd(undefined) === null && callCostUsd({ tokenDetails: [] }) === null);

  check("limit: rebuild saved below cap", Math.abs(stopLimitUsd({ context: 193_218, prices, capUsd: 1 }) - 0.92745) < 1e-4);
  check("limit: cap binds for large context", stopLimitUsd({ context: 400_000, prices, capUsd: 1 }) === 1);
  check("limit: unknown write price gives null", stopLimitUsd({ context: 1000, prices: { read: 1e-7, write: null }, capUsd: 1 }) === null);
  // Gemini 4 Neon on Copilot: implicit cache reports cache_write = $0, misses billed at input $3/M, read $0.15/M.
  const implicitPrices = { read: 1.5e-7, write: 0, input: 3e-6, output: 15e-6 };
  check("limit: implicit cache (write = 0) falls back to input price",
    near(stopLimitUsd({ context: 200_000, prices: implicitPrices, capUsd: 1 }), 200_000 * 2.85e-6) &&
    stopLimitUsd({ context: 365_392, prices: implicitPrices, capUsd: 1 }) === 1 &&
    stopLimitUsd({ context: 1000, prices: { read: 1.5e-7, write: 0, input: null }, capUsd: 1 }) === null &&
    stopLimitUsd({ context: 1000, prices: { read: 3e-6, write: 0, input: 3e-6 }, capUsd: 1 }) === 0);
  check("next: uses last keepalive cost", nextCostUsd({ context: 1, prices, lastKeepaliveUsd: 0.05 }) === 0.05);
  check("next: estimates from context first", near(nextCostUsd({ context: 100_000, prices, lastKeepaliveUsd: null }), 0.02));

  const usage1h = {
    tokenDetails: [detail("input", 4, 4), detail("cache_read", 0, 0.2), detail("cache_write", 0, 5), detail("cache_write_1h", 137_845, 8), detail("output", 3_026, 20)],
  };
  check("prices: Claude 1h cache_write_1h supersedes 5m cache_write", near(tokenPrices(usage1h).write, 8e-6));
  const grokPrices = tokenPrices({ tokenDetails: [detail("input", 901, 2), detail("cache_read", 2_432, 0.5), detail("output", 30, 6)] });
  check("prices: Grok omits cache_write, rebuildPrice falls back to input",
    grokPrices.write === null && near(rebuildPrice(grokPrices), 2e-6) &&
    near(stopLimitUsd({ context: 200_000, prices: grokPrices, capUsd: 1 }), 0.3) &&
    rebuiltTokens({ inputTokens: 3_333, cacheReadTokens: 2_432, cacheWriteTokens: 0 }, grokPrices) === 901);
  check("worthAutoCompacting: skips tiny chats where summary costs more than rebuild, allows substantial contexts",
    !worthAutoCompacting({ context: 5_000, prices }) && worthAutoCompacting({ context: 100_000, prices }));

  const base = { now: 1_000_000, expiresAtMs: 1_020_000, handledExpiryMs: null, betweenTurns: true, lastTurnEnd: 700_000,
    leadMs: 30_000, spent: 0, next: 0.04, limit: 0.93, paused: false, off: false, sending: false };
  check("decide: send inside the lead window", decide(base) === "send");
  check("decide: wait before the lead window", decide({ ...base, expiresAtMs: 1_100_000 }) === "wait");
  check("decide: wait mid-turn", decide({ ...base, betweenTurns: false }) === "wait");
  check("decide: wait right after a turn ends", decide({ ...base, lastTurnEnd: 995_000 }) === "wait");
  check("decide: stop when the next keepalive passes the limit", decide({ ...base, spent: 0.9 }) === "stop");
  check("decide: missed after expiry", decide({ ...base, now: 1_020_000 }) === "missed");
  check("decide: no-price without a limit", decide({ ...base, limit: null }) === "no-price");
  check("decide: each expiry handled once", decide({ ...base, handledExpiryMs: 1_020_000 }) === "wait");
  check("decide: paused, off and sending wait",
    ["paused", "off", "sending"].every((k) => decide({ ...base, [k]: true }) === "wait"));
  check("decide: expiry passing while paused or off is logged as lapsed",
    ["paused", "off"].every((k) => decide({ ...base, now: 1_020_000, [k]: true }) === "lapsed"));
  check("decide: lapsed waits for the turn to end and fires once per expiry",
    decide({ ...base, now: 1_020_000, paused: true, betweenTurns: false }) === "wait" &&
    decide({ ...base, now: 1_020_000, paused: true, handledExpiryMs: 1_020_000 }) === "wait" &&
    decide({ ...base, now: 1_020_000, sending: true }) === "wait");

  let spent = 0;
  let sends = 0;
  while (decide({ ...base, spent, next: 0.042, limit: 0.92745 }) === "send") { spent += 0.042; sends += 1; }
  check("ski rental: 22 keepalives at 193k context, then stop", sends === 22);

  // Real sequence (2026-12-08): a canvas extension changed the system prompt, so the
  // first keepalive at 250k context read 52,738 and wrote 197,143 tokens ($0.997).
  const coldTurn = { turnUsd: 0.9974586, readTokens: 52_738, writeTokens: 197_143 };
  const forgiven = settleKeepaliveTurn({ ...coldTurn, forgivenUsd: 0 });
  const warmNext = nextCostUsd({ context: 249_885, prices, lastKeepaliveUsd: forgiven.lastKeepaliveUsd });
  check("rebuild: a cold keepalive is forgiven and the next is estimated as a warm read",
    forgiven.forgivenUsd === coldTurn.turnUsd && near(warmNext, 249_885 * 0.2e-6) &&
    decide({ ...base, spent: coldTurn.turnUsd - forgiven.forgivenUsd, next: warmNext, limit: 1 }) === "send");
  const again = settleKeepaliveTurn({ ...coldTurn, forgivenUsd: forgiven.forgivenUsd });
  check("rebuild: a second cold keepalive counts in full and stops",
    again.forgivenUsd === coldTurn.turnUsd && again.lastKeepaliveUsd === coldTurn.turnUsd &&
    decide({ ...base, spent: 2 * coldTurn.turnUsd - again.forgivenUsd, next: again.lastKeepaliveUsd, limit: 1 }) === "stop");
  check("rebuild: a warm keepalive's cost is the next estimate",
    settleKeepaliveTurn({ turnUsd: 0.05, readTokens: 249_000, writeTokens: 400, forgivenUsd: 0 }).lastKeepaliveUsd === 0.05);
  check("implicit rebuild: cold keepalive on implicit TTL flags implicitMiss to stop immediately",
    (() => {
      const s = settleKeepaliveTurn({ turnUsd: 1.1, readTokens: 0, writeTokens: 350_000, forgivenUsd: 0, explicitExpiry: false });
      const w = settleKeepaliveTurn({ turnUsd: 0.05, readTokens: 349_000, writeTokens: 1_000, forgivenUsd: 0, explicitExpiry: false });
      return s.forgivenUsd === 0 && s.lastKeepaliveUsd === 1.1 && s.implicitMiss === true && w.implicitMiss === false;
    })());

  // Control arm over time.
  let sim = { ...base, expiresAtMs: 1_300_000, spent: 0, count: 0, keepaliveTurnUsd: 0, lastKeepaliveUsd: null };
  let shadowSends = 0;
  let outcome = "wait";
  for (let now = base.now; now < base.now + 6 * 3600_000 && outcome !== "stop"; now += 1000) {
    const next = nextCostUsd({ context: 193_218, prices, lastKeepaliveUsd: sim.lastKeepaliveUsd });
    outcome = decide({ ...sim, now, next, limit: 0.92745 });
    if (outcome === "wait") continue;
    sim.handledExpiryMs = sim.expiresAtMs;
    if (outcome !== "send") continue;
    sim = { ...sim, count: sim.count + 1, ...shadowKeepalive({ spent: sim.spent, next, now, ttlMs: 300_000 }) };
    shadowSends += 1;
  }
  check("shadow: re-arms on its own simulated expiry and stops where the real run would",
    outcome === "stop" && shadowSends === Math.floor(0.92745 / (193_218 * 0.2e-6)));

  check("human: typed message", isHumanMessage({ content: "hi" }) && isHumanMessage({ source: "user", content: "hi" }));
  check("human: keepalive is not human", !isHumanMessage({ source: SOURCE, content: PROMPT }));
  check("human: autopilot continuation is not human", !isHumanMessage({ isAutopilotContinuation: true, content: "x" }));
  check("human: system source is not human", !isHumanMessage({ source: "system", content: "x" }));
  check("passive user messages: memory injection and steering system notices ignored",
    isPassiveUserMessage({ source: "memory", content: "" }) &&
    isPassiveUserMessage({ source: "system", delivery: "steering", content: "x" }) &&
    !isPassiveUserMessage({ source: "user", content: "hi" }) &&
    !isPassiveUserMessage({ source: "autopilot", isAutopilotContinuation: true }));

  check("keepalive exit: background notifications and non-task_complete tools interrupt keepalive",
    exitsKeepalive({ type: "system.notification", data: { kind: { type: "shell_completed" } } }) &&
    exitsKeepalive({ type: "system.notification", data: { kind: { type: "agent_idle" } } }) &&
    exitsKeepalive({ type: "tool.execution_start", data: { toolName: "read_bash" } }) &&
    !exitsKeepalive({ type: "system.notification", data: { kind: { type: "instruction_discovered" } } }) &&
    !exitsKeepalive({ type: "tool.execution_start", data: { toolName: "task_complete" } }) &&
    !exitsKeepalive({ type: "assistant.message", data: {} }));

  const uState = {
    model: "claude-opus-5.5", context: 200_000, expiresAtMs: 500_000, realExpiresAtMs: 500_000,
    ttlMs: 300_000, handledExpiryMs: 500_000, lastKeepaliveUsd: 0.05, prices: { ...prices }, modelCache: {},
  };
  check("usage: compaction usage does not overwrite context or expiry",
    !applyUsage(uState, { interactionType: "conversation-compaction", inputTokens: 600_000, cacheExpiresAt: new Date(900_000).toISOString() }, { now: 200_000, ttlSeconds: null }) &&
    uState.context === 200_000 && uState.expiresAtMs === 500_000);
  check("usage: model switch to Gemini clears stale Claude expiry, prices and lastKeepaliveUsd",
    applyUsage(uState, {
      model: "gemini-4-neon", inputTokens: 180_000, cacheExpiresAt: null,
      copilotUsage: { tokenDetails: [detail("cache_read", 100_000, 0.15), detail("input", 80_000, 3)] },
    }, { now: 200_000, ttlSeconds: null }) &&
    uState.model === "gemini-4-neon" && uState.expiresAtMs === null && uState.realExpiresAtMs === null &&
    uState.lastKeepaliveUsd === null && uState.prices.write === null && near(uState.prices.read, 0.15e-6));
  check("usage: explicit null cacheExpiresAt clears expiry even on same model",
    applyUsage(uState, { model: "gemini-4-neon", cacheExpiresAt: new Date(800_000).toISOString() }, { now: 200_000, ttlSeconds: null }) &&
    uState.expiresAtMs === 800_000 &&
    applyUsage(uState, { model: "gemini-4-neon", cacheExpiresAt: null }, { now: 200_000, ttlSeconds: null }) &&
    uState.expiresAtMs === null);
  check("usage checkpoint: modelCacheState updates active and stored models",
    applyUsageCheckpoint(uState, { modelCacheState: [{ modelId: "gemini-4-neon", cacheExpiresAt: new Date(950_000).toISOString() }, { modelId: "gpt-6.2-sol", cacheExpiresAt: new Date(2_000_000).toISOString() }] }, { now: 200_000, ttlSeconds: null }) &&
    uState.expiresAtMs === 950_000 && uState.modelCache["gpt-6.2-sol"]?.expiresAtMs === 2_000_000);
  {
    const impSt = { model: null, context: 0, expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, implicitExpiry: false, implicitBlockedTtlMs: null, handledExpiryMs: null, lastKeepaliveUsd: null, prices: emptyPrices(), modelCache: {} };
    const carbRates = [detail("input", 180_000, 4), detail("cache_read", 0, 0.2), detail("cache_write", 0, 0)];
    const neonRates = [detail("input", 2_000, 3), detail("cache_read", 178_000, 0.15), detail("cache_write", 0, 0)];
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 180_000, cacheReadTokens: 175_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 100_000, ttlSeconds: null, implicitTtlSeconds: 600 });
    const armedInitially = impSt.implicitExpiry === true && impSt.expiresAtMs === 700_000;
    // Partial prefix hit inside window (e.g. tool activated, static preamble cached) does NOT block.
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 190_000, cacheReadTokens: 18_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 300_000, ttlSeconds: null, implicitTtlSeconds: 600, idleMs: 200_000 });
    const partialKept = impSt.implicitExpiry === true && impSt.implicitBlockedTtlMs === null;
    // Full eviction (cacheReadTokens === 0) inside [15s, 570s] blocks 600s implicit keepalives.
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 200_000, cacheReadTokens: 0, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 560_000, ttlSeconds: null, implicitTtlSeconds: 600, idleMs: 260_000 });
    const blockedByColdReturn = impSt.expiresAtMs === null && impSt.implicitExpiry === false && impSt.implicitBlockedTtlMs === 600_000;
    // Short (<570s) warm return does NOT clear the 600s block; lowering implicitTtlSeconds to 180s DOES arm; switching to gemini-4-neon stays unblocked.
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 202_000, cacheReadTokens: 200_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 650_000, ttlSeconds: null, implicitTtlSeconds: 600, idleMs: 90_000 });
    const shortWarmKeepsBlock = impSt.expiresAtMs === null && impSt.implicitBlockedTtlMs === 600_000;
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 203_000, cacheReadTokens: 201_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 660_000, ttlSeconds: null, implicitTtlSeconds: 180 });
    const shorterTtlUnblocks = impSt.implicitExpiry === true && impSt.expiresAtMs === 840_000;
    applyUsage(impSt, { model: "gemini-4-neon", inputTokens: 180_000, cacheReadTokens: 178_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: neonRates } }, { now: 700_000, ttlSeconds: null, implicitTtlSeconds: 600 });
    const siblingModelUnblocked = impSt.implicitExpiry === true && impSt.implicitBlockedTtlMs === null;
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 204_000, cacheReadTokens: 202_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 710_000, ttlSeconds: null, implicitTtlSeconds: 600 });
    const carbonStillBlockedAt600 = impSt.expiresAtMs === null && impSt.implicitBlockedTtlMs === 600_000;
    // Warm return surviving >= 570s unblocks 600s implicit keepalives.
    applyUsage(impSt, { model: "gemini-4-carbon", inputTokens: 205_000, cacheReadTokens: 203_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: carbRates } }, { now: 1_300_000, ttlSeconds: null, implicitTtlSeconds: 600, idleMs: 590_000 });
    const longWarmUnblocks = impSt.implicitExpiry === true && impSt.implicitBlockedTtlMs === null;
    check("implicit circuit breaker: blocks on cold idle eviction, isolates per model, respects lower TTL & >=holdMs warm recovery",
      armedInitially && partialKept && blockedByColdReturn && shortWarmKeepsBlock && shorterTtlUnblocks && siblingModelUnblocked && carbonStillBlockedAt600 && longWarmUnblocks);
  }
  check("fusion non-root usage: review scope / critic / judge / auxiliary interactionTypes ignored",
    isNonRootUsage({ interactionType: "conversation-agent", fusion: { conversationScope: "review", phaseKind: "critic" } }) &&
    isNonRootUsage({ interactionType: "conversation-agent", fusion: { phaseKind: "judge" } }) &&
    isNonRootUsage({ interactionType: "title-generation" }) &&
    !isNonRootUsage({ interactionType: "conversation-agent", fusion: { conversationScope: "root", phaseKind: "primary" } }));

  check("compact: success", compactOutcome({ success: true, tokensRemoved: 10 }) === "compacted");
  check("compact: success removing nothing is not a failure", compactOutcome({ success: true, tokensRemoved: 0 }) === "nothing");
  check("compact: aborted, cancelled, unsuccessful or missing fail",
    [{ success: true, aborted: true, tokensRemoved: 1 }, { success: true, cancelled: true, tokensRemoved: 1 },
      { success: false, tokensRemoved: 5 }, undefined].every((r) => compactOutcome(r) === "failed"));

  const replay = (events, from = true) => events.reduce((c, ev) => changedSinceCompaction(c, ev), from);
  const done = { type: "session.compaction_complete", data: { success: true } };
  const keepaliveTurn = { type: "assistant.turn_start", inKeepalive: true };
  const realTurn = { type: "assistant.turn_start", inKeepalive: false };
  check("changed: unknown history counts as changed", replay([]));
  check("changed: manual /compact then keepalives only → skip", !replay([done, keepaliveTurn, keepaliveTurn]));
  check("changed: real turn after compaction → compact", replay([done, keepaliveTurn, realTurn]));
  check("changed: failed compaction keeps it", replay([{ type: "session.compaction_complete", data: { success: false } }]));

  const complete = (data) => ({ type: "session.compaction_complete", data });
  check("pause: successful manual /compact pauses", pausesAfterCompaction(complete({ success: true, trigger: "manual" })));
  check("pause: automatic, failed, untagged or own compactions don't",
    ["threshold", "context_limit_retry", "memory_pressure", "model_switch", undefined]
      .every((trigger) => !pausesAfterCompaction(complete({ success: true, trigger }))) &&
    !pausesAfterCompaction(complete({ success: false, trigger: "manual" })) &&
    !pausesAfterCompaction({ type: "session.compaction_start", data: { trigger: "manual" } }) &&
    isOwnCompaction({ customInstructions: COMPACT_INSTRUCTIONS }, {}) &&
    !pausesAfterCompaction({ ...complete({ success: true, trigger: "manual", customInstructions: COMPACT_INSTRUCTIONS }), own: true }));

  const cfg = loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD: "0.5" }, '{"capUsd": 2, "leadSeconds": 60}');
  check("config: env beats file, file beats default", cfg.capUsd === 0.5 && cfg.leadSeconds === 60 && cfg.enabled);
  check("config: invalid values fall back", loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS: "0" }, "not json").leadSeconds === 30);
  check("config: ttl override from env or file, unset by default",
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS: "60" }).ttlSeconds === 60 &&
    loadConfig({}, '{"ttlSeconds": 90}').ttlSeconds === 90 && loadConfig({}).ttlSeconds === null);
  check("config: implicitTtlSeconds defaults to 600 and supports 0 to disable",
    loadConfig({}).implicitTtlSeconds === 600 && loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_IMPLICIT_TTL_SECONDS: "0" }).implicitTtlSeconds === 0 &&
    loadConfig({}, '{"implicitTtlSeconds": 900}').implicitTtlSeconds === 900);

  check("ttl: override shortens expiry", effectiveExpiryMs(300_000, 0, 60) === 60_000);
  check("ttl: override never lengthens expiry", effectiveExpiryMs(30_000, 0, 60) === 30_000);
  check("ttl: unset keeps real expiry", effectiveExpiryMs(300_000, 0, null) === 300_000);

  const claude = { remainingMs: 290_000, leadMs: 30_000 };
  const rb = shortenBlockingWait({ ...claude, toolName: "read_bash", toolArgs: { shellId: "1", delay: 600 } });
  check("clamp: read_bash delay capped at expiry − lead",
    rb?.kind === "clamp" && rb.args.delay === 260 && rb.args.shellId === "1");
  const sb = shortenBlockingWait({ ...claude, toolName: "bash", toolArgs: { command: "x", initial_wait: 600 } });
  check("clamp: sync bash initial_wait capped", sb?.args.initial_wait === 260 && sb.args.command === "x");
  check("clamp: explicit sync bash capped", shortenBlockingWait({ ...claude, toolName: "bash", toolArgs: { mode: "sync", initial_wait: 600 } })?.args.initial_wait === 260);
  check("clamp: waits inside the limit untouched",
    shortenBlockingWait({ ...claude, toolName: "read_bash", toolArgs: { delay: 260 } }) === null &&
    shortenBlockingWait({ ...claude, toolName: "bash", toolArgs: { command: "x" } }) === null);
  check("clamp: async bash untouched", shortenBlockingWait({ ...claude, toolName: "bash", toolArgs: { mode: "async", initial_wait: 600 } }) === null);
  check("clamp: GPT 30-minute cache never caps a 600s wait",
    shortenBlockingWait({ remainingMs: 1_790_000, leadMs: 30_000, toolName: "read_bash", toolArgs: { delay: 600 } }) === null);
  check("clamp: expired or nearly expired cache untouched",
    shortenBlockingWait({ ...claude, remainingMs: 0, toolName: "read_bash", toolArgs: { delay: 600 } }) === null &&
    shortenBlockingWait({ ...claude, remainingMs: 50_000, toolName: "bash", toolArgs: { initial_wait: 600 } }) === null);
  check("clamp: read_bash may go below bash's 30s minimum",
    shortenBlockingWait({ ...claude, remainingMs: 40_000, toolName: "read_bash", toolArgs: { delay: 600 } })?.args.delay === 10);
  check("clamp: read_agent caps wait=true timeout, ignores wait=false/omitted",
    shortenBlockingWait({ ...claude, toolName: "read_agent", toolArgs: { agent_id: "a", wait: true, timeout: 600 } })?.args.timeout === 260 &&
    shortenBlockingWait({ ...claude, toolName: "read_agent", toolArgs: { agent_id: "a", wait: false, timeout: 600 } }) === null &&
    shortenBlockingWait({ ...claude, toolName: "read_agent", toolArgs: { agent_id: "a" } }) === null);
  check("clamp: other tools and missing args untouched",
    shortenBlockingWait({ ...claude, toolName: "view", toolArgs: { delay: 600 } }) === null &&
    shortenBlockingWait({ ...claude, toolName: "read_bash", toolArgs: undefined }) === null);

  const tk = shortenBlockingWait({ ...claude, toolName: "task", toolArgs: { name: "a", prompt: "p" } });
  check("task: sync subagent moved to background on a short cache",
    tk?.kind === "to-background" && tk.args.mode === "background" && tk.args.prompt === "p");
  check("task: background subagent untouched", shortenBlockingWait({ ...claude, toolName: "task", toolArgs: { mode: "background" } }) === null);
  check("task: long cache keeps sync", shortenBlockingWait({ remainingMs: 1_790_000, leadMs: 30_000, toolName: "task", toolArgs: { mode: "sync" } }) === null);
  check("task: estimated implicit TTL keeps sync",
    shortenBlockingWait({ remainingMs: 500_000, leadMs: 30_000, toolName: "task", toolArgs: { mode: "sync" }, implicitExpiry: true }) === null);

  check("config: kill switch", !loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE: "OFF" }).enabled);
  check("config: arm defaults to challenger, env beats file, unknown falls back",
    loadConfig({}).arm === "challenger" && loadConfig({}, '{"arm": "control"}').arm === "control" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "Challenger" }, '{"arm": "control"}').arm === "challenger" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "treatment" }).arm === "challenger");
  check("config: arm source says why",
    loadConfig({}).armSource === "default" && loadConfig({}, '{"arm": "control"}').armSource === "file" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "control" }, '{"arm": "random"}').armSource === "env" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "treatment" }).armSource === "default");
  const random = loadConfig({}, '{"arm": "Random"}');
  check("arm: random flips the logged coin; fixed arms log no coin",
    random.arm === "random" &&
    assignArm(random, 0.2).arm === "challenger" && assignArm(random, 0.7).arm === "control" &&
    assignArm(random, 0.7).coin === 0.7 && assignArm(random, 0.7).requestedArm === "random" &&
    assignArm(loadConfig({}), 0.7).arm === "challenger" && assignArm(loadConfig({}), 0.7).coin === null);
  check("config version: stable for the same settings, changes with any decision setting",
    configVersion(loadConfig({})) === configVersion(loadConfig({}, "{}")) &&
    configVersion(loadConfig({})) !== configVersion(loadConfig({}, '{"capUsd": 2}')) &&
    configVersion(loadConfig({})) !== configVersion(loadConfig({}, '{"arm": "control"}')));

  const compaction = compactionRecord({
    success: true, trigger: "manual", tokensRemoved: 300_000, preCompactionTokens: 330_000, postCompactionTokens: 30_000,
    compactionTokensUsed: { model: "claude-opus-5.5", inputTokens: 332_798, outputTokens: 4_870, cacheReadTokens: 330_920,
      cacheWriteTokens: 1_874, copilotUsage: { totalNanoAiu: 17_297_000_000, tokenDetails: [] } },
  });
  check("compaction: real cost, model and tokens from the event",
    near(compaction.costUsd, 0.17297) && compaction.model === "claude-opus-5.5" && compaction.outputTokens === 4_870 &&
    compaction.trigger === "manual" && compaction.success && compaction.postCompactionTokens === 30_000 && compaction.prices === null);
  const compactionWithPrices = compactionRecord({
    trigger: "manual", success: true, tokensRemoved: 120_000,
    compactionTokensUsed: { model: "claude-opus-5.5", copilotUsage: usage },
  });
  check("compaction: extracts live tokenDetails prices from compactionTokensUsed.copilotUsage",
    near(compactionWithPrices.prices?.write, 5e-6) && near(compactionWithPrices.prices?.read, 0.2e-6));
  check("compaction: no usage gives a null cost", compactionRecord({ success: false }).costUsd === null);
  check("pricing: priceSpread, warmReadSavedUsd, compactionShrinkSavedUsd cover cold, warm-after-keepalive, and early-warm",
    near(priceSpread(prices), 4.8e-6) &&
    near(warmReadSavedUsd({ cacheReadTokens: 200_000, prices }), 0.96) &&
    near(compactionShrinkSavedUsd({ tokensRemoved: 850_000, prices, warm: false, keepalives: 3 }), 4.25) &&
    near(compactionShrinkSavedUsd({ tokensRemoved: 850_000, prices, warm: true, keepalives: 1 }), 4.25) &&
    near(compactionShrinkSavedUsd({ tokensRemoved: 850_000, prices, warm: true, keepalives: 0 }), 0.17) &&
    near(compactionShrinkSavedUsd({ tokensRemoved: 500_000, prices: implicitPrices, warm: false, keepalives: 0 }), 1.5));

  const away = { arm: "challenger", awayMs: 600_000, keepalives: 2, keepaliveUsd: 0.08, stopped: false };
  const warmRet = returnRecord({ away, prices, usage: { model: "m", cacheReadTokens: 200_000, cacheWriteTokens: 500, copilotUsage: usage } });
  check("return: warm when reads dominate; avoided rebuild at the price spread",
    warmRet.warm === true && near(warmRet.avoidedUsd, 200_000 * 4.8e-6) && warmRet.model === "m" && warmRet.keepalives === 2);
  check("return: logs all four token prices", near(warmRet.prices.input, 4e-6) && near(warmRet.prices.output, 20e-6));
  const coldRet = returnRecord({ away, prices, usage: { cacheReadTokens: 3_000, cacheWriteTokens: 200_000 } });
  check("return: cold when writes dominate; rebuild paid", coldRet.warm === false && near(coldRet.rebuildUsd, 200_000 * 4.8e-6));
  check("return: no cache tokens or prices give nulls",
    returnRecord({ away, prices: { read: null, write: null }, usage: {} }).warm === null &&
    returnRecord({ away, prices: { read: null, write: null }, usage: {} }).avoidedUsd === null);
  const implicitWarm = returnRecord({ away, prices: implicitPrices, usage: { model: "gemini-4-neon", inputTokens: 365_683, cacheReadTokens: 363_343, cacheWriteTokens: 0 } });
  check("return: implicit cache warm uses input − read spread and preserves raw cacheWriteTokens",
    implicitWarm.warm === true && implicitWarm.cacheWriteTokens === 0 &&
    near(implicitWarm.avoidedUsd, 363_343 * 2.85e-6) && near(implicitWarm.rebuildUsd, 2_340 * 2.85e-6));
  const implicitCold = returnRecord({ away, prices: implicitPrices, usage: { model: "gemini-4-neon", inputTokens: 365_683, cacheReadTokens: 0, cacheWriteTokens: 0 } });
  check("return: implicit cache cold detects uncached inputTokens as rebuild",
    implicitCold.warm === false && implicitCold.avoidedUsd === 0 && near(implicitCold.rebuildUsd, 365_683 * 2.85e-6));
  check("return: implicit cache with no token counts gives warm null",
    returnRecord({ away, prices: implicitPrices, usage: {} }).warm === null);
  check("rebuilt: implicit cache cold keepalive counts uncached inputTokens",
    rebuiltTokens({ inputTokens: 250_000, cacheReadTokens: 50_000, cacheWriteTokens: 0 }, implicitPrices) === 200_000 &&
    rebuiltTokens({ inputTokens: 250_000, cacheReadTokens: 50_000, cacheWriteTokens: 10_000 }, prices) === 10_000);

  // ── Report & formatting unit tests ───────────────────────────────────────────
  const ev = (session, kind, extra = {}) => ({ session, kind, at: "2026-11-01T00:00:00.000Z", ...extra });
  const sum = summarize([
    ev("c1", "joined", { arm: "challenger" }),
    ev("c1", "send", { spent: 0, next: 0.04 }),
    ev("c1", "return", { keepalives: 1, keepaliveUsd: 0.04, warm: true, avoidedUsd: 0.9, at: "2026-11-08T00:00:00.000Z" }),
    ev("c1", "return", { keepalives: 0, keepaliveUsd: 0, warm: true, avoidedUsd: 0.5 }),
    ev("c1", "send", { spent: 0, next: 0.05 }),
    ev("c1", "compaction", { reason: LIMIT_COMPACT_REASON, costUsd: 0.02 }),
    ev("c1", "compaction", { reason: "break:long", costUsd: 0.5 }),
    ev("c1", "compaction", { reason: null, costUsd: 0.5 }),
    ev("k1", "joined", { arm: "control" }),
    ev("k1", "shadow-send", { spent: 0, next: 0.04 }),
    ev("k1", "return", { keepalives: 1, keepaliveUsd: 0.04, warm: false, rebuildUsd: 0.9, stopped: false }),
    ev("k1", "return", { keepalives: 3, keepaliveUsd: 0.12, warm: false, rebuildUsd: 0.9, stopped: true }),
    ev("t1", "joined", { arm: "challenger", ttlSeconds: 60 }),
    ev("t1", "return", { keepalives: 1, keepaliveUsd: 1, warm: true, avoidedUsd: 9 }),
    ev("t2", "joined", { arm: "challenger" }),
    ev("t2", "joined", { arm: "challenger", ttlSeconds: 30 }),
    ev("t2", "return", { keepalives: 1, keepaliveUsd: 1, warm: true, avoidedUsd: 9 }),
    ev("old", "send", { spent: 0, next: 1 }),
  ]);
  check("summary: challenger credits warm returns; open run, limit and /break compactions spent, manual /compact excluded",
    near(sum.challenger.savedUsd, 0.9) && near(sum.challenger.spentUsd, 0.61) && near(sum.challenger.compactionUsd, 0.52) &&
    near(sum.challenger.limitCompactionUsd, 0.02) && near(sum.challenger.breakCompactionUsd, 0.5) &&
    sum.challenger.attributed === 1 && near(sum.challenger.netUsdPerWeek, 0.29));
  check("summary: control projects cold rebuilds the shadow run would have kept warm",
    near(sum.control.savedUsd, 0.9) && near(sum.control.spentUsd, 0.16) && sum.control.attributedMisses === 1 && sum.control.cold === 2);
  check("summary: test-TTL (on any joined event) and pre-measurement sessions excluded", sum.challenger.sessions === 1 && Object.keys(sum).length === 2);

  // Rows 3, 4, 5, 6, 7 alignment tests.
  const aligned = summarize([
    // Row 4: stop-rule auto-compact -> cold return credits tokensRemoved * writePrice
    ev("r4", "joined", { arm: "challenger" }),
    ev("r4", "break", { breakId: "b4", prices }),
    ev("r4", "send", { breakId: "b4", spent: 0, next: 0.20, prices }),
    ev("r4", "stop", { breakId: "b4", spent: 0.20, prices }),
    ev("r4", "compaction", { breakId: "b4", reason: LIMIT_COMPACT_REASON, trigger: "manual", success: true, costUsd: 0.30, tokensRemoved: 800_000, prices }),
    ev("r4", "return", { breakId: "b4", keepalives: 1, keepaliveUsd: 0.20, warm: false, compacted: true, avoidedUsd: 0, rebuildUsd: 0.96, prices }),
    // Row 5: stop-rule auto-compact -> never returns credits $0, keeps keepalives + compaction in spent
    ev("r5", "joined", { arm: "challenger" }),
    ev("r5", "break", { breakId: "b5", prices }),
    ev("r5", "send", { breakId: "b5", spent: 0, next: 0.20, prices }),
    ev("r5", "stop", { breakId: "b5", spent: 0.20, prices }),
    ev("r5", "compaction", { breakId: "b5", reason: LIMIT_COMPACT_REASON, trigger: "manual", success: true, costUsd: 0.30, tokensRemoved: 800_000, prices }),
    // Row 6: /break:exit -> resumed next day (compacted: true, cold) credits tokensRemoved * writePrice
    ev("r6", "joined", { arm: "challenger" }),
    ev("r6", "break", { breakId: "b6", prices }),
    ev("r6", "compaction", { breakId: "b6", reason: "break:exit", trigger: "manual", success: true, costUsd: 0.15, tokensRemoved: 200_000, prices }),
    ev("r6", "exit"),
    ev("r6", "joined", { arm: "challenger" }),
    ev("r6", "return", { breakId: "b6", keepalives: 0, keepaliveUsd: 0, warm: false, compacted: true, avoidedUsd: 0, rebuildUsd: 0.40, prices }),
    // Row 7: manual /compact after keepalive reading warm credits cacheRead * (write - read), does not charge /compact cost
    ev("r7", "joined", { arm: "challenger" }),
    ev("r7", "break", { breakId: "b7", prices }),
    ev("r7", "send", { breakId: "b7", spent: 0, next: 0.05, prices }),
    ev("r7", "compaction", { breakId: "b7", reason: null, trigger: "manual", success: true, costUsd: 0.18, cacheReadTokens: 200_000, cacheWriteTokens: 500, prices }),
    ev("r7", "return", { breakId: "b7", keepalives: 1, keepaliveUsd: 0.05, warm: false, compacted: true, avoidedUsd: 0, rebuildUsd: 0.50, prices }),
    // Row 3: cold return keeps coldRebuildUsd separate from spentUsd
    ev("r3", "joined", { arm: "challenger" }),
    ev("r3", "break", { breakId: "b3", prices }),
    ev("r3", "send", { breakId: "b3", spent: 0, next: 0.05, prices }),
    ev("r3", "return", { breakId: "b3", keepalives: 1, keepaliveUsd: 0.05, warm: false, compacted: false, avoidedUsd: 0, rebuildUsd: 1.20, prices }),
  ]).challenger;
  check("summary: Row 4/6 compacted returns credit tokensRemoved * writePrice only on return/resume",
    aligned.compactionAttributed === 2 && near(aligned.compactionSavedUsd, 1_000_000 * 5e-6));
  check("summary: Row 7 manual /compact reading warm after keepalive credits warm spread without charging /compact",
    aligned.warmCompactAttributed === 1 && near(aligned.warmCompactSavedUsd, 200_000 * 4.8e-6));
  check("summary: Row 3 cold rebuild stays out of spentUsd; Rows 4/5/6/7 spent sums keepalives + own compactions",
    near(aligned.spentUsd, 0.20 + 0.30 + 0.20 + 0.30 + 0.15 + 0.05 + 0.05) &&
    near(aligned.coldRebuildUsd, 0.96 + 0.40 + 0.50 + 1.20) &&
    aligned.attributedMisses === 1);
  const manualNoKeepalive = summarize([
    ev("m0", "joined", { arm: "challenger" }),
    ev("m0", "break", { breakId: "bm0", prices }),
    ev("m0", "compaction", { breakId: "bm0", reason: null, trigger: "manual", success: true, costUsd: 0.18, cacheReadTokens: 200_000, cacheWriteTokens: 0, prices }),
  ]).challenger;
  check("summary: Row 7 manual /compact with 0 keepalives credits $0 and spends $0",
    manualNoKeepalive.savedUsd === 0 && manualNoKeepalive.spentUsd === 0 && manualNoKeepalive.warmCompactAttributed === 0);
  const fastCompactReturn = summarize([
    ev("fc", "joined", { arm: "challenger" }),
    ev("fc", "break", { breakId: "bfc", prices }),
    ev("fc", "compaction", { breakId: "bfc", reason: "break:long", trigger: "manual", success: true, costUsd: 0.15, tokensRemoved: 200_000, prices }),
    ev("fc", "return", { breakId: "bfc", keepalives: 0, keepaliveUsd: 0, warm: true, compacted: true, avoidedUsd: 0.3, prices }),
  ]).challenger;
  check("summary: Row 6 early warm return after /break:long (0 keepalives) credits only read-rate shrink",
    fastCompactReturn.compactionAttributed === 1 && near(fastCompactReturn.compactionSavedUsd, 200_000 * 0.2e-6) &&
    fastCompactReturn.warmAttributed === 0 && near(fastCompactReturn.savedUsd, 200_000 * 0.2e-6));
  const mixedText = formatSummary({ challenger: aligned }, "mixed");
  check("savings: mixed warm/compacted/warm-/compact breakdown renders cleanly without Markdown traps",
    mixedText.includes("2 compacted returns ($5.00)") &&
    mixedText.includes("1 warm /compact ($0.96)") &&
    mixedText.includes("$0.60 stop-rule compactions") &&
    mixedText.includes("$0.15 /break compactions") &&
    mixedText.split("\n").every((l) => !/^ {4}|^\s*[-+*] |^\w+:/.test(l)));
  const windowed = summarize([ev("w1", "return", { arm: "challenger", keepalives: 1, keepaliveUsd: 0.04, warm: true, avoidedUsd: 0.5 })]);
  check("summary: a session whose joined event aged out takes its arm from its events",
    windowed.challenger?.sessions === 1 && near(windowed.challenger.savedUsd, 0.5));
  check("summary: a joined event without an arm still excludes the session",
    !Object.keys(summarize([ev("p1", "joined", {}), ev("p1", "return", { arm: "challenger", keepalives: 1, warm: true, avoidedUsd: 1 })])).length);
  const twoBreaks = summarize([
    ev("b1", "joined", { arm: "challenger" }),
    ev("b1", "break", { breakId: "1" }),
    ev("b1", "send", { spent: 0, next: 0.05 }),
    ev("b1", "rebuilt", { costUsd: 0.95 }),
    ev("b1", "break", { breakId: "2" }),
    ev("b1", "send", { spent: 0, next: 0.06 }),
    ev("b1", "stop", { spent: 0.08 }),
  ]);
  check("summary: open break spend refines on rebuilt/stop and flushes on next break",
    near(twoBreaks.challenger.spentUsd, 1.03) && twoBreaks.challenger.keepalives === 2);

  const span = { fromMs: Date.UTC(2026, 10, 8), toMs: Date.UTC(2026, 11, 8), windowDays: 30 };
  const savings = savingsMessage([
    ev("c1", "joined", { arm: "challenger" }),
    ev("c1", "send", { spent: 0, next: 0.04 }),
    ev("c1", "return", { keepalives: 1, keepaliveUsd: 0.04, warm: true, avoidedUsd: 0.9 }),
  ], span);
  const savingsLines = savings.split("\n");
  check("savings: title, net headline, then a blank line before each section",
    savingsLines[0] === "savings over the last 30 days (2026-11-08 → 2026-12-08)" && savingsLines[1] === "" &&
    savingsLines[2] === "  Net saved by keepalives  $0.86" && savingsLines[3] === "" &&
    savingsLines[4].startsWith("challenger arm · keepalives sent · 1 session ·") && savings.includes("\n\nHow this is calculated\n"));
  check("savings: each total shows its arithmetic, values right-aligned in one column",
    /  Saved {2,}\$0\.90 {4}1 return × \$0\.900 average rebuild avoided/.test(savings) &&
    /  Spent {2,}− \$0\.04 {4}1 keepalive × \$0\.040 = \$0\.04$/m.test(savings) &&
    /  Net {2,}= \$0\.86$/m.test(savings) &&
    new Set(["Saved", "Spent", "Net"].map((l) => savingsLines.find((x) => x.startsWith(`  ${l}  `)).indexOf("$0."))).size === 1 &&
    savingsLines.every((l) => !/^ {4}|^\s*[-+*] |^\w+:/.test(l)));
  check("savings: a net loss reads as a cost, never a negative saving",
    formatSummary({ challenger: { ...summarize([ev("x", "joined", { arm: "challenger" }), ev("x", "send", { spent: 0, next: 0.5 })]).challenger } }, "t")
      .includes("Net cost by keepalives  $0.50"));
  check("savings: empty window says so", savingsMessage([], span).endsWith("No measured sessions yet."));

  const flagsOf = parseFlags("  --confirm  extra ", ["--confirm"]);
  check("flags: known flags and leftovers split", flagsOf.flags.has("--confirm") && flagsOf.unknown.join() === "extra" &&
    parseFlags(undefined, ["--confirm"]).flags.size === 0);
  check("exit: only Copilot CLI is signalled",
    ["copilot", "/opt/homebrew/bin/copilot\n", "COPILOT.EXE"].every(isCopilotCommand) &&
    !["node", "bash", "copilot-voice", "", undefined].some(isCopilotCommand));
  check("bytes: human sizes", formatBytes(512) === "512 B" && formatBytes(1536) === "1.5 KiB" && formatBytes(3 * 1024 ** 2) === "3.0 MiB");

  const section = (files, bytes, events, from = null, to = null) => ({ files, bytes, events, from, to });
  const usageOf = (archive) => ({ windowDays: 30, live: section(2, 2048, 10, "2026-11-20", "2026-12-08"), archive });
  const ask = cleanupMessage({ usage: usageOf(section(3, 4096, 1200, "2026-09-01", "2026-10-30")), where: "~/log" });
  const askLines = ask.split("\n");
  check("cleanup: title, blank line, aligned table with a total, blank line, next step",
    askLines[0] === "event log on disk · ~/log" && askLines[1] === "" && askLines[5] === "" &&
    /^  Live window {2,}2\.0 KiB {2,}10 events {2,}2 days {4}2026-11-20 → 2026-12-08 · last 30 days, always kept$/.test(askLines[2]) &&
    /^  Archive {2,}4\.0 KiB {2,}1,200 events {2,}3 days {4}2026-09-01 → 2026-10-30 · older than 30 days$/.test(askLines[3]) &&
    /^  Total {2,}6\.0 KiB {2,}1,210 events {2,}5 days$/.test(askLines[4]) &&
    new Set(askLines.slice(2, 5).map((l) => l.indexOf("KiB"))).size === 1 &&
    askLines[6] === "To erase the archive (4.0 KiB, 1,200 events), run `/break:cleanup --confirm`. This cannot be undone; the live window is kept.");
  check("cleanup: reports what --confirm freed, or why nothing was",
    cleanupMessage({ usage: usageOf(section(0, 0, 0)), freed: section(3, 4096, 12, "2026-09-01", "2026-10-30") })
      .endsWith("Erased the archive and freed 4.0 KiB: 12 events from 3 days (2026-09-01 → 2026-10-30).") &&
    cleanupMessage({ usage: usageOf(section(0, 0, 0)) }).includes("Archive  ") &&
    cleanupMessage({ usage: usageOf(section(0, 0, 0)) }).endsWith("The archive is empty, so there is nothing to erase.") &&
    cleanupMessage({ usage: usageOf(section(1, 1, 1, "2026-09-01", "2026-09-01")), busy: true }).includes("nothing was erased") &&
    ask.split("\n").every((l) => !/^ {4}|^\s*[-+*] |^\w+:/.test(l)));

  // ── Event-log store tests ────────────────────────────────────────────────────
  const fixed = createNsClock({ nowMs: () => Date.UTC(2026, 0, 1, 0, 0, 0, 1), hrtime: () => 5n });
  check("clock: ns since 2026-01-01, strictly increasing within a millisecond",
    fixed() === 1_000_005n && fixed() === 1_000_006n && fixed() === 1_000_007n);
  const lateNs = msToNs(Date.UTC(2026, 11, 8));
  check("clock: December values pass Number's exact range, so ns is a string",
    lateNs > BigInt(Number.MAX_SAFE_INTEGER) && nsToMs(lateNs) === Date.UTC(2026, 11, 8) &&
    eventNs({ at: "2026-12-08T00:00:00.000Z" }) === lateNs && eventNs({ ns: "42" }) === 42n && eventNs({}) === null);

  const scratch = mkdtempSync(join(tmpdir(), "keepalive-selftest-"));
  try {
    const today = Date.UTC(2026, 11, 8, 12);
    const daysAgo = (n) => today - n * DAY_MS;
    let fakeNow = today;
    const legacyFile = join(scratch, "legacy.jsonl");
    writeFileSync(legacyFile, [
      JSON.stringify({ at: "marker", kind: "m0" }),
      JSON.stringify({ at: new Date(daysAgo(35)).toISOString(), session: "old", kind: "joined" }),
      "not json",
      JSON.stringify({ at: "marker", kind: "m1" }),
      JSON.stringify({ at: new Date(daysAgo(2)).toISOString(), session: "old", kind: "send" }),
    ].join("\n") + "\n");
    const dir = join(scratch, "log");
    const store = openEventLog({ dir, windowDays: 30, legacyFile, clock: createNsClock({ nowMs: () => fakeNow }), nowMs: () => fakeNow });
    const appendAt = (ms, kind) => { fakeNow = ms; const e = store.append({ session: "s", kind }); fakeNow = today; return e; };
    const first = appendAt(daysAgo(40), "a40");
    appendAt(daysAgo(31.6), "a31");
    appendAt(daysAgo(29), "a29");
    appendAt(today, "a0");
    check("store: appended events lead with ns and at, filed by UTC day",
      Object.keys(first).slice(0, 3).join() === "ns,at,session" && typeof first.ns === "string" &&
      existsSync(join(store.liveDir, `${new Date(daysAgo(40)).toISOString().slice(0, 10)}.jsonl`)));
    const day29 = join(store.liveDir, `${new Date(daysAgo(29)).toISOString().slice(0, 10)}.jsonl`);
    writeFileSync(day29, readFileSync(day29, "utf8") + JSON.stringify({ ns: msToNs(daysAgo(29.4)).toString(), kind: "late" }) + "\n");

    const rotated = store.rotate();
    const kinds = (events) => events.map((e) => e.kind).join();
    const day35 = parseEvents(readFileSync(join(store.archiveDir, `${new Date(daysAgo(35)).toISOString().slice(0, 10)}.jsonl`), "utf8"));
    check("rotate: days older than the window move to the archive; legacy log folded in and removed",
      !rotated.busy && rotated.value.archivedDays === 3 && rotated.value.migrated === 4 && !existsSync(legacyFile) &&
      kinds(day35) === "m0,joined,m1");
    check("migrate: undated markers keep their place and their text",
      day35[0].ns === day35[1].ns && day35[2].ns === day35[1].ns && day35[0].atText === "marker" && day35[1].atText === undefined);
    check("rotate: live keeps the window, closed days sorted",
      kinds(store.read({ archive: false })) === "late,a29,send,a0" &&
      readFileSync(day29, "utf8").indexOf('"late"') < readFileSync(day29, "utf8").indexOf('"a29"'));
    check("read: archive and live merged in ns order; sinceMs trims to the window",
      kinds(store.read()) === "a40,m0,joined,m1,a31,late,a29,send,a0" &&
      kinds(store.read({ sinceMs: daysAgo(30), archive: false })) === "late,a29,send,a0");
    check("rotate: idempotent", store.rotate().value.archivedDays === 0);

    const day40 = `${new Date(daysAgo(40)).toISOString().slice(0, 10)}.jsonl`;
    writeFileSync(join(store.liveDir, day40), readFileSync(join(store.archiveDir, day40), "utf8"));
    store.rotate();
    check("rotate: re-archiving a day never duplicates its events", kinds(store.read()).split(",").filter((k) => k === "a40").length === 1);

    mkdirSync(join(dir, ".lock"));
    check("lock: a held lock makes rotate and cleanup report busy, erasing nothing",
      store.rotate().busy === true && store.clearArchive().busy === true && store.usage().archive.files === 3);
    rmSync(join(dir, ".lock"), { recursive: true });

    const before = store.usage();
    const freed = store.clearArchive();
    check("usage: counts files, events and bytes per section",
      before.archive.files === 3 && before.archive.events === 5 && before.archive.bytes > 0 && before.live.events === 4);
    check("cleanup: erases the archive only and reports what it freed",
      !freed.busy && freed.value.bytes === before.archive.bytes && freed.value.events === 5 &&
      store.usage().archive.files === 0 && kinds(store.read()) === "late,a29,send,a0");

    // ── End-to-end runtime integration tests (fake session + real state files) ──
    const makeFakeHost = (sid, { persisted = [], processing = false, compactImpl = null } = {}) => {
      const bus = new EventEmitter();
      const notes = [];
      const sent = [];
      let commands = {};
      let hooks = {};
      const session = {
        sessionId: sid,
        log: async (msg, opts) => { notes.push({ msg, level: opts?.level ?? "info" }); },
        send: async (msg) => { sent.push(msg); return "m1"; },
        on: (fn) => { bus.on("ev", fn); return () => bus.off("ev", fn); },
        rpc: {
          history: { compact: compactImpl ?? (async () => ({ success: true, tokensRemoved: 240_960, messagesRemoved: 189 })) },
          eventLog: { read: async () => ({ events: [...persisted] }) },
          metadata: { isProcessing: async () => ({ processing }) },
        },
      };
      const joinSession = async (opts = {}) => {
        hooks = opts.hooks ?? {};
        commands = Object.fromEntries((opts.commands ?? []).map((c) => [c.name, c.handler]));
        return session;
      };
      const emit = (e) => {
        if (!e.ephemeral) persisted.push(e);
        bus.emit("ev", e);
      };
      return { joinSession, emit, notes, sent, getCommands: () => commands, getHooks: () => hooks, persisted };
    };

    const rtDir = join(scratch, "rt");
    const rtStateDir = join(rtDir, "state");
    const rtOffDir = join(rtDir, "off");
    const mkStore = (name) => openEventLog({ dir: join(rtDir, name), windowDays: 30, clock: createNsClock({ nowMs: () => fakeNow }), nowMs: () => fakeNow });

    // 1. Exact screenshot bug: /break:exit -> CLI reloads extension mid-compaction -> exits cleanly, NO "paused after /compact"!
    {
      let t = Date.UTC(2026, 11, 9, 5, 20, 0);
      const cli = { pid: 39136, startedAt: "Wed Dec 9 09:51:14 2026" };
      const stStore = mkStore("screenshot");
      const host1 = makeFakeHost("sess-exit-reload", { compactImpl: () => new Promise(() => {}) });
      let exited = 0;
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      host1.emit({ id: "e1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ id: "e2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      host1.getCommands()["break:exit"]();
      t += 1000;
      await r1.tick();
      r1.dispose();

      t += 30_000;
      const host2 = makeFakeHost("sess-exit-reload", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      t += 13_000;
      host2.emit({
        id: "e3", timestamp: new Date(t).toISOString(), type: "session.compaction_complete",
        data: { success: true, trigger: "manual", customInstructions: COMPACT_INSTRUCTIONS, tokensRemoved: 240_960, messagesRemoved: 189, postCompactionTokens: 155_662 },
      });
      await sleep(10);
      const evs = stStore.read();
      const compEv = evs.find((e) => e.kind === "compaction");
      check("screenshot bug: reload mid-/break:exit still exits CLI with no false /compact pause",
        exited === 1 && compEv?.reason === "break:exit" &&
        !evs.some((e) => e.kind === "manual-compact-pause") &&
        !host2.notes.some((n) => n.msg.includes("paused after /compact")));
      r2.dispose();
    }

    // 2. Gap-finished /break:exit caught by eventLog tail replay.
    {
      let t = Date.UTC(2026, 11, 9, 6, 0, 0);
      const cli = { pid: 40001, startedAt: "Wed Dec 9 10:00:00 2026" };
      const stStore = mkStore("gap-exit");
      const host1 = makeFakeHost("sess-gap-exit", { compactImpl: () => new Promise(() => {}) });
      let exited = 0;
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      host1.emit({ id: "g1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ id: "g2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      host1.getCommands()["break:exit"]();
      t += 1000;
      await r1.tick();
      r1.dispose();

      t += 5_000;
      host1.persisted.push({
        id: "g3", timestamp: new Date(t).toISOString(), type: "session.compaction_complete",
        data: { success: true, trigger: "manual", customInstructions: COMPACT_INSTRUCTIONS, tokensRemoved: 100_000, messagesRemoved: 50 },
      });
      t += 2_000;
      const host2 = makeFakeHost("sess-gap-exit", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      check("gap-finished /break:exit: tail replay catches completion and exits CLI", exited === 1);
      r2.dispose();
    }

    // 3. New CLI resuming a session with stale activeCompaction never exits.
    {
      let t = Date.UTC(2026, 11, 9, 7, 0, 0);
      const stStore = mkStore("new-cli");
      const host1 = makeFakeHost("sess-new-cli", { compactImpl: () => new Promise(() => {}) });
      let exited = 0;
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 111, startedAt: "t1" }, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      host1.emit({ id: "n1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ id: "n2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      host1.getCommands()["break:exit"]();
      t += 1000;
      await r1.tick();
      r1.dispose();

      const host2 = makeFakeHost("sess-new-cli", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t + 3600_000, cliIdentity: { pid: 222, startedAt: "t2" }, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0,
      });
      check("new CLI resume: stale /break:exit from old CLI process is never adopted",
        exited === 0 && r2.st.activeCompaction === null);
      r2.dispose();
    }

    // 4. Human message while /break:exit is compacting cancels exit.
    {
      let t = Date.UTC(2026, 11, 9, 8, 0, 0);
      const stStore = mkStore("cancel-exit");
      let finishCompact;
      const host = makeFakeHost("sess-cancel-exit", { compactImpl: () => new Promise((r) => { finishCompact = r; }) });
      let exited = 0;
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 333, startedAt: "t3" }, terminate: () => { exited += 1; }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, exitFlushMs: 0, compactEventWaitMs: 5,
      });
      host.emit({ id: "c1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ id: "c2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      host.getCommands()["break:exit"]();
      t += 1000;
      await r.tick();
      t += 5_000;
      host.emit({ id: "c3", timestamp: new Date(t).toISOString(), type: "user.message", data: { content: "wait, don't exit!" } });
      host.emit({ id: "c4", timestamp: new Date(t + 5000).toISOString(), type: "session.compaction_complete", data: { success: true, trigger: "manual", customInstructions: COMPACT_INSTRUCTIONS, tokensRemoved: 1000 } });
      finishCompact({ success: true, tokensRemoved: 1000, messagesRemoved: 5 });
      await sleep(15);
      check("cancel /break:exit: human message mid-compaction cancels exit and keeps keepalive unpaused",
        exited === 0 && !r.st.paused && stStore.read().some((e) => e.kind === "exit-cancelled" && e.reason === "human-message"));
      r.dispose();
    }

    // 5. source="memory" 1ms before human user.message preserves return attribution.
    {
      let t = Date.UTC(2026, 11, 9, 9, 0, 0);
      const stStore = mkStore("mem-return");
      const host = makeFakeHost("sess-mem-return");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 444, startedAt: "t4" }, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      host.emit({ id: "m1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host.emit({ id: "m2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 275_000;
      await r.tick();
      host.emit({ id: "m3", timestamp: new Date(t + 100).toISOString(), type: "user.message", data: { source: SOURCE, content: PROMPT } });
      host.emit({ id: "m4", timestamp: new Date(t + 200).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheReadTokens: 199_000, cacheWriteTokens: 500, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host.emit({ id: "m5", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 60_000;
      host.emit({ id: "m6", timestamp: new Date(t).toISOString(), type: "user.message", data: { source: "memory", content: "" } });
      host.emit({ id: "m7", timestamp: new Date(t + 1).toISOString(), type: "user.message", data: { content: "i am back" } });
      host.emit({ id: "m8", timestamp: new Date(t + 10).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", initiator: "user", inputTokens: 200_500, cacheReadTokens: 199_500, cacheWriteTokens: 500, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      const ret = stStore.read().find((e) => e.kind === "return");
      check("memory injection: human return after source=memory is preserved with keepalives=1",
        ret != null && ret.keepalives === 1 && ret.warm === true);
      r.dispose();
    }

    // 6. HydraFusion multi-phase turn preserves root model cache across review/critic phase.
    {
      let t = Date.UTC(2026, 11, 9, 10, 0, 0);
      const stStore = mkStore("fusion");
      const host = makeFakeHost("sess-fusion");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 555, startedAt: "t5" }, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      host.emit({ id: "f1", timestamp: new Date(t).toISOString(), type: "session.model_change", data: { newModel: "hydrafusion" } });
      host.emit({ id: "f2", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 220_000, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage, fusion: { conversationScope: "root", phaseKind: "primary" } } });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-neon", inputTokens: 30_000, cacheExpiresAt: null, copilotUsage: { tokenDetails: [detail("input", 30_000, 3), detail("cache_read", 0, 0.15)] }, fusion: { conversationScope: "review", phaseKind: "critic" } } });
      host.emit({ id: "f3", timestamp: new Date(t + 5000).toISOString(), type: "session.fusion_completed", data: { followUpModel: "claude-opus-5.5", finalSourceModel: "claude-opus-5.5" } });
      host.emit({ id: "f4", timestamp: new Date(t + 5100).toISOString(), type: "assistant.turn_end", data: {} });
      check("HydraFusion: review critic phase does not clobber root model cache expiry or context",
        r.st.model === "claude-opus-5.5" && r.st.context === 220_000 && r.st.expiresAtMs === t + 300_000);
      r.dispose();
    }

    // 7. Implicit-cache model (Gemini) + reload during away break keeps arm, spend, and count.
    {
      let t = Date.UTC(2026, 11, 9, 11, 0, 0);
      const cli = { pid: 666, startedAt: "t6" };
      const stStore = mkStore("gemini-reload");
      const gemUsage = { totalNanoAiu: 6_000_000_000, tokenDetails: [detail("input", 2_000, 3), detail("cache_read", 398_000, 0.15), detail("cache_write", 0, 0), detail("output", 50, 15)] };
      const host1 = makeFakeHost("sess-gemini");
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir,
        env: { PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "random" }, random: () => 0.1,
        nowMs: () => t, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      host1.emit({ id: "gm1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-neon", inputTokens: 400_000, cacheReadTokens: 398_000, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: gemUsage } });
      host1.emit({ id: "gm2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 575_000;
      await r1.tick();
      host1.emit({ id: "gm3", timestamp: new Date(t + 100).toISOString(), type: "user.message", data: { source: SOURCE, content: PROMPT } });
      host1.emit({ id: "gm4", timestamp: new Date(t + 200).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-neon", inputTokens: 400_200, cacheReadTokens: 399_000, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: gemUsage } });
      host1.emit({ id: "gm5", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      r1.dispose();

      const host2 = makeFakeHost("sess-gemini", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir,
        env: { PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "random" }, random: () => 0.9,
        nowMs: () => t + 575_000, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      await r2.tick();
      check("implicit cache + reload: Gemini keepalive #1 and #2 fire across reload without flipping arm or losing spend",
        host1.sent.length === 1 && host2.sent.length === 1 && r2.st.count === 2 &&
        near(r2.st.spent, 0.06) && r2.st.implicitExpiry === true &&
        stStore.read().filter((e) => e.kind === "joined").every((e) => e.arm === "challenger"));
      r2.dispose();
    }

    // 8. capUsd=0 auto-compacts before expiry on substantial context even with 0 keepalives.
    {
      let t = Date.UTC(2026, 11, 9, 12, 0, 0);
      const stStore = mkStore("cap-zero");
      let compacted = 0;
      const host = makeFakeHost("sess-cap-zero", {
        compactImpl: async () => { compacted += 1; return { success: true, tokensRemoved: 120_000, messagesRemoved: 40 }; },
      });
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir,
        env: { PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD: "0" },
        nowMs: () => t, cliIdentity: { pid: 777, startedAt: "t7" }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, compactEventWaitMs: 5,
      });
      host.emit({ id: "z1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host.emit({ id: "z2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 275_000;
      await r.tick();
      await sleep(15);
      check("capUsd=0: compacts before expiry on substantial context even with 0 keepalives",
        compacted === 1 && host.sent.length === 0 && r.st.paused === true);
      r.dispose();
    }

    // 9. Human message arriving mid-keepalive turn still bills keepalive and logs return on human reply.
    {
      let t = Date.UTC(2026, 11, 9, 13, 0, 0);
      const stStore = mkStore("mid-ka-return");
      const host = makeFakeHost("sess-mid-ka");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 888, startedAt: "t8" }, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      host.emit({ id: "k1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host.emit({ id: "k2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 275_000;
      await r.tick();
      host.emit({ id: "k3", timestamp: new Date(t + 100).toISOString(), type: "user.message", data: { source: SOURCE, content: PROMPT } });
      host.emit({ id: "k4", timestamp: new Date(t + 200).toISOString(), type: "assistant.turn_start", data: {} });
      // Human hits Enter while keepalive turn is still waiting for its usage/turn_end!
      host.emit({ id: "k5", timestamp: new Date(t + 300).toISOString(), type: "user.message", data: { content: "back right now" } });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheReadTokens: 199_000, cacheWriteTokens: 500, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host.emit({ id: "k6", timestamp: new Date(t + 600).toISOString(), type: "assistant.turn_end", data: {} });
      // Now the human's turn runs and replies:
      host.emit({ id: "k7", timestamp: new Date(t + 700).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", initiator: "user", inputTokens: 200_400, cacheReadTokens: 199_500, cacheWriteTokens: 400, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      const ret = stStore.read().find((e) => e.kind === "return");
      check("mid-keepalive return: keepalive cost included and return logged on human reply",
        ret != null && ret.keepalives === 1 && near(ret.keepaliveUsd, 0.0419896) && ret.warm === true);
      r.dispose();
    }

    // 10. Stuck external compaction watchdog clears compacting, and abort mid-turn restores betweenTurns.
    {
      let t = Date.UTC(2026, 11, 9, 14, 0, 0);
      const stStore = mkStore("watchdog-abort");
      const host = makeFakeHost("sess-watchdog");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 999, startedAt: "t9" }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false, compactWatchdogMs: 10_000,
      });
      host.emit({ id: "w1", timestamp: new Date(t).toISOString(), type: "session.compaction_start", data: {} });
      t += 11_000;
      await r.tick();
      const cleared = !r.st.compacting && stStore.read().some((e) => e.kind === "compact-watchdog-clear");
      host.emit({ id: "w2", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ id: "w3", timestamp: new Date(t + 500).toISOString(), type: "abort", data: { reason: "user_cancelled" } });
      check("watchdog & abort: stuck external compaction clears and abort restores betweenTurns",
        cleared && !r.st.turnActive && r.st.betweenTurns);
      r.dispose();
    }

    // 11. /break:toggle switches keepalives & wait capping off and back on, persisting across reloads.
    {
      let t = Date.UTC(2026, 11, 9, 15, 0, 0);
      const cli = { pid: 1010, startedAt: "t10" };
      const stStore = mkStore("break-toggle");
      const host1 = makeFakeHost("sess-toggle");
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      host1.emit({ id: "t1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ ephemeral: true, type: "assistant.usage", data: { model: "claude-opus-5.5", inputTokens: 200_000, cacheExpiresAt: new Date(t + 300_000).toISOString(), copilotUsage: usage } });
      host1.emit({ id: "t2", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });

      await host1.getCommands()["break:toggle"]({});
      const offAfterFirst = r1.st.off === true && existsSync(join(rtOffDir, "sess-toggle"));
      const uncappedWhileOff = host1.getHooks().onPreToolUse({ toolName: "bash", toolArgs: { command: "x", initial_wait: 600 } }) === undefined;
      t += 275_000; // within lead (25s left) while off -> lapsed, no send
      await r1.tick();
      const noSendWhileOff = host1.sent.length === 0;
      r1.dispose();

      // Reload while off keeps off=true; toggling back on removes sentinel & rescues still-warm cache.
      const host2 = makeFakeHost("sess-toggle", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t + 1000, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      const stayedOffAcrossReload = r2.st.off === true;
      await host2.getCommands()["break:toggle"]({ args: "bogus" });
      const badArgIgnored = r2.st.off === true && host2.notes.some((n) => n.level === "warning" && n.msg.includes("unknown argument"));
      await host2.getCommands()["break:toggle"]({});
      const backOn = r2.st.off === false && !existsSync(join(rtOffDir, "sess-toggle"));
      const cappedAgain = host2.getHooks().onPreToolUse({ toolName: "task", toolArgs: { mode: "sync" } })?.modifiedArgs?.mode === "background";
      await r2.tick();
      const rescuedWarmCache = host2.sent.length === 1;
      await host2.getCommands()["break:toggle"]({ args: "off" });
      const explicitOff = r2.st.off === true && existsSync(join(rtOffDir, "sess-toggle"));
      await host2.getCommands()["break:toggle"]({ args: "on" });
      const explicitOn = r2.st.off === false && !existsSync(join(rtOffDir, "sess-toggle"));
      check("/break:toggle: switches off/on, persists across reload, rescues still-warm cache, handles args",
        !("break:off" in host1.getCommands()) && offAfterFirst && uncappedWhileOff && noSendWhileOff &&
        stayedOffAcrossReload && badArgIgnored && backOn && cappedAgain && rescuedWarmCache && explicitOff && explicitOn);
      r2.dispose();
    }

    // 12. /sound:toggle flips beep-disabled sentinel (even when keepalive is disabled).
    {
      let t = Date.UTC(2026, 11, 9, 16, 0, 0);
      const stStore = mkStore("sound-toggle");
      const sentinel = join(rtDir, "beep-disabled");
      const host = makeFakeHost("sess-sound");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir,
        beepDisabledFile: sentinel, env: { PRIVATE_AI_HARNESS_KEEPALIVE: "off" },
        nowMs: () => t, cliIdentity: { pid: 1111, startedAt: "t11" }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false,
      });
      const cmd = host.getCommands()["sound:toggle"];
      await cmd({});
      const muted = existsSync(sentinel);
      await cmd({ args: "status" });
      const statusOff = host.notes.at(-1)?.msg.includes("OFF");
      await cmd({});
      const unmuted = !existsSync(sentinel);
      await cmd({ args: "off" });
      const explicitOff = existsSync(sentinel);
      await cmd({ args: "on" });
      const explicitOn = !existsSync(sentinel);
      await cmd({ args: "wat" });
      const badArg = host.notes.at(-1)?.level === "warning";
      check("/sound:toggle: flips beep-disabled sentinel and stays available when keepalive is off",
        typeof cmd === "function" && muted && statusOff && unmuted && explicitOff && explicitOn && badArg);
      r.dispose();
    }

    // 13. Cold implicit keepalive (2fabc739 gemini-4-carbon bug): stops immediately on turn_end with zero
    //     cold auto-compaction, blocks repeat 600s keepalives across reloads & short (<570s) warm returns,
    //     while leaving other models unblocked.
    {
      let t = Date.UTC(2026, 11, 14, 4, 40, 23);
      const cli = { pid: 22937, startedAt: "Mon Dec 14 09:48:40 2026" };
      const stStore = mkStore("implicit-cold-stop");
      let compacted = 0;
      const host1 = makeFakeHost("sess-2fabc739", {
        compactImpl: async () => { compacted += 1; return { success: true, tokensRemoved: 95_356, messagesRemoved: 55 }; },
      });
      const r1 = await runKeepalive({
        joinSession: host1.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      const carbWarm = {
        totalNanoAiu: 25_612_700_000,
        tokenDetails: [detail("input", 7_764, 4), detail("cache_read", 177_355, 0.2), detail("cache_write", 0, 0), detail("output", 9_480, 20)],
      };
      const carbColdKa = {
        totalNanoAiu: 78_044_800_000,
        tokenDetails: [detail("input", 194_817, 4), detail("cache_read", 0, 0.2), detail("cache_write", 0, 0), detail("output", 59, 20)],
      };
      host1.emit({ id: "c1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host1.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", inputTokens: 185_119, cacheReadTokens: 177_355, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbWarm } });
      host1.emit({ id: "c2", timestamp: new Date(t + 500).toISOString(), type: "assistant.turn_end", data: {} });
      t += 571_000;
      await r1.tick();
      const sentFirst = host1.sent.length === 1;
      host1.emit({ id: "c3", timestamp: new Date(t + 100).toISOString(), type: "user.message", data: { source: SOURCE, content: PROMPT } });
      host1.emit({ id: "c4", timestamp: new Date(t + 200).toISOString(), type: "assistant.turn_start", data: {} });
      t += 28_000;
      host1.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", initiator: "user", inputTokens: 194_817, cacheReadTokens: 0, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbColdKa } });
      host1.emit({ id: "c5", timestamp: new Date(t + 400).toISOString(), type: "assistant.turn_end", data: {} });
      const stoppedImmediately = r1.st.stopped === true && r1.st.paused === true &&
        r1.st.expiresAtMs === null && r1.st.implicitBlockedTtlMs === 600_000;
      const stopEv = stStore.read().find((e) => e.kind === "stop");
      const openSummary = summarize(stStore.read());
      const openSpentAccurate = near(openSummary.challenger?.spentUsd ?? 0, 0.780448);
      // Waiting another 575s must neither send keepalive #2 nor run a cold auto-compaction.
      t += 575_000;
      await r1.tick();
      const noColdCompaction = compacted === 0 && host1.sent.length === 1;
      r1.dispose();

      // Reload extension, human returns 89s after keepalive (warm at 89s < 570s), then goes idle again:
      // gemini-4-carbon stays blocked on Break 2, while switching to gemini-4-neon still arms & sends.
      const host2 = makeFakeHost("sess-2fabc739", { persisted: host1.persisted });
      const r2 = await runKeepalive({
        joinSession: host2.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: cli, playBeep: () => {}, tickIntervalMs: 0, registerSigterm: false,
      });
      // Simulate a short 89s warm return on gemini-4-carbon:
      r2.st.lastTurnEnd = t - 89_000;
      host2.emit({ id: "c6", timestamp: new Date(t).toISOString(), type: "user.message", data: { content: "next question" } });
      host2.emit({ id: "c7", timestamp: new Date(t + 10).toISOString(), type: "assistant.turn_start", data: {} });
      host2.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", initiator: "user", inputTokens: 126_035, cacheReadTokens: 123_410, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbWarm } });
      host2.emit({ id: "c8", timestamp: new Date(t + 1000).toISOString(), type: "assistant.turn_end", data: {} });
      t += 575_000;
      await r2.tick();
      const noRepeatKeepaliveOnBreak2 = host2.sent.length === 0 && r2.st.implicitBlockedTtlMs === 600_000;

      // Switching to gemini-4-neon in the same session still arms and sends keepalives:
      const neonWarm = {
        totalNanoAiu: 6_000_000_000,
        tokenDetails: [detail("input", 2_000, 3), detail("cache_read", 198_000, 0.15), detail("cache_write", 0, 0), detail("output", 50, 15)],
      };
      host2.emit({ id: "c9", timestamp: new Date(t).toISOString(), type: "session.model_change", data: { newModel: "gemini-4-neon" } });
      host2.emit({ id: "c10", timestamp: new Date(t + 10).toISOString(), type: "user.message", data: { content: "on neon now" } });
      host2.emit({ id: "c11", timestamp: new Date(t + 20).toISOString(), type: "assistant.turn_start", data: {} });
      host2.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-neon", initiator: "user", inputTokens: 200_000, cacheReadTokens: 198_000, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: neonWarm } });
      host2.emit({ id: "c12", timestamp: new Date(t + 500).toISOString(), type: "assistant.turn_end", data: {} });
      t += 575_000;
      await r2.tick();
      const neonStillSends = host2.sent.length === 1;
      check("gemini-4-carbon cold implicit keepalive (2fabc739): stops at turn_end without cold compaction, blocks repeat breaks across reload, isolates model",
        sentFirst && stoppedImmediately && stopEv?.reason === "implicit-miss" && openSpentAccurate &&
        noColdCompaction && noRepeatKeepaliveOnBreak2 && neonStillSends);
      r2.dispose();
    }

    // 14. gemini-4-carbon cold human return inside implicit window (268s < 570s) + warm agent tool-loop
    //     calls prevents even Keepalive #1 from firing on the subsequent >10m break.
    {
      let t = Date.UTC(2026, 11, 14, 5, 16, 25);
      const stStore = mkStore("gemini-4-carbon-preblock");
      const host = makeFakeHost("sess-66da0908");
      const r = await runKeepalive({
        joinSession: host.joinSession, store: stStore, stateDir: rtStateDir, offDir: rtOffDir, env: {},
        nowMs: () => t, cliIdentity: { pid: 51260, startedAt: "Mon Dec 14 10:30:37 2026" }, playBeep: () => {},
        tickIntervalMs: 0, registerSigterm: false,
      });
      const carbWarmLoop = {
        totalNanoAiu: 13_150_000_000,
        tokenDetails: [detail("input", 2_346, 4), detail("cache_read", 286_775, 0.2), detail("cache_write", 0, 0), detail("output", 3_239, 20)],
      };
      const carbColdReturn = {
        totalNanoAiu: 123_466_800_000,
        tokenDetails: [detail("input", 293_737, 4), detail("cache_read", 0, 0.2), detail("cache_write", 0, 0), detail("output", 2_986, 20)],
      };
      host.emit({ id: "p1", timestamp: new Date(t).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", initiator: "agent", inputTokens: 289_121, cacheReadTokens: 286_775, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbWarmLoop } });
      host.emit({ id: "p2", timestamp: new Date(t + 500).toISOString(), type: "assistant.turn_end", data: {} });
      // Human returns 268s (4m28s) later and hits 0 cached tokens on gemini-4-carbon, followed by a warm agent tool-loop call:
      t += 268_000;
      host.emit({ id: "p3", timestamp: new Date(t).toISOString(), type: "user.message", data: { content: "so we need a fix?" } });
      host.emit({ id: "p4", timestamp: new Date(t + 10).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", initiator: "user", inputTokens: 293_737, cacheReadTokens: 0, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbColdReturn } });
      host.emit({ id: "p5", timestamp: new Date(t + 200).toISOString(), type: "assistant.turn_end", data: {} });
      host.emit({ id: "p6", timestamp: new Date(t + 210).toISOString(), type: "assistant.turn_start", data: {} });
      host.emit({ ephemeral: true, type: "assistant.usage", data: { model: "gemini-4-carbon", initiator: "agent", inputTokens: 301_798, cacheReadTokens: 293_738, cacheWriteTokens: 0, cacheExpiresAt: null, copilotUsage: carbWarmLoop } });
      host.emit({ id: "p7", timestamp: new Date(t + 500).toISOString(), type: "assistant.turn_end", data: {} });
      // Now user steps away for >10m: within-turn warm agent call must NOT have cleared the block, so 0 keepalives fire.
      t += 580_000;
      await r.tick();
      check("gemini-4-carbon cold idle return (<570s): within-turn warm agent calls keep block, preventing even keepalive #1",
        host.sent.length === 0 && r.st.implicitBlockedTtlMs === 600_000 && r.st.expiresAtMs === null);
      r.dispose();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  if (failures.length) {
    console.error(`keepalive selftest: ${failures.length}/${total} failed\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log(`keepalive selftest: ${total}/${total} passed`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exit(await selftest());
}
