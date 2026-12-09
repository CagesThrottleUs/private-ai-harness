// Compaction lifecycle controller: owns starting, awaiting, adopting across
// extension reloads, cancelling on human input, and running post-actions (/break:exit).
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { COMPACT_INSTRUCTIONS } from "./constants.mjs";
import { compactOutcome } from "./policy.mjs";

export function createCompactionController({
  st,
  compactions,
  getSession,
  log,
  note,
  saveState,
  nowMs,
  waitMs,
  playBeep,
  terminate,
  cliVersion,
  compactSlowMs,
  compactWatchdogMs,
  compactEventWaitMs,
  exitFlushMs,
}) {
  const adoptedTimers = [];

  function clearAdoptedTimers() {
    while (adoptedTimers.length) clearTimeout(adoptedTimers.pop());
  }

  const resumeAfterCompaction = (outcome, summary) => {
    if (outcome !== "failed") note(`${summary} Keepalives resume after your next message.`);
  };

  async function exitAfterCompaction(outcome, summary) {
    if (outcome === "failed") {
      log({ kind: "exit-cancelled", outcome });
      return note("/break:exit: compaction did not complete, so Copilot CLI stays open. Run /compact, then exit.", "warning");
    }
    log({ kind: "exit", outcome });
    await note(`${summary} Exiting Copilot CLI.`);
    if (exitFlushMs > 0) await waitMs(exitFlushMs);
    try {
      terminate();
    } catch (err) {
      const detail = String(err?.message ?? err);
      log({ kind: "exit-failed", detail });
      note(`compaction is done but exiting failed (${detail}). Exit with /exit.`, "warning");
    }
  }

  async function runPostAction(action, { outcome, summary, cancelled = false, supersededByHuman = false }) {
    if (action === "exit") {
      if (cancelled) return;
      await exitAfterCompaction(outcome, summary);
      return;
    }
    if (action === "resume" && !supersededByHuman) resumeAfterCompaction(outcome, summary);
  }

  // Resolves { outcome: "compacted" | "nothing" | "failed", summary, cancelled, supersededByHuman }
  // only once the compaction has completed: history.compact returned and, when it
  // removed anything, Copilot emitted session.compaction_complete.
  async function compact(reason, action) {
    const api = getSession()?.rpc?.history;
    const fail = (detail) => {
      const ac = st.activeCompaction;
      st.activeCompaction = null;
      st.compactReason = null;
      st.compacting = false;
      st.compactingStartedAt = 0;
      st.ownCompacting = false;
      saveState();
      log({ kind: "compact-failed", reason, detail, cliVersion });
      note(`automatic compaction failed (${detail}) on Copilot CLI ${cliVersion}. Run /compact yourself.`, "warning");
      playBeep();
      return {
        outcome: "failed",
        summary: `compaction failed (${detail}).`,
        cancelled: Boolean(ac?.cancelled),
        supersededByHuman: Boolean(ac?.supersededByHuman),
      };
    };
    if (typeof api?.compact !== "function") return fail("history.compact is not available");
    const startedAt = nowMs();
    st.compacting = true;
    st.compactingStartedAt = startedAt;
    st.ownCompacting = true;
    st.compactReason = reason;
    st.activeCompaction = { id: randomUUID(), reason, action, startedAt, cancelled: false, supersededByHuman: false, adopted: false };
    saveState();
    const slow = setTimeout(() => {
      log({ kind: "compact-slow", reason, afterSeconds: compactSlowMs / 1000 });
      note(`compaction still running after ${compactSlowMs / 1000}s; waiting for Copilot to finish it.`);
    }, compactSlowMs);
    const stopListening = new AbortController();
    const completed = once(compactions, "complete", { signal: stopListening.signal }).catch(() => {});
    try {
      const res = await api.compact({ customInstructions: COMPACT_INSTRUCTIONS, trigger: "manual" });
      const outcome = compactOutcome(res);
      if (outcome === "failed") {
        const { success, aborted, cancelled, tokensRemoved } = res ?? {};
        return fail(`unexpected result ${JSON.stringify({ success, aborted, cancelled, tokensRemoved })}`);
      }
      if (outcome === "compacted") await Promise.race([completed, waitMs(compactEventWaitMs)]);
      const ac = st.activeCompaction;
      st.activeCompaction = null;
      st.changedSinceCompact = false;
      st.compacting = false;
      st.compactingStartedAt = 0;
      st.ownCompacting = false;
      st.compactReason = null;
      saveState();
      log({ kind: outcome === "compacted" ? "compacted" : "compact-nothing", reason, tokensRemoved: res.tokensRemoved, messagesRemoved: res.messagesRemoved, cliVersion });
      return {
        outcome,
        summary: outcome === "compacted" ? `compacted (${reason}); ${res.tokensRemoved} tokens removed.` : `nothing to compact (${reason}).`,
        cancelled: Boolean(ac?.cancelled),
        supersededByHuman: Boolean(ac?.supersededByHuman),
      };
    } catch (err) {
      return fail(String(err?.message ?? err));
    } finally {
      clearTimeout(slow);
      stopListening.abort();
      if (st.ownCompacting) {
        st.compacting = false;
        st.compactingStartedAt = 0;
        st.ownCompacting = false;
        st.activeCompaction = null;
        st.compactReason = null;
        saveState();
      }
    }
  }

  // Settles an in-flight compaction started by the previous extension process
  // before a reload (observed via live session.compaction_complete or tail replay).
  async function finishAdoptedCompaction(d) {
    const ac = st.activeCompaction;
    if (!ac || !ac.adopted) return;
    clearAdoptedTimers();
    st.activeCompaction = null;
    st.compacting = false;
    st.compactingStartedAt = 0;
    st.compactReason = null;
    const outcome = compactOutcome({
      success: d?.success,
      aborted: d?.outcome === "aborted",
      cancelled: d?.outcome === "cancelled",
      tokensRemoved: d?.tokensRemoved ?? 0,
    });
    let summary;
    if (outcome === "failed") {
      const detail = d?.error ?? d?.failureReason ?? d?.outcome ?? "unknown";
      log({ kind: "compact-failed", reason: ac.reason, detail, cliVersion, adopted: true });
      note(`automatic compaction failed (${detail}) on Copilot CLI ${cliVersion}. Run /compact yourself.`, "warning");
      playBeep();
      summary = `compaction failed (${detail}).`;
    } else {
      st.changedSinceCompact = false;
      const tokensRemoved = d?.tokensRemoved ?? 0;
      const messagesRemoved = d?.messagesRemoved ?? 0;
      log({ kind: outcome === "compacted" ? "compacted" : "compact-nothing", reason: ac.reason, tokensRemoved, messagesRemoved, cliVersion, adopted: true });
      summary = outcome === "compacted" ? `compacted (${ac.reason}); ${tokensRemoved} tokens removed.` : `nothing to compact (${ac.reason}).`;
    }
    saveState();
    await runPostAction(ac.action, { outcome, summary, cancelled: ac.cancelled, supersededByHuman: ac.supersededByHuman });
  }

  function armAdoptedWatchdog() {
    clearAdoptedTimers();
    const ac = st.activeCompaction;
    if (!ac || !ac.adopted) return;
    const elapsed = Math.max(0, nowMs() - (ac.startedAt || nowMs()));
    if (elapsed < compactSlowMs) {
      const t = setTimeout(() => {
        if (st.activeCompaction?.id !== ac.id) return;
        log({ kind: "compact-slow", reason: ac.reason, afterSeconds: compactSlowMs / 1000, adopted: true });
        note(`compaction still running after ${compactSlowMs / 1000}s; waiting for Copilot to finish it.`);
      }, compactSlowMs - elapsed);
      adoptedTimers.push(t);
    }
    const remainingWatchdog = Math.max(1_000, compactWatchdogMs - elapsed);
    const w = setTimeout(() => {
      if (st.activeCompaction?.id !== ac.id) return;
      finishAdoptedCompaction({ success: false, error: "timed out waiting for compaction_complete after reload" })
        .catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) }));
    }, remainingWatchdog);
    adoptedTimers.push(w);
  }

  function skipCompaction(reason) {
    log({ kind: "compact-skipped", reason });
    return { outcome: "skipped", summary: `nothing new since the last compaction, so none ran (${reason}).`, cancelled: false, supersededByHuman: false };
  }

  function requestCompaction(reason, action) {
    st.pendingCompact = { reason, action };
    saveState();
  }

  function startPendingCompaction() {
    if (!st.pendingCompact) return;
    const { reason, action } = st.pendingCompact;
    st.pendingCompact = null;
    saveState();
    const done = st.changedSinceCompact ? compact(reason, action) : Promise.resolve(skipCompaction(reason));
    done.then((result) => runPostAction(action, result))
      .catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) }));
  }

  function breakAndCompact(command, action, then = "") {
    if (action === "exit" && st.activeCompaction?.action === "exit" && !st.activeCompaction.cancelled) {
      return note("/break:exit compaction is already running; Copilot CLI will exit once it completes.");
    }
    st.paused = true;
    requestCompaction(command, action);
    log({ kind: command.replace(":", "-") });
    const waiting = st.turnActive || st.compacting || st.ownCompacting;
    note(`/${command} received; ${waiting ? "compaction will run when the current work ends" : "compacting now"}${then}.`);
  }

  return {
    requestCompaction,
    startPendingCompaction,
    breakAndCompact,
    finishAdoptedCompaction,
    armAdoptedWatchdog,
    clearAdoptedTimers,
  };
}
