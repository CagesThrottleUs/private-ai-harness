// Per-session state persistence for keepalive across extension process reloads
// (e.g. Copilot CLI's hourly managed-settings refresh or extensions_reload).
//
// Layout: ~/.private-ai-harness/keepalive/state/<sessionId>.json (mode 0700 dir, 0600 file).
// Pending exits and in-flight compactions are bound to the parent CLI process
// (pid + start time) so resuming a session later in a new CLI never triggers
// an old /break:exit.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SAFE_ID, STALE_STATE_MS, STATE_DIR } from "./constants.mjs";

export function getCliIdentity(ppid = process.ppid) {
  try {
    const startedAt = execFileSync("ps", ["-o", "lstart=", "-p", String(ppid)], { encoding: "utf8" }).trim();
    return startedAt ? { pid: ppid, startedAt } : { pid: ppid, startedAt: null };
  } catch { return { pid: ppid, startedAt: null }; }
}

export function sameCliProcess(a, b) {
  return Boolean(a && b && a.pid === b.pid && a.startedAt && a.startedAt === b.startedAt);
}

function stateFilePath(sessionId, dir = STATE_DIR) {
  return typeof sessionId === "string" && SAFE_ID.test(sessionId) ? join(dir, `${sessionId}.json`) : null;
}

export function readSessionState(sessionId, dir = STATE_DIR) {
  const file = stateFilePath(sessionId, dir);
  if (!file) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed?.v === 1 ? parsed : null;
  } catch { return null; }
}

export function writeSessionState(sessionId, snapshot, dir = STATE_DIR) {
  const file = stateFilePath(sessionId, dir);
  if (!file) return false;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, ...snapshot }), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch { return false; }
}

export function pruneStaleStates(dir = STATE_DIR, nowMs = Date.now()) {
  let names;
  try { names = readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
    if (!SAFE_ID.test(id)) continue;
    const file = join(dir, name);
    try {
      if (nowMs - statSync(file).mtimeMs > STALE_STATE_MS) {
        rmSync(file, { force: true });
        removed += 1;
      }
    } catch { /* raced or vanished */ }
  }
  return removed;
}
