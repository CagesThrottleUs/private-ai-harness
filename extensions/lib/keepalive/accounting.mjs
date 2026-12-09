// Pure savings accounting over keepalive event logs.
//
// Baseline for every scenario is "no keepalive" (do nothing during the break):
//   1. Early return (keepalives === 0, not compacted): Saved $0, Spent $0.
//   2. Warm return (keepalives >= 1): Saved = cacheRead * (write - read), Spent = keepalives.
//   3. Cold return: Saved $0, Spent = keepalives (cold rebuild is reported separately, not Spent).
//   4. Stop-rule auto-compact -> return: Saved = tokensRemoved * write, Spent = keepalives + compact.
//   5. Stop-rule auto-compact -> never return: Saved $0, Spent = keepalives + compact.
//   6. /break:long or /break:exit -> return / resume: Saved = tokensRemoved * write, Spent = keepalives + compact.
//   7. Manual /compact reading warm after keepalives >= 1: Saved = cacheRead * (write - read), Spent = keepalives.
//   8. /exit or crash / abandoned (never return): Saved $0, Spent = open keepalives (+ /break:exit compact).
import { ARMS, LIMIT_COMPACT_REASON, OWN_COMPACT_REASONS } from "./constants.mjs";
import { compactionShrinkSavedUsd, hasKnownPrices, rebuiltTokens, warmReadSavedUsd } from "./pricing.mjs";

function createArmSummary() {
  return {
    sessions: 0,
    from: null,
    to: null,
    returns: 0,
    warm: 0,
    cold: 0,
    keepalives: 0,
    attributed: 0,
    attributedMisses: 0,
    warmAttributed: 0,
    compactionAttributed: 0,
    warmCompactAttributed: 0,
    savedUsd: 0,
    warmSavedUsd: 0,
    compactionSavedUsd: 0,
    warmCompactSavedUsd: 0,
    spentUsd: 0,
    compactionUsd: 0,
    limitCompactionUsd: 0,
    breakCompactionUsd: 0,
    coldRebuildUsd: 0,
    models: {},
  };
}

function removedTokensFrom(e) {
  if (e.tokensRemoved > 0) return e.tokensRemoved;
  if (e.preCompactionTokens > 0 && e.postCompactionTokens >= 0) {
    return Math.max(0, e.preCompactionTokens - e.postCompactionTokens);
  }
  return 0;
}

// Per-arm savings from the event log.
// Sessions without an arm (older extension) or with a test TTL are left out. A
// session with no "joined" event among those given (it aged out of a window)
// takes its arm from the first event that carries one.
export function summarize(events) {
  const sessions = new Map();
  for (const e of events) {
    if (!e?.session) continue;
    if (!sessions.has(e.session)) sessions.set(e.session, []);
    sessions.get(e.session).push(e);
  }
  const arms = {};
  for (const [, es] of sessions) {
    const joined = es.find((e) => e.kind === "joined");
    const arm = joined ? joined.arm : es.find((e) => ARMS.includes(e.arm))?.arm;
    if (!ARMS.includes(arm) || es.some((e) => e.kind === "joined" && e.ttlSeconds)) continue;
    const a = (arms[arm] ??= createArmSummary());
    a.sessions += 1;

    let open = null;
    let breakKeepalives = 0;
    let warmCompactCredited = false;
    let lastPrices = null;
    let pendingCompaction = null;

    for (const e of es) {
      if (e.at && (!a.from || e.at < a.from)) a.from = e.at;
      if (e.at && (!a.to || e.at > a.to)) a.to = e.at;
      if (hasKnownPrices(e.prices)) lastPrices = e.prices;

      if (e.kind === "break") {
        if (open != null) {
          a.spentUsd += open;
          open = null;
        }
        breakKeepalives = 0;
        warmCompactCredited = false;
        continue;
      }

      if (e.kind === "compaction") {
        if (arm === "challenger") {
          const isOwn = OWN_COMPACT_REASONS.includes(e.reason);
          if (isOwn) {
            const cost = e.costUsd ?? 0;
            a.compactionUsd += cost;
            a.spentUsd += cost;
            if (e.reason === LIMIT_COMPACT_REASON) a.limitCompactionUsd += cost;
            else a.breakCompactionUsd += cost;

            if (e.success !== false) {
              const removed = removedTokensFrom(e);
              const prices = hasKnownPrices(e.prices) ? e.prices : lastPrices;
              if (removed > 0) {
                if (pendingCompaction) {
                  pendingCompaction.tokensRemoved += removed;
                  if (hasKnownPrices(prices)) pendingCompaction.prices = prices;
                  if (e.breakId) pendingCompaction.breakId = e.breakId;
                } else {
                  pendingCompaction = { reason: e.reason, breakId: e.breakId ?? null, tokensRemoved: removed, prices };
                }
              }
            }
          } else if (e.trigger === "manual" && e.success !== false && breakKeepalives > 0 && !warmCompactCredited) {
            // Row 7: keepalives kept the cache warm into a user-invoked /compact.
            const prices = hasKnownPrices(e.prices) ? e.prices : lastPrices;
            const read = e.cacheReadTokens ?? 0;
            const rebuilt = rebuiltTokens(e, prices);
            const warm = read + rebuilt > 0 && read >= rebuilt;
            if (warm) {
              const saved = warmReadSavedUsd({ cacheReadTokens: read, prices });
              if (saved != null && saved > 0) {
                a.warmCompactAttributed += 1;
                a.warmCompactSavedUsd += saved;
                a.attributed += 1;
                a.savedUsd += saved;
                warmCompactCredited = true;
              }
            }
          }
        }
        continue;
      }

      if (e.kind === "send" || e.kind === "shadow-send") {
        a.keepalives += 1;
        breakKeepalives += 1;
        open = (e.spent ?? 0) + (e.next ?? 0);
        continue;
      }

      if (e.kind === "rebuilt") {
        if (open != null && e.costUsd > open) open = e.costUsd;
        continue;
      }

      if (e.kind === "stop" || e.kind === "shadow-stop") {
        if (open != null && typeof e.spent === "number") open = e.spent;
        continue;
      }

      if (e.kind !== "return") continue;

      open = null;
      const wasWarmCompactCredited = warmCompactCredited;
      breakKeepalives = 0;
      warmCompactCredited = false;
      const pending = pendingCompaction;
      pendingCompaction = null;

      a.returns += 1;
      a.spentUsd += e.keepaliveUsd ?? 0;
      if (e.model) a.models[e.model] = (a.models[e.model] ?? 0) + 1;
      if (e.warm === true) a.warm += 1;
      if (e.warm === false) {
        a.cold += 1;
        a.coldRebuildUsd += e.rebuildUsd ?? 0;
      }

      if (arm === "control") {
        if (!(e.keepalives > 0) || e.warm == null) continue;
        const saved = !e.warm && !e.stopped ? e.rebuildUsd : null;
        if (saved == null) {
          a.attributedMisses += 1;
          continue;
        }
        a.attributed += 1;
        a.warmAttributed += 1;
        a.warmSavedUsd += saved;
        a.savedUsd += saved;
        continue;
      }

      // Challenger arm attribution across Rows 2, 3, 4, 6 (Row 7 already credited on /compact).
      const matchedCompact = Boolean(pending && (e.compacted === true || (pending.breakId && e.breakId === pending.breakId)));
      const warmSaved = e.keepalives > 0 && e.warm === true && !wasWarmCompactCredited && e.avoidedUsd != null ? e.avoidedUsd : null;
      const compactPrices = hasKnownPrices(e.prices) ? e.prices : (pending?.prices ?? lastPrices);
      const compactSaved = matchedCompact
        ? compactionShrinkSavedUsd({
            tokensRemoved: pending.tokensRemoved,
            prices: compactPrices,
            warm: e.warm === true,
            keepalives: e.keepalives ?? 0,
          })
        : null;

      let totalSaved = 0;
      if (warmSaved != null && warmSaved > 0) {
        a.warmAttributed += 1;
        a.warmSavedUsd += warmSaved;
        totalSaved += warmSaved;
      }
      if (compactSaved != null && compactSaved > 0) {
        a.compactionAttributed += 1;
        a.compactionSavedUsd += compactSaved;
        totalSaved += compactSaved;
      }
      if (totalSaved > 0) {
        a.attributed += 1;
        a.savedUsd += totalSaved;
      } else if (e.keepalives > 0 && !wasWarmCompactCredited && e.warm != null) {
        a.attributedMisses += 1;
      }
    }

    if (open != null) a.spentUsd += open;
  }

  for (const a of Object.values(arms)) {
    a.netUsd = a.savedUsd - a.spentUsd;
    const weeks = a.from && a.to ? (Date.parse(a.to) - Date.parse(a.from)) / (7 * 86_400_000) : 0;
    a.netUsdPerWeek = weeks >= 1 / 7 ? a.netUsd / weeks : null;
  }
  return arms;
}
