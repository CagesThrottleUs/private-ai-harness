#!/usr/bin/env node
// private-ai-harness HUD — host-neutral status line.
// @spec_id SPEC-3 @req_id REQ-002 REQ-003 REQ-005 REQ-006 REQ-007 REQ-009
//
// Set as the host's status-line command; the host pipes session JSON on stdin:
//   Copilot CLI  settings.json  "statusLine": {"type": "command", "command": "node <repo>/scripts/hud/statusline.mjs"}
//   Claude Code  settings.json  "statusLine": {"type": "command", "command": "node <repo>/scripts/hud/statusline.mjs"}
//
//   opus-5.5 high │ PersonalCode/WallpaperMachine │ ⎇ main* │ Session name │ 10m
//   ctx ━───────── 14% 137.4k/1.0M │ quota ━━━━━━──── 59% 11720/20000 · 3d │ credits 143.64
//   agents ● reviewer [explore] 2m │ ○ planner [task] idle │ ✓ probe [explore] 41s
//
// Lines 1–2 come from stdin (plus git). Quota and agents come from the state a
// host feeder writes (scripts/hud/state.mjs): the Copilot extension
// extensions/private-ai-harness-hud, or scripts/hud/claude-hook.mjs.
//
// Config:   PRIVATE_AI_HARNESS_HUD=off prints nothing.
//           PRIVATE_AI_HARNESS_HUD_COLUMNS forces the width.
//           PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS keeps finished agents visible (default 120).
//           PRIVATE_AI_HARNESS_HUD_MAX_AGENTS caps the agent rows (default 8).
//           PRIVATE_AI_HARNESS_HUD_COLORS=truecolor|256|16|none forces the colour depth
//           (default: from COLORTERM, TERM_PROGRAM and TERM). NO_COLOR disables colour.
// Preview:  node statusline.mjs --preview   (every state, this terminal's colours)
// Selftest: node statusline.mjs --selftest
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { isatty, WriteStream } from "node:tty";
import { fileURLToPath } from "node:url";
import { isElsewhere } from "./workdir.mjs";
import { HUD_DIR, newerQuota, pruneStaleSessions, readAgents, readQuota, readSession, updateAgent, writeQuota, writeSession } from "./state.mjs";

const BAR_CELLS = 10;
const GIT_TIMEOUT_MS = 800;

// ── Formatting ────────────────────────────────────────────────────────────────

const ANSI = /\x1b\[[0-9;]*m/g;

// Terminal cells for one code point: East Asian wide and emoji take two.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u;
const cells = (ch) => (WIDE.test(ch) ? 2 : 1);
export const visibleLength = (s) => [...s.replace(ANSI, "")].reduce((n, ch) => n + cells(ch), 0);

// Text from the host, the agent or git reaches the user's terminal, so it may
// carry no control characters: OSC/CSI/other escape sequences are dropped and
// every remaining C0, DEL and C1 character becomes a space. Without this a
// sub-agent named "x\x1b]52;c;…\x07" could write the clipboard.
export function clean(value, max = 120) {
  if (value == null) return null;
  const s = String(value)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-_]/g, "")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
  return [...s].slice(0, max).join("");
}

// Colour by role in four visibility tiers, so what needs attention reads first:
//   1 act on it   bold, state colour       ctx %, quota %, running/failed agents
//   2 identity    one hue per thing        model, project, branch, title, time, credits
//   3 context     muted                    labels, quiet agents
//   4 structure   dim / faint              denominators, reset, separators, bar tracks
// The hues sit around the wheel at one perceived lightness (OKLCH L≈80%, low
// chroma), so each segment is recognisable without any of them shouting, and
// nothing uses the terminal's pure white. No purple anywhere: Copilot's own
// footer is lavender, and the HUD should not blend into it.
// Each role: [truecolor hex, 16-colour SGR fallback].
export const THEME = Object.freeze({
  text: ["#cdd4de", "37"], // values: soft cool off-white
  // Identities sit apart on the hue wheel, clear of the state hues (green,
  // amber, rose), so no two segments read alike.
  model: ["#82b6f0", "34"], // azure
  branch: ["#86dcbf", "36"], // mint
  title: ["#f2b6c2", "97"], // rose-pink: session name (16 colours have no non-purple pink)
  time: ["#d3c49c", "93"], // sand: elapsed
  credits: ["#f4a283", "91"], // coral: money
  ok: ["#94d3a2", "32"],
  warn: ["#e8c07a", "33"],
  danger: ["#ea7f96", "31"],
  idle: ["#8fb3d1", "36"], // steel
  // Neutrals are slate (cool blue-grey), not lavender, so purple stays the
  // model's alone.
  muted: ["#8d97a8", "2"],
  dim: ["#68717f", "2"],
  faint: ["#414854", "90"],
});
// The project's colour comes from its name, so every shell on the same
// project shares a colour and different projects look different at a glance.
// These hues sit between the header's identity hues, at the same lightness.
export const PROJECT_HUES = Object.freeze([
  ["#c4dc8c", "92"], // lime
  ["#86d4e4", "96"], // cyan
  ["#ecd08a", "93"], // gold
  ["#f2bf8f", "33"], // apricot
]);

export function projectHue(label) {
  let h = 0;
  for (const ch of label ?? "") h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PROJECT_HUES[h % PROJECT_HUES.length];
}

const FADE_TOWARD = "#1e1e1e";
const FADE = 0.45;

export function mix(hex, toward, t) {
  const [a, b] = [rgb(hex), rgb(toward)];
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Nearest xterm-256 cube colour.
function to256([r, g, b]) {
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

export function colorDepth(env = process.env) {
  const forced = (env.PRIVATE_AI_HARNESS_HUD_COLORS ?? "").toLowerCase();
  if (["truecolor", "256", "16", "none"].includes(forced)) return forced;
  if ("NO_COLOR" in env) return "none";
  if (/truecolor|24bit/i.test(env.COLORTERM ?? "")) return "truecolor";
  if (/^(ghostty|iTerm\.app|WezTerm|vscode|Apple_Terminal)$/.test(env.TERM_PROGRAM ?? "")) {
    return env.TERM_PROGRAM === "Apple_Terminal" ? "256" : "truecolor";
  }
  return /256/.test(env.TERM ?? "") ? "256" : "16";
}

export function palette(depth) {
  const wrap = (sgr) => (s) => (depth === "none" || !s ? s : `\x1b[${sgr}m${s}\x1b[0m`);
  const col = { bold: wrap("1"), italic: wrap("3"), plain: (s) => s };
  const fg = (hex, sgr16) => (depth === "truecolor" ? `38;2;${rgb(hex).join(";")}`
    : depth === "256" ? `38;5;${to256(rgb(hex))}` : sgr16);
  for (const [role, [hex, sgr16]] of Object.entries(THEME)) col[role] = wrap(fg(hex, sgr16));
  // `faded` mixes the hue toward a dark background: same identity, less weight.
  col.hue = ([hex, sgr16], faded = false) =>
    wrap(faded ? (depth === "16" ? `2;${sgr16}` : fg(mix(hex, FADE_TOWARD, FADE), sgr16)) : fg(hex, sgr16));
  return col;
}

const sep = (col) => col.faint(" │ ");
const tone = (pct, col) => (pct >= 80 ? col.danger : pct >= 50 ? col.warn : col.ok);

export function compact(n) {
  if (!(n >= 0)) return "?";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}

export function duration(ms) {
  if (!(ms >= 0)) return "";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, "0")}m`;
}

// A thin line instead of solid blocks: the fill carries the state colour, the
// track stays faint, so a half-full bar no longer outweighs the numbers.
function bar(pct, col) {
  const p = Math.max(0, Math.min(100, pct));
  const filled = Math.round((p / 100) * BAR_CELLS);
  return tone(p, col)("━".repeat(filled)) + col.faint("─".repeat(BAR_CELLS - filled));
}

// Cuts to `max` visible columns, keeping escape sequences intact.
export function truncate(s, max) {
  if (!(max > 0) || visibleLength(s) <= max) return s;
  const reset = s.includes("\x1b[") ? "\x1b[0m" : "";
  let out = "";
  let seen = 0;
  for (const part of s.split(/(\x1b\[[0-9;]*m)/)) {
    if (ANSI.test(part)) { ANSI.lastIndex = 0; out += part; continue; }
    for (const ch of part) {
      if (seen + cells(ch) > max - 1) return `${out}…${reset}`;
      out += ch;
      seen += cells(ch);
    }
  }
  return out;
}

// Joins segments, dropping trailing ones that don't fit before cutting the last.
function fit(segments, width, col) {
  const parts = segments.filter(Boolean);
  const s = sep(col);
  if (!width) return parts.join(s);
  while (parts.length > 1 && visibleLength(parts.join(s)) > width) parts.pop();
  return truncate(parts.join(s), width);
}

// ── Input ─────────────────────────────────────────────────────────────────────

// Maps a host's statusline JSON onto one shape. Claude Code tags its payload
// with hook_event_name "Status"; everything else is read as Copilot.
export function normalize(input) {
  const s = input ?? {};
  const host = s.hook_event_name === "Status" ? "claude" : "copilot";
  const m = s.model ?? {};
  const effort = m.reasoning_effort ?? m.reasoningEffort ?? m.effort ?? s.effort?.level ?? s.reasoning_effort ?? s.reasoningEffort ?? null;
  const cw = s.context_window ?? {};
  const cu = cw.current_usage;
  const used = cw.current_context_tokens ??
    (cu ? (cu.input_tokens ?? 0) + (cu.cache_creation_input_tokens ?? 0) + (cu.cache_read_input_tokens ?? 0) : null);
  const limit = cw.displayed_context_limit ?? cw.context_window_size ?? null;
  const pct = cw.current_context_used_percentage ?? cw.used_percentage ?? (used != null && limit ? (used / limit) * 100 : null);
  const usd = s.cost?.total_cost_usd;
  return {
    host,
    sessionId: s.session_id ?? null,
    cwd: s.workspace?.current_dir ?? s.cwd ?? process.cwd(),
    model: clean(m.id ?? m.display_name ?? "", 40)?.replace(/^claude-/, "") || null,
    effort: clean(effort, 16),
    sessionName: clean(s.session_name, 80),
    durationMs: s.cost?.total_duration_ms ?? null,
    ctx: limit ? { used, limit, pct } : null,
    credits: clean(s.ai_used?.formatted, 16) ?? (typeof usd === "number" ? `$${usd.toFixed(2)}` : null),
    // Claude subscription windows; resets_at is epoch seconds.
    limits: [["5h", s.rate_limits?.five_hour], ["7d", s.rate_limits?.seven_day]]
      .filter(([, l]) => typeof l?.used_percentage === "number")
      .map(([label, l]) => ({ label, pct: l.used_percentage, resetsAt: l.resets_at ? l.resets_at * 1000 : null })),
  };
}

export function gitStatus(cwd) {
  try {
    // fsmonitor off: a repository's config must not get to start a process here.
    const out = execFileSync("git", ["-c", "core.fsmonitor=false", "-C", cwd, "status", "--porcelain=v2", "--branch", "--untracked-files=no"],
      { encoding: "utf8", timeout: GIT_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });
    let branch = null;
    let oid = null;
    let dirty = false;
    for (const line of out.split("\n")) {
      if (line.startsWith("# branch.head ")) branch = line.slice(14);
      else if (line.startsWith("# branch.oid ")) oid = line.slice(13);
      else if (line && !line.startsWith("#")) dirty = true;
    }
    if (branch === "(detached)") branch = oid ? oid.slice(0, 7) : "detached";
    return branch ? { branch: clean(branch, 60), dirty } : null;
  } catch { return null; }
}

// ── Lines ─────────────────────────────────────────────────────────────────────

// Icons. `nerd` uses Codicons (VS Code's own set) from a Nerd Font, such as
// Symbols Nerd Font Mono as a fallback after your text font; `unicode` needs no
// special font. Each icon takes its segment's colour.
export const ICONS = Object.freeze({
  nerd: {
    model: "\uec10", project: "\uea62", branch: "\uec6f", worktree: "\uec7e", title: "\ueac7", time: "\ueb7c",
    ctx: "\uebd2", quota: "\ueacd", credits: "\ueac9", agents: "\uec20",
    running: "\ueb19", idle: "\uead1", done: "\uebb3", failed: "\uea87", cancelled: "\ueabd",
  },
  unicode: {
    model: "", project: "", branch: "⎇", worktree: "⌂", title: "", time: "",
    ctx: "", quota: "", credits: "", agents: "",
    running: "●", idle: "○", done: "✓", failed: "✗", cancelled: "⊘",
  },
});

export function iconSet(argv = process.argv, env = process.env) {
  const at = argv.indexOf("--icons");
  const flag = argv.find((a) => a.startsWith("--icons="))?.slice(8) ?? (at >= 0 ? argv[at + 1] : undefined);
  const pick = (flag ?? env.PRIVATE_AI_HARNESS_HUD_ICONS ?? "").toLowerCase();
  if (Object.hasOwn(ICONS, pick)) return ICONS[pick];
  // Ghostty ships the Nerd Font symbols built in.
  return env.TERM_PROGRAM === "ghostty" ? ICONS.nerd : ICONS.unicode;
}

// `icon text`, or just `text` when the set has no icon for it.
const withIcon = (icon, text) => (icon ? `${icon} ${text}` : text);

// The worktree folder an agent works in, when it is not the shell's checkout.
const worktreeTag = (dir, col, ic) => ` ${col.dim(ic.worktree)} ${col.muted(clean(basename(dir), 40))}`;

const EFFORT_COST = { xhigh: "credits", max: "credits", high: "model" };

// Each header segment is a tier-2 identity with its own hue; its icon shares it.
function headerLine(n, git, col, ic) {
  const project = n.cwd ? join(basename(dirname(n.cwd)), basename(n.cwd)) : null;
  const effort = n.effort ? col[EFFORT_COST[n.effort] ?? "muted"](` ${n.effort}`) : "";
  const projectCol = col.hue(projectHue(project));
  return [
    n.model && `${col.model(withIcon(ic.model, n.model))}${effort}`,
    project && col.bold(projectCol(withIcon(ic.project, project))),
    git && `${col.branch(withIcon(ic.branch, git.branch))}${git.dirty ? col.warn("*") : ""}${git.worktree ? worktreeTag(git.worktree, col, ic) : ""}`,
    n.sessionName && col.italic(col.title(withIcon(ic.title, n.sessionName.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 80)))),
    n.durationMs != null && col.time(withIcon(ic.time, duration(n.durationMs))),
  ];
}

export function daysUntil(iso, now) {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - now) / 86_400_000)) : null;
}

// label  bar  pct  used/limit · reset — the percentage takes the bar's colour,
// so the eye reads state first and detail second.
function meter(label, pct, detail, col, icon = "") {
  return `${col.muted(withIcon(icon, label))} ${bar(pct, col)} ${col.bold(tone(pct, col)(`${Math.round(pct)}%`))}${detail ? ` ${detail}` : ""}`;
}

function usageLine(n, quota, now, col, ic = ICONS.unicode) {
  const segs = [];
  if (n.ctx) {
    segs.push(meter("ctx", n.ctx.pct ?? 0, `${col.text(compact(n.ctx.used))}${col.dim(`/${compact(n.ctx.limit)}`)}`, col, ic.ctx));
  }
  if (quota?.entitlement > 0) {
    const days = daysUntil(quota.resetDate, now);
    segs.push(meter("quota", (quota.used / quota.entitlement) * 100,
      `${col.text(String(quota.used))}${col.dim(`/${quota.entitlement}`)}${days != null ? col.dim(` · ${days}d`) : ""}`, col, ic.quota));
  }
  for (const l of n.limits) {
    segs.push(meter(l.label, l.pct, l.resetsAt ? col.dim(`· ${duration(Math.max(0, l.resetsAt - now))}`) : "", col));
  }
  if (n.credits != null) segs.push(`${col.muted(withIcon(ic.credits, "credits"))} ${col.credits(n.credits)}`);
  return segs;
}

const ORDER = { running: 0, idle: 1, failed: 2, cancelled: 2, done: 2 };
const rank = (a) => (Object.hasOwn(ORDER, a.status) ? ORDER[a.status] : 3);

// Running agents, then idle and finished ones within `recentMs` of stopping
// (an idle agent with no known stop time stays), newest first.
export function visibleAgents(agents, now, recentMs) {
  return agents
    .filter((a) => a.status === "running" || (a.endedAt ? now - a.endedAt <= recentMs : a.status === "idle"))
    .sort((a, b) => rank(a) - rank(b) ||
      (a.status === "running" ? (a.startedAt ?? 0) - (b.startedAt ?? 0) : (b.endedAt ?? 0) - (a.endedAt ?? 0)));
}

// Each agent's name keeps one colour for its life, assigned in launch order so
// agents started together never share one. The state icon carries the state
// colour; a stopped agent keeps its colour but faded toward the background.
export const AGENT_HUES = Object.freeze([
  ["#82b6f0", "94"], ["#c4dc8c", "92"], ["#f2b6c2", "91"], ["#86d4e4", "96"],
  ["#ecd08a", "93"], ["#86dcbf", "36"], ["#f2bf8f", "33"], ["#d3c49c", "37"],
]);

// Launch order across all of the session's agents, including faded ones, so an
// agent's colour does not shift when another drops off the line.
export function agentHues(allAgents) {
  const order = [...allAgents].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || String(a.id).localeCompare(String(b.id)));
  return new Map(order.map((a, i) => [a.id, AGENT_HUES[i % AGENT_HUES.length]]));
}

// Names longer than this break the column instead of pushing every row right.
export const NAME_WIDTH_MAX = 28;
const STATE_ROLE = { running: "warn", idle: "idle", done: "ok", failed: "danger", cancelled: "dim" };

// One agent per row: state icon, name (in its own colour, padded so the
// columns line up), type, worktree, then time or state.
function agentText(a, now, col, cwd, ic, hue, nameWidth) {
  const faded = a.status !== "running" && a.status !== "failed";
  const name = `${clean(a.name, 40) || "agent"}${a.parentId ? " ↳" : ""}`;
  const padded = name + " ".repeat(Math.max(0, nameWidth - visibleLength(name)));
  const label = faded ? col.hue(hue ?? AGENT_HUES[0], true)(padded) : col.bold(col.hue(hue ?? AGENT_HUES[0])(padded));
  const type = `${a.type && a.type !== a.name ? ` ${col.dim(`[${clean(a.type, 32)}]`)}` : ""}${isElsewhere(a.workdir, cwd) ? worktreeTag(a.workdir, col, ic) : ""}`;
  const took = duration((a.endedAt ?? now) - (a.startedAt ?? now));
  const tails = { running: col.muted(took), idle: col.dim("idle"), failed: col.bold(col.danger("failed")), cancelled: col.dim("cancelled") };
  const tail = Object.hasOwn(tails, a.status) ? tails[a.status] : col.dim(took);
  const st = Object.hasOwn(STATE_ROLE, a.status) ? a.status : "done";
  return `${col[STATE_ROLE[st]](ic[st])} ${label}${type} ${tail}`;
}

// A summary row (counts by state), then one row per agent under a tree
// connector, at most `maxRows` of them.
function agentsLines(agents, hues, now, width, col, cwd, ic, maxRows) {
  if (!agents.length) return [];
  const counts = {};
  for (const a of agents) counts[a.status] = (counts[a.status] ?? 0) + 1;
  const summary = ["running", "idle", "failed", "cancelled", "done"].filter((st) => counts[st])
    .map((st) => `${col[STATE_ROLE[st]](ic[st])} ${col.muted(`${counts[st]} ${st}`)}`).join(col.faint(" · "));
  const shown = agents.slice(0, maxRows);
  const nameWidth = Math.min(NAME_WIDTH_MAX, Math.max(...shown.map((a) => visibleLength(clean(a.name, 40) || "agent") + (a.parentId ? 2 : 0))));
  const hidden = agents.length - shown.length;
  const rows = shown.map((a, i) => {
    const last = i === shown.length - 1 && !hidden;
    return `  ${col.faint(last ? "└" : "├")} ${agentText(a, now, col, cwd, ic, hues.get(a.id), nameWidth)}`;
  });
  if (hidden) rows.push(`  ${col.faint("└")} ${col.muted(`+${hidden} more`)}`);
  const lines = [`${col.muted(withIcon(ic.agents, "agents"))} ${summary}`, ...rows];
  return width ? lines.map((l) => truncate(l, width)) : lines;
}

export function render(input, { now = Date.now(), width, depth = "none", icons = ICONS.unicode, dir = HUD_DIR, recentMs = 120_000, maxAgents = 8, git } = {}) {
  const col = palette(depth);
  const n = normalize(input);
  const session = readSession(n.sessionId, dir);
  n.effort ??= session?.effort ?? null;
  // Follow the worktree the agent works in, not the checkout the shell opened.
  const worktree = isElsewhere(session?.workdir, n.cwd) ? session.workdir : null;
  if (git === undefined) git = gitStatus(worktree ?? n.cwd);
  if (git && worktree) git = { ...git, worktree };
  const quota = readQuota(n.sessionId, dir);
  const all = readAgents(n.sessionId, dir);
  const agents = visibleAgents(all, now, recentMs);
  return [
    fit(headerLine(n, git, col, icons), width, col),
    fit(usageLine(n, quota, now, col, icons), width, col),
    ...agentsLines(agents, agentHues(all), now, width, col, n.cwd, icons, maxAgents),
  ].filter(Boolean).join("\n");
}

// ── Entry ─────────────────────────────────────────────────────────────────────

function detectWidth() {
  const forced = Number(process.env.PRIVATE_AI_HARNESS_HUD_COLUMNS);
  if (forced > 0) return forced;
  if (process.stdout.columns) return process.stdout.columns;
  const env = Number(process.env.COLUMNS);
  if (env > 0) return env;
  // The host pipes stdout, so ask the controlling terminal.
  let fd;
  try {
    fd = openSync("/dev/tty", "r+");
    if (!isatty(fd)) return undefined;
    const cols = new WriteStream(fd).columns;
    return cols > 0 ? cols : undefined;
  } catch { return undefined; } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* already closed */ }
  }
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function main() {
  if (/^(0|off|false|no)$/i.test(process.env.PRIVATE_AI_HARNESS_HUD ?? "")) return;
  let input = {};
  try { input = JSON.parse(await readStdin()); } catch { /* render what we can */ }
  const recent = Number(process.env.PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS);
  const maxAgents = Number(process.env.PRIVATE_AI_HARNESS_HUD_MAX_AGENTS);
  const width = detectWidth();
  process.stdout.write(render(input, {
    width: width ? width - 2 : undefined, depth: colorDepth(), icons: iconSet(), recentMs: recent >= 0 ? recent * 1000 : undefined,
    maxAgents: maxAgents >= 1 ? maxAgents : undefined,
  }) + "\n");
}

// ── Preview ───────────────────────────────────────────────────────────────────

// Every segment and agent state, in this terminal's colour depth.
function preview() {
  process.stdout.on("error", () => {}); // e.g. piped into head
  const dir = mkdtempSync(join(tmpdir(), "hud-preview-"));
  try {
    const now = Date.now();
    const min = 60_000;
    writeQuota("preview", { used: 12_480, entitlement: 20_000, resetDate: new Date(now + 3 * 86_400_000).toISOString() }, dir);
    const agents = [
      ["reviewer", "explore", "running", 2 * min, null],
      ["planner", "general-purpose", "idle", 9 * min, min],
      ["probe", "explore", "done", 3 * min, 40_000],
      ["migrator", "task", "failed", 4 * min, 20_000],
      ["linter", "task", "cancelled", 5 * min, 10_000],
    ];
    for (const [name, type, status, ago, ended] of agents) {
      updateAgent("preview", name, { name, type, status, startedAt: now - ago, endedAt: ended ? now - ended : null }, dir);
    }
    for (const pct of [27, 63, 91]) {
      process.stdout.write(render({
        session_id: "preview", cwd: process.cwd(), session_name: "Create Custom HUD for Copilot",
        model: { id: "claude-opus-5.5", reasoning_effort: "high" }, cost: { total_duration_ms: 31 * min }, ai_used: { formatted: "1085.22" },
        context_window: { current_context_tokens: pct * 10_000, displayed_context_limit: 1_000_000, current_context_used_percentage: pct },
      }, { now, dir, depth: colorDepth(), icons: iconSet(), width: detectWidth() }) + "\n\n");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── Selftest ──────────────────────────────────────────────────────────────────

// @spec_id SPEC-3 @validates_req REQ-002 REQ-003 REQ-004 REQ-005 REQ-006 REQ-007 REQ-009
function selftest() {
  const failures = [];
  let total = 0;
  const check = (name, cond) => { total += 1; if (!cond) failures.push(name); };
  const dir = mkdtempSync(join(tmpdir(), "hud-selftest-"));
  try {
    const now = Date.parse("2026-11-28T00:00:00Z");
    // Field names from a real Copilot CLI 1.0.117 statusline payload.
    const copilot = {
      session_id: "s1", cwd: "/Users/x/PersonalCode/WallpaperMachine", session_name: "Sync repo",
      model: { id: "claude-opus-5.5", display_name: "Claude Opus 5.5", reasoning_effort: "high" },
      cost: { total_duration_ms: 600_000 }, ai_used: { formatted: "143.64" },
      context_window: { current_context_tokens: 137_400, displayed_context_limit: 1_000_000, current_context_used_percentage: 13.74 },
    };
    const n = normalize(copilot);
    check("normalize: copilot fields", n.host === "copilot" && n.model === "opus-5.5" && n.effort === "high" &&
      n.ctx.used === 137_400 && n.ctx.limit === 1_000_000 && n.credits === "143.64" && n.durationMs === 600_000);
    const claude = normalize({ hook_event_name: "Status", session_id: "c1", workspace: { current_dir: "/a/b" },
      model: { id: "claude-sonnet-5", display_name: "Sonnet 5" }, effort: { level: "xhigh" }, cost: { total_cost_usd: 1.234, total_duration_ms: 5000 },
      rate_limits: { five_hour: { used_percentage: 40, resets_at: now / 1000 + 7200 } },
      context_window: { context_window_size: 200_000, current_usage: { input_tokens: 10, cache_creation_input_tokens: 990, cache_read_input_tokens: 39_000 } } });
    check("normalize: claude fields", claude.host === "claude" && claude.cwd === "/a/b" && claude.credits === "$1.23" &&
      claude.ctx.used === 40_000 && Math.round(claude.ctx.pct) === 20 && claude.effort === "xhigh" &&
      claude.limits.length === 1 && claude.limits[0].label === "5h");
    const claudeUsage = usageLine(claude, null, now, palette("none"));
    check("render: claude rate limit with time to reset", claudeUsage.includes("5h ━━━━────── 40% · 2h00m"));
    check("normalize: empty input renders nothing broken", normalize(undefined).ctx === null && normalize({}).model === null);

    check("format: compact", compact(137_400) === "137.4k" && compact(1_000_000) === "1.0M" && compact(42) === "42");
    check("format: duration", duration(41_000) === "41s" && duration(600_000) === "10m" && duration(3_900_000) === "1h05m");
    check("format: days until reset", daysUntil("2026-12-01T00:00:00Z", now) === 3 && daysUntil(undefined, now) === null);
    const colored = palette("truecolor").danger("abcdef");
    check("format: truncate keeps visible width and closes colour",
      visibleLength(truncate(colored, 4)) === 4 && truncate(colored, 4).endsWith("\x1b[0m") && truncate("abc", 10) === "abc");

    writeQuota("s1", { id: "premium_interactions", used: 11_720, entitlement: 20_000, resetDate: "2026-12-01T00:00:00Z" }, dir);
    writeQuota("s1", { id: "premium_interactions", used: 11_700, entitlement: 20_000, resetDate: "2026-12-01T00:00:00Z" }, dir);
    check("quota: an out-of-order older snapshot never lowers usage", readQuota("s1", dir).used === 11_720);
    writeQuota("s2", { used: 300, entitlement: 20_000, resetDate: "2026-12-01T00:00:00Z" }, dir);
    check("quota: each session keeps its own account's quota", readQuota("s2", dir).used === 300 && readQuota("s1", dir).used === 11_720);
    check("quota: a later billing period replaces, an earlier one never does",
      newerQuota({ used: 19_000, resetDate: "2026-12-01T00:00:00Z" }, { used: 20, resetDate: "2027-01-01T00:00:00Z" }) &&
      !newerQuota({ used: 20, resetDate: "2027-01-01T00:00:00Z" }, { used: 19_000, resetDate: "2026-12-01T00:00:00Z" }) &&
      newerQuota(null, { used: 1 }));
    check("quota: the same reset instant spelled differently never lowers usage",
      !newerQuota({ used: 19_000, resetDate: "2026-12-01T00:00:00Z" }, { used: 18_000, resetDate: "2026-12-01T00:00:00.000Z" }));
    const min = 60_000;
    updateAgent("s1", "t1", { name: "reviewer", type: "explore", status: "running", startedAt: now - 2 * min }, dir);
    updateAgent("s1", "t2", { name: "planner", type: "task", status: "idle", startedAt: now - 9 * min }, dir);
    updateAgent("s1", "t6", { name: "long-idle", type: "task", status: "idle", startedAt: now - 60 * min, endedAt: now - 30 * min }, dir);
    updateAgent("s1", "t3", { name: "probe", type: "explore", status: "done", startedAt: now - 3 * min, endedAt: now - min }, dir);
    updateAgent("s1", "t4", { name: "old", type: "explore", status: "done", startedAt: now - 60 * min, endedAt: now - 30 * min }, dir);
    updateAgent("s1", "t5", { name: "stopped", type: "task", status: "cancelled", startedAt: now - 5 * min, endedAt: now - 10_000 }, dir);
    updateAgent("s2", "x1", { name: "other-session", status: "running", startedAt: now }, dir);

    const { reasoning_effort: _, ...noEffort } = copilot.model;
    writeSession("s1", { effort: "xhigh" }, dir);
    check("render: effort from the feeder when stdin lacks it, stdin wins otherwise",
      render({ ...copilot, model: noEffort }, { now, dir, git: null }).startsWith("opus-5.5 xhigh") &&
      render(copilot, { now, dir, git: null }).startsWith("opus-5.5 high"));
    const out = render(copilot, { now, dir, git: { branch: "main", dirty: true } }).split("\n");
    check("project: colour comes from the name, the same name always gets the same colour",
      projectHue("PersonalCode/a") === projectHue("PersonalCode/a") && PROJECT_HUES.includes(projectHue("x")) &&
      new Set(["a/one", "a/two", "a/three", "a/four", "b/five"].map(projectHue)).size > 1);
    const wt = join(dir, "repo-task-wt");
    mkdirSync(wt);
    writeSession("s1", { workdir: wt }, dir);
    updateAgent("s1", "t1", { workdir: wt }, dir);
    const wtOut = render(copilot, { now, dir, git: { branch: "feat/task", dirty: false } }).split("\n");
    check("worktree: branch and folder of the tree the agent works in",
      wtOut[0].includes("⎇ feat/task ⌂ repo-task-wt") && wtOut[3].includes("● reviewer [explore] ⌂ repo-task-wt 2m"));
    // Real directories: the tag must come from comparing the workdir with the
    // shell's checkout, not from the workdir missing on disk.
    const home = join(dir, "repo-main");
    mkdirSync(join(home, "sub"), { recursive: true });
    writeSession("s1", { workdir: home }, dir);
    updateAgent("s1", "t1", { workdir: home }, dir);
    check("worktree: no tag when the agent works in the shell's own checkout",
      !render({ ...copilot, cwd: home }, { now, dir, git: { branch: "main", dirty: false } }).includes("⌂") &&
      !render({ ...copilot, cwd: join(home, "sub") }, { now, dir, git: { branch: "main", dirty: false } }).includes("⌂") &&
      render({ ...copilot, cwd: wt }, { now, dir, git: { branch: "main", dirty: false } }).includes("⌂ repo-main"));
    updateAgent("s1", "t1", { workdir: null }, dir);
    check("session file merges: effort survives a workdir write", readSession("s1", dir)?.effort === "xhigh");
    check("render: header", out[0] === "opus-5.5 high │ PersonalCode/WallpaperMachine │ ⎇ main* │ Sync repo │ 10m");
    check("render: usage line without token counters",
      out[1] === "ctx ━───────── 14% 137.4k/1.0M │ quota ━━━━━━──── 59% 11720/20000 · 3d │ credits 143.64");
    check("render: running first, then idle, then recent finished newest first; old and long-idle ones hidden",
      out.slice(2).join("\n") === [
        "agents ● 1 running · ○ 1 idle · ⊘ 1 cancelled · ✓ 1 done",
        "  ├ ● reviewer [explore] 2m",
        "  ├ ○ planner  [task] idle",
        "  ├ ⊘ stopped  [task] cancelled",
        "  └ ✓ probe    [explore] 2m",
      ].join("\n"));
    check("render: other sessions' agents never shown", !out.join("\n").includes("other-session"));
    const narrow = render(copilot, { now, dir, width: 50, git: null }).split("\n");
    check("render: every line fits the width", narrow.every((l) => visibleLength(l) <= 50));
    const capped = render(copilot, { now, dir, git: null, maxAgents: 2 }).split("\n");
    check("render: agent rows are capped and the rest counted",
      capped.length === 2 + 1 + 3 && capped[5] === "  └ +2 more" && capped[4].startsWith("  ├ "));
    check("render: no agents means no agents line",
      render({ ...copilot, session_id: "s9" }, { now, dir, git: null }).split("\n").length === 2);
    check("render: claude session never shows copilot quota",
      !render({ hook_event_name: "Status", session_id: "c1" }, { now, dir, git: null }).includes("quota"));
    const colorful = render(copilot, { now, dir, width: 50, depth: "truecolor", git: { branch: "main", dirty: true } }).split("\n");
    check("render: coloured lines fit the same width", colorful.every((l) => visibleLength(l) <= 50) && colorful[0].includes("\x1b[38;2;130;182;240m"));
    check("colour: depth from env", colorDepth({ COLORTERM: "truecolor" }) === "truecolor" && colorDepth({ TERM: "xterm-256color" }) === "256" &&
      colorDepth({ TERM: "xterm" }) === "16" && colorDepth({ NO_COLOR: "", COLORTERM: "truecolor" }) === "none" &&
      colorDepth({ PRIVATE_AI_HARNESS_HUD_COLORS: "256", COLORTERM: "truecolor" }) === "256");
    check("colour: 256 fallback maps into the cube", palette("256").model("x") === "\x1b[38;5;111mx\x1b[0m" && palette("none").model("x") === "x");
    const nerd = render(copilot, { now, dir, icons: ICONS.nerd, git: { branch: "main", dirty: false } }).split("\n");
    check("icons: nerd set puts an icon on each segment, unicode set needs no special font",
      nerd[0].startsWith("\uec10 opus-5.5") && nerd[0].includes("\uec6f main") && nerd[1].startsWith("\uebd2 ctx") &&
      nerd[2].startsWith("\uec20 agents \ueb19 1 running") && nerd[3].startsWith("  ├ \ueb19 reviewer") &&
      Object.values(ICONS.unicode).every((g) => g === "" || [...g].every((c) => c.codePointAt(0) < 0xe000 || c.codePointAt(0) > 0xf8ff)));
    check("icons: --icons flag beats env; Ghostty gets nerd by default",
      iconSet(["node", "x", "--icons", "nerd"], {}) === ICONS.nerd && iconSet(["--icons=unicode"], { PRIVATE_AI_HARNESS_HUD_ICONS: "nerd" }) === ICONS.unicode &&
      iconSet([], { TERM_PROGRAM: "ghostty" }) === ICONS.nerd && iconSet([], {}) === ICONS.unicode);
    const hues = agentHues([{ id: "c", startedAt: 3 }, { id: "a", startedAt: 1 }, { id: "b", startedAt: 2 }]);
    check("agents: launch order gives each agent its own colour",
      hues.get("a") === AGENT_HUES[0] && hues.get("b") === AGENT_HUES[1] && hues.get("c") === AGENT_HUES[2]);
    const lines = render(copilot, { now, dir, depth: "truecolor", git: null }).split("\n");
    const sgr = (hex) => `38;2;${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(";")}`;
    const allHues = agentHues(readAgents("s1", dir));
    const reviewerHex = allHues.get("t1")[0];
    const plannerHex = allHues.get("t2")[0];
    check("agents: a running name is full colour, a stopped one the same hue faded",
      lines[3].includes(sgr(reviewerHex)) && lines[4].includes(sgr(mix(plannerHex, "#1e1e1e", 0.45))) && !lines[4].includes(sgr(plannerHex)) &&
      mix("#82b6f0", "#1e1e1e", 0.45) === "#557292" && mix("#000000", "#ffffff", 1) === "#ffffff");
    // "s1/../s1" resolves to the real s1 directory, so only the id check stops it.
    check("render: unsafe session id reads and writes nothing",
      readAgents("s1/../s1", dir).length === 0 && readAgents("s1", dir).length > 0 &&
      updateAgent("s1/../s1", "x", { name: "n" }, dir) === null && updateAgent("s1", "../x", {}, dir) === null);
    check("git: outside a repo gives null", gitStatus(dir) === null);
    const repo = join(dir, "git-repo");
    mkdirSync(repo);
    const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
    git("init", "-q", "-b", "feat/hud-test");
    writeFileSync(join(repo, "f.txt"), "a");
    git("add", "f.txt");
    git("commit", "-q", "-m", "init");
    const cleanTree = gitStatus(repo);
    writeFileSync(join(repo, "f.txt"), "b");
    const dirtyTree = gitStatus(repo);
    writeFileSync(join(repo, "new.txt"), "untracked");
    check("git: branch read from the repository; tracked edits mark it dirty, untracked files do not",
      cleanTree?.branch === "feat/hud-test" && cleanTree.dirty === false && dirtyTree?.dirty === true &&
      gitStatus(repo)?.dirty === true);
    git("checkout", "-q", "--", "f.txt");
    check("git: untracked files alone leave the tree clean", gitStatus(repo)?.dirty === false);
    const wtHeader = render({ ...copilot, cwd: home }, { now, dir: (writeSession("s1", { workdir: repo }, dir), dir) }).split("\n")[0];
    check("worktree: the header reads the branch from the worktree itself", wtHeader.includes("⎇ feat/hud-test ⌂ git-repo"));

    const pruneDir = join(dir, "prune");
    const aged = (name, files, days) => {
      const p = join(pruneDir, name);
      mkdirSync(p, { recursive: true });
      for (const f of files) writeFileSync(join(p, f), "{}");
      const t = (now - days * 86_400_000) / 1000;
      utimesSync(p, t, t);
    };
    aged("old-session", ["session.json"], 8);
    aged("new-session", ["session.json"], 1);
    aged("keepalive-off", ["some-session-id"], 30);
    aged("repo-like", ["session.json", ".git"], 30);
    const removed = pruneStaleSessions(now, pruneDir);
    check("prune: only session directories older than 7 days are removed",
      removed === 1 && !existsSync(join(pruneDir, "old-session")) && existsSync(join(pruneDir, "new-session")) &&
      existsSync(join(pruneDir, "keepalive-off")) && existsSync(join(pruneDir, "repo-like")));

    const t = (id, status, startedAt, endedAt = null) => ({ id, name: id, status, startedAt, endedAt });
    const order = visibleAgents([t("late", "running", 5), t("early", "running", 1), t("idle", "idle", 0),
      t("f", "failed", 0, now - 1000), t("d", "done", 0, now - 500)], now, 120_000).map((a) => a.id);
    check("agents: running oldest first, then idle, then stopped newest first",
      order.join(",") === "early,late,idle,d,f");
    check("agents: the recent window keeps an agent stopped exactly 120 s ago and drops one a millisecond older",
      visibleAgents([t("edge", "done", 0, now - 120_000), t("gone", "done", 0, now - 120_001)], now, 120_000).map((a) => a.id).join() === "edge");
    const many = Array.from({ length: 9 }, (_, i) => t(`a${i}`, "running", i));
    const wrap = agentHues(many);
    check("agents: the ninth agent wraps to the first hue", wrap.get("a8") === AGENT_HUES[0] && wrap.get("a7") === AGENT_HUES[7]);
    updateAgent("cap", "long", { name: "n".repeat(40), status: "running", startedAt: now }, dir);
    updateAgent("cap", "short", { name: "ab", status: "failed", startedAt: now, endedAt: now }, dir);
    const capRows = render({ session_id: "cap", cwd: home }, { now, dir, git: null }).split("\n");
    check("agents: names pad to the longest, capped at 28 cells; a failed agent shows in red text",
      capRows.some((r) => r.includes(`✗ ab${" ".repeat(NAME_WIDTH_MAX - 2)} failed`)));

    const evil = `evil\x1b]52;c;cHduZWQ=\x07\nINJECTED\u009b31m\x1b[2J`;
    updateAgent("inj", "x", { name: evil, type: "t\x07ype", status: "running", startedAt: now }, dir);
    const injected = render({ session_id: "inj", cwd: home, session_name: evil, model: { id: evil } }, { now, dir, depth: "truecolor", git: null });
    check("text: escape sequences and C0/C1 controls from names never reach the terminal",
      !/\x1b\]|\x07|\u009b|\x1b\[2J|\n.*\nINJECTED/.test(injected) && injected.split("\n").length === 3 &&
      clean(evil) === "evil INJECTED 31m" && clean(null) === null);
    check("width: wide characters count two cells and lines still fit",
      visibleLength("界a") === 3 && render({ ...copilot, session_name: "会话名称很长的标题会话名称很长的标题会话名称" }, { now, dir, width: 50, git: null })
        .split("\n").every((l) => visibleLength(l) <= 50));
    check("width: a cut line under NO_COLOR carries no escape", !truncate("abcdef", 4).includes("\x1b"));
    const hsl = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const d = mx - mn;
      let h = 0;
      if (d) h = (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
      return [(h + 360) % 360, d / (1 - Math.abs(mx + mn - 1)) || 0];
    };
    const palettes = [...Object.values(THEME), ...PROJECT_HUES, ...AGENT_HUES];
    check("colour: no purple, in 24-bit hues or 16-colour fallbacks",
      palettes.every(([hex, sgr]) => { const [h, sat] = hsl(hex); return !(h >= 240 && h <= 335 && sat > 0.2) && !/(^|;)(35|95)$/.test(sgr); }));
    check("icons: env var picks the set when no flag is given",
      iconSet(["/usr/bin/node", "statusline.mjs"], { PRIVATE_AI_HARNESS_HUD_ICONS: "nerd" }) === ICONS.nerd &&
      iconSet(["/usr/bin/node", "statusline.mjs"], { PRIVATE_AI_HARNESS_HUD_ICONS: "unicode", TERM_PROGRAM: "ghostty" }) === ICONS.unicode &&
      iconSet(["/usr/bin/node", "statusline.mjs"], { PRIVATE_AI_HARNESS_HUD_ICONS: "__proto__" }) === ICONS.unicode);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`statusline selftest: ${failures.length}/${total} failed\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log(`statusline selftest: ${total}/${total} passed`);
  return 0;
}

const isEntry = (() => {
  try { return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();

if (isEntry && process.argv.includes("--selftest")) process.exit(selftest());
else if (isEntry && process.argv.includes("--preview")) preview();
else if (isEntry) await main().catch(() => process.exit(0));
