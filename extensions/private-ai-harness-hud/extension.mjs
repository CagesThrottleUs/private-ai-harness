// private-ai-harness HUD feeder — GitHub Copilot CLI extension.
//
// Records which sub-agents this session is running, and the account quota, for
// scripts/hud/statusline.mjs (Copilot's statusLine.command). Everything else
// the HUD shows comes from the statusline's own stdin. No hooks: hooks can
// miss calls, cannot see an agent finish unless it is read, and also run in
// VS Code Copilot Chat.
//
// Sub-agent sources, keyed by the toolCallId of the `task` call:
//   subagent.started / completed / failed   lifecycle; completed carries
//                                            `cancelled: true` for a stopped agent
//   tool.execution_start                    the git worktree a tool call works in,
//                                            per sub-agent (agentId) or for the session
//   session.background_tasks_changed        then session.rpc.tasks.list(): the
//                                            runtime's own status, which also
//                                            catches idle agents that write_agent
//                                            resumes (no second subagent.started)
// The list also restores state after an extension reload mid-session.
//
// @spec_id SPEC-3 @req_id REQ-001 REQ-004 REQ-005
// Loaded live with the harness plugin; no install step.
// Config:   PRIVATE_AI_HARNESS_HUD=off disables it.
// Errors:   ~/.private-ai-harness/hud/errors.jsonl
// Selftest: node extension.mjs --selftest
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadJoinSession } from "../lib/copilot-sdk.mjs";
import { HUD_DIR, isSafeId, pruneStaleSessions, readAgents, readSession, updateAgent, writeQuota, writeSession } from "../../scripts/hud/state.mjs";
import { createWorktreeResolver, dirFromCommand, pathFromTool } from "../../scripts/hud/workdir.mjs";

const RECONCILE_DEBOUNCE_MS = 200;
// A hung tasks.list() must not freeze every later reconcile.
const LIST_TIMEOUT_MS = 5_000;
const ERROR_LOG_MAX_BYTES = 256 * 1024;
// How much of the session's event log to replay on join for worktrees.
const REPLAY_BYTES = 512 * 1024;

// ── Pure mapping (covered by --selftest) ──────────────────────────────────────

const TASK_STATUS = Object.freeze({ running: "running", idle: "idle", completed: "done", failed: "failed", cancelled: "cancelled" });

const ms = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
};

// Returns [id, patch] for a sub-agent lifecycle event, or null.
export function agentPatchFromEvent(event) {
  const d = event?.data ?? {};
  if (!d.toolCallId) return null;
  const at = ms(event.timestamp) ?? Date.now();
  switch (event.type) {
    case "subagent.started":
      return [d.toolCallId, {
        agentId: event.agentId ?? null, name: d.agentDisplayName || d.agentName || "agent",
        type: d.agentType || d.agentName || null, description: d.agentDescription || "",
        model: d.model ?? null, mode: d.executionMode ?? null, parentId: d.parentId ?? null,
        status: "running", startedAt: at, endedAt: null, error: null,
      }];
    case "subagent.completed":
      return [d.toolCallId, { status: d.cancelled ? "cancelled" : "done", endedAt: at }];
    case "subagent.failed":
      return [d.toolCallId, { status: "failed", endedAt: at, error: d.error ?? null }];
    default:
      return null;
  }
}

// Returns [id, patch] for a tasks.list() agent entry, or null for shells and unknowns.
export function agentPatchFromTask(task) {
  if (task?.type !== "agent" || !task.toolCallId || !TASK_STATUS[task.status]) return null;
  const finished = task.status !== "running";
  return [task.toolCallId, {
    agentId: task.id ?? null, name: task.displayName || task.agentType || "agent", type: task.agentType ?? null,
    description: task.description ?? "", model: task.resolvedModel ?? task.model ?? null,
    mode: task.executionMode ?? null, status: TASK_STATUS[task.status], startedAt: ms(task.startedAt) ?? null,
    // Idle agents fade from the HUD like finished ones, from when they went idle.
    endedAt: finished ? (ms(task.status === "idle" ? task.idleSince : task.completedAt) ?? null) : null, error: task.error ?? null,
  }];
}

// The usage-billed allowance is `premium_interactions`; otherwise the most used limited one.
export function quotaFromSnapshots(snapshots) {
  const limited = Object.entries(snapshots ?? {})
    .map(([id, q]) => ({ id, used: q?.usedRequests ?? 0, entitlement: q?.entitlementRequests,
      // assistant.usage sends an ISO resetDate; session.quota.get sends epoch ms.
      resetDate: q?.resetDate ?? (Number.isFinite(q?.resetDateEpochMs) ? new Date(q.resetDateEpochMs).toISOString() : null),
      unlimited: Boolean(q?.isUnlimitedEntitlement) || !(q?.entitlementRequests > 0) }))
    .filter((q) => !q.unlimited);
  const pick = limited.find((q) => q.id === "premium_interactions") ?? limited.sort((a, b) => b.used - a.used)[0];
  return pick ? { id: pick.id, used: pick.used, entitlement: pick.entitlement, resetDate: pick.resetDate } : null;
}

// Tool-call starts in a chunk of events.jsonl, oldest first. The chunk may
// begin mid-line, so a line that is not JSON is skipped.
export function toolStartsFromLog(text) {
  const events = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.includes('"tool.execution_start"')) continue;
    try {
      const e = JSON.parse(line);
      if (e?.type === "tool.execution_start") events.push(e);
    } catch { /* partial first line */ }
  }
  return events;
}

function readTail(file, bytes) {
  let fd;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } catch { return ""; } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* already closed */ }
  }
}

// Patches for one tasks.list() reply, given the stored agents:
// - an event newer than the request wins over the listing;
// - failed or cancelled, which only events report, is never downgraded to done;
// - error, start time and agent id are filled in, never cleared;
// - a background agent the runtime no longer lists has finished: done.
export function reconcilePatches(stored, tasks, { eventAt = new Map(), requestedAt }) {
  const byId = new Map(stored.map((a) => [a.id, a]));
  const fresh = (id) => !((eventAt.get(id) ?? 0) > requestedAt);
  const out = [];
  for (const entry of tasks.map(agentPatchFromTask)) {
    if (!entry || !fresh(entry[0])) continue;
    const [id, patch] = entry;
    const prev = byId.get(id);
    for (const k of ["error", "startedAt", "agentId"]) if (patch[k] == null || (k === "startedAt" && prev?.startedAt != null)) delete patch[k];
    if ((prev?.status === "failed" || prev?.status === "cancelled") && patch.status === "done") {
      delete patch.status;
      delete patch.endedAt;
    }
    out.push([id, patch]);
  }
  const listed = new Set(tasks.map((t) => t?.toolCallId));
  for (const a of stored) {
    if ((a.status === "running" || a.status === "idle") && a.mode === "background" && !listed.has(a.id) && fresh(a.id)) {
      out.push([a.id, { status: "done", endedAt: a.endedAt ?? requestedAt }]);
    }
  }
  return out;
}

// Where a tool call's worktree belongs: the session (main agent, no agentId)
// or the file of the sub-agent that made it; null while that agent is unknown.
export function workdirTarget(event, fileIdOf) {
  if (!event?.agentId) return { session: true };
  const id = fileIdOf(event.agentId);
  return id ? { agent: id } : null;
}

export function withTimeout(promise, msLimit) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${msLimit}ms`)), msLimit); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ── Runtime ───────────────────────────────────────────────────────────────────

function logError(where, err, sessionId) {
  try {
    mkdirSync(HUD_DIR, { recursive: true, mode: 0o700 });
    const file = join(HUD_DIR, "errors.jsonl");
    try { if (statSync(file).size > ERROR_LOG_MAX_BYTES) renameSync(file, `${file}.1`); } catch { /* no log yet */ }
    appendFileSync(file,
      JSON.stringify({ at: new Date().toISOString(), host: "copilot", session: sessionId, where, error: String(err?.message ?? err) }) + "\n");
  } catch { /* best-effort */ }
}

async function main() {
  const joinSession = await loadJoinSession();
  const session = await joinSession({});
  const sessionId = session.sessionId;
  if (/^(0|off|false|no)$/i.test(process.env.PRIVATE_AI_HARNESS_HUD ?? "")) return;

  pruneStaleSessions();
  // When each agent last changed from an event, so an older tasks.list() reply
  // cannot undo a newer event.
  const eventAt = new Map();
  const apply = (entry) => { if (entry) updateAgent(sessionId, entry[0], entry[1]); };

  const canList = typeof session.rpc?.tasks?.list === "function";
  if (!canList) logError("tasks.list", "missing on this CLI; sub-agent status comes from events only", sessionId);
  let reconciling = false;
  let again = false;
  let timer = null;
  async function reconcile() {
    if (!canList) return;
    if (reconciling) { again = true; return; }
    reconciling = true;
    try {
      do {
        again = false;
        const requestedAt = Date.now();
        const { tasks = [] } = (await withTimeout(session.rpc.tasks.list(), LIST_TIMEOUT_MS)) ?? {};
        for (const entry of reconcilePatches(readAgents(sessionId), tasks, { eventAt, requestedAt })) apply(entry);
      } while (again);
    } catch (err) {
      logError("tasks.list", err, sessionId);
    } finally {
      reconciling = false;
    }
  }
  const scheduleReconcile = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { reconcile(); }, RECONCILE_DEBOUNCE_MS);
  };

  // Copilot's statusline stdin has no reasoning effort.
  async function refreshModel() {
    if (typeof session.rpc?.model?.getCurrent !== "function") return;
    try {
      const m = await session.rpc.model.getCurrent();
      writeSession(sessionId, { model: m?.modelId ?? null, effort: m?.reasoningEffort ?? null });
    } catch (err) { logError("model.getCurrent", err, sessionId); }
  }

  // assistant.usage only arrives after the first model reply, so a new
  // session would show no quota until then. Seed it from the session's own
  // projection; refresh (a network call) only when nothing is cached yet.
  async function seedQuota() {
    const rpc = session.rpc?.quota;
    if (typeof rpc?.get !== "function") return;
    try {
      let quota = quotaFromSnapshots((await withTimeout(rpc.get(), LIST_TIMEOUT_MS))?.snapshots);
      if (!quota && typeof rpc.refresh === "function") {
        quota = quotaFromSnapshots((await withTimeout(rpc.refresh(), LIST_TIMEOUT_MS))?.snapshots);
      }
      if (quota) writeQuota(sessionId, quota);
    } catch (err) { logError("quota.get", err, sessionId); }
  }

  // Where the session and each sub-agent last worked: a worktree the agent
  // created shows up here though the shell stays in the starting checkout.
  const resolveWorktree = createWorktreeResolver({ cwd: process.cwd() });
  let sessionWorkdir = readSession(sessionId)?.workdir ?? null;
  // agentId → agent file id. A miss is cached too (as null), so an unknown
  // agent costs one directory read, not one per tool call; subagent.started
  // clears it.
  const agentByAgentId = new Map();
  const agentWorkdir = new Map();
  const fileIdOf = (agentId) => {
    if (!agentByAgentId.has(agentId)) {
      agentByAgentId.set(agentId, readAgents(sessionId).find((a) => a.agentId === agentId)?.id ?? null);
    }
    return agentByAgentId.get(agentId);
  };
  function trackWorkdir(event) {
    const workdir = resolveWorktree(event.data?.toolName, event.data?.arguments);
    const target = workdir && workdirTarget(event, fileIdOf);
    if (!target) return;
    if (target.session) {
      if (workdir !== sessionWorkdir) writeSession(sessionId, { workdir });
      sessionWorkdir = workdir;
    } else if (agentWorkdir.get(target.agent) !== workdir) {
      updateAgent(sessionId, target.agent, { workdir });
      agentWorkdir.set(target.agent, workdir);
    }
  }

  session.on((event) => {
    try {
      if (event.type === "tool.execution_start") return trackWorkdir(event);
      if (event.type === "session.background_tasks_changed") return scheduleReconcile();
      // A sub-agent's own model change carries its agentId; only the main one counts.
      if (event.type === "session.model_change" && !event.agentId) return void refreshModel();
      if (event.type === "assistant.usage") {
        const quota = quotaFromSnapshots(event.data?.quotaSnapshots);
        if (quota) writeQuota(sessionId, quota);
        return;
      }
      const entry = agentPatchFromEvent(event);
      if (!entry) return;
      if (event.type === "subagent.started" && event.agentId) agentByAgentId.set(event.agentId, entry[0]);
      eventAt.set(entry[0], Date.now());
      apply(entry);
    } catch (err) { logError(event?.type, err, sessionId); }
  });
  await Promise.all([reconcile(), refreshModel(), seedQuota()]);
  // A reload or /restart joins mid-session: replay recent tool calls so the
  // worktrees show now, not after each agent's next tool call.
  if (!isSafeId(sessionId)) return;
  const log = join(process.env.COPILOT_HOME ?? join(homedir(), ".copilot"), "session-state", sessionId, "events.jsonl");
  for (const event of toolStartsFromLog(readTail(log, REPLAY_BYTES))) {
    try { trackWorkdir(event); } catch (err) { logError("replay", err, sessionId); }
  }
}

// ── Selftest ──────────────────────────────────────────────────────────────────

// @spec_id SPEC-3 @validates_req REQ-001 REQ-004 REQ-005
async function selftest() {
  const failures = [];
  let total = 0;
  const check = (name, cond) => { total += 1; if (!cond) failures.push(name); };
  const t0 = "2026-11-26T06:27:27.000Z";
  // Shapes copied from a real Copilot CLI 1.0.117 events.jsonl.
  const started = { type: "subagent.started", agentId: "17d259d2", timestamp: t0,
    data: { toolCallId: "toolu_1", agentName: "general-purpose", agentDisplayName: "task3-wiring",
      agentDescription: "Implement Task 3", agentType: "general-purpose", executionMode: "background", model: "claude-opus-5.5" } };
  const [id, patch] = agentPatchFromEvent(started);
  check("started: keyed by toolCallId, running", id === "toolu_1" && patch.status === "running" && patch.name === "task3-wiring" &&
    patch.type === "general-purpose" && patch.mode === "background" && patch.startedAt === Date.parse(t0) && patch.agentId === "17d259d2");
  const t1 = "2026-11-26T06:30:00.000Z";
  const completed = agentPatchFromEvent({ type: "subagent.completed", timestamp: t1, data: { toolCallId: "toolu_1" } })[1];
  check("completed: done, ended at the event time", completed.status === "done" && completed.endedAt === Date.parse(t1));
  check("completed: cancelled flag wins over done",
    agentPatchFromEvent({ type: "subagent.completed", data: { toolCallId: "toolu_1", cancelled: true } })[1].status === "cancelled");
  const failed = agentPatchFromEvent({ type: "subagent.failed", timestamp: t1, data: { toolCallId: "x", error: "boom" } })[1];
  check("failed: failed with error and end time", failed.status === "failed" && failed.error === "boom" && failed.endedAt === Date.parse(t1));
  check("events: other types and missing toolCallId ignored",
    agentPatchFromEvent({ type: "tool.execution_start", data: { toolCallId: "x" } }) === null &&
    agentPatchFromEvent({ type: "subagent.started", data: {} }) === null);

  const task = { type: "agent", id: "a1", toolCallId: "toolu_2", displayName: "probe", description: "d", agentType: "explore",
    status: "idle", startedAt: t0, executionMode: "background", resolvedModel: "m" };
  const [tid, tp] = agentPatchFromTask(task);
  check("task: idle maps to idle, ended when it went idle", tid === "toolu_2" && tp.status === "idle" && tp.endedAt === null && tp.model === "m" &&
    agentPatchFromTask({ ...task, idleSince: t0 })[1].endedAt === Date.parse(t0));
  check("task: resumed idle agent goes back to running",
    agentPatchFromTask({ ...task, status: "running", idleSince: t0 })[1].status === "running" &&
    agentPatchFromTask({ ...task, status: "running", idleSince: t0 })[1].endedAt === null);
  check("task: completed maps to done with end time",
    agentPatchFromTask({ ...task, status: "completed", completedAt: t0 })[1].endedAt === Date.parse(t0));
  check("task: cancelled kept", agentPatchFromTask({ ...task, status: "cancelled" })[1].status === "cancelled");
  check("task: shells and unknown statuses ignored",
    agentPatchFromTask({ type: "shell", id: "s", status: "running" }) === null && agentPatchFromTask({ ...task, status: "weird" }) === null);

  const snaps = {
    chat: { entitlementRequests: -1, usedRequests: 0, isUnlimitedEntitlement: true },
    cfi_overage: { entitlementRequests: 20000, usedRequests: 0, resetDate: "2026-12-01T00:00:00Z" },
    premium_interactions: { entitlementRequests: 20000, usedRequests: 11720, resetDate: "2026-12-01T00:00:00Z" },
    // More used than premium, so a "most used" rule alone would pick it.
    other_limit: { entitlementRequests: 50000, usedRequests: 40000, resetDate: "2026-12-01T00:00:00Z" },
  };
  const q = quotaFromSnapshots(snaps);
  check("quota: premium_interactions preferred over a more-used limit", q.id === "premium_interactions" && q.used === 11720 && q.entitlement === 20000);
  check("quota: falls back to most-used limited", quotaFromSnapshots({ a: { entitlementRequests: 10, usedRequests: 1 }, b: { entitlementRequests: 10, usedRequests: 5 } }).id === "b");
  check("quota: session.quota.get epoch-ms reset becomes an ISO date",
    quotaFromSnapshots({ premium_interactions: { entitlementRequests: 20000, usedRequests: 5, resetDateEpochMs: Date.parse("2026-12-01T00:00:00Z") } })
      .resetDate === "2026-12-01T00:00:00.000Z");
  check("quota: unlimited or missing gives null", quotaFromSnapshots({ chat: snaps.chat }) === null && quotaFromSnapshots(undefined) === null);

  check("workdir: last cd or git -C in a command, quotes and subshells handled",
    dirFromCommand('cd /a && make && cd "/b c"') === "/b c" && dirFromCommand("(cd /w && ls)") === "/w" &&
    dirFromCommand("git -C /r status && cd /s") === "/s" && dirFromCommand("git -C ~/x log") === "~/x");
  check("workdir: variables, globs and non-cd text are not guessed",
    dirFromCommand("cd $HOME") === null && dirFromCommand("echo cd") === null && dirFromCommand(undefined) === null);
  check("workdir: path from file tools and search paths",
    pathFromTool("edit", { path: "/p/f.js" }) === "/p/f.js" && pathFromTool("glob", { paths: ["/q", "/r"] }) === "/q" &&
    pathFromTool("grep", { paths: "/g" }) === "/g" && pathFromTool("sql", { query: "x" }) === null);
  // Real, existing directories, so each lookup reaches the git step.
  const here = process.cwd();
  const tmp = realpathSync(tmpdir());
  const fakeGit = (tops) => (dir) => tops[dir] ?? null;
  const sameRepo = createWorktreeResolver({ cwd: here, git: fakeGit({
    [here]: { top: here, common: "/repo/.git" }, [tmp]: { top: tmp, common: "/repo/.git" } }) });
  const otherRepo = createWorktreeResolver({ cwd: here, git: fakeGit({
    [here]: { top: here, common: "/repo/.git" }, [tmp]: { top: tmp, common: "/other/.git" } }) });
  const noRepo = createWorktreeResolver({ cwd: here, git: fakeGit({ [tmp]: { top: tmp, common: "/other/.git" } }) });
  check("workdir: a worktree of the same repository resolves, another repository does not",
    sameRepo("view", { path: tmp }) === tmp && otherRepo("view", { path: tmp }) === null);
  check("workdir: a session not started in a repository follows none", noRepo("view", { path: tmp }) === null);

  const agentsNow = [
    { id: "bg-run", status: "running", mode: "background", startedAt: 1 },
    { id: "sync-run", status: "running", mode: "sync", startedAt: 1 },
    { id: "fresh", status: "running", mode: "background", startedAt: 1 },
    { id: "was-failed", status: "failed", mode: "background", startedAt: 1, error: "boom" },
    { id: "was-cancelled", status: "cancelled", mode: "background", startedAt: 1 },
  ];
  const listing = [
    { type: "agent", id: "a", toolCallId: "was-failed", status: "completed", startedAt: t1, completedAt: t1 },
    { type: "agent", id: "b", toolCallId: "was-cancelled", status: "completed", startedAt: t1, completedAt: t1 },
  ];
  const patches = new Map(reconcilePatches(agentsNow, listing, { eventAt: new Map([["fresh", 2000]]), requestedAt: 1000 }));
  check("reconcile: an unlisted background agent is done; sync agents and newer events are left alone",
    patches.get("bg-run")?.status === "done" && patches.get("bg-run").endedAt === 1000 && !patches.has("sync-run") && !patches.has("fresh"));
  check("reconcile: failed and cancelled are not downgraded, error and start time kept",
    patches.get("was-failed")?.status === undefined && !("error" in patches.get("was-failed")) && !("startedAt" in patches.get("was-failed")) &&
    patches.get("was-cancelled")?.status === undefined);
  const resumed = new Map(reconcilePatches([{ id: "r", status: "idle", mode: "background", startedAt: 1, endedAt: 5 }],
    [{ type: "agent", id: "a", toolCallId: "r", status: "running", startedAt: t0 }], { requestedAt: 10 }));
  check("reconcile: an idle agent resumed by write_agent is running again", resumed.get("r").status === "running" && resumed.get("r").endedAt === null);

  const known = (agentId) => ({ "agent-1": "toolu_9" })[agentId] ?? null;
  check("route: a main-agent call sets the session, a sub-agent call its own file, an unknown agent nothing",
    workdirTarget({ data: {} }, known).session === true && workdirTarget({ agentId: "agent-1" }, known).agent === "toolu_9" &&
    workdirTarget({ agentId: "agent-2" }, known) === null);
  let timedOut = false;
  try { await withTimeout(new Promise(() => {}), 20); } catch { timedOut = true; }
  check("tasks.list: a hung call times out", timedOut && (await withTimeout(Promise.resolve(7), 20)) === 7);

  const logChunk = 'ype":"tool.execution_start","data":{"toolName":"x"}}\n' +
    JSON.stringify({ type: "tool.execution_start", agentId: "a1", data: { toolName: "bash", arguments: { command: "cd /w" } } }) + "\n" +
    JSON.stringify({ type: "tool.execution_complete", data: {} }) + "\n" +
    JSON.stringify({ type: "tool.execution_start", data: { toolName: "view", arguments: { path: "/v" } } });
  const replayed = toolStartsFromLog(logChunk);
  check("replay: tool starts from a log tail, partial first line and other events skipped",
    replayed.length === 2 && replayed[0].agentId === "a1" && replayed[1].data.arguments.path === "/v");

  if (failures.length) {
    console.error(`hud selftest: ${failures.length}/${total} failed\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log(`hud selftest: ${total}/${total} passed`);
  return 0;
}

if (process.argv.includes("--selftest")) process.exit(await selftest());
else await main().catch((err) => logError("main", err, null));
