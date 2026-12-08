// Shared by the harness's Copilot CLI extensions. Not an extension itself:
// Copilot only loads extensions/<name>/extension.mjs.
//
// An append-only JSONL event log with a live window and a historical archive:
//
//   <dir>/live/YYYY-MM-DD.jsonl     events from the last `windowDays` days
//   <dir>/archive/YYYY-MM-DD.jsonl  everything older, kept until clearArchive()
//
// Every event carries `ns`: nanoseconds since 2026-01-01T00:00:00Z as a decimal
// string (the value outgrows a JSON number's exact range), plus `at`, the same
// instant as ISO text. Files are split by the UTC day of `ns`, so appends from
// concurrent sessions only ever touch today's file, and rotation moves whole
// closed days without racing a writer. Archive files and closed live days are
// stored sorted by `ns`; every read returns events sorted by `ns`.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const EPOCH_MS = Date.UTC(2026, 0, 1);
export const DAY_MS = 86_400_000;
const NS_PER_MS = 1_000_000n;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const LOCK_STALE_MS = 60_000;

// ── Time ──────────────────────────────────────────────────────────────────────

export const msToNs = (ms) => BigInt(Math.floor(ms) - EPOCH_MS) * NS_PER_MS;
export const nsToMs = (ns) => EPOCH_MS + Number(BigInt(ns) / NS_PER_MS);
export const dayOfMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayStartMs = (day) => Date.parse(`${day}T00:00:00.000Z`);

// A strictly increasing nanosecond clock: wall-clock milliseconds for accuracy,
// sub-millisecond digits from the monotonic timer for ordering within a process.
export function createNsClock({ nowMs = Date.now, hrtime = () => process.hrtime.bigint() } = {}) {
  let last = null;
  return () => {
    let ns = msToNs(nowMs()) + (hrtime() % NS_PER_MS);
    if (last != null && ns <= last) ns = last + 1n;
    last = ns;
    return ns;
  };
}

// An event's ns as a BigInt: its own `ns`, else derived from `at`; null when neither parses.
export function eventNs(event) {
  try { if (event?.ns != null) return BigInt(event.ns); } catch { /* fall back to at */ }
  const ms = Date.parse(event?.at ?? "");
  return Number.isFinite(ms) ? msToNs(ms) : null;
}

const byNs = (a, b) => (a.ns < b.ns ? -1 : a.ns > b.ns ? 1 : 0);

// ── Files ─────────────────────────────────────────────────────────────────────

// Parsed { ns, event, line } records in file order. A line without a usable time
// (a hand-written marker) keeps its place: it takes the time of the line before
// it, or after it at the start of a file. Lines that aren't JSON are dropped.
function parseLines(text) {
  const parsed = [];
  for (const raw of (text ?? "").split("\n")) {
    if (!raw) continue;
    try { const event = JSON.parse(raw); parsed.push({ raw, event, ns: eventNs(event) }); } catch { /* not JSON */ }
  }
  let fill = parsed.find((p) => p.ns != null)?.ns ?? null;
  if (fill == null) return [];
  return parsed.map(({ raw, event, ns }) => {
    if (ns == null) ns = fill; else fill = ns;
    const restamped = event.ns == null;
    const stamped = restamped ? stamp(event, ns) : event;
    return { ns, event: stamped, line: restamped ? JSON.stringify(stamped) : raw };
  });
}

const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
const dayFiles = (dir) => { try { return readdirSync(dir).filter((f) => DAY_FILE.test(f)).sort(); } catch { return []; } };

// `ns` and `at` first so the files read in time order at a glance. An `at` that
// was not a time is kept as `atText`.
function stamp(event, ns) {
  const { ns: _ns, at, ...rest } = event;
  const atText = at != null && !Number.isFinite(Date.parse(at)) ? { atText: at } : {};
  return { ns: ns.toString(), at: new Date(nsToMs(ns)).toISOString(), ...atText, ...rest };
}

// Rewrites `path` as the sorted, de-duplicated union of its lines and `records`,
// through a temp file and rename so a reader never sees a half-written file.
function writeSorted(path, records) {
  const all = [...parseLines(readText(path)), ...records].sort(byNs);
  const seen = new Set();
  const lines = all.filter((r) => !seen.has(r.line) && seen.add(r.line)).map((r) => r.line);
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, lines.length ? lines.join("\n") + "\n" : "");
  renameSync(tmp, path);
}

const isSorted = (records) => records.every((r, i) => i === 0 || records[i - 1].ns <= r.ns);

function sectionUsage(dir) {
  const files = dayFiles(dir);
  let bytes = 0;
  let events = 0;
  for (const f of files) {
    const path = join(dir, f);
    try { bytes += statSync(path).size; } catch { continue; }
    events += (readText(path)?.match(/\n/g) ?? []).length;
  }
  return { files: files.length, bytes, events, from: files[0]?.slice(0, 10) ?? null, to: files.at(-1)?.slice(0, 10) ?? null };
}

// Runs fn while holding <dir>/.lock; returns { busy: true } when another
// process holds it. A lock older than LOCK_STALE_MS is from a crashed holder.
function withLock(dir, fn) {
  const lock = join(dir, ".lock");
  const acquire = () => { try { mkdirSync(lock); return true; } catch { return false; } };
  if (!acquire()) {
    let stale = false;
    try { stale = Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS; } catch { /* released meanwhile */ }
    if (stale) rmSync(lock, { recursive: true, force: true });
    if (!acquire()) return { busy: true };
  }
  try { return { busy: false, value: fn() }; } finally { rmSync(lock, { recursive: true, force: true }); }
}

// ── Store ─────────────────────────────────────────────────────────────────────

// legacyFile: an older single-file log, folded into the store on rotate().
export function openEventLog({ dir, windowDays = 30, legacyFile = null, clock = createNsClock(), nowMs = Date.now }) {
  const liveDir = join(dir, "live");
  const archiveDir = join(dir, "archive");
  const windowMs = windowDays * DAY_MS;

  // Appends one event; returns it as written. Never throws: logging is best-effort.
  function append(entry) {
    const ns = clock();
    const event = stamp(entry, ns);
    try {
      mkdirSync(liveDir, { recursive: true });
      appendFileSync(join(liveDir, `${dayOfMs(nsToMs(ns))}.jsonl`), JSON.stringify(event) + "\n");
    } catch { /* best-effort */ }
    return event;
  }

  function migrateLegacy() {
    if (!legacyFile || readText(legacyFile) == null) return 0;
    const claimed = `${legacyFile}.migrating-${process.pid}`;
    try { renameSync(legacyFile, claimed); } catch { return 0; }
    const byDay = Map.groupBy(parseLines(readText(claimed)), (r) => dayOfMs(nsToMs(r.ns)));
    for (const [day, records] of byDay) writeSorted(join(liveDir, `${day}.jsonl`), records);
    rmSync(claimed, { force: true });
    return [...byDay.values()].reduce((n, rs) => n + rs.length, 0);
  }

  // Moves every whole day older than the window into the archive, and sorts
  // live days before yesterday (no session still appends to them).
  // Returns { busy } or { busy: false, value: { archivedDays, migrated } }.
  function rotate() {
    mkdirSync(liveDir, { recursive: true });
    mkdirSync(archiveDir, { recursive: true });
    return withLock(dir, () => {
      const migrated = migrateLegacy();
      const now = nowMs();
      const yesterday = dayStartMs(dayOfMs(now)) - DAY_MS;
      let archivedDays = 0;
      for (const f of dayFiles(liveDir)) {
        const start = dayStartMs(f.slice(0, 10));
        const path = join(liveDir, f);
        if (start + DAY_MS <= now - windowMs) {
          writeSorted(join(archiveDir, f), parseLines(readText(path)));
          rmSync(path, { force: true });
          archivedDays += 1;
        } else if (start < yesterday && !isSorted(parseLines(readText(path)))) {
          writeSorted(path, []);
        }
      }
      return { archivedDays, migrated };
    });
  }

  // Events sorted by ns. sinceMs limits to events at or after that instant and
  // skips day files that end before it; archive: false reads the live window only.
  function read({ sinceMs = null, archive = true } = {}) {
    const sources = archive ? [archiveDir, liveDir] : [liveDir];
    const sinceNs = sinceMs == null ? null : msToNs(sinceMs);
    const records = [];
    for (const d of sources) {
      for (const f of dayFiles(d)) {
        if (sinceMs != null && dayStartMs(f.slice(0, 10)) + DAY_MS <= sinceMs) continue;
        for (const r of parseLines(readText(join(d, f)))) if (sinceNs == null || r.ns >= sinceNs) records.push(r);
      }
    }
    return records.sort(byNs).map((r) => r.event);
  }

  const usage = () => ({ windowDays, live: sectionUsage(liveDir), archive: sectionUsage(archiveDir) });

  // Erases the archive; the live window is kept. Returns { busy } or
  // { busy: false, value: { files, bytes, events } } for what was freed.
  function clearArchive() {
    return withLock(dir, () => {
      const freed = sectionUsage(archiveDir);
      for (const f of dayFiles(archiveDir)) rmSync(join(archiveDir, f), { force: true });
      return freed;
    });
  }

  return { dir, liveDir, archiveDir, windowDays, append, rotate, read, usage, clearArchive };
}

// Events of any JSONL text (such as an old single-file log), stamped and sorted by ns.
export const parseEvents = (text) => parseLines(text).sort(byNs).map((r) => r.event);

// "1.2 MiB"-style size for humans.
export function formatBytes(bytes) {
  const units = ["B", "KiB", "MiB", "GiB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return i === 0 ? `${n} B` : `${n.toFixed(1)} ${units[i]}`;
}
