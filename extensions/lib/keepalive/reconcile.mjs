// Startup state restoration and event-log tail reconciliation across extension reloads.
import { ARMS, RECONCILE_RPC_TIMEOUT_MS, REPLAY_TYPES } from "./constants.mjs";
import { emptyPrices } from "./policy.mjs";
import { readSessionState, sameCliProcess, writeSessionState } from "./state.mjs";

export const eventMs = (e) => {
  const t = Date.parse(e?.timestamp ?? "");
  return Number.isFinite(t) ? t : 0;
};

function withTimeout(promise, ms) {
  if (!promise || typeof promise.then !== "function") return Promise.resolve(undefined);
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export function buildSnapshot(st, { nowMs, cliIdentity, assigned }) {
  return {
    updatedAt: nowMs(),
    cli: cliIdentity,
    assigned,
    model: st.model,
    selectedModel: st.selectedModel,
    modelCache: st.modelCache,
    context: st.context,
    prices: st.prices,
    expiresAtMs: st.expiresAtMs,
    realExpiresAtMs: st.realExpiresAtMs,
    ttlMs: st.ttlMs,
    implicitExpiry: st.implicitExpiry,
    implicitBlockedTtlMs: st.implicitBlockedTtlMs ?? null,
    handledExpiryMs: st.handledExpiryMs,
    betweenTurns: st.betweenTurns,
    turnActive: st.turnActive,
    lastTurnEnd: st.lastTurnEnd,
    spent: st.spent,
    forgivenUsd: st.forgivenUsd,
    count: st.count,
    lastKeepaliveUsd: st.lastKeepaliveUsd,
    breakId: st.breakId,
    breakStartedAt: st.breakStartedAt,
    paused: st.paused,
    stopped: st.stopped,
    compactedAway: st.compactedAway,
    changedSinceCompact: st.changedSinceCompact,
    pendingCompact: st.pendingCompact ? { reason: st.pendingCompact.reason, action: st.pendingCompact.action } : null,
    activeCompaction: st.activeCompaction ? {
      id: st.activeCompaction.id,
      reason: st.activeCompaction.reason,
      action: st.activeCompaction.action,
      startedAt: st.activeCompaction.startedAt,
      cancelled: Boolean(st.activeCompaction.cancelled),
      supersededByHuman: Boolean(st.activeCompaction.supersededByHuman),
    } : null,
    lastEventId: st.lastEventId,
    lastEventTs: st.lastEventTs,
  };
}

export function persistState(sessionId, st, stateDir, meta) {
  if (!sessionId) return;
  writeSessionState(sessionId, buildSnapshot(st, meta), stateDir);
}

// Restores prior state for `sessionId` into `st`. Returns `{ saved, sameCli, assigned }`.
export function restoreState(sessionId, st, { stateDir, cliIdentity, config, assigned, nowMs }) {
  const saved = readSessionState(sessionId, stateDir);
  const sameCli = saved ? sameCliProcess(saved.cli, cliIdentity) : false;
  if (!saved) return { saved: null, sameCli: false, assigned };

  let nextAssigned = assigned;
  if (saved.assigned && ARMS.includes(saved.assigned.arm) && saved.assigned.requestedArm === config.arm) {
    nextAssigned = saved.assigned;
  }

  Object.assign(st, {
    model: saved.model ?? null,
    selectedModel: saved.selectedModel ?? null,
    modelCache: saved.modelCache && typeof saved.modelCache === "object" ? saved.modelCache : {},
    context: saved.context ?? 0,
    prices: saved.prices ? { ...emptyPrices(), ...saved.prices } : emptyPrices(),
    expiresAtMs: saved.expiresAtMs ?? null,
    realExpiresAtMs: saved.realExpiresAtMs ?? null,
    ttlMs: saved.ttlMs ?? null,
    implicitExpiry: Boolean(saved.implicitExpiry),
    implicitBlockedTtlMs: saved.implicitBlockedTtlMs ?? null,
    handledExpiryMs: saved.handledExpiryMs ?? null,
    betweenTurns: Boolean(saved.betweenTurns),
    turnActive: sameCli ? Boolean(saved.turnActive) : false,
    lastTurnEnd: saved.lastTurnEnd ?? 0,
    spent: saved.spent ?? 0,
    forgivenUsd: saved.forgivenUsd ?? 0,
    count: saved.count ?? 0,
    lastKeepaliveUsd: saved.lastKeepaliveUsd ?? null,
    breakId: saved.breakId ?? null,
    breakStartedAt: saved.breakStartedAt ?? 0,
    paused: Boolean(saved.paused),
    stopped: Boolean(saved.stopped),
    compactedAway: Boolean(saved.compactedAway),
    changedSinceCompact: saved.changedSinceCompact ?? true,
    lastEventId: saved.lastEventId ?? null,
    lastEventTs: saved.lastEventTs ?? 0,
  });

  if (sameCli) {
    if (saved.pendingCompact?.reason && saved.pendingCompact?.action) {
      st.pendingCompact = { reason: saved.pendingCompact.reason, action: saved.pendingCompact.action };
    }
    if (saved.activeCompaction?.reason && saved.activeCompaction?.action) {
      st.activeCompaction = { ...saved.activeCompaction, adopted: true };
      st.compacting = true;
      st.compactingStartedAt = saved.activeCompaction.startedAt ?? nowMs();
      st.compactReason = saved.activeCompaction.reason;
    }
  }

  return { saved, sameCli, assigned: nextAssigned };
}

// Replays events missed during an extension reload (or seeds state on a cold mid-session join)
// and syncs turnActive from metadata.isProcessing. Returns any compaction completion that
// settled an adopted compaction during the gap.
export async function reconcileFromSession({ session, st, saved, onEvent }) {
  let gapCompleted = null;
  try {
    if (typeof session.rpc?.eventLog?.read === "function") {
      const page = await withTimeout(
        session.rpc.eventLog.read({ direction: "backward", max: 50, agentScope: "primary", types: [...REPLAY_TYPES] }),
        RECONCILE_RPC_TIMEOUT_MS,
      );
      const events = Array.isArray(page?.events) ? page.events : [];
      let missed = events;
      if (saved?.lastEventId) {
        const idx = events.findIndex((e) => e.id === saved.lastEventId);
        missed = idx >= 0 ? events.slice(idx + 1) : events.filter((e) => eventMs(e) > (saved.lastEventTs || 0));
      } else if (saved?.lastEventTs > 0) {
        missed = events.filter((e) => eventMs(e) > saved.lastEventTs);
      }
      for (const e of missed) {
        try { onEvent(e, { replay: true, onAdoptedComplete: (d) => { gapCompleted = d; } }); } catch { /* best-effort */ }
      }
    }
  } catch { /* older CLI without eventLog.read or timeout */ }

  try {
    if (typeof session.rpc?.metadata?.isProcessing === "function") {
      const res = await withTimeout(session.rpc.metadata.isProcessing(), RECONCILE_RPC_TIMEOUT_MS);
      if (typeof res?.processing === "boolean") {
        st.turnActive = res.processing;
        st.betweenTurns = !st.turnActive && st.lastTurnEnd > 0;
      }
    }
  } catch { /* older CLI without metadata.isProcessing */ }

  return gapCompleted;
}
