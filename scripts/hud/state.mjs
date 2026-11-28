// Host-neutral HUD state, shared by the statusline renderer and every host's
// feeder (Copilot extension, Claude Code hooks).
// @spec_id SPEC-3 @req_id REQ-002 REQ-004
//
// Layout: $PRIVATE_AI_HARNESS_HUD_DIR (default ~/.private-ai-harness/hud), mode 0700
//   <sessionId>/session.json         facts the statusline stdin lacks (effort, workdir)
//   <sessionId>/quota.json           the account quota as this session last saw it
//   <sessionId>/agents/<id>.json     one file per sub-agent
//
// Nothing is shared between sessions, so sessions never overwrite each other.
// Within a session, each agent has its own file; two writers updating the same
// agent at once is last-writer-wins on that one file.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HUD_DIR = process.env.PRIVATE_AI_HARNESS_HUD_DIR || join(homedir(), ".private-ai-harness", "hud");
export const STATUSES = Object.freeze(["running", "idle", "done", "failed", "cancelled"]);
const STALE_SESSION_MS = 7 * 24 * 3600_000;
// Session and agent ids become path segments.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// What a session directory may contain; pruning deletes nothing else.
const SESSION_ENTRIES = /^(agents|session\.json|quota\.json)$|\.tmp$/;

export const isSafeId = (id) => typeof id === "string" && SAFE_ID.test(id);

function agentsDir(sessionId, dir) {
  return isSafeId(sessionId) ? join(dir, sessionId, "agents") : null;
}

function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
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

// Usage only rises within a billing period, and periods only move forward, so
// a snapshot is newer when its reset date is later, or the same with usage at
// least as high. This drops out-of-order writes (a late tool result, a reload).
export function newerQuota(prev, next) {
  if (!prev || typeof prev.used !== "number") return true;
  const [a, b] = [Date.parse(prev.resetDate ?? ""), Date.parse(next.resetDate ?? "")];
  if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return b > a;
  // Same instant in another spelling (event ISO vs epoch-ms ISO) is the same period.
  if (!(Number.isFinite(a) && Number.isFinite(b)) && (prev.resetDate ?? null) !== (next.resetDate ?? null)) return true;
  return next.used >= prev.used;
}

// Per session, not per host: two sessions can belong to different accounts,
// and each session's own last snapshot is the one true for it.
export function writeQuota(sessionId, quota, dir = HUD_DIR) {
  if (!isSafeId(sessionId)) return;
  const file = join(dir, sessionId, "quota.json");
  if (!newerQuota(readJson(file), quota)) return;
  try { writeJson(file, { ...quota, updatedAt: Date.now() }); } catch { /* best-effort */ }
}

export const readQuota = (sessionId, dir = HUD_DIR) => (isSafeId(sessionId) ? readJson(join(dir, sessionId, "quota.json")) : null);

function lastTouchedMs(path) {
  let latest = statSync(path).mtimeMs;
  try { latest = Math.max(latest, statSync(join(path, "agents")).mtimeMs); } catch { /* no agents yet */ }
  return latest;
}

// Only a directory holding nothing but HUD session files is a session; any
// other directory (say, if the HUD dir is pointed somewhere shared) is left
// alone.
export function isSessionDir(path) {
  let entries;
  try { entries = readdirSync(path); } catch { return false; }
  return entries.length > 0 && entries.every((e) => SESSION_ENTRIES.test(e)) && !existsSync(join(path, ".git"));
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
      if (now - lastTouchedMs(path) > STALE_SESSION_MS && isSessionDir(path)) {
        rmSync(path, { recursive: true, force: true });
        removed += 1;
      }
    } catch { /* raced with another pruner */ }
  }
  return removed;
}
