// Live session runtime for the keepalive extension.
// Injectable via runKeepalive(deps) so selftest.mjs can drive full multi-reload
// scenarios without a live Copilot CLI process.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { detectCliVersion, loadJoinSession } from "../copilot-sdk.mjs";
import { DAY_MS, openEventLog } from "../event-log.mjs";
import { createCompactionController } from "./compaction.mjs";
import {
  BEEP_DISABLED_FILE,
  COMPACT_EVENT_WAIT_MS,
  COMPACT_INSTRUCTIONS,
  COMPACT_SLOW_MS,
  COMPACT_WATCHDOG_MS,
  CONFIG_FILE,
  CONFIG_REFRESH_MS,
  EXIT_FLUSH_MS,
  LEGACY_LOG_FILE,
  LIMIT_COMPACT_REASON,
  LIVE_WINDOW_DAYS,
  LOG_DIR,
  MIN_QUIET_MS,
  OFF_DIR,
  PROMPT,
  REPO_ROOT,
  SOURCE,
  STATE_DIR,
} from "./constants.mjs";
import {
  activateModel,
  applyUsage,
  applyUsageCheckpoint,
  assignArm,
  callCostUsd,
  changedSinceCompaction,
  compactionRecord,
  configVersion,
  decide,
  emptyPrices,
  exitsKeepalive,
  isCopilotCommand,
  isHumanMessage,
  isOwnCompaction,
  isPassiveUserMessage,
  isSyntheticModel,
  loadConfig,
  nextCostUsd,
  pausesAfterCompaction,
  rebuiltTokens,
  returnRecord,
  settleKeepaliveTurn,
  shadowKeepalive,
  shortenBlockingWait,
  stopLimitUsd,
  tokenPrices,
  worthAutoCompacting,
} from "./policy.mjs";
import { eventMs, persistState, reconcileFromSession, restoreState } from "./reconcile.mjs";
import { cleanupMessage, parseFlags, savingsMessage } from "./report.mjs";
import { getCliIdentity, pruneStaleStates } from "./state.mjs";

const usd = (x) => (x == null ? "?" : `$${x.toFixed(3)}`);
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
const openStore = () => openEventLog({ dir: LOG_DIR, windowDays: LIVE_WINDOW_DAYS, legacyFile: LEGACY_LOG_FILE });

function beep() {
  try {
    const child = spawn("bash", [join(REPO_ROOT, "scripts", "hook-beep.sh")], { stdio: ["pipe", "ignore", "ignore"], detached: true });
    child.on("error", () => {});
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ hook_event_name: "Notification" }));
    child.unref();
  } catch { /* sound is best-effort */ }
}

// Asks the parent Copilot CLI to exit. SIGTERM runs its graceful shutdown, which
// persists the session. Throws when the parent is not Copilot CLI.
function terminateCopilot() {
  const comm = execFileSync("ps", ["-o", "comm=", "-p", String(process.ppid)], { encoding: "utf8" });
  if (!isCopilotCommand(comm)) throw new Error(`parent process ${process.ppid} is "${comm.trim()}", not Copilot CLI`);
  process.kill(process.ppid, "SIGTERM");
}

function addBounded(set, key, max = 200) {
  if (!key) return;
  set.add(key);
  if (set.size > max) set.delete(set.values().next().value);
}

function createInitialState() {
  return {
    expiresAtMs: null, handledExpiryMs: null, betweenTurns: false, turnActive: false, lastTurnEnd: 0,
    realExpiresAtMs: null, ttlMs: null, implicitExpiry: false, implicitBlockedTtlMs: null,
    model: null, selectedModel: null, modelCache: {},
    away: null, pendingReturn: null, stopped: false, compactedAway: false, turnIdleMs: 0,
    context: 0, prices: emptyPrices(),
    spent: 0, count: 0, inKeepalive: false, keepaliveImplicit: false, keepaliveTurnUsd: 0, breakId: null, breakStartedAt: 0,
    keepaliveTurnRead: 0, keepaliveTurnWrite: 0, lastKeepaliveUsd: null, forgivenUsd: 0,
    paused: false, off: false, sending: false,
    pendingCompact: null, activeCompaction: null, compacting: false, compactingStartedAt: 0,
    ownCompacting: false, changedSinceCompact: true, compactReason: null,
    lastEventId: null, lastEventTs: 0,
  };
}

export async function runKeepalive(deps = {}) {
  const {
    joinSession = await loadJoinSession(),
    store = openStore(),
    stateDir = STATE_DIR,
    offDir = OFF_DIR,
    beepDisabledFile = BEEP_DISABLED_FILE,
    configFile = CONFIG_FILE,
    env = process.env,
    cliVersion = detectCliVersion(),
    version = (() => { try { return JSON.parse(readText(join(REPO_ROOT, ".claude-plugin", "plugin.json"))).version ?? null; } catch { return null; } })(),
    nowMs = Date.now,
    random = Math.random,
    cliIdentity = getCliIdentity(),
    terminate = terminateCopilot,
    playBeep = beep,
    waitMs = (ms) => sleep(ms),
    tickIntervalMs = 1_000,
    registerSigterm = true,
    compactSlowMs = COMPACT_SLOW_MS,
    compactWatchdogMs = COMPACT_WATCHDOG_MS,
    compactEventWaitMs = COMPACT_EVENT_WAIT_MS,
    exitFlushMs = EXIT_FLUSH_MS,
  } = deps;

  let sessionId = null;
  const log = (entry) => store.append({ session: sessionId, ...entry });

  let session;
  const soundNote = (message, level = "info") => session?.log(`sound: ${message}`, { level }).catch(() => {});
  function toggleSound({ args } = {}) {
    const arg = String(args ?? "").trim().toLowerCase();
    const mutedNow = existsSync(beepDisabledFile);
    let nextMuted;
    if (!arg || arg === "toggle") nextMuted = !mutedNow;
    else if (arg === "off" || arg === "mute") nextMuted = true;
    else if (arg === "on" || arg === "unmute") nextMuted = false;
    else if (arg === "status") {
      return soundNote(mutedNow
        ? "OFF (muted across Copilot, Claude, Codex, opencode). Run /sound:toggle to unmute."
        : "ON. Run /sound:toggle to mute.");
    } else {
      return soundNote(`/sound:toggle: unknown argument "${String(args).trim()}". Usage: /sound:toggle [on|off|status]`, "warning");
    }

    if (nextMuted) {
      mkdirSync(dirname(beepDisabledFile), { recursive: true });
      writeFileSync(beepDisabledFile, new Date(nowMs()).toISOString() + "\n");
    } else {
      rmSync(beepDisabledFile, { force: true });
    }
    log({ kind: "sound-toggle", muted: nextMuted });
    soundNote(nextMuted
      ? "OFF (muted across Copilot, Claude, Codex, opencode). Run /sound:toggle to unmute."
      : "ON. Run /sound:toggle to mute.");
  }
  const soundCommand = {
    name: "sound:toggle",
    description: "Toggle harness hook audio (assets/sounds/) off or on across hosts (optional: on|off|status)",
    handler: async (ctx) => {
      try { await toggleSound(ctx); } catch (err) {
        const detail = String(err?.message ?? err);
        log({ kind: "command-error", command: "sound:toggle", detail });
        soundNote(`/sound:toggle failed: ${detail}`, "warning");
      }
    },
  };

  let config = loadConfig(env, readText(configFile));
  let configReadAt = nowMs();
  if (!config.enabled) {
    session = await joinSession({ commands: [soundCommand] });
    sessionId = session.sessionId;
    log({ kind: "disabled" });
    return { session, st: null, tick: async () => {}, saveState: () => {}, dispose: () => {} };
  }

  let assigned = assignArm(config, random());
  let arm = assigned.arm;
  let shadow = arm === "control";
  const st = createInitialState();
  const resetBreak = () => Object.assign(st, {
    spent: 0, count: 0, keepaliveImplicit: false, keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0,
    lastKeepaliveUsd: null, forgivenUsd: 0, compactedAway: false,
  });

  const compactions = new EventEmitter();
  const seenEventIds = new Set();
  const seenUsageIds = new Set();
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  const note = (message, level = "info") => session.log(`keepalive: ${message}`, { level }).catch(() => {});
  const saveState = () => persistState(sessionId, st, stateDir, { nowMs, cliIdentity, assigned });

  const comp = createCompactionController({
    st, compactions, getSession: () => session, log, note, saveState,
    nowMs, waitMs, playBeep, terminate, cliVersion,
    compactSlowMs, compactWatchdogMs, compactEventWaitMs, exitFlushMs,
  });

  function clearAllCacheExpiries() {
    Object.assign(st, { expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, implicitExpiry: false, handledExpiryMs: null });
    for (const slot of Object.values(st.modelCache)) {
      Object.assign(slot, { expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, implicitExpiry: false, handledExpiryMs: null });
    }
  }

  // A break is one away period: the main agent idle after real work, until the
  // next non-keepalive turn starts. Its decision event says which arm ran and why.
  function openBreak() {
    if (st.breakId) return;
    st.breakId = randomUUID();
    st.breakStartedAt = st.lastTurnEnd;
    log({
      kind: "break", breakId: st.breakId, ...assigned, configVersion: configVersion(config), version,
      model: st.model, context: st.context, prices: { ...st.prices },
      expiresAt: iso(st.expiresAtMs), implicitExpiry: st.implicitExpiry,
    });
    saveState();
  }

  function settleActiveKeepaliveTurn({ replay = false } = {}) {
    if (!st.inKeepalive) return;
    const explicitExpiry = !st.keepaliveImplicit;
    const coldImplicit = !explicitExpiry && st.keepaliveTurnWrite > st.keepaliveTurnRead;
    if (!replay && !shadow && (st.keepaliveTurnUsd > 0 || coldImplicit)) {
      st.spent += st.keepaliveTurnUsd;
      const before = st.forgivenUsd;
      const settled = settleKeepaliveTurn({
        turnUsd: st.keepaliveTurnUsd, readTokens: st.keepaliveTurnRead,
        writeTokens: st.keepaliveTurnWrite, forgivenUsd: st.forgivenUsd,
        explicitExpiry,
      });
      st.forgivenUsd = settled.forgivenUsd;
      st.lastKeepaliveUsd = settled.lastKeepaliveUsd;
      if (st.forgivenUsd !== before) {
        log({ kind: "rebuilt", breakId: st.breakId, count: st.count, costUsd: st.forgivenUsd,
          cacheReadTokens: st.keepaliveTurnRead, cacheWriteTokens: st.keepaliveTurnWrite });
        note(`rebuilt the cache on keepalive ${st.count} (the prompt changed): ${usd(st.forgivenUsd)} not counted toward the stop limit.`);
      } else if (settled.implicitMiss) {
        Object.assign(st, { expiresAtMs: null, ttlMs: null, implicitExpiry: false, handledExpiryMs: null });
        const limit = stopLimitUsd({ context: st.context, prices: st.prices, capUsd: config.capUsd });
        const stopCount = st.pendingReturn ? st.pendingReturn.keepalives : st.count;
        const stopSpent = st.pendingReturn ? st.pendingReturn.keepaliveUsd + st.keepaliveTurnUsd : st.spent;
        log({
          kind: "stop", reason: "implicit-miss", arm, breakId: st.pendingReturn?.breakId ?? st.breakId,
          configVersion: configVersion(config), model: st.model, context: st.context, prices: { ...st.prices },
          spent: stopSpent, forgivenUsd: st.forgivenUsd, next: st.lastKeepaliveUsd, limit,
          count: stopCount, expiresAt: null, implicitExpiry: true,
        });
        if (st.pendingReturn) {
          st.pendingReturn.stopped = true;
        } else {
          st.paused = true;
          st.stopped = true;
          note(`stopping after ${st.count} keepalive(s): ${usd(st.spent)} spent on a cold implicit cache; skipping auto-compaction and pausing implicit keepalives for ${st.model ?? "this model"}.`);
        }
      }
    } else if (replay && !explicitExpiry && st.implicitBlockedTtlMs != null && !st.pendingReturn) {
      st.paused = true;
      st.stopped = true;
    }
    st.inKeepalive = false;
    st.keepaliveImplicit = false;
    const turnUsd = st.keepaliveTurnUsd;
    Object.assign(st, { keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0 });
    if (st.pendingReturn) {
      st.pendingReturn.keepaliveUsd += turnUsd;
      st.away = st.pendingReturn;
      st.pendingReturn = null;
    }
  }

  function handleUsageEvent(e, d, { replay, ts }) {
    const u = e.type === "session.usage_record" ? d.usage : d;
    if (!u) return;
    const usageId = u.accounting?.usageId;
    if (usageId && seenUsageIds.has(usageId)) return;
    if (usageId) addBounded(seenUsageIds, usageId);
    // Track keepalive cost even if a Fusion review phase ran inside a keepalive turn.
    if (!replay && st.inKeepalive && u.interactionType !== "conversation-compaction") {
      const cost = callCostUsd(u.copilotUsage);
      if (cost != null) st.keepaliveTurnUsd += cost;
      const p = tokenPrices(u.copilotUsage);
      const merged = { ...st.prices };
      for (const [k, v] of Object.entries(p)) if (v != null) merged[k] = v;
      st.keepaliveTurnRead += u.cacheReadTokens ?? 0;
      st.keepaliveTurnWrite += rebuiltTokens(u, merged);
    }
    if (!applyUsage(st, u, {
      now: replay ? ts : nowMs(),
      ttlSeconds: config.ttlSeconds,
      implicitTtlSeconds: config.implicitTtlSeconds,
      leadSeconds: config.leadSeconds,
      inKeepalive: st.inKeepalive,
      idleMs: st.turnIdleMs,
    })) return;
    st.turnIdleMs = 0;
    if (!replay && st.away && !st.inKeepalive) {
      log({ kind: "return", ...returnRecord({ away: st.away, usage: u, prices: st.prices }) });
      st.away = null;
    }
    saveState();
  }

  function handleUserMessage(d, { replay, ts }) {
    if (isPassiveUserMessage(d)) return;
    if (d.source === SOURCE) {
      if (!st.inKeepalive) st.keepaliveImplicit = Boolean(st.implicitExpiry);
      st.inKeepalive = true;
      st.betweenTurns = false;
      st.turnIdleMs = 0;
      return;
    }
    if (!isHumanMessage(d)) {
      Object.assign(st, { inKeepalive: false, keepaliveImplicit: false, away: null, pendingReturn: null, betweenTurns: false, turnIdleMs: 0 });
      return;
    }
    const now = replay ? ts : nowMs();
    const wasAway = st.betweenTurns || st.inKeepalive;
    st.turnIdleMs = wasAway && st.lastTurnEnd > 0 ? Math.max(0, now - st.lastTurnEnd) : 0;
    if (!replay && wasAway && st.lastTurnEnd > 0) openBreak();
    const keepaliveStillRunning = st.inKeepalive && st.turnActive;
    const awayObj = !replay && wasAway && st.breakId ? {
      arm, breakId: st.breakId, awayMs: now - st.breakStartedAt,
      expiresAt: iso(st.realExpiresAtMs),
      expectedWarm: st.realExpiresAtMs ? now < st.realExpiresAtMs : null,
      keepalives: st.count, keepaliveUsd: st.spent + (keepaliveStillRunning ? 0 : st.keepaliveTurnUsd),
      stopped: st.stopped, compacted: st.compactedAway, context: st.context,
    } : null;
    if (keepaliveStillRunning) {
      // Keepalive turn is still finishing; park return until its turn_end so
      // keepalive's own usage bills to keepalive and doesn't satisfy st.away.
      st.pendingReturn = awayObj;
      Object.assign(st, {
        spent: 0, count: 0, lastKeepaliveUsd: null, forgivenUsd: 0, compactedAway: false,
        betweenTurns: false, paused: false, stopped: false, pendingCompact: null,
      });
    } else {
      st.inKeepalive = false;
      st.away = awayObj;
      st.pendingReturn = null;
      resetBreak();
      Object.assign(st, { betweenTurns: false, paused: false, stopped: false, pendingCompact: null });
    }
    if (st.activeCompaction) {
      st.activeCompaction.supersededByHuman = true;
      if (st.activeCompaction.action === "exit" && !st.activeCompaction.cancelled) {
        st.activeCompaction.cancelled = true;
        log({ kind: "exit-cancelled", reason: "human-message" });
        if (!replay) note("/break:exit cancelled because you sent a message.");
      }
    }
    saveState();
  }

  function handleCompactionComplete(e, d, { replay, ts, onAdoptedComplete }) {
    const ac = st.activeCompaction;
    const adoptedMatch = Boolean(ac?.adopted && ts >= (ac.startedAt || 0) - 2_000 && (d.customInstructions === COMPACT_INSTRUCTIONS || d.trigger === "manual"));
    const own = isOwnCompaction(d, st);
    st.compacting = false;
    st.compactingStartedAt = 0;
    if (!replay || adoptedMatch) {
      log({ kind: "compaction", reason: ac?.reason ?? st.compactReason, arm, breakId: st.breakId, ...compactionRecord(d) });
    }
    st.compactReason = null;
    if (!replay) compactions.emit("complete", d);
    if (d.success === true) {
      if (d.postCompactionTokens > 0) st.context = d.postCompactionTokens;
      clearAllCacheExpiries();
      if (st.betweenTurns) st.compactedAway = true;
    }
    if (adoptedMatch) {
      if (onAdoptedComplete) onAdoptedComplete(d);
      else comp.finishAdoptedCompaction(d).catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) }));
      return;
    }
    if (!replay && pausesAfterCompaction({ type: e.type, data: d, own }) && !st.paused) {
      st.paused = true;
      log({ kind: "manual-compact-pause" });
      note("paused after /compact. Keepalives resume after your next message.");
    }
    saveState();
  }

  function onEvent(e, { replay = false, onAdoptedComplete = null } = {}) {
    if (!e || e.agentId || e.checkpoint === true) return;
    if (e.id && seenEventIds.has(e.id)) return;
    if (e.id) addBounded(seenEventIds, e.id);
    const ts = eventMs(e) || nowMs();
    if (!e.ephemeral && e.id) {
      st.lastEventId = e.id;
      if (ts > st.lastEventTs) st.lastEventTs = ts;
    }
    const d = e.data ?? {};
    if (!replay && st.inKeepalive && exitsKeepalive(e)) {
      const trigger = e.type === "tool.execution_start" ? d.toolName : (d.kind?.type ?? e.type);
      log({ kind: "keepalive-interrupted", breakId: st.breakId, count: st.count, trigger });
      st.inKeepalive = false;
      st.changedSinceCompact = true;
      st.breakId = null;
      resetBreak();
      if (st.pendingCompact?.reason === LIMIT_COMPACT_REASON) st.pendingCompact = null;
      saveState();
    }
    st.changedSinceCompact = changedSinceCompaction(st.changedSinceCompact, { type: e.type, data: d, inKeepalive: st.inKeepalive });
    switch (e.type) {
      case "session.model_change":
        st.selectedModel = d.newModel ?? st.selectedModel;
        if (d.newModel && !isSyntheticModel(d.newModel) && activateModel(st, d.newModel)) saveState();
        break;
      case "session.fusion_completed":
        if (d.followUpModel && st.modelCache[d.followUpModel] && activateModel(st, d.followUpModel)) saveState();
        break;
      case "session.usage_checkpoint":
        if (applyUsageCheckpoint(st, d, { now: replay ? ts : nowMs(), ttlSeconds: config.ttlSeconds })) saveState();
        break;
      case "session.compaction_start":
        st.compacting = true;
        st.compactingStartedAt = ts;
        break;
      case "session.compaction_complete":
        handleCompactionComplete(e, d, { replay, ts, onAdoptedComplete });
        break;
      case "assistant.turn_start":
        st.betweenTurns = false;
        st.turnActive = true;
        if (st.compacting && !st.ownCompacting && !st.activeCompaction) {
          st.compacting = false;
          st.compactingStartedAt = 0;
        }
        if (!st.inKeepalive) {
          st.breakId = null;
          resetBreak();
          if (st.pendingCompact?.reason === LIMIT_COMPACT_REASON) st.pendingCompact = null;
        }
        saveState();
        break;
      case "assistant.turn_end":
        st.betweenTurns = true;
        st.turnActive = false;
        st.lastTurnEnd = replay ? ts : nowMs();
        settleActiveKeepaliveTurn({ replay });
        saveState();
        break;
      case "abort":
        if (st.turnActive || st.inKeepalive) {
          st.betweenTurns = true;
          st.turnActive = false;
          st.lastTurnEnd = replay ? ts : nowMs();
          settleActiveKeepaliveTurn({ replay });
          saveState();
        }
        break;
      case "assistant.usage":
      case "session.usage_record":
        handleUsageEvent(e, d, { replay, ts });
        break;
      case "user.message":
        handleUserMessage(d, { replay, ts });
        break;
    }
  }

  async function tick() {
    const now = nowMs();
    if (now - configReadAt >= CONFIG_REFRESH_MS) {
      config = loadConfig(env, readText(configFile));
      configReadAt = now;
    }
    if (st.compacting && !st.ownCompacting && !st.activeCompaction && st.compactingStartedAt > 0 && now - st.compactingStartedAt >= compactWatchdogMs) {
      log({ kind: "compact-watchdog-clear", elapsedMs: now - st.compactingStartedAt });
      st.compacting = false;
      st.compactingStartedAt = 0;
    }
    if (st.compacting || st.ownCompacting) return;
    if (st.betweenTurns && st.lastTurnEnd > 0 && now - st.lastTurnEnd >= MIN_QUIET_MS) openBreak();
    if (st.pendingCompact && !st.turnActive && !st.sending) {
      comp.startPendingCompaction();
      return;
    }
    const limit = stopLimitUsd({ context: st.context, prices: st.prices, capUsd: config.capUsd });
    const next = nextCostUsd({ context: st.context, prices: st.prices, lastKeepaliveUsd: st.lastKeepaliveUsd });
    const counted = st.spent - st.forgivenUsd;
    const action = decide({ ...st, spent: counted, now, leadMs: config.leadSeconds * 1000, limit, next });
    if (action === "wait") return;
    st.handledExpiryMs = st.expiresAtMs;
    const detail = {
      arm, breakId: st.breakId, configVersion: configVersion(config), model: st.model, context: st.context,
      prices: { ...st.prices }, spent: st.spent, forgivenUsd: st.forgivenUsd, next, limit, count: st.count,
      expiresAt: iso(st.expiresAtMs), implicitExpiry: st.implicitExpiry,
    };
    const spentText = st.forgivenUsd > 0 ? `${usd(counted)} counted (${usd(st.spent)} spent)` : `${usd(st.spent)} spent`;
    if (action === "lapsed") {
      log({ kind: action, reason: st.off ? "off" : st.stopped ? "stopped" : "paused", ...detail });
      saveState();
      return;
    }
    if (action === "missed" || action === "no-price") {
      log({ kind: action, ...detail });
      saveState();
      return;
    }
    if (action === "stop") {
      st.paused = true;
      st.stopped = true;
      log({ kind: shadow ? "shadow-stop" : "stop", ...detail });
      const worth = worthAutoCompacting({ context: st.context, prices: st.prices });
      const triggerCompact = !shadow && worth && (st.count > 0 || config.capUsd === 0 || limit < next);
      if (shadow) {
        if (st.count > 0) note(`control arm: would stop after ${st.count} keepalive(s) at ~${usd(st.spent)}. Nothing sent.`);
      } else if (triggerCompact) {
        const why = st.count > 0
          ? `stopping after ${st.count} keepalive(s): ${spentText}, next ${usd(next)} would pass ${usd(limit)}`
          : `keepalive budget (${usd(limit)}) below one keepalive (${usd(next)})`;
        note(`${why}. Compacting while cache is warm.`);
        comp.requestCompaction(LIMIT_COMPACT_REASON, "resume");
        comp.startPendingCompaction();
      } else if (st.count > 0) {
        note(`stopping after ${st.count} keepalive(s): ${spentText} (context too small to benefit from compaction).`);
      }
      saveState();
      return;
    }
    st.count += 1;
    if (shadow) {
      Object.assign(st, shadowKeepalive({ spent: st.spent, next, now, ttlMs: st.ttlMs }));
      log({ kind: "shadow-send", ...detail, count: st.count });
      note(`control arm: would send keepalive ${st.count} · ~${usd(st.spent)} · stop at ${usd(limit)}. Nothing sent.`);
      saveState();
      return;
    }
    Object.assign(st, {
      keepaliveImplicit: Boolean(st.implicitExpiry),
      keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0,
    });
    st.sending = true;
    saveState();
    log({ kind: "send", ...detail, count: st.count });
    note(`${st.count} · ${spentText} · next ~${usd(next)} · stop at ${usd(limit)}`);
    try {
      await session.send({ prompt: PROMPT, source: SOURCE });
    } catch (err) {
      st.count = Math.max(0, st.count - 1);
      st.inKeepalive = false;
      st.keepaliveImplicit = false;
      log({ kind: "send-error", detail: String(err?.message ?? err) });
    } finally {
      st.sending = false;
      saveState();
    }
  }

  function onPreToolUse(input) {
    if (!input || input.agentId || (input.sessionId && sessionId && input.sessionId !== sessionId)) return;
    if (st.off || shadow || st.expiresAtMs == null) return;
    const r = shortenBlockingWait({
      toolName: input.toolName, toolArgs: input.toolArgs,
      remainingMs: st.expiresAtMs - nowMs(), leadMs: config.leadSeconds * 1000,
      implicitExpiry: st.implicitExpiry,
    });
    if (!r) return;
    log({ kind: r.kind, tool: input.toolName, from: input.toolArgs, to: r.args, expiresAt: new Date(st.expiresAtMs).toISOString() });
    return { modifiedArgs: r.args };
  }

  function showSavings() {
    const toMs = nowMs();
    const fromMs = toMs - LIVE_WINDOW_DAYS * DAY_MS;
    store.rotate();
    note(savingsMessage(store.read({ sinceMs: fromMs, archive: false }), { fromMs, toMs, windowDays: LIVE_WINDOW_DAYS }));
    log({ kind: "break-savings" });
  }

  function cleanup({ args }) {
    const { flags, unknown } = parseFlags(args, ["--confirm"]);
    if (unknown.length) return note(`/break:cleanup: unknown argument "${unknown.join(" ")}". Usage: /break:cleanup [--confirm]`, "warning");
    store.rotate();
    const where = LOG_DIR.replace(homedir(), "~");
    if (!flags.has("--confirm")) {
      log({ kind: "break-cleanup", confirmed: false });
      return note(cleanupMessage({ usage: store.usage(), where }));
    }
    const { busy, value: freed = null } = store.clearArchive();
    log({ kind: "break-cleanup", confirmed: true, busy, freed });
    note(cleanupMessage({ usage: store.usage(), freed, busy, where }));
  }

  const guarded = (name, handler) => async (ctx) => {
    try { await handler(ctx); } catch (err) {
      const detail = String(err?.message ?? err);
      log({ kind: "command-error", command: name, detail });
      note(`/${name} failed: ${detail}`, "warning");
    }
  };

  function toggleBreak({ args } = {}) {
    const arg = String(args ?? "").trim().toLowerCase();
    let nextOff;
    if (!arg || arg === "toggle") nextOff = !st.off;
    else if (arg === "off") nextOff = true;
    else if (arg === "on") nextOff = false;
    else return note(`/break:toggle: unknown argument "${String(args).trim()}". Usage: /break:toggle [on|off]`, "warning");

    st.off = nextOff;
    const offFile = join(offDir, session.sessionId);
    try {
      if (st.off) {
        mkdirSync(offDir, { recursive: true });
        writeFileSync(offFile, new Date(nowMs()).toISOString() + "\n");
      } else {
        rmSync(offFile, { force: true });
      }
    } catch { /* the in-memory flag still holds for this process */ }
    if (!st.off && st.expiresAtMs != null && nowMs() < st.expiresAtMs && st.handledExpiryMs === st.expiresAtMs) {
      st.handledExpiryMs = null;
    }
    saveState();
    log({ kind: "break-toggle", off: st.off });
    note(st.off
      ? "keepalive OFF for this session. Run /break:toggle to turn back on."
      : `keepalive ON for this session${st.paused ? " (currently paused until your next message)" : ""}. Run /break:toggle to turn off.`);
  }

  session = await joinSession({
    hooks: {
      onPreToolUse: (input) => {
        try { return onPreToolUse(input); } catch (err) { log({ kind: "hook-error", detail: String(err?.message ?? err) }); }
      },
    },
    commands: [
      { name: "break:long", description: "Compact now and pause cache keepalives until your next message", handler: () => comp.breakAndCompact("break:long", "resume") },
      { name: "break:exit", description: "Compact now, then exit Copilot CLI once the compaction has completed", handler: () => comp.breakAndCompact("break:exit", "exit", ", then Copilot CLI exits") },
      { name: "break:toggle", description: "Toggle cache keepalives and wait capping off or on for this session (optional: on|off)", handler: guarded("break:toggle", toggleBreak) },
      { name: "break:savings", description: `Show keepalive savings over the last ${LIVE_WINDOW_DAYS} days`, handler: guarded("break:savings", showSavings) },
      { name: "break:cleanup", description: "Show the keepalive log's disk use; --confirm erases the archive (events older than 30 days)", handler: guarded("break:cleanup", cleanup) },
      soundCommand,
    ],
  });
  sessionId = session.sessionId;
  st.off = existsSync(join(offDir, sessionId));

  let buffering = true;
  const buffered = [];
  const unsubscribe = session.on((e) => {
    if (buffering) { buffered.push(e); return; }
    try { onEvent(e); } catch (err) { log({ kind: "event-error", detail: String(err?.message ?? err) }); }
  });

  const restored = restoreState(sessionId, st, { stateDir, cliIdentity, config, assigned, nowMs });
  assigned = restored.assigned;
  arm = assigned.arm;
  shadow = arm === "control";

  let gapCompleted = await reconcileFromSession({ session, st, saved: restored.saved, onEvent });

  pruneStaleStates(stateDir, nowMs());
  const rotated = store.rotate();
  if (rotated.value?.archivedDays || rotated.value?.migrated) log({ kind: "log-rotated", ...rotated.value });
  const compactApi = typeof session.rpc?.history?.compact;
  log({
    kind: "joined", cliVersion, version, ...assigned, configVersion: configVersion(config), off: st.off, compactApi,
    capUsd: config.capUsd, leadSeconds: config.leadSeconds, ttlSeconds: config.ttlSeconds,
    implicitTtlSeconds: config.implicitTtlSeconds, restored: Boolean(restored.saved), sameCli: restored.sameCli,
    adoptedCompact: st.activeCompaction?.reason ?? null,
  });
  if (shadow && !restored.saved) note("control arm: measuring only. No keepalives, wait capping or automatic compaction this session.");
  if (compactApi !== "function") {
    note(`history.compact is missing on Copilot CLI ${cliVersion}; /break:long, /break:exit and the keepalive limit will ask you to run /compact.`, "warning");
  }

  buffering = false;
  for (const e of buffered.splice(0)) {
    try { onEvent(e, { onAdoptedComplete: (d) => { gapCompleted = d; } }); } catch (err) { log({ kind: "event-error", detail: String(err?.message ?? err) }); }
  }
  saveState();

  if (gapCompleted && st.activeCompaction?.adopted) await comp.finishAdoptedCompaction(gapCompleted);
  else if (st.activeCompaction?.adopted) comp.armAdoptedWatchdog();

  let ticking = false;
  const interval = tickIntervalMs > 0 ? setInterval(() => {
    if (ticking) return;
    ticking = true;
    tick().catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) })).finally(() => { ticking = false; });
  }, tickIntervalMs) : null;

  const onSigterm = () => { saveState(); process.exit(0); };
  if (registerSigterm) process.on("SIGTERM", onSigterm);

  const dispose = () => {
    if (interval) clearInterval(interval);
    comp.clearAdoptedTimers();
    if (typeof unsubscribe === "function") unsubscribe();
    if (registerSigterm) process.off("SIGTERM", onSigterm);
    saveState();
  };

  return { session, st, tick, saveState, dispose };
}
