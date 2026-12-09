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
// the spend. A keepalive that finds the prompt changed (it writes more cache than
// it reads) pays a rebuild your return would have paid anyway: once per away
// period that rebuild is left out of the spend and the next keepalive is
// estimated as a warm read; a second one counts in full.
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
// Commands: /break:long     compact now; keepalives pause until you type again.
//           /break:exit     compact now, and only once that compaction has completed,
//                           exit Copilot CLI (SIGTERM to the parent CLI, which shuts down
//                           gracefully). A failed compaction does not exit.
//           /break:off      no keepalives or wait capping for the rest of this session.
//           /break:savings  keepalive savings over the live window (last 30 days).
//           /break:cleanup  show the event log's disk use; with --confirm, erase the
//                           archive (events older than the live window).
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
//           caps no waits and never compacts; "random" flips a coin per session.
//           The arm is fixed when a session joins.
// Measure:  each away period opens with a "break" event (breakId, arm, why, coin,
//           config version) that tags every decision until the human returns.
//           Decisions log model, expiry and all four token prices; expiries that
//           pass while paused or off log "lapsed". Every human message that arrives
//           between turns logs a "return" with the first reply's real cache tokens,
//           cost, model and prices, plus the away period's (shadow) keepalives.
//           Every finished compaction logs a "compaction" with its real cost.
// Log:      ~/.private-ai-harness/keepalive/{live,archive}/YYYY-MM-DD.jsonl (see
//           ../lib/event-log.mjs): every event has `ns`, nanoseconds since
//           2026-01-01T00:00:00Z. live/ holds the last 30 days; older days move to
//           archive/, which is kept in full until /break:cleanup --confirm. The old
//           single-file log ~/.private-ai-harness/keepalive.jsonl is folded in once.
// Report:   node extension.mjs --report [--json] [--days N] [log file]
// Selftest: node extension.mjs --selftest
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { detectCliVersion, loadJoinSession } from "../lib/copilot-sdk.mjs";
import { DAY_MS, createNsClock, eventNs, formatBytes, msToNs, nsToMs, openEventLog, parseEvents } from "../lib/event-log.mjs";

const SOURCE = "agent-keepalive";
const TAG = "[keepalive]";
const PROMPT = `${TAG} Cache keepalive while the user is away. Reply with exactly: ok. ` +
  `If a task_complete tool is available, call it with summary "ok (keepalive)". Call no other tools.`;
const COMPACT_INSTRUCTIONS = "The user stepped away. Preserve open tasks, agreed decisions, " +
  "file paths, commands, and the next step so work resumes without re-explaining.";
const DEFAULTS = Object.freeze({ capUsd: 1, leadSeconds: 30, ttlSeconds: null, arm: "challenger" });
const ARMS = Object.freeze(["challenger", "control"]);
const ARM_CHOICES = Object.freeze([...ARMS, "random"]);
// The stop rule's own compaction: a cost of the challenger policy, unlike /break:long.
const LIMIT_COMPACT_REASON = "keepalive limit";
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
// How long a finished history.compact call waits for its compaction_complete event.
const COMPACT_EVENT_WAIT_MS = 10_000;
const CONFIG_REFRESH_MS = 15_000;
const NANO_AIU_PER_USD = 1e11;
const LIVE_WINDOW_DAYS = 30;
const HOME = join(homedir(), ".private-ai-harness");
const LOG_DIR = join(HOME, "keepalive");
const LEGACY_LOG_FILE = join(HOME, "keepalive.jsonl");
const CONFIG_FILE = join(HOME, "keepalive.json");
const OFF_DIR = join(HOME, "keepalive-off");
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ── Pure decision logic (covered by --selftest) ───────────────────────────────

const PRICE_KEYS = Object.freeze({ cache_read: "read", cache_write: "write", input: "input", output: "output" });
const EMPTY_PRICES = Object.freeze({ read: null, write: null, input: null, output: null });
const emptyPrices = () => ({ ...EMPTY_PRICES });

// USD per token for each billing category Copilot reports; null when absent.
export function tokenPrices(copilotUsage) {
  const prices = emptyPrices();
  for (const d of copilotUsage?.tokenDetails ?? []) {
    if (!(d?.batchSize > 0) || typeof d.costPerBatch !== "number") continue;
    const key = PRICE_KEYS[d.tokenType];
    if (key) prices[key] = d.costPerBatch / d.batchSize / NANO_AIU_PER_USD;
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

// Price per token to rebuild a cold prompt: cache_write when the model bills
// cache writes (Anthropic, OpenAI), else standard input (implicit caches like
// Gemini that report cache_write = 0 and bill misses at the input rate).
export function rebuildPrice(prices) {
  if (prices?.write > 0) return prices.write;
  if (prices?.write === 0 && prices?.input > 0) return prices.input;
  return null;
}

// Tokens that paid the rebuild price on a call: cacheWriteTokens for explicit
// caches, or uncached input tokens (inputTokens − cacheReadTokens) for implicit
// caches where cache_write is billed at 0 and misses appear in inputTokens.
export function rebuiltTokens(usage, prices) {
  const write = usage?.cacheWriteTokens ?? 0;
  if (prices?.write === 0 && write === 0) {
    return Math.max(0, (usage?.inputTokens ?? 0) - (usage?.cacheReadTokens ?? 0));
  }
  return write;
}

export function stopLimitUsd({ context, prices, capUsd }) {
  const write = rebuildPrice(prices);
  if (!(context > 0) || prices?.read == null || write == null) return null;
  return Math.min(capUsd, Math.max(0, context * (write - prices.read)));
}

export function nextCostUsd({ context, prices, lastKeepaliveUsd }) {
  if (lastKeepaliveUsd > 0) return lastKeepaliveUsd;
  if (!(context > 0) || prices.read == null) return null;
  return context * prices.read;
}

// A keepalive that wrote more cache than it read found the prompt prefix changed
// (a new canvas, tool or instruction), so it paid the rebuild your return would
// have paid anyway. That rebuild is sunk and the cache is warm again: leave it out
// of the stop-rule spend and estimate the next keepalive as a warm read. Only once
// per away period; a second cold keepalive means the cache is not holding, so it
// counts in full and the stop rule trips.
export function settleKeepaliveTurn({ turnUsd, readTokens, writeTokens, forgivenUsd }) {
  if (writeTokens > readTokens && !(forgivenUsd > 0)) return { forgivenUsd: turnUsd, lastKeepaliveUsd: null };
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

// Updates cached model, expiry, context and prices from a main-agent
// assistant.usage event. Returns false when the event is compaction usage
// (which reports pre-compaction context and a soon-invalidated cache expiry).
export function applyUsage(st, data, { now, ttlSeconds }) {
  if (data?.interactionType === "conversation-compaction") return false;
  if (modelChanged(st.model, data?.model)) {
    Object.assign(st, {
      expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, handledExpiryMs: null,
      lastKeepaliveUsd: null, prices: emptyPrices(),
    });
  }
  if (data?.model) st.model = data.model;
  const expires = Date.parse(data?.cacheExpiresAt ?? "");
  if (Number.isFinite(expires)) {
    st.realExpiresAtMs = expires;
    st.expiresAtMs = effectiveExpiryMs(expires, now, ttlSeconds);
    st.ttlMs = st.expiresAtMs - now;
  } else if (data && "cacheExpiresAt" in data && data.cacheExpiresAt == null) {
    st.realExpiresAtMs = null;
    st.expiresAtMs = null;
    st.ttlMs = null;
  }
  if (data?.inputTokens > 0) st.context = data.inputTokens;
  const p = tokenPrices(data?.copilotUsage);
  for (const [k, v] of Object.entries(p)) if (v != null) st.prices[k] = v;
  return true;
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
  const rawArm = env.PRIVATE_AI_HARNESS_KEEPALIVE_ARM ?? file.arm;
  const arm = ARM_CHOICES.find((a) => a === String(rawArm ?? "").toLowerCase());
  return {
    enabled: String(env.PRIVATE_AI_HARNESS_KEEPALIVE ?? "").toLowerCase() !== "off",
    capUsd: pick("PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD", "capUsd", DEFAULTS.capUsd, 0, 1000),
    leadSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_LEAD_SECONDS", "leadSeconds", DEFAULTS.leadSeconds, 1, 3600),
    ttlSeconds: pick("PRIVATE_AI_HARNESS_KEEPALIVE_TTL_SECONDS", "ttlSeconds", DEFAULTS.ttlSeconds, 1, 86_400),
    arm: arm ?? DEFAULTS.arm,
    armSource: !arm ? "default" : env.PRIVATE_AI_HARNESS_KEEPALIVE_ARM != null ? "env" : "file",
  };
}

// Short stable id of the settings that shape decisions, so a log line can be tied
// to the config in force when it was written (the file is re-read every 15s).
export function configVersion({ capUsd, leadSeconds, ttlSeconds, arm }) {
  return createHash("sha256").update(JSON.stringify({ capUsd, leadSeconds, ttlSeconds, arm })).digest("hex").slice(0, 12);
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

// Per-arm savings from the log. A return is attributed to keepalives when at
// least one (shadow) keepalive ran while the human was away: each fires only
// near expiry, so without it the cache would have gone cold.
//   challenger: saved = rebuilds skipped on attributed warm returns; spent = real keepalive
//               cost plus the stop rule's own compactions.
//   control:    saved = rebuilds paid on attributed cold returns the shadow run had
//               not given up on; spent = estimated shadow keepalive cost. A projection.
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
  for (const [id, es] of sessions) {
    const joined = es.find((e) => e.kind === "joined");
    const arm = joined ? joined.arm : es.find((e) => ARMS.includes(e.arm))?.arm;
    if (!ARMS.includes(arm) || joined?.ttlSeconds) continue;
    const a = (arms[arm] ??= {
      sessions: 0, from: null, to: null, returns: 0, warm: 0, cold: 0, keepalives: 0,
      attributed: 0, attributedMisses: 0, savedUsd: 0, spentUsd: 0, compactionUsd: 0, coldRebuildUsd: 0, models: {},
    });
    a.sessions += 1;
    let open = null;
    for (const e of es) {
      if (e.at && (!a.from || e.at < a.from)) a.from = e.at;
      if (e.at && (!a.to || e.at > a.to)) a.to = e.at;
      if (e.kind === "break" && open != null) {
        a.spentUsd += open;
        open = null;
      }
      if (e.kind === "compaction" && e.reason === LIMIT_COMPACT_REASON) {
        a.compactionUsd += e.costUsd ?? 0;
        a.spentUsd += e.costUsd ?? 0;
      }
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
      const saved = arm === "challenger" ? (e.warm ? e.avoidedUsd : null) : (!e.warm && !e.stopped ? e.rebuildUsd : null);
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

// ── Commands and reports (pure; covered by --selftest) ───────────────────────

const money = (x, digits = 2) => (x == null ? "n/a" : `${x < 0 ? "−" : ""}$${Math.abs(x).toFixed(digits)}`);
const day = (iso) => iso?.slice(0, 10) ?? "?";
const average = (total, n) => (n > 0 ? total / n : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Rows of [label, value, how] as aligned columns; a null row is a blank line.
// Copilot's timeline renders Markdown, so keep each line's indent under 4 spaces
// (more makes a code block), and start no line with a list marker (+ - * 1.) or
// "word:" (rendered as a link); arithmetic signs go in the value column.
export function alignRows(rows, indent = "  ") {
  const present = rows.filter(Boolean);
  const columns = Math.max(...present.map((row) => row.length));
  const widths = Array.from({ length: columns - 1 }, (_, i) => Math.max(...present.map((row) => String(row[i] ?? "").length)));
  return rows.map((row) => {
    if (!row) return "";
    // First column left-aligned, middle columns right-aligned, the last free text.
    const cells = widths.map((width, i) => (i === 0 ? String(row[i] ?? "").padEnd(width) : String(row[i] ?? "").padStart(width)));
    const note = row[columns - 1];
    return `${indent}${cells.join("  ")}${note ? `    ${note}` : ""}`;
  });
}

// One arm's block: counts, then saved − spent = net with the arithmetic shown.
function formatArm(name, a) {
  const projected = name === "control";
  const keepaliveUsd = a.spentUsd - a.compactionUsd;
  const days = a.from && a.to ? (Date.parse(a.to) - Date.parse(a.from)) / DAY_MS : 0;
  const perReturn = average(a.savedUsd, a.attributed);
  const perKeepalive = average(keepaliveUsd, a.keepalives);
  const title = projected ? "control arm · projected, keepalives simulated but never sent" : "challenger arm · keepalives sent";
  return [
    `${title} · ${plural(a.sessions, "session")} · ${day(a.from)} → ${day(a.to)}`,
    "",
    ...alignRows([
      ["Returns after a break", `${a.returns}`, `${a.warm} warm, ${a.cold} cold`],
      ["Cold rebuilds paid", money(a.coldRebuildUsd), a.cold ? `cache rewritten on the ${plural(a.cold, "cold return")}` : ""],
      [projected ? "Would have kept warm" : "Kept warm by keepalives", `${a.attributed}`,
        a.attributedMisses ? `${plural(a.attributedMisses, "other break")} had keepalives but no saving` : ""],
      null,
      ["Saved", money(a.savedUsd), perReturn == null ? "no return kept warm yet"
        : `${plural(a.attributed, "return")} × ${money(perReturn, 3)} average rebuild ${projected ? "paid that keepalives would avoid" : "avoided"}`],
      ["Spent", `− ${money(a.spentUsd)}`, `${plural(a.keepalives, "keepalive")} × ${money(perKeepalive, 3)} = ${money(keepaliveUsd)}` +
        `${a.compactionUsd > 0 ? `, + ${money(a.compactionUsd)} stop-rule compactions` : ""}`],
      ["Net", `= ${money(a.netUsd)}`, a.netUsdPerWeek == null ? "" : `≈ ${money(a.netUsdPerWeek)} per week over ${days.toFixed(1)} days`],
    ]),
  ];
}

const HOW_CALCULATED = Object.freeze([
  "How this is calculated",
  "  • A return is your first message after a break. Warm means its reply mostly read the prompt cache; cold means it had to rewrite it.",
  "  • A return counts only if at least one keepalive ran during that break: each fires just before the cache expires, so without it the cache would have gone cold.",
  "  • Saved = per counted warm return, cache tokens read × (cache-write − cache-read price), the rebuild it skipped.",
  "  • Spent = the real cost of every keepalive, plus compactions the stop rule ran.",
  "  • Net = saved − spent. Per week = net ÷ weeks between the first and last event.",
]);

// Report body for summarize() output, shared by --report and /break:savings:
// one block per arm, blank lines between sections, then the method.
export function formatSummary(arms, title) {
  const entries = Object.entries(arms);
  if (!entries.length) return `${title}\n\n  No measured sessions yet.`;
  const net = arms.challenger ? `\n\n  Net ${arms.challenger.netUsd < 0 ? "cost" : "saved"} by keepalives  ${money(Math.abs(arms.challenger.netUsd))}` : "";
  const blocks = entries.map(([name, a]) => formatArm(name, a).join("\n"));
  return [`${title}${net}`, ...blocks, HOW_CALCULATED.join("\n")].join("\n\n");
}

// /break:savings text for the events of one window.
export function savingsMessage(events, { fromMs, toMs, windowDays }) {
  const span = `${new Date(fromMs).toISOString().slice(0, 10)} → ${new Date(toMs).toISOString().slice(0, 10)}`;
  return formatSummary(summarize(events), `savings over the last ${windowDays} days (${span})`);
}

// Flags from a slash command's raw argument string, plus anything unrecognised.
export function parseFlags(args, known) {
  const words = String(args ?? "").trim().split(/\s+/).filter(Boolean);
  return { flags: new Set(words.filter((w) => known.includes(w))), unknown: words.filter((w) => !known.includes(w)) };
}

const count = (n) => n.toLocaleString("en-US");
const range = (s) => (s.from ? `${s.from} → ${s.to}` : "empty");

// /break:cleanup text: a table of disk use per section, then what to do next or,
// after --confirm, what was freed. `where` names the log directory.
export function cleanupMessage({ usage, freed = null, busy = false, where = "" }) {
  const { live, archive, windowDays } = usage;
  const row = (label, s, note) => [label, formatBytes(s.bytes), `${count(s.events)} events`, plural(s.files, "day"), note];
  const table = alignRows([
    row("Live window", live, `${range(live)} · last ${windowDays} days, always kept`),
    row("Archive", archive, `${range(archive)} · older than ${windowDays} days`),
    row("Total", { bytes: live.bytes + archive.bytes, events: live.events + archive.events, files: live.files + archive.files }, ""),
  ]);
  let next;
  if (busy) next = "Another session is rotating the log, so nothing was erased. Try again in a moment.";
  else if (freed) next = `Erased the archive and freed ${formatBytes(freed.bytes)}: ${count(freed.events)} events from ${plural(freed.files, "day")} (${range(freed)}).`;
  else if (archive.files === 0) next = "The archive is empty, so there is nothing to erase.";
  else next = `To erase the archive (${formatBytes(archive.bytes)}, ${count(archive.events)} events), run \`/break:cleanup --confirm\`. ` +
    "This cannot be undone; the live window is kept.";
  return [`event log on disk${where ? ` · ${where}` : ""}`, "", ...table, "", next].join("\n");
}

// Whether a process command name (ps -o comm=) is Copilot CLI, so /break:exit
// never signals anything else.
export function isCopilotCommand(comm) {
  return /^copilot(\.exe)?$/i.test(basename(String(comm ?? "").trim()));
}

// ── Runtime ───────────────────────────────────────────────────────────────────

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

async function main() {
  const joinSession = await loadJoinSession();
  const store = openStore();
  let sessionId = null;
  const log = (entry) => store.append({ session: sessionId, ...entry });

  let config = loadConfig(process.env, readText(CONFIG_FILE));
  let configReadAt = Date.now();
  if (!config.enabled) {
    const session = await joinSession({});
    sessionId = session.sessionId;
    log({ kind: "disabled" });
    return;
  }

  const cliVersion = detectCliVersion();
  const version = (() => { try { return JSON.parse(readText(join(REPO_ROOT, ".claude-plugin", "plugin.json"))).version ?? null; } catch { return null; } })();
  const assigned = assignArm(config, Math.random());
  const arm = assigned.arm;
  const shadow = arm === "control";
  const st = {
    expiresAtMs: null, handledExpiryMs: null, betweenTurns: false, turnActive: false, lastTurnEnd: 0,
    realExpiresAtMs: null, ttlMs: null, model: null, away: null, stopped: false, compactedAway: false,
    context: 0, prices: emptyPrices(),
    spent: 0, count: 0, inKeepalive: false, keepaliveTurnUsd: 0, breakId: null, breakStartedAt: 0,
    keepaliveTurnRead: 0, keepaliveTurnWrite: 0, lastKeepaliveUsd: null, forgivenUsd: 0,
    paused: false, off: false, sending: false, pendingCompact: null, compacting: false, ownCompacting: false,
    changedSinceCompact: true, compactReason: null,
  };
  const resetBreak = () => Object.assign(st, {
    spent: 0, count: 0, keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0,
    lastKeepaliveUsd: null, forgivenUsd: 0, compactedAway: false,
  });
  let session;
  const compactions = new EventEmitter();
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

  const note = (message, level = "info") => session.log(`keepalive: ${message}`, { level }).catch(() => {});

  // A break is one away period: the main agent idle after real work, until the
  // next non-keepalive turn starts. Its decision event says which arm ran and why.
  function openBreak() {
    if (st.breakId) return;
    st.breakId = randomUUID();
    st.breakStartedAt = st.lastTurnEnd;
    log({
      kind: "break", breakId: st.breakId, ...assigned, configVersion: configVersion(config), version,
      model: st.model, context: st.context, prices: { ...st.prices }, expiresAt: iso(st.expiresAtMs),
    });
  }

  // Resolves { outcome: "compacted" | "nothing" | "failed", summary } only once the
  // compaction has completed: history.compact returned and, when it removed
  // anything, Copilot emitted session.compaction_complete.
  async function compact(reason) {
    const api = session.rpc?.history;
    const fail = (detail) => {
      st.compactReason = null;
      log({ kind: "compact-failed", reason, detail, cliVersion });
      note(`automatic compaction failed (${detail}) on Copilot CLI ${cliVersion}. Run /compact yourself.`, "warning");
      beep();
      return { outcome: "failed", summary: `compaction failed (${detail}).` };
    };
    if (typeof api?.compact !== "function") return fail("history.compact is not available");
    st.compacting = true;
    st.ownCompacting = true;
    st.compactReason = reason;
    const slow = setTimeout(() => {
      log({ kind: "compact-slow", reason, afterSeconds: COMPACT_SLOW_MS / 1000 });
      note(`compaction still running after ${COMPACT_SLOW_MS / 1000}s; waiting for Copilot to finish it.`);
    }, COMPACT_SLOW_MS);
    const stopListening = new AbortController();
    const completed = once(compactions, "complete", { signal: stopListening.signal }).catch(() => {});
    try {
      const res = await api.compact({ customInstructions: COMPACT_INSTRUCTIONS, trigger: "manual" });
      const outcome = compactOutcome(res);
      if (outcome === "failed") {
        const { success, aborted, cancelled, tokensRemoved } = res ?? {};
        return fail(`unexpected result ${JSON.stringify({ success, aborted, cancelled, tokensRemoved })}`);
      }
      if (outcome === "compacted") await Promise.race([completed, sleep(COMPACT_EVENT_WAIT_MS)]);
      st.changedSinceCompact = false;
      log({ kind: outcome === "compacted" ? "compacted" : "compact-nothing", reason, tokensRemoved: res.tokensRemoved, messagesRemoved: res.messagesRemoved, cliVersion });
      return {
        outcome,
        summary: outcome === "compacted" ? `compacted (${reason}); ${res.tokensRemoved} tokens removed.` : `nothing to compact (${reason}).`,
      };
    } catch (err) {
      return fail(String(err?.message ?? err));
    } finally {
      clearTimeout(slow);
      stopListening.abort();
      st.compacting = false;
      st.ownCompacting = false;
    }
  }

  function skipCompaction(reason) {
    log({ kind: "compact-skipped", reason });
    return { outcome: "skipped", summary: `nothing new since the last compaction, so none ran (${reason}).` };
  }

  // Compaction runs from tick() once the main agent is idle; then after(outcome, summary).
  const requestCompaction = (reason, after) => { st.pendingCompact = { reason, after }; };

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
    try {
      terminateCopilot();
    } catch (err) {
      const detail = String(err?.message ?? err);
      log({ kind: "exit-failed", detail });
      note(`compaction is done but exiting failed (${detail}). Exit with /exit.`, "warning");
    }
  }

  // /break:long and /break:exit: pause keepalives, compact when idle, then `after`.
  function breakAndCompact(command, after, then = "") {
    st.paused = true;
    requestCompaction(command, after);
    log({ kind: command.replace(":", "-") });
    note(`/${command} received; ${st.turnActive ? "compaction will run when the current turn ends" : "compacting now"}${then}.`);
  }

  function onEvent(e) {
    if (e.agentId) return; // subagent calls never refresh the main session's cache
    const d = e.data ?? {};
    if (st.inKeepalive && exitsKeepalive(e)) {
      const trigger = e.type === "tool.execution_start" ? d.toolName : (d.kind?.type ?? e.type);
      log({ kind: "keepalive-interrupted", breakId: st.breakId, count: st.count, trigger });
      st.inKeepalive = false;
      st.changedSinceCompact = true;
      st.breakId = null;
      resetBreak();
      if (st.pendingCompact?.reason === LIMIT_COMPACT_REASON) st.pendingCompact = null;
    }
    st.changedSinceCompact = changedSinceCompaction(st.changedSinceCompact, { type: e.type, data: d, inKeepalive: st.inKeepalive });
    switch (e.type) {
      case "session.model_change":
        if (modelChanged(st.model, d.newModel)) {
          st.model = d.newModel;
          Object.assign(st, {
            expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, handledExpiryMs: null,
            lastKeepaliveUsd: null, prices: emptyPrices(),
          });
        } else if (!st.model && d.newModel) {
          st.model = d.newModel;
        }
        break;
      case "session.compaction_start":
        st.compacting = true;
        break;
      case "session.compaction_complete":
        st.compacting = false;
        log({ kind: "compaction", reason: st.compactReason, arm, breakId: st.breakId, ...compactionRecord(d) });
        st.compactReason = null;
        compactions.emit("complete", d);
        if (d.success === true) {
          if (d.postCompactionTokens > 0) st.context = d.postCompactionTokens;
          Object.assign(st, { expiresAtMs: null, realExpiresAtMs: null, ttlMs: null, handledExpiryMs: null });
          if (st.betweenTurns) st.compactedAway = true;
        }
        if (pausesAfterCompaction({ type: e.type, data: d }) && !st.paused) {
          st.paused = true;
          log({ kind: "manual-compact-pause" });
          note("paused after /compact. Keepalives resume after your next message.");
        }
        break;
      case "assistant.turn_start":
        st.betweenTurns = false;
        st.turnActive = true;
        if (!st.inKeepalive) {
          st.breakId = null;
          resetBreak();
          if (st.pendingCompact?.reason === LIMIT_COMPACT_REASON) st.pendingCompact = null;
        }
        break;
      case "assistant.turn_end":
        st.betweenTurns = true;
        st.turnActive = false;
        st.lastTurnEnd = Date.now();
        if (st.inKeepalive) {
          if (!shadow && st.keepaliveTurnUsd > 0) {
            st.spent += st.keepaliveTurnUsd;
            const before = st.forgivenUsd;
            Object.assign(st, settleKeepaliveTurn({
              turnUsd: st.keepaliveTurnUsd, readTokens: st.keepaliveTurnRead,
              writeTokens: st.keepaliveTurnWrite, forgivenUsd: st.forgivenUsd,
            }));
            if (st.forgivenUsd !== before) {
              log({ kind: "rebuilt", breakId: st.breakId, count: st.count, costUsd: st.forgivenUsd,
                cacheReadTokens: st.keepaliveTurnRead, cacheWriteTokens: st.keepaliveTurnWrite });
              note(`rebuilt the cache on keepalive ${st.count} (the prompt changed): ${usd(st.forgivenUsd)} not counted toward the stop limit.`);
            }
          }
          st.inKeepalive = false;
          Object.assign(st, { keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0 });
        }
        break;
      case "assistant.usage": {
        if (!applyUsage(st, d, { now: Date.now(), ttlSeconds: config.ttlSeconds })) break;
        if (st.inKeepalive) {
          const cost = callCostUsd(d.copilotUsage);
          if (cost != null) st.keepaliveTurnUsd += cost;
          st.keepaliveTurnRead += d.cacheReadTokens ?? 0;
          st.keepaliveTurnWrite += rebuiltTokens(d, st.prices);
        }
        if (st.away && (d.initiator ?? "user") === "user") {
          log({ kind: "return", ...returnRecord({ away: st.away, usage: d, prices: st.prices }) });
          st.away = null;
        }
        break;
      }
      case "user.message": {
        st.inKeepalive = d.source === SOURCE;
        if (st.inKeepalive) { st.betweenTurns = false; break; }
        if (!isHumanMessage(d)) { st.away = null; st.betweenTurns = false; break; }
        const now = Date.now();
        if (st.betweenTurns && st.lastTurnEnd > 0) openBreak();
        st.away = st.betweenTurns && st.breakId ? {
          arm, breakId: st.breakId, awayMs: now - st.breakStartedAt,
          expiresAt: iso(st.realExpiresAtMs),
          expectedWarm: st.realExpiresAtMs ? now < st.realExpiresAtMs : null,
          keepalives: st.count, keepaliveUsd: st.spent, stopped: st.stopped,
          compacted: st.compactedAway, context: st.context,
        } : null;
        resetBreak();
        Object.assign(st, { betweenTurns: false, paused: false, stopped: false, pendingCompact: null });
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
    if (st.compacting || st.ownCompacting) return;
    if (st.betweenTurns && st.lastTurnEnd > 0 && now - st.lastTurnEnd >= MIN_QUIET_MS) openBreak();
    if (st.pendingCompact && !st.turnActive) {
      const { reason, after } = st.pendingCompact;
      st.pendingCompact = null;
      const done = st.changedSinceCompact ? compact(reason) : Promise.resolve(skipCompaction(reason));
      done.then(({ outcome, summary }) => after(outcome, summary))
        .catch((err) => log({ kind: "tick-error", detail: String(err?.message ?? err) }));
      return;
    }
    const limit = stopLimitUsd({ context: st.context, prices: st.prices, capUsd: config.capUsd });
    const next = nextCostUsd({ context: st.context, prices: st.prices, lastKeepaliveUsd: st.lastKeepaliveUsd });
    // Stop-rule spend leaves out a forgiven cache rebuild; logs keep the full spend.
    const counted = st.spent - st.forgivenUsd;
    const action = decide({ ...st, spent: counted, now, leadMs: config.leadSeconds * 1000, limit, next });
    if (action === "wait") return;
    st.handledExpiryMs = st.expiresAtMs;
    const detail = {
      arm, breakId: st.breakId, configVersion: configVersion(config), model: st.model, context: st.context,
      prices: { ...st.prices }, spent: st.spent, forgivenUsd: st.forgivenUsd, next, limit, count: st.count,
      expiresAt: iso(st.expiresAtMs),
    };
    const spentText = st.forgivenUsd > 0 ? `${usd(counted)} counted (${usd(st.spent)} spent)` : `${usd(st.spent)} spent`;
    if (action === "lapsed") {
      log({ kind: action, reason: st.off ? "off" : st.stopped ? "stopped" : "paused", ...detail });
      return;
    }
    if (action === "missed" || action === "no-price") {
      log({ kind: action, ...detail });
      return;
    }
    if (action === "stop") {
      st.paused = true;
      st.stopped = true;
      log({ kind: shadow ? "shadow-stop" : "stop", ...detail });
      if (shadow) {
        if (st.count > 0) note(`control arm: would stop after ${st.count} keepalive(s) at ~${usd(st.spent)}. Nothing sent.`);
      } else if (st.count > 0) {
        note(`stopping after ${st.count} keepalive(s): ${spentText}, next ${usd(next)} would pass ${usd(limit)}. Compacting.`);
        requestCompaction(LIMIT_COMPACT_REASON, resumeAfterCompaction);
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
    Object.assign(st, { keepaliveTurnUsd: 0, keepaliveTurnRead: 0, keepaliveTurnWrite: 0 });
    st.sending = true;
    log({ kind: "send", ...detail, count: st.count });
    note(`${st.count} · ${spentText} · next ~${usd(next)} · stop at ${usd(limit)}`);
    try {
      await session.send({ prompt: PROMPT, source: SOURCE });
    } catch (err) {
      st.count = Math.max(0, st.count - 1);
      st.inKeepalive = false;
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

  function showSavings() {
    const toMs = Date.now();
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

  // Command errors land in the log and the timeline instead of failing silently.
  const guarded = (name, handler) => async (ctx) => {
    try { await handler(ctx); } catch (err) {
      const detail = String(err?.message ?? err);
      log({ kind: "command-error", command: name, detail });
      note(`/${name} failed: ${detail}`, "warning");
    }
  };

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
        handler: () => breakAndCompact("break:long", resumeAfterCompaction),
      },
      {
        name: "break:exit",
        description: "Compact now, then exit Copilot CLI once the compaction has completed",
        handler: () => breakAndCompact("break:exit", exitAfterCompaction, ", then Copilot CLI exits"),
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
      {
        name: "break:savings",
        description: `Show keepalive savings over the last ${LIVE_WINDOW_DAYS} days`,
        handler: guarded("break:savings", showSavings),
      },
      {
        name: "break:cleanup",
        description: "Show the keepalive log's disk use; --confirm erases the archive (events older than 30 days)",
        handler: guarded("break:cleanup", cleanup),
      },
    ],
  });
  sessionId = session.sessionId;
  st.off = existsSync(join(OFF_DIR, sessionId));
  const rotated = store.rotate();
  if (rotated.value?.archivedDays || rotated.value?.migrated) log({ kind: "log-rotated", ...rotated.value });
  const compactApi = typeof session.rpc?.history?.compact;
  log({
    kind: "joined", cliVersion, version, ...assigned, configVersion: configVersion(config), off: st.off, compactApi,
    capUsd: config.capUsd, leadSeconds: config.leadSeconds, ttlSeconds: config.ttlSeconds,
  });
  if (shadow) note("control arm: measuring only. No keepalives, wait capping or automatic compaction this session.");
  if (compactApi !== "function") {
    note(`history.compact is missing on Copilot CLI ${cliVersion}; /break:long, /break:exit and the keepalive limit will ask you to run /compact.`, "warning");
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
  check("prices: input and output per token", near(prices.input, 4e-6) && near(prices.output, 20e-6));
  check("prices: missing details give nulls", tokenPrices(undefined).read === null && tokenPrices({}).write === null && tokenPrices({}).output === null);
  check("cost: totalNanoAiu converts to USD", near(callCostUsd(usage), 0.0419896));
  check("cost: falls back to token details", Math.abs(callCostUsd({ tokenDetails: usage.tokenDetails }) - 0.0419896) < 1e-5);
  check("cost: no usage gives null", callCostUsd(undefined) === null);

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
  // Reusing that cost as the next estimate stopped and compacted a just-warmed cache.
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

  // Control arm over time: tick each second, as the runtime does, from the first
  // expiry until the shadow run stops. It must send as many as the limit allows.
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

  // Real sequence (2026-12-08): shell_completed notification arrived 28ms into keepalive #2,
  // kicking off 9 real work turns; instruction_discovered and task_complete do not interrupt keepalive.
  check("keepalive exit: background notifications and non-task_complete tools interrupt keepalive",
    exitsKeepalive({ type: "system.notification", data: { kind: { type: "shell_completed" } } }) &&
    exitsKeepalive({ type: "system.notification", data: { kind: { type: "agent_idle" } } }) &&
    exitsKeepalive({ type: "tool.execution_start", data: { toolName: "read_bash" } }) &&
    !exitsKeepalive({ type: "system.notification", data: { kind: { type: "instruction_discovered" } } }) &&
    !exitsKeepalive({ type: "tool.execution_start", data: { toolName: "task_complete" } }) &&
    !exitsKeepalive({ type: "assistant.message", data: {} }));

  // Usage state updates: compaction usage ignored; model switch clears stale expiry/prices/lastKeepaliveUsd.
  const uState = {
    model: "claude-opus-5.5", context: 200_000, expiresAtMs: 500_000, realExpiresAtMs: 500_000,
    ttlMs: 300_000, handledExpiryMs: 500_000, lastKeepaliveUsd: 0.05, prices: { ...prices },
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

  // Real session.compaction_complete shape (Copilot CLI 1.0.117, Opus 5.5).
  const compaction = compactionRecord({
    success: true, trigger: "manual", tokensRemoved: 300_000, preCompactionTokens: 330_000, postCompactionTokens: 30_000,
    compactionTokensUsed: { model: "claude-opus-5.5", inputTokens: 332_798, outputTokens: 4_870, cacheReadTokens: 330_920,
      cacheWriteTokens: 1_874, copilotUsage: { totalNanoAiu: 17_297_000_000, tokenDetails: [] } },
  });
  check("compaction: real cost, model and tokens from the event",
    near(compaction.costUsd, 0.17297) && compaction.model === "claude-opus-5.5" && compaction.outputTokens === 4_870 &&
    compaction.trigger === "manual" && compaction.success && compaction.postCompactionTokens === 30_000);
  check("compaction: no usage gives a null cost", compactionRecord({ success: false }).costUsd === null);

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
    ev("old", "send", { spent: 0, next: 1 }),
  ]);
  check("summary: challenger credits only keepalive-attributed warm returns; open run and limit compactions spent",
    near(sum.challenger.savedUsd, 0.9) && near(sum.challenger.spentUsd, 0.11) && near(sum.challenger.compactionUsd, 0.02) &&
    sum.challenger.attributed === 1 && near(sum.challenger.netUsdPerWeek, 0.79));
  check("summary: control projects cold rebuilds the shadow run would have kept warm",
    near(sum.control.savedUsd, 0.9) && near(sum.control.spentUsd, 0.16) && sum.control.attributedMisses === 1 && sum.control.cold === 2);
  check("summary: test-TTL and pre-measurement sessions excluded", sum.challenger.sessions === 1 && Object.keys(sum).length === 2);
  const windowed = summarize([ev("w1", "return", { arm: "challenger", keepalives: 1, keepaliveUsd: 0.04, warm: true, avoidedUsd: 0.5 })]);
  check("summary: a session whose joined event aged out takes its arm from its events",
    windowed.challenger?.sessions === 1 && near(windowed.challenger.savedUsd, 0.5));
  check("summary: a joined event without an arm still excludes the session",
    !Object.keys(summarize([ev("p1", "joined", {}), ev("p1", "return", { arm: "challenger", keepalives: 1, warm: true, avoidedUsd: 1 })])).length);
  const twoBreaks = summarize([
    ev("b1", "joined", { arm: "challenger" }),
    ev("b1", "break", { breakId: "1" }),
    ev("b1", "send", { spent: 0, next: 0.05 }),
    ev("b1", "break", { breakId: "2" }),
    ev("b1", "send", { spent: 0, next: 0.06 }),
  ]);
  check("summary: open break spend flushes when a new break starts without a human return",
    near(twoBreaks.challenger.spentUsd, 0.11) && twoBreaks.challenger.keepalives === 2);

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

  // Event log store in a scratch directory with a controllable clock.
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
    // A closed live day written out of order, as an old session's late append could leave it.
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

    // A crash after the archive write but before the live delete leaves a copy behind.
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

// --report [--json] [--days N] [log file]: the full store (archive + live) by
// default, or one JSONL file such as the old single-file log.
function report(argv) {
  let opts;
  try {
    opts = parseArgs({ args: argv, options: { json: { type: "boolean" }, days: { type: "string" } }, allowPositionals: true });
  } catch (err) { console.error(`keepalive report: ${err.message}`); return 1; }
  const { values, positionals: [path] } = opts;
  const days = values.days == null ? null : Number(values.days);
  if (days != null && !(days > 0)) { console.error(`keepalive report: --days must be a positive number`); return 1; }
  const sinceMs = days == null ? null : Date.now() - days * DAY_MS;
  let events;
  if (path) {
    const text = readText(path);
    if (text == null) { console.error(`keepalive report: cannot read ${path}`); return 1; }
    events = parseEvents(text).filter((e) => sinceMs == null || nsToMs(eventNs(e)) >= sinceMs);
  } else {
    events = openStore().read({ sinceMs });
  }
  const arms = summarize(events);
  const source = path ?? LOG_DIR;
  if (values.json) { console.log(JSON.stringify(arms, null, 2)); return 0; }
  if (!Object.keys(arms).length) { console.log(`keepalive report: no measured sessions in ${source} yet.`); return 0; }
  console.log(formatSummary(arms, `keepalive savings · ${days == null ? "whole log" : `last ${days} days`} · ${source}`));
  return 0;
}

if (process.argv.includes("--selftest")) process.exit(selftest());
else if (process.argv.includes("--report")) process.exit(report(process.argv.slice(2).filter((a) => a !== "--report")));
else await main();
