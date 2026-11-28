// Host-neutral HUD state, shared by the statusline renderer and every host's
// feeder (Copilot extension, Claude Code hooks, opencode plugin).
//
// Layout: $PRIVATE_AI_HARNESS_HUD_DIR (default ~/.private-ai-harness/hud)
//   quota-<host>.json                account-wide quota, any session may refresh it
//   <sessionId>/session.json         facts the statusline stdin lacks (effort, workdir)
//   <sessionId>/agents/<id>.json     one file per sub-agent
//
// One file per agent means concurrent writers (parallel hook processes, or a
// reloaded extension) never read-modify-write the same file, so no locks.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HUD_DIR = process.env.PRIVATE_AI_HARNESS_HUD_DIR || join(homedir(), ".private-ai-harness", "hud");
export const STATUSES = Object.freeze(["running", "idle", "done", "failed", "cancelled"]);
const STALE_SESSION_MS = 7 * 24 * 3600_000;
// Session and agent ids become path segments.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const isSafeId = (id) => typeof id === "string" && SAFE_ID.test(id);

function agentsDir(sessionId, dir) {
  return isSafeId(sessionId) ? join(dir, sessionId, "agents") : null;
}

function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

export function readAgent(sessionId, id, dir = HUD_DIR) {
  const d = agentsDir(sessionId, dir);
  return d && isSafeId(id) ? readJson(join(d, `${id}.json`)) : null;
}

// Merges `patch` into the agent's file and returns the stored agent, or null
// when an id is unsafe or the write fails. Never throws: a HUD must not break
// its host.
export function updateAgent(sessionId, id, patch, dir = HUD_DIR) {
  const d = agentsDir(sessionId, dir);
  if (!d || !isSafeId(id)) return null;
  try {
    const agent = { ...(readJson(join(d, `${id}.json`)) ?? {}), ...patch, id };
    writeJson(join(d, `${id}.json`), agent);
    return agent;
  } catch { return null; }
}

export function readAgents(sessionId, dir = HUD_DIR) {
  const d = agentsDir(sessionId, dir);
  if (!d) return [];
  let names;
  try { names = readdirSync(d); } catch { return []; }
  return names.filter((n) => n.endsWith(".json")).map((n) => readJson(join(d, n))).filter((a) => a?.id);
}

// Session facts a host's statusline stdin lacks (Copilot omits reasoning
// effort and the worktree the agent actually works in). Merges, so each
// writer updates only its own fields.
export function writeSession(sessionId, data, dir = HUD_DIR) {
  if (!isSafeId(sessionId)) return;
  const file = join(dir, sessionId, "session.json");
  try { writeJson(file, { ...(readJson(file) ?? {}), ...data, updatedAt: Date.now() }); } catch { /* best-effort */ }
}

export const readSession = (sessionId, dir = HUD_DIR) => (isSafeId(sessionId) ? readJson(join(dir, sessionId, "session.json")) : null);

// Every session of an account writes the same quota, each from its own last
// model call, so a session can hold an older snapshot than the file. Within
// one billing period usage only rises: keep the higher value, and accept a
// lower one only when the period (reset date) changes.
export function newerQuota(prev, next) {
  if (!prev || !(typeof prev.used === "number")) return true;
  if ((prev.resetDate ?? null) !== (next.resetDate ?? null)) return true;
  return next.used >= prev.used;
}

export function writeQuota(host, quota, dir = HUD_DIR) {
  if (!isSafeId(host)) return;
  const file = join(dir, `quota-${host}.json`);
  if (!newerQuota(readJson(file), quota)) return;
  try { writeJson(file, { ...quota, updatedAt: Date.now() }); } catch { /* best-effort */ }
}

export const readQuota = (host, dir = HUD_DIR) => (isSafeId(host) ? readJson(join(dir, `quota-${host}.json`)) : null);

function lastTouchedMs(path) {
  let latest = statSync(path).mtimeMs;
  try { latest = Math.max(latest, statSync(join(path, "agents")).mtimeMs); } catch { /* no agents yet */ }
  return latest;
}

// Crashed sessions never clean up, so feeders call this when a session starts.
export function pruneStaleSessions(now = Date.now(), dir = HUD_DIR) {
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  let removed = 0;
  for (const entry of names) {
    if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
    const path = join(dir, entry.name);
    try {
      if (now - lastTouchedMs(path) > STALE_SESSION_MS) { rmSync(path, { recursive: true, force: true }); removed += 1; }
    } catch { /* raced with another pruner */ }
  }
  return removed;
}
