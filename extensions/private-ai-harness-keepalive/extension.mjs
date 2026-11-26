// private-ai-harness keepalive — GitHub Copilot CLI extension.
//
// Keeps the main session's prompt cache warm while you are away, so your next
// message pays a cache read instead of a full cache rebuild. The harness plugin
// is loaded live from its checkout, and Copilot loads plugin extensions from
// extensions/, so there is no install step.
//
// When: one short message at (cacheExpiresAt − lead) whenever the main agent is
// between turns, including while background agents or shells run. Expiry,
// context size and prices come from each main-agent `assistant.usage` event.
//
// Stop rule (ski rental): stop once keepalive spend + the next keepalive would
// exceed min(cap, rebuild saved), where rebuild saved = context × (cache-write −
// cache-read price). Then compact and wait for your next message, which resets
// the spend.
//
// Mid-turn: a turn stays open while a tool blocks, and no message can reach the
// model until the tool returns. So a main-agent pre-tool hook caps sync bash
// `initial_wait` and read_bash `delay` at (expiry − now − lead), and moves a
// sync `task` subagent to background when the cache would expire first. The
// agent's next poll is a cache read instead of a full rebuild.
//
// Compaction is skipped when nothing but keepalives ran since the last one
// (yours or ours), and never starts while another is running. A manual /compact
// pauses keepalives until your next message, like /break:long.
//
// Commands: /break:long  compact now; keepalives pause until you type again.
//           /break:off   no keepalives or wait capping for the rest of this session.
//           Copilot CLI may print "No client found for command" even though the
//           command ran (github/copilot-cli#5412); each handler logs its own receipt.
// Config:   PRIVATE_AI_HARNESS_KEEPALIVE=off disables the extension.
//           Cap, lead, and a shorter test TTL: PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD,
//           PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS and
//           PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS, or ~/.private-ai-harness/
//           keepalive.json {"capUsd": 1, "leadSeconds": 30, "ttlSeconds": 60}.
//           ttlSeconds only ever shortens the real cache lifetime.
//           Experiment arm: PRIVATE_AI_HARNESS_KEEPALIVE_ARM or {"arm": "control"}.
//           "challenger" (default) runs keepalives; "control" only measures: it runs
//           the same decisions in shadow (shadow-send / shadow-stop), sends nothing,
//           caps no waits and never compacts. The arm is fixed when a session joins.
// Measure:  every human message that arrives between turns logs a "return" with
//           the first reply's real cache-read/write tokens, cost, model and prices,
//           plus the keepalives (or shadow keepalives) of the away period.
// Log:      ~/.private-ai-harness/keepalive.jsonl
// Report:   node extension.mjs --report [--json] [log path]
// Selftest: node extension.mjs --selftest
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "agent-keepalive";
const TAG = "[keepalive]";
const PROMPT = `${TAG} Cache keepalive while the user is away. Reply with exactly: ok. ` +
  `If a task_complete tool is available, call it with summary "ok (keepalive)". Call no other tools.`;
const COMPACT_INSTRUCTIONS = "The user stepped away. Preserve open tasks, agreed decisions, " +
  "file paths, commands, and the next step so work resumes without re-explaining.";
const DEFAULTS = Object.freeze({ capUsd: 1, leadSeconds: 30, ttlSeconds: null, arm: "challenger" });
const ARMS = Object.freeze(["challenger", "control"]);
// Blocking-wait arguments per tool, with the tool's own minimum and default (seconds).
const WAIT_ARGS = Object.freeze({
  bash: { key: "initial_wait", min: 30, fallback: 30 },
  read_bash: { key: "delay", min: 1, fallback: 0 },
});
// A sync subagent's run time is unknown. Below this much cache life (Claude's
// 5-minute cache) it likely outlives the cache; above it (GPT's 30 minutes) the
// extra background round trip is not worth it.
const TASK_BACKGROUND_BELOW_MS = 10 * 60_000;
// An autopilot continuation can follow a turn end; never fire right after one.
const MIN_QUIET_MS = 15_000;
// Copilot compactions take 30-80s and finish even when slow, so this only
// reports; it never fails one (a false failure led to a second, manual /compact).
const COMPACT_SLOW_MS = 90_000;
const CONFIG_REFRESH_MS = 15_000;
const NANO_AIU_PER_USD = 1e11;
const HOME = join(homedir(), ".private-ai-harness");
const LOG_FILE = join(HOME, "keepalive.jsonl");
const CONFIG_FILE = join(HOME, "keepalive.json");
const OFF_DIR = join(HOME, "keepalive-off");
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ── Pure decision logic (covered by --selftest) ───────────────────────────────

export function tokenPrices(copilotUsage) {
  const prices = { read: null, write: null };
  for (const d of copilotUsage?.tokenDetails ?? []) {
    if (!(d?.batchSize > 0) || typeof d.costPerBatch !== "number") continue;
    const usdPerToken = d.costPerBatch / d.batchSize / NANO_AIU_PER_USD;
    if (d.tokenType === "cache_read") prices.read = usdPerToken;
    if (d.tokenType === "cache_write") prices.write = usdPerToken;
  }
  return prices;
}

export function callCostUsd(copilotUsage) {
  if (typeof copilotUsage?.totalNanoAiu === "number") return copilotUsage.totalNanoAiu / NANO_AIU_PER_USD;
  const details = copilotUsage?.tokenDetails;
  if (!Array.isArray(details)) return null;
  const nano = details.reduce((sum, d) => sum + (d.batchSize > 0 ? d.tokenCount * d.costPerBatch / d.batchSize : 0), 0);
  return nano / NANO_AIU_PER_USD;
}

export function stopLimitUsd({ context, prices, capUsd }) {
  if (!(context > 0) || prices.read == null || prices.write == null) return null;
  return Math.min(capUsd, context * (prices.write - prices.read));
}

export function nextCostUsd({ context, prices, lastKeepaliveUsd }) {
  if (lastKeepaliveUsd > 0) return lastKeepaliveUsd;
  if (!(context > 0) || prices.read == null) return null;
  return context * prices.read;
}

// Returns "wait" | "missed" | "no-price" | "stop" | "send".
export function decide(s) {
  if (s.off || s.paused || s.sending) return "wait";
  if (!s.expiresAtMs || s.expiresAtMs === s.handledExpiryMs) return "wait";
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
  return { spent: spent + next, keepaliveTurnUsd: next, expiresAtMs: now + ttlMs };
}

// Returns { kind, args } when a main-agent tool call would block past the cache
// expiry, else null. No note goes with it: hook additionalContext arrives as a
// steering message, which interrupts read_bash at once and looks like human input.
// The tools' own results already say "still running" or "started in background".
export function shortenBlockingWait({ toolName, toolArgs, remainingMs, leadMs }) {
  if (!(remainingMs > 0) || !toolArgs || typeof toolArgs !== "object") return null;
  if (toolName === "task") {
    if ((toolArgs.mode ?? "sync") !== "sync" || remainingMs >= TASK_BACKGROUND_BELOW_MS) return null;
    return { kind: "to-background", args: { ...toolArgs, mode: "background" } };
  }
  const spec = WAIT_ARGS[toolName];
  if (!spec || (toolName === "bash" && (toolArgs.mode ?? "sync") !== "sync")) return null;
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

// A finished /compact means the user is stepping away; the summary turn would
// otherwise re-arm keepalives on a fresh cache. Automatic compactions
// (threshold, context limit, memory, model switch) run mid-work and don't pause.
export function pausesAfterCompaction({ type, data }) {
  return type === "session.compaction_complete" && data?.success === true && data?.trigger === "manual";
}

export function loadConfig(env = {}, fileText = null) {
  let file = {};
  try { file = fileText ? JSON.parse(fileText) ?? {} : {}; } catch { file = {}; }
  const pick = (envKey, fileKey, fallback, min, max) => {
    const raw = env[envKey] ?? file[fileKey];
    const n = Number(raw);
    return raw != null && raw !== "" && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    enabled: String(env.PRIVATE_AI_HARNESS_KEEPALIVE ?? "").toLowerCase() !== "off",
    capUsd: pick("PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD", "capUsd", DEFAULTS.capUsd, 0, 1000),
    leadSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS", "leadSeconds", DEFAULTS.leadSeconds, 1, 3600),
    ttlSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS", "ttlSeconds", DEFAULTS.ttlSeconds, 1, 86_400),
    arm: ARMS.find((a) => a === String(env.PRIVATE_AI_HARNESS_KEEPALIVE_ARM ?? file.arm ?? "").toLowerCase()) ?? DEFAULTS.arm,
  };
}

// What the human's first reply after an away period actually cost. A warm cache
// mostly reads; a cold one rewrites the context. avoidedUsd is the rebuild a warm
// return skipped, rebuildUsd the rebuild a cold return paid, both at this call's
// write − read price spread.
export function returnRecord({ away, usage, prices }) {
  const read = usage?.cacheReadTokens ?? 0;
  const write = usage?.cacheWriteTokens ?? 0;
  const spread = prices?.read != null && prices?.write != null ? prices.write - prices.read : null;
  return {
    ...away,
    model: usage?.model ?? null,
    warm: read + write > 0 ? read >= write : null,
    cacheReadTokens: read,
    cacheWriteTokens: write,
    inputTokens: usage?.inputTokens ?? null,
    costUsd: callCostUsd(usage?.copilotUsage),
    avoidedUsd: spread == null ? null : read * spread,
    rebuildUsd: spread == null ? null : write * spread,
    ttftMs: usage?.timeToFirstTokenMs ?? null,
    prices: { read: prices?.read ?? null, write: prices?.write ?? null },
  };
}

// Per-arm savings from the log. A return is attributed to keepalives when at
// least one (shadow) keepalive ran while the human was away: each fires only
// near expiry, so without it the cache would have gone cold.
//   challenger: saved = rebuilds skipped on attributed warm returns; spent = real keepalive cost.
//   control:    saved = rebuilds paid on attributed cold returns the shadow run had
//               not given up on; spent = estimated shadow keepalive cost. A projection.
// Sessions without an arm (older extension) or with a test TTL are left out.
export function summarize(events) {
  const sessions = new Map();
  for (const e of events) {
    if (!e?.session) continue;
    if (!sessions.has(e.session)) sessions.set(e.session, []);
    sessions.get(e.session).push(e);
  }
  const arms = {};
  for (const [id, es] of sessions) {
    const joined = es.find((e) => e.kind === "joined");
    if (!ARMS.includes(joined?.arm) || joined.ttlSeconds) continue;
    const a = (arms[joined.arm] ??= {
      sessions: 0, from: null, to: null, returns: 0, warm: 0, cold: 0, keepalives: 0,
      attributed: 0, attributedMisses: 0, savedUsd: 0, spentUsd: 0, coldRebuildUsd: 0, models: {},
    });
    a.sessions += 1;
    let open = null;
    for (const e of es) {
      if (e.at && (!a.from || e.at < a.from)) a.from = e.at;
      if (e.at && (!a.to || e.at > a.to)) a.to = e.at;
      if (e.kind === "send" || e.kind === "shadow-send") {
        a.keepalives += 1;
        open = (e.spent ?? 0) + (e.next ?? 0);
      }
      if (e.kind !== "return") continue;
      open = null;
      a.returns += 1;
      a.spentUsd += e.keepaliveUsd ?? 0;
      if (e.model) a.models[e.model] = (a.models[e.model] ?? 0) + 1;
      if (e.warm === true) a.warm += 1;
      if (e.warm === false) { a.cold += 1; a.coldRebuildUsd += e.rebuildUsd ?? 0; }
      if (!(e.keepalives > 0) || e.warm == null) continue;
      const saved = joined.arm === "challenger" ? (e.warm ? e.avoidedUsd : null) : (!e.warm && !e.stopped ? e.rebuildUsd : null);
      if (saved == null) { a.attributedMisses += 1; continue; }
      a.attributed += 1;
      a.savedUsd += saved;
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

// ── Runtime ───────────────────────────────────────────────────────────────────

const usd = (x) => (x == null ? "?" : `$${x.toFixed(3)}`);
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

// Copilot CLI 1.0.113 renamed the bundled SDK alias from @github to @microsoft
// without keeping the old name, so accept either.
const SDK_EXTENSION_SPECIFIERS = ["@microsoft/copilot-sdk/extension", "@github/copilot-sdk/extension"];

function resolveSdkExtension() {
  for (const specifier of SDK_EXTENSION_SPECIFIERS) {
    try { return import.meta.resolve(specifier); } catch { /* try the next alias */ }
  }
  throw new Error(`Copilot SDK not found under ${SDK_EXTENSION_SPECIFIERS.join(" or ")}`);
}

function detectCliVersion() {
  try {
    return resolveSdkExtension().match(/\/(\d+\.\d+\.\d+[^/]*)\/copilot-sdk\//)?.[1] ?? "unknown";
  } catch { return "unknown"; }
}

function beep() {
  try {
    const child = spawn("bash", [join(REPO_ROOT, "scripts", "hook-beep.sh")], { stdio: ["pipe", "ignore", "ignore"], detached: true });
    child.on("error", () => {});
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ hook_event_name: "Notification" }));
    child.unref();
  } catch { /* sound is best-effort */ }
}

async function main() {
  const { joinSession } = await import(resolveSdkExtension());
  let sessionId = null;
  const log = (entry) => {
    try {
      mkdirSync(HOME, { recursive: true });
      appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), session: sessionId, ...entry }) + "\n");
    } catch { /* logging is best-effort */ }
  };

  let config = loadConfig(process.env, readText(CONFIG_FILE));
  let configReadAt = Date.now();
  if (!config.enabled) {
    const session = await joinSession({});
    sessionId = session.sessionId;
    log({ kind: "disabled" });
    return;
  }

  const cliVersion = detectCliVersion();
  const arm = config.arm;
  const shadow = arm === "control";
  const st = {
    expiresAtMs: null, handledExpiryMs: null, betweenTurns: false, lastTurnEnd: 0,
    realExpiresAtMs: null, ttlMs: null, model: null, away: null, stopped: false, compactedAway: false,
    context: 0, prices: { read: null, write: null },
    spent: 0, count: 0, inKeepalive: false, keepaliveTurnUsd: 0,
    paused: false, off: false, sending: false, pendingCompact: null, compacting: false, changedSinceCompact: true,
  };
  let session;

  const note = (message, level = "info") => { session.log(`keepalive: ${message}`, { level }).catch(() => {}); };

  function compact(reason) {
    const api = session.rpc?.history;
    const fail = (detail) => {
      log({ kind: "compact-failed", reason, detail, cliVersion });
      note(`automatic compaction failed (${detail}) on Copilot CLI ${cliVersion}. Run /compact yourself.`, "warning");
      beep();
    };
    if (typeof api?.compact !== "function") return fail("history.compact is not available");
    st.compacting = true;
    const slow = setTimeout(() => {
      log({ kind: "compact-slow", reason, afterSeconds: COMPACT_SLOW_MS / 1000 });
      note(`compaction still running after ${COMPACT_SLOW_MS / 1000}s; waiting for Copilot to finish it.`);
    }, COMPACT_SLOW_MS);
    api.compact({ customInstructions: COMPACT_INSTRUCTIONS, trigger: "manual" })
      .then((res) => {
        const outcome = compactOutcome(res);
        if (outcome === "failed") {
          const { success, aborted, cancelled, tokensRemoved } = res ?? {};
          return fail(`unexpected result ${JSON.stringify({ success, aborted, cancelled, tokensRemoved })}`);
        }
        st.changedSinceCompact = false;
        log({ kind: outcome === "compacted" ? "compacted" : "compact-nothing", reason, tokensRemoved: res.tokensRemoved, messagesRemoved: res.messagesRemoved, cliVersion });
        note(outcome === "compacted"
          ? `compacted (${reason}); ${res.tokensRemoved} tokens removed. Keepalives resume after your next message.`
          : `nothing to compact (${reason}). Keepalives resume after your next message.`);
      }, (err) => fail(String(err?.message ?? err)))
      .finally(() => { clearTimeout(slow); st.compacting = false; });
  }

  function onEvent(e) {
    if (e.agentId) return; // subagent calls never refresh the main session's cache
    const d = e.data ?? {};
    st.changedSinceCompact = changedSinceCompaction(st.changedSinceCompact, { type: e.type, data: d, inKeepalive: st.inKeepalive });
    switch (e.type) {
      case "session.compaction_start":
        st.compacting = true;
        break;
      case "session.compaction_complete":
        st.compacting = false;
        if (d.success === true && st.betweenTurns) st.compactedAway = true;
        if (pausesAfterCompaction({ type: e.type, data: d }) && !st.paused) {
          st.paused = true;
          log({ kind: "manual-compact-pause" });
          note("paused after /compact. Keepalives resume after your next message.");
        }
        break;
      case "assistant.turn_start":
        st.betweenTurns = false;
        break;
      case "assistant.turn_end":
        st.betweenTurns = true;
        st.lastTurnEnd = Date.now();
        break;
      case "assistant.usage": {
        const expires = Date.parse(d.cacheExpiresAt ?? "");
        if (Number.isFinite(expires)) {
          st.realExpiresAtMs = expires;
          st.expiresAtMs = effectiveExpiryMs(expires, Date.now(), config.ttlSeconds);
          st.ttlMs = st.expiresAtMs - Date.now();
        }
        if (d.model) st.model = d.model;
        if (d.inputTokens > 0) st.context = d.inputTokens;
        const p = tokenPrices(d.copilotUsage);
        if (p.read != null) st.prices.read = p.read;
        if (p.write != null) st.prices.write = p.write;
        if (st.inKeepalive) {
          const cost = callCostUsd(d.copilotUsage);
          if (cost != null) { st.spent += cost; st.keepaliveTurnUsd += cost; }
        }
        if (st.away && (d.initiator ?? "user") === "user" && d.interactionType !== "conversation-compaction") {
          log({ kind: "return", ...returnRecord({ away: st.away, usage: d, prices: st.prices }) });
          st.away = null;
        }
        break;
      }
      case "user.message": {
        st.inKeepalive = d.source === SOURCE;
        if (!isHumanMessage(d)) { st.away = null; break; }
        const now = Date.now();
        st.away = st.betweenTurns && st.lastTurnEnd > 0 ? {
          arm, awayMs: now - st.lastTurnEnd,
          expectedWarm: st.realExpiresAtMs ? now < st.realExpiresAtMs : null,
          keepalives: st.count, keepaliveUsd: st.spent, stopped: st.stopped,
          compacted: st.compactedAway, context: st.context,
        } : null;
        Object.assign(st, { spent: 0, count: 0, keepaliveTurnUsd: 0, paused: false, stopped: false, compactedAway: false });
        break;
      }
    }
  }

  async function tick() {
    const now = Date.now();
    if (now - configReadAt >= CONFIG_REFRESH_MS) {
      config = loadConfig(process.env, readText(CONFIG_FILE));
      configReadAt = now;
    }
    if (st.compacting) return;
    if (st.pendingCompact && st.betweenTurns) {
      const reason = st.pendingCompact;
      st.pendingCompact = null;
      if (st.changedSinceCompact) return compact(reason);
      log({ kind: "compact-skipped", reason });
      note(`nothing new since the last compaction, so none ran (${reason}). Keepalives resume after your next message.`);
      return;
    }
    const limit = stopLimitUsd({ context: st.context, prices: st.prices, capUsd: config.capUsd });
    const next = nextCostUsd({ context: st.context, prices: st.prices, lastKeepaliveUsd: st.count > 0 ? st.keepaliveTurnUsd : null });
    const action = decide({ ...st, now, leadMs: config.leadSeconds * 1000, limit, next });
    if (action === "wait") return;
    st.handledExpiryMs = st.expiresAtMs;
    const detail = { arm, model: st.model, context: st.context, spent: st.spent, next, limit, count: st.count, expiresAt: new Date(st.expiresAtMs).toISOString() };
    if (action === "missed" || action === "no-price") {
      log({ kind: action, ...detail, prices: st.prices });
      return;
    }
    if (action === "stop") {
      st.paused = true;
      st.stopped = true;
      log({ kind: shadow ? "shadow-stop" : "stop", ...detail });
      if (shadow) {
        if (st.count > 0) note(`control arm: would stop after ${st.count} keepalive(s) at ~${usd(st.spent)}. Nothing sent.`);
      } else if (st.count > 0) {
        note(`stopping after ${st.count} keepalive(s): ${usd(st.spent)} spent, next ${usd(next)} would pass ${usd(limit)}. Compacting.`);
        st.pendingCompact = "keepalive limit";
      }
      return;
    }
    st.count += 1;
    if (shadow) {
      Object.assign(st, shadowKeepalive({ spent: st.spent, next, now, ttlMs: st.ttlMs }));
      log({ kind: "shadow-send", ...detail, count: st.count });
      note(`control arm: would send keepalive ${st.count} · ~${usd(st.spent)} · stop at ${usd(limit)}. Nothing sent.`);
      return;
    }
    st.keepaliveTurnUsd = 0;
    st.sending = true;
    log({ kind: "send", ...detail, count: st.count });
    note(`${st.count} · ${usd(st.spent)} spent · next ~${usd(next)} · stop at ${usd(limit)}`);
    try {
      await session.send({ prompt: PROMPT, source: SOURCE });
    } catch (err) {
      log({ kind: "send-error", detail: String(err?.message ?? err) });
    } finally {
      st.sending = false;
    }
  }

  function onPreToolUse(input) {
    if (input.agentId || st.off || shadow || st.expiresAtMs == null) return;
    const r = shortenBlockingWait({
      toolName: input.toolName, toolArgs: input.toolArgs,
      remainingMs: st.expiresAtMs - Date.now(), leadMs: config.leadSeconds * 1000,
    });
    if (!r) return;
    log({ kind: r.kind, tool: input.toolName, from: input.toolArgs, to: r.args, expiresAt: new Date(st.expiresAtMs).toISOString() });
    return { modifiedArgs: r.args };
  }

  session = await joinSession({
    hooks: {
      onPreToolUse: (input) => {
        try { return onPreToolUse(input); } catch (err) { log({ kind: "hook-error", detail: String(err?.message ?? err) }); }
      },
    },
    commands: [
      {
        name: "break:long",
        description: "Compact now and pause cache keepalives until your next message",
        handler: () => {
          st.paused = true;
          st.pendingCompact = "break:long";
          log({ kind: "break-long" });
          note(st.betweenTurns ? "/break:long received; compacting now." : "/break:long received; compaction will run when the current turn ends.");
        },
      },
      {
        name: "break:off",
        description: "Stop cache keepalives and wait capping for the rest of this session",
        handler: () => {
          st.off = true;
          try {
            mkdirSync(OFF_DIR, { recursive: true });
            writeFileSync(join(OFF_DIR, session.sessionId), new Date().toISOString() + "\n");
          } catch { /* the in-memory flag still holds for this process */ }
          log({ kind: "break-off" });
          note("/break:off received; off for the rest of this session.");
        },
      },
    ],
  });
  sessionId = session.sessionId;
  st.off = existsSync(join(OFF_DIR, sessionId));
  const compactApi = typeof session.rpc?.history?.compact;
  log({ kind: "joined", cliVersion, arm, off: st.off, compactApi, capUsd: config.capUsd, leadSeconds: config.leadSeconds, ttlSeconds: config.ttlSeconds });
  if (shadow) note("control arm: measuring only. No keepalives, wait capping or automatic compaction this session.");
  if (compactApi !== "function") {
    note(`history.compact is missing on Copilot CLI ${cliVersion}; /break:long and the keepalive limit will ask you to run /compact.`, "warning");
  }

  session.on((e) => { try { onEvent(e); } catch (err) { log({ kind: "event-error", detail: String(err?.message ?? err) }); } });
  let ticking = false;
  setInterval(() => {
    if (ticking) return;
    ticking = true;
    tick().catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) })).finally(() => { ticking = false; });
  }, 1_000);
}

// ── Selftest ──────────────────────────────────────────────────────────────────

function selftest() {
  const failures = [];
  let total = 0;
  const check = (name, cond) => { total += 1; if (!cond) failures.push(name); };
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // Opus 5.5 on Copilot, per token: cache read $0.20/M, cache write $5/M (measured 2026-10-30).
  const detail = (tokenType, tokenCount, usdPerMillion) =>
    ({ tokenType, tokenCount, batchSize: 1_000_000, costPerBatch: usdPerMillion * NANO_AIU_PER_USD });
  const usage = { totalNanoAiu: 4_198_960_000, tokenDetails: [detail("input", 4, 4), detail("cache_read", 193_218, 0.2), detail("cache_write", 166, 5), detail("output", 125, 20)] };
  const prices = tokenPrices(usage);

  check("prices: cache read per token", near(prices.read, 0.2e-6));
  check("prices: cache write per token", near(prices.write, 5e-6));
  check("prices: missing details give nulls", tokenPrices(undefined).read === null && tokenPrices({}).write === null);
  check("cost: totalNanoAiu converts to USD", near(callCostUsd(usage), 0.0419896));
  check("cost: falls back to token details", Math.abs(callCostUsd({ tokenDetails: usage.tokenDetails }) - 0.0419896) < 1e-5);
  check("cost: no usage gives null", callCostUsd(undefined) === null);

  check("limit: rebuild saved below cap", Math.abs(stopLimitUsd({ context: 193_218, prices, capUsd: 1 }) - 0.92745) < 1e-4);
  check("limit: cap binds for large context", stopLimitUsd({ context: 400_000, prices, capUsd: 1 }) === 1);
  check("limit: unknown write price gives null", stopLimitUsd({ context: 1000, prices: { read: 1e-7, write: null }, capUsd: 1 }) === null);
  check("next: uses last keepalive cost", nextCostUsd({ context: 1, prices, lastKeepaliveUsd: 0.05 }) === 0.05);
  check("next: estimates from context first", near(nextCostUsd({ context: 100_000, prices, lastKeepaliveUsd: null }), 0.02));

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

  let spent = 0;
  let sends = 0;
  while (decide({ ...base, spent, next: 0.042, limit: 0.92745 }) === "send") { spent += 0.042; sends += 1; }
  check("ski rental: 22 keepalives at 193k context, then stop", sends === 22);

  // Control arm over time: tick each second, as the runtime does, from the first
  // expiry until the shadow run stops. It must send as many as the limit allows.
  let sim = { ...base, expiresAtMs: 1_300_000, spent: 0, count: 0, keepaliveTurnUsd: 0 };
  let shadowSends = 0;
  let outcome = "wait";
  for (let now = base.now; now < base.now + 6 * 3600_000 && outcome !== "stop"; now += 1000) {
    const next = nextCostUsd({ context: 193_218, prices, lastKeepaliveUsd: sim.count > 0 ? sim.keepaliveTurnUsd : null });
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

  check("compact: success", compactOutcome({ success: true, tokensRemoved: 10 }) === "compacted");
  check("compact: success removing nothing is not a failure", compactOutcome({ success: true, tokensRemoved: 0 }) === "nothing");
  check("compact: aborted, cancelled, unsuccessful or missing fail",
    [{ success: true, aborted: true, tokensRemoved: 1 }, { success: true, cancelled: true, tokensRemoved: 1 },
      { success: false, tokensRemoved: 5 }, undefined].every((r) => compactOutcome(r) === "failed"));

  // Real sequence (2026-11-05): manual /compact, keepalive turns, then /break:long compacted again for 4k tokens.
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
  check("pause: automatic, failed or untagged compactions don't",
    ["threshold", "context_limit_retry", "memory_pressure", "model_switch", undefined]
      .every((trigger) => !pausesAfterCompaction(complete({ success: true, trigger }))) &&
    !pausesAfterCompaction(complete({ success: false, trigger: "manual" })) &&
    !pausesAfterCompaction({ type: "session.compaction_start", data: { trigger: "manual" } }));

  const cfg = loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD: "0.5" }, '{"capUsd": 2, "leadSeconds": 60}');
  check("config: env beats file, file beats default", cfg.capUsd === 0.5 && cfg.leadSeconds === 60 && cfg.enabled);
  check("config: invalid values fall back", loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS: "0" }, "not json").leadSeconds === 30);
  check("config: ttl override from env or file, unset by default",
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS: "60" }).ttlSeconds === 60 &&
    loadConfig({}, '{"ttlSeconds": 90}').ttlSeconds === 90 && loadConfig({}).ttlSeconds === null);

  check("ttl: override shortens expiry", effectiveExpiryMs(300_000, 0, 60) === 60_000);
  check("ttl: override never lengthens expiry", effectiveExpiryMs(30_000, 0, 60) === 30_000);
  check("ttl: unset keeps real expiry", effectiveExpiryMs(300_000, 0, null) === 300_000);

  // Claude: about 290s of cache left when the tool call starts, 30s lead → 260s limit.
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
  check("clamp: other tools and missing args untouched",
    shortenBlockingWait({ ...claude, toolName: "view", toolArgs: { delay: 600 } }) === null &&
    shortenBlockingWait({ ...claude, toolName: "read_bash", toolArgs: undefined }) === null);

  const tk = shortenBlockingWait({ ...claude, toolName: "task", toolArgs: { name: "a", prompt: "p" } });
  check("task: sync subagent moved to background on a short cache",
    tk?.kind === "to-background" && tk.args.mode === "background" && tk.args.prompt === "p");
  check("task: background subagent untouched", shortenBlockingWait({ ...claude, toolName: "task", toolArgs: { mode: "background" } }) === null);
  check("task: long cache keeps sync", shortenBlockingWait({ remainingMs: 1_790_000, leadMs: 30_000, toolName: "task", toolArgs: { mode: "sync" } }) === null);
  check("config: kill switch", !loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE: "OFF" }).enabled);
  check("config: arm defaults to challenger, env beats file, unknown falls back",
    loadConfig({}).arm === "challenger" && loadConfig({}, '{"arm": "control"}').arm === "control" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "Challenger" }, '{"arm": "control"}').arm === "challenger" &&
    loadConfig({ PRIVATE_AI_HARNESS_KEEPALIVE_ARM: "treatment" }).arm === "challenger");

  const away = { arm: "challenger", awayMs: 600_000, keepalives: 2, keepaliveUsd: 0.08, stopped: false };
  const warmRet = returnRecord({ away, prices, usage: { model: "m", cacheReadTokens: 200_000, cacheWriteTokens: 500, copilotUsage: usage } });
  check("return: warm when reads dominate; avoided rebuild at the price spread",
    warmRet.warm === true && near(warmRet.avoidedUsd, 200_000 * 4.8e-6) && warmRet.model === "m" && warmRet.keepalives === 2);
  const coldRet = returnRecord({ away, prices, usage: { cacheReadTokens: 3_000, cacheWriteTokens: 200_000 } });
  check("return: cold when writes dominate; rebuild paid", coldRet.warm === false && near(coldRet.rebuildUsd, 200_000 * 4.8e-6));
  check("return: no cache tokens or prices give nulls",
    returnRecord({ away, prices: { read: null, write: null }, usage: {} }).warm === null &&
    returnRecord({ away, prices: { read: null, write: null }, usage: {} }).avoidedUsd === null);

  const ev = (session, kind, extra = {}) => ({ session, kind, at: "2026-11-01T00:00:00.000Z", ...extra });
  const sum = summarize([
    ev("c1", "joined", { arm: "challenger" }),
    ev("c1", "send", { spent: 0, next: 0.04 }),
    ev("c1", "return", { keepalives: 1, keepaliveUsd: 0.04, warm: true, avoidedUsd: 0.9, at: "2026-11-08T00:00:00.000Z" }),
    ev("c1", "return", { keepalives: 0, keepaliveUsd: 0, warm: true, avoidedUsd: 0.5 }),
    ev("c1", "send", { spent: 0, next: 0.05 }),
    ev("k1", "joined", { arm: "control" }),
    ev("k1", "shadow-send", { spent: 0, next: 0.04 }),
    ev("k1", "return", { keepalives: 1, keepaliveUsd: 0.04, warm: false, rebuildUsd: 0.9, stopped: false }),
    ev("k1", "return", { keepalives: 3, keepaliveUsd: 0.12, warm: false, rebuildUsd: 0.9, stopped: true }),
    ev("t1", "joined", { arm: "challenger", ttlSeconds: 60 }),
    ev("t1", "return", { keepalives: 1, keepaliveUsd: 1, warm: true, avoidedUsd: 9 }),
    ev("old", "send", { spent: 0, next: 1 }),
  ]);
  check("summary: challenger credits only keepalive-attributed warm returns; open run spend counted",
    near(sum.challenger.savedUsd, 0.9) && near(sum.challenger.spentUsd, 0.09) && sum.challenger.attributed === 1 &&
    near(sum.challenger.netUsdPerWeek, 0.81));
  check("summary: control projects cold rebuilds the shadow run would have kept warm",
    near(sum.control.savedUsd, 0.9) && near(sum.control.spentUsd, 0.16) && sum.control.attributedMisses === 1 && sum.control.cold === 2);
  check("summary: test-TTL and pre-measurement sessions excluded", sum.challenger.sessions === 1 && Object.keys(sum).length === 2);

  if (failures.length) {
    console.error(`keepalive selftest: ${failures.length}/${total} failed\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log(`keepalive selftest: ${total}/${total} passed`);
  return 0;
}

function report(args) {
  const path = args.find((a) => !a.startsWith("--")) ?? LOG_FILE;
  const text = readText(path);
  if (text == null) { console.error(`keepalive report: cannot read ${path}`); return 1; }
  const events = text.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
  const arms = summarize(events);
  if (args.includes("--json")) { console.log(JSON.stringify(arms, null, 2)); return 0; }
  if (!Object.keys(arms).length) { console.log(`keepalive report: no measured sessions in ${path} yet.`); return 0; }
  const money = (x) => (x == null ? "n/a" : `$${x.toFixed(2)}`);
  for (const [name, a] of Object.entries(arms)) {
    const projected = name === "control" ? " (projected: what keepalives would have done)" : "";
    console.log(`${name}${projected}: ${a.sessions} sessions, ${a.from?.slice(0, 10)} → ${a.to?.slice(0, 10)}`);
    console.log(`  returns ${a.returns}: ${a.warm} warm, ${a.cold} cold; cold rebuilds paid ${money(a.coldRebuildUsd)}`);
    console.log(`  keepalives ${a.keepalives}, spent ${money(a.spentUsd)}; returns kept warm ${a.attributed}, keepalive runs without a saving ${a.attributedMisses}`);
    console.log(`  saved ${money(a.savedUsd)}, net ${money(a.netUsd)}, net per week ${money(a.netUsdPerWeek)}`);
  }
  return 0;
}

if (process.argv.includes("--selftest")) process.exit(selftest());
else if (process.argv.includes("--report")) process.exit(report(process.argv.slice(2).filter((a) => a !== "--report")));
else await main();
