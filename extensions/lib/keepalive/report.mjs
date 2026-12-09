// Savings aggregation, command formatting, and --report CLI for keepalive.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DAY_MS, eventNs, formatBytes, nsToMs, openEventLog, parseEvents } from "../event-log.mjs";
import { ARMS, LEGACY_LOG_FILE, LIMIT_COMPACT_REASON, LIVE_WINDOW_DAYS, LOG_DIR } from "./constants.mjs";

const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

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
  for (const [, es] of sessions) {
    const joined = es.find((e) => e.kind === "joined");
    const arm = joined ? joined.arm : es.find((e) => ARMS.includes(e.arm))?.arm;
    if (!ARMS.includes(arm) || es.some((e) => e.kind === "joined" && e.ttlSeconds)) continue;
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
      if (e.kind === "rebuilt" && open != null && e.costUsd > open) open = e.costUsd;
      if ((e.kind === "stop" || e.kind === "shadow-stop") && open != null && typeof e.spent === "number") open = e.spent;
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
  if (!present.length) return [];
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

// --report [--json] [--days N] [log file]: the full store (archive + live) by
// default, or one JSONL file such as the old single-file log.
export function report(argv) {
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
    events = openEventLog({ dir: LOG_DIR, windowDays: LIVE_WINDOW_DAYS, legacyFile: LEGACY_LOG_FILE }).read({ sinceMs });
  }
  const arms = summarize(events);
  const source = path ?? LOG_DIR;
  if (values.json) { console.log(JSON.stringify(arms, null, 2)); return 0; }
  if (!Object.keys(arms).length) { console.log(`keepalive report: no measured sessions in ${source} yet.`); return 0; }
  console.log(formatSummary(arms, `keepalive savings · ${days == null ? "whole log" : `last ${days} days`} · ${source}`));
  return 0;
}
