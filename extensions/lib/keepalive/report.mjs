// Savings command formatting and --report CLI for keepalive.
// Aggregation logic lives in ./accounting.mjs (re-exported here for callers).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DAY_MS, eventNs, formatBytes, nsToMs, openEventLog, parseEvents } from "../event-log.mjs";
import { summarize } from "./accounting.mjs";
import { LEGACY_LOG_FILE, LIVE_WINDOW_DAYS, LOG_DIR } from "./constants.mjs";

export { summarize };

const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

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

function formatSavedNote(a, projected) {
  if (!(a.attributed > 0)) return "no return kept warm yet";
  const hasCompact = (a.compactionAttributed ?? 0) > 0 || (a.warmCompactAttributed ?? 0) > 0;
  if (projected || !hasCompact) {
    const perReturn = average(a.savedUsd, a.attributed);
    return `${plural(a.attributed, "return")} × ${money(perReturn, 3)} average rebuild ${projected ? "paid that keepalives would avoid" : "avoided"}`;
  }
  const parts = [];
  if (a.warmAttributed > 0) parts.push(`${plural(a.warmAttributed, "warm return")} (${money(a.warmSavedUsd)})`);
  if (a.compactionAttributed > 0) parts.push(`${plural(a.compactionAttributed, "compacted return")} (${money(a.compactionSavedUsd)})`);
  if (a.warmCompactAttributed > 0) parts.push(`${plural(a.warmCompactAttributed, "warm /compact")} (${money(a.warmCompactSavedUsd)})`);
  return parts.join(", + ");
}

function formatSpentNote(a, keepaliveUsd) {
  const perKeepalive = average(keepaliveUsd, a.keepalives);
  const parts = [`${plural(a.keepalives, "keepalive")} × ${money(perKeepalive, 3)} = ${money(keepaliveUsd)}`];
  const limitUsd = a.limitCompactionUsd ?? 0;
  const breakUsd = a.breakCompactionUsd ?? 0;
  if (limitUsd > 0) parts.push(`${money(limitUsd)} stop-rule compactions`);
  if (breakUsd > 0) parts.push(`${money(breakUsd)} /break compactions`);
  if (limitUsd === 0 && breakUsd === 0 && a.compactionUsd > 0) parts.push(`${money(a.compactionUsd)} compactions`);
  return parts.join(", + ");
}

// One arm's block: counts, then saved − spent = net with the arithmetic shown.
function formatArm(name, a) {
  const projected = name === "control";
  const keepaliveUsd = a.spentUsd - a.compactionUsd;
  const days = a.from && a.to ? (Date.parse(a.to) - Date.parse(a.from)) / DAY_MS : 0;
  const hasCompact = (a.compactionAttributed ?? 0) > 0 || (a.warmCompactAttributed ?? 0) > 0;
  const attrLabel = projected ? "Would have kept warm" : hasCompact ? "Breaks with savings" : "Kept warm by keepalives";
  const title = projected ? "control arm · projected, keepalives simulated but never sent" : "challenger arm · keepalives sent";
  return [
    `${title} · ${plural(a.sessions, "session")} · ${day(a.from)} → ${day(a.to)}`,
    "",
    ...alignRows([
      ["Returns after a break", `${a.returns}`, `${a.warm} warm, ${a.cold} cold`],
      ["Cold rebuilds paid", money(a.coldRebuildUsd), a.cold ? `cache rewritten on the ${plural(a.cold, "cold return")}` : ""],
      [attrLabel, `${a.attributed}`,
        a.attributedMisses ? `${plural(a.attributedMisses, "other break")} had keepalives but no saving` : ""],
      null,
      ["Saved", money(a.savedUsd), formatSavedNote(a, projected)],
      ["Spent", `− ${money(a.spentUsd)}`, formatSpentNote(a, keepaliveUsd)],
      ["Net", `= ${money(a.netUsd)}`, a.netUsdPerWeek == null ? "" : `≈ ${money(a.netUsdPerWeek)} per week over ${days.toFixed(1)} days`],
    ]),
  ];
}

const HOW_CALCULATED = Object.freeze([
  "How this is calculated",
  "  • Baseline is doing nothing while away. Cold rebuilds you would have paid anyway are reported separately, never counted as Spent.",
  "  • Warm return (≥1 keepalive) saves cache tokens read × (cache-write − cache-read price).",
  "  • Compacted return (stop-rule, /break:long, /break:exit) saves tokens removed × cache-write price, credited only when you return or /resume.",
  "  • Manual /compact after ≥1 keepalive saves cache tokens read × (cache-write − cache-read price) when /compact reads warm.",
  "  • Spent = real keepalive costs + stop-rule and /break:* compactions (using live Copilot tokenDetails / totalNanoAiu pricing).",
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
