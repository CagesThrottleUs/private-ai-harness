#!/usr/bin/env node
// private-ai-harness HUD feeder — Claude Code hooks (hooks/hud.json).
//
// Claude's statusLine stdin carries no sub-agent data, so these hooks record it
// in scripts/hud/state.mjs for scripts/hud/statusline.mjs:
//   SubagentStart  {agent_id, agent_type}   running (also fires on resume)
//   SubagentStop   {agent_id}               done
//   PostToolUse    Agent/Task tool          the task's description as its name
//   Stop / SubagentStop  background_tasks[] the runtime's own status for listed agents
//   SessionStart                            prunes state of long-dead sessions
//
// Only Claude-shaped payloads (snake_case session_id + hook_event_name) are
// handled: Copilot CLI also reads plugin hooks but sends camelCase payloads,
// and its extension already records its agents.
// @spec_id SPEC-3 @req_id REQ-006
// Selftest: node claude-hook.mjs --selftest
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HUD_DIR, pruneStaleSessions, readAgent, readAgents, updateAgent } from "./state.mjs";

const BG_STATUS = Object.freeze({
  pending: "running", running: "running", waiting: "idle", idle: "idle", completed: "done",
  failed: "failed", error: "failed", killed: "cancelled", cancelled: "cancelled", stopped: "cancelled",
});

export function handle(p, { now = Date.now(), dir = HUD_DIR } = {}) {
  const sid = p?.session_id;
  if (typeof sid !== "string" || typeof p.hook_event_name !== "string") return;
  switch (p.hook_event_name) {
    case "SessionStart":
      pruneStaleSessions(now, dir);
      return;
    case "SubagentStart": {
      if (!p.agent_id) return;
      const prev = readAgent(sid, p.agent_id, dir);
      updateAgent(sid, p.agent_id, {
        type: p.agent_type ?? prev?.type ?? null, name: prev?.name ?? p.agent_type ?? "agent",
        status: "running", startedAt: prev?.startedAt ?? now, endedAt: null,
      }, dir);
      return;
    }
    case "SubagentStop":
      if (p.agent_id) updateAgent(sid, p.agent_id, { status: "done", endedAt: now }, dir);
      reconcile(sid, p.background_tasks, now, dir);
      return;
    case "Stop":
      reconcile(sid, p.background_tasks, now, dir);
      return;
    case "PostToolUse": {
      if (!/^(Agent|Task)$/.test(p.tool_name ?? "")) return;
      const id = p.tool_response?.agentId ?? p.tool_response?.agent_id;
      const input = p.tool_input ?? {};
      if (id && input.description) {
        updateAgent(sid, id, { name: input.description, type: input.subagent_type ?? null, description: input.description }, dir);
      }
    }
  }
}

// background_tasks[] is Claude's own snapshot; trust it for agents we know.
function reconcile(sid, tasks, now, dir) {
  if (!Array.isArray(tasks)) return;
  const known = new Map(readAgents(sid, dir).map((a) => [a.id, a]));
  for (const t of tasks) {
    const status = BG_STATUS[t?.status];
    const agent = known.get(t?.id);
    if (t?.type !== "subagent" || !status || !agent || agent.status === status) continue;
    const finished = status !== "running" && status !== "idle";
    updateAgent(sid, t.id, { status, endedAt: finished ? (agent.endedAt ?? now) : null }, dir);
  }
}

// @spec_id SPEC-3 @validates_req REQ-006
function selftest() {
  const failures = [];
  let total = 0;
  const check = (name, cond) => { total += 1; if (!cond) failures.push(name); };
  const dir = mkdtempSync(join(tmpdir(), "hud-claude-"));
  try {
    const base = { session_id: "c1", transcript_path: "/t", cwd: "/w" };
    handle({ ...base, hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "Explore" }, { now: 1000, dir });
    check("start: running, named by type", readAgent("c1", "a1", dir)?.status === "running" && readAgent("c1", "a1", dir).name === "Explore");
    handle({ ...base, hook_event_name: "PostToolUse", tool_name: "Agent",
      tool_input: { description: "Find auth code", subagent_type: "Explore" },
      tool_response: { status: "async_launched", agentId: "a1" } }, { now: 1100, dir });
    check("post-tool: description becomes the name", readAgent("c1", "a1", dir).name === "Find auth code");
    handle({ ...base, hook_event_name: "SubagentStop", agent_id: "a1" }, { now: 5000, dir });
    const done = readAgent("c1", "a1", dir);
    check("stop: done with end time, name kept", done.status === "done" && done.endedAt === 5000 && done.name === "Find auth code");
    handle({ ...base, hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "Explore" }, { now: 9000, dir });
    const resumed = readAgent("c1", "a1", dir);
    check("resume: running again, keeps name and first start", resumed.status === "running" && resumed.startedAt === 1000 &&
      resumed.endedAt === null && resumed.name === "Find auth code");
    // "sh" is a known agent id here, so only the type filter keeps its shell task out.
    handle({ ...base, hook_event_name: "SubagentStart", agent_id: "sh", agent_type: "Explore" }, { now: 9100, dir });
    handle({ ...base, hook_event_name: "Stop", background_tasks: [
      { id: "a1", type: "subagent", status: "killed" }, { id: "zz", type: "subagent", status: "running" }, { id: "sh", type: "shell", status: "completed" }] },
    { now: 9500, dir });
    check("stop: a killed agent is cancelled with an end time",
      readAgent("c1", "a1", dir).status === "cancelled" && readAgent("c1", "a1", dir).endedAt === 9500);
    check("stop: unknown agents and shell tasks are not recorded",
      readAgent("c1", "zz", dir) === null && readAgent("c1", "sh", dir).status === "running");
    handle({ sessionId: "c1", hookEventName: "subagentStart", agentId: "cp1" }, { dir });
    handle({ session_id: "c1", agent_id: "x" }, { dir });
    check("copilot-shaped or untagged payloads ignored", readAgent("c1", "cp1", dir) === null && readAgent("c1", "x", dir) === null);
    handle({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: { agentId: "b" }, tool_input: { description: "d" } }, { dir });
    check("post-tool: other tools ignored", readAgent("c1", "b", dir) === null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`claude-hook selftest: ${failures.length}/${total} failed\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log(`claude-hook selftest: ${total}/${total} passed`);
  return 0;
}

async function main() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  try { handle(JSON.parse(data)); } catch { /* a HUD must never fail a hook */ }
}

if (process.argv.includes("--selftest")) process.exit(selftest());
else await main().catch(() => {});
