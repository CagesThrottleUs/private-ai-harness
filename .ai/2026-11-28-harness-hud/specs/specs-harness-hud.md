---
spec_id: SPEC-3
title: Harness HUD status line
status: approved
north_star: N/A — internal developer tooling with no business-context; it replaces an unmaintained dependency
---

# Harness HUD status line — Specification

**Version:** 1.0 | **Date:** 2026-11-28

> Written after implementation, from the behaviour agreed with the user in
> session 2467523c and verified by the selftests named below. It records what
> PR #6 promises so review can check the code against it.

---

## Context

`griches/copilot-hud` gave Copilot CLI a status line, but its upstream stopped
merging fixes. Its sub-agent tracking marks the wrong agent done and leaves
background agents running forever (copilot-hud#16), one global state file lets
sessions overwrite each other (#17), and the extension fails to load on CLI
1.0.113 after the SDK rename (#18). The fix PR (#19) still shows a cancelled
agent as done and misses an idle agent resumed by `write_agent`.

The user runs several Copilot sessions in parallel, often on git worktrees an
agent created, and needs to see at a glance which agents run, where, and how
much context and quota remain. One renderer serves Copilot CLI and Claude Code,
which share the `statusLine.command` contract; Codex and opencode have no
command status line.

## North Star Alignment

**Business north-star:** N/A — internal tooling, no business-context document.

**Input metric this feature moves:** N/A — it restores and extends a
developer-facing display; no product metric is expected to move.

## Scope

**In scope:** the renderer `scripts/hud/statusline.mjs`, shared state
`scripts/hud/state.mjs`, worktree resolution `scripts/hud/workdir.mjs`, the
Copilot feeder extension, the Claude Code feeder hook, installer steps that set
`statusLine` and retire copilot-hud, and the Codicon icon set.

## Out of Scope

- A Codex or opencode status line: Codex offers only an experimental MCP
  provider and opencode a TUI plugin slot.
- Token throughput, per-call token counters, and `last:` call sizes, which the
  user asked to drop.
- Animated glyphs: the line refreshes every 5 s, which would make motion jerky.
- Detecting the terminal font; icons are chosen by flag, env, or Ghostty.

---

## Requirements

### REQ-001: Agent lifecycle states

**Statement:** The Copilot feeder SHALL record each sub-agent, keyed by the
`toolCallId` of the `task` call that started it, in exactly one of the states
`running`, `idle`, `done`, `failed`, `cancelled`.

**Acceptance Criteria:**
- [ ] `subagent.started` records `running` with the agent's display name, type, mode and start time.
- [ ] `subagent.completed` with `cancelled: true` records `cancelled`; without it records `done`.
- [ ] `subagent.failed` records `failed` with its error text.
- [ ] A `tasks.list()` entry with status `idle` records `idle` with `endedAt` = `idleSince`; status `running` clears `endedAt`.
- [ ] Shell tasks and unknown statuses from `tasks.list()` record nothing.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Copilot CLI ≥ 1.0.113 session events | Emits `subagent.started/completed/failed` with `data.toolCallId`; `completed` carries `cancelled: true` for a stopped agent (observed in session 913d2414, CLI 1.0.117) |
| `session.rpc.tasks.list()` | Returns agent tasks with `toolCallId`, `status` ∈ running/idle/completed/failed/cancelled, `idleSince` |

**Test Cases:**
- TC-REQ001-01: started event for `toolu_1` → `[toolu_1, {status:"running", name:"task3-wiring", type:"general-purpose", mode:"background"}]` (extension selftest "started: keyed by toolCallId, running").
- TC-REQ001-02: completed with and without `cancelled: true` → `cancelled` and `done` (selftest "completed: done", "completed: cancelled flag wins over done").
- TC-REQ001-03: failed event with error `boom` → `{status:"failed", error:"boom"}` (selftest "failed: failed with error").
- TC-REQ001-04: idle task with `idleSince` → `idle`, `endedAt` = idleSince; same task `running` → `endedAt` null (selftest "task: idle maps to idle…", "task: resumed idle agent goes back to running").
- TC-REQ001-05: shell task, status `weird` → null (selftest "task: shells and unknown statuses ignored").

### REQ-002: Session isolation

**Statement:** State SHALL be stored per session as one file per agent under `~/.private-ai-harness/hud/<sessionId>/agents/`, and a render SHALL read only the session named by its stdin `session_id`.

**Acceptance Criteria:**
- [ ] An agent recorded for session `s2` never appears in the render for session `s1`.
- [ ] A session or agent id that does not match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` reads and writes nothing.
- [ ] Session directories untouched for 7 days are deleted when a feeder starts.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Host stdin | Carries `session_id` equal to the id the feeder sees |

**Test Cases:**
- TC-REQ002-01: agents in `s1` and `s2`; render `s1` → output contains no `other-session` (statusline selftest "render: other sessions' agents never shown").
- TC-REQ002-02: `readAgents("../s1")` → `[]` (selftest "render: unsafe session id reads nothing").
- TC-REQ002-03: manual — `pruneStaleSessions(now)` removes a directory whose mtime is 8 days old and keeps a 1-day-old one.

### REQ-003: Agent rows

**Statement:** The renderer SHALL show a summary row of agent counts by state, then one row per visible agent, at most `PRIVATE_AI_HARNESS_HUD_MAX_AGENTS` rows (default 8) followed by `+N more`.

**Acceptance Criteria:**
- [ ] Order: running agents oldest first, then the rest newest-stopped first.
- [ ] Agents stopped (`endedAt`) more than `PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS` (default 120) ago are hidden.
- [ ] Names are padded to the longest shown name (max 28) so later columns align.
- [ ] With 4 visible agents and a cap of 2, rows 3–4 are agents and row 5 is `  └ +2 more`.
- [ ] Each agent keeps one hue from 8, assigned by launch order across all of the session's agents; a stopped agent's hue is mixed 45 % toward `#1e1e1e`.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| REQ-001 state files | Carry `status`, `startedAt`, `endedAt` |

**Depends on:** REQ-001

**Test Cases:**
- TC-REQ003-01: fixture of 7 agents → exactly the 5-line block `agents ● 1 running · ○ 1 idle · ⊘ 1 cancelled · ✓ 1 done` / `├ ● reviewer…` / `├ ○ planner …` / `├ ⊘ stopped …` / `└ ✓ probe …`; the 30-minute-old and long-idle agents absent (selftest "render: running first…").
- TC-REQ003-02: `maxAgents: 2` → 6 lines, last `  └ +2 more` (selftest "render: agent rows are capped…").
- TC-REQ003-03: start times 3,1,2 → hues 2,0,1 (selftest "agents: launch order gives each agent its own colour").
- TC-REQ003-04: running name uses its hue's exact SGR; idle name uses `mix(hue, #1e1e1e, 0.45)` and never the unfaded SGR (selftest "agents: a running name is full colour…").

### REQ-004: Quota

**Statement:** The Copilot feeder SHALL store the `premium_interactions` quota (else the most-used limited quota) and SHALL never lower stored usage within one billing period.

**Acceptance Criteria:**
- [ ] Unlimited and missing snapshots store nothing.
- [ ] A write of `used: 11700` after `11720` with the same `resetDate` leaves `11720`.
- [ ] A write with a different `resetDate` is accepted even when lower.
- [ ] A Claude Code render never shows Copilot quota.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| `assistant.usage.quotaSnapshots` | Same values as `session.rpc.quota.get()` (verified equal, 13340 = 13340) |

**Test Cases:**
- TC-REQ004-01: snapshots with `chat` unlimited and `premium_interactions` 11720/20000 → `premium_interactions` 11720 (extension selftest "quota: premium_interactions preferred").
- TC-REQ004-02: 11720 then 11700, same reset → 11720 stored (statusline selftest "quota: an older snapshot…").
- TC-REQ004-03: 19000 → 20 with a new `resetDate` → accepted (selftest "quota: a new billing period resets usage").
- TC-REQ004-04: Claude-shaped stdin → output lacks `quota` (selftest "render: claude session never shows copilot quota").

### REQ-005: Worktree following

**Statement:** The feeder SHALL resolve each tool call's working directory to a git worktree of the session's own repository and the renderer SHALL show that worktree's branch and folder when it differs from the shell's checkout.

**Acceptance Criteria:**
- [ ] The directory comes from `path`, the first of `paths`, or the last `cd`/`pushd`/`git -C` in a shell command; paths with `$`, backticks or `*` are ignored.
- [ ] A directory in a repository with a different git common dir resolves to nothing.
- [ ] Main-agent calls set the session `workdir`; sub-agent calls (with `agentId`) set that agent's `workdir`.
- [ ] Header shows `⎇ <worktree branch> ⌂ <worktree folder>`; an agent row shows `⌂ <folder>`; neither appears when the workdir is the shell's checkout.
- [ ] On join the feeder replays the last 512 KiB of the session's `events.jsonl`.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| `git rev-parse --path-format=absolute --show-toplevel --git-common-dir` | Git ≥ 2.31 |
| `tool.execution_start` | Sub-agent calls carry `agentId` (70 seen in session 2467523c) |

**Test Cases:**
- TC-REQ005-01: `cd /a && make && cd "/b c"` → `/b c`; `(cd /w && ls)` → `/w`; `cd $HOME` → null (extension selftest "workdir: last cd…", "workdir: variables…").
- TC-REQ005-02: fake git with a different common dir → null; same common dir → top (selftest "workdir: a worktree of the same repository resolves…").
- TC-REQ005-03: session and agent `workdir` = `repo-task-wt` → header contains `⎇ feat/task ⌂ repo-task-wt`, agent row contains `⌂ repo-task-wt` (statusline selftest "worktree: branch and folder…").
- TC-REQ005-04: workdir = shell cwd → no `⌂` (selftest "worktree: no tag…").
- TC-REQ005-05: log chunk with a partial first line and one non-start event → 2 tool starts (extension selftest "replay: tool starts from a log tail…").
- TC-REQ005-06: manual — live worktree `pah-wt-demo` rendered `⎇ demo/worktree-hud ⌂ pah-wt-demo` and agent `wt-demo-agent … ⌂ pah-wt-demo`.

### REQ-006: Host payloads

**Statement:** The renderer SHALL normalise Copilot and Claude Code stdin into one shape, and the Claude feeder SHALL record agents from Claude hooks while ignoring Copilot-shaped payloads.

**Acceptance Criteria:**
- [ ] Copilot: `current_context_tokens`, `displayed_context_limit`, `ai_used.formatted`, reasoning effort from stdin or the feeder's `session.json`.
- [ ] Claude (`hook_event_name: "Status"`): context from `current_usage` sums, `effort.level`, `rate_limits` as `5h`/`7d` meters with time to reset.
- [ ] Claude `SubagentStart` → running (resume keeps first start and name); `SubagentStop` → done; `Stop.background_tasks[]` status applied to known agents only.
- [ ] Every hook command exits 0, so a failing hook never makes Copilot reject a tool call.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Claude Code ≥ 2.1 hooks | Payload fields as documented at code.claude.com/docs/en/hooks |

**Test Cases:**
- TC-REQ006-01: Copilot fixture → model `opus-5.5`, effort `high`, ctx 137400/1000000 (statusline selftest "normalize: copilot fields"); stdin without effort + `session.json` effort `xhigh` → `opus-5.5 xhigh` (selftest "render: effort from the feeder…").
- TC-REQ006-02: Claude fixture → ctx 40000, 20 %, `5h ━━━━────── 40% · 2h00m` (selftests "normalize: claude fields", "render: claude rate limit…").
- TC-REQ006-03: start, describe, stop, resume, `killed` background task → running, named, done, running with first start, cancelled (claude-hook selftest, 7 checks).
- TC-REQ006-04: `node claude-hook.mjs` with `CLAUDE_PLUGIN_ROOT` unset under `sh -c '… 2>/dev/null || true'` → exit 0, no output.

### REQ-007: Presentation

**Statement:** Every rendered line SHALL fit the detected width, colour SHALL follow four visibility tiers with no purple hue, and icons SHALL come from the set chosen by `--icons`, `PRIVATE_AI_HARNESS_HUD_ICONS`, or Ghostty.

**Acceptance Criteria:**
- [ ] At width 50, every line's visible length ≤ 50 in both plain and truecolor output.
- [ ] Colour depth: forced value, else `NO_COLOR` → none, `COLORTERM=truecolor` → truecolor, `TERM=*256*` → 256, else 16.
- [ ] No theme or project hue has HSL hue in 240–335° with saturation > 0.2.
- [ ] The project hue is a pure function of the project label.
- [ ] `nerd` prefixes each segment with its Codicon; `unicode` uses no private-use code point.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Symbols Nerd Font Mono 3.5.1 | Codicons at U+EA60–U+EC7E, single cell wide |

**Test Cases:**
- TC-REQ007-01: width 50 → all lines ≤ 50 (selftests "render: every line fits the width", "render: coloured lines fit the same width").
- TC-REQ007-02: env table → expected depth (selftest "colour: depth from env").
- TC-REQ007-03: manual — HSL scan of `THEME` and `PROJECT_HUES` reports 0 purple hues.
- TC-REQ007-04: same label twice → same hue; 5 labels → >1 hue (selftest "project: colour comes from the name…").
- TC-REQ007-05: nerd render starts `\uec10 opus-5.5`, ctx row `\uebd2 ctx`; every unicode glyph outside U+E000–U+F8FF (selftest "icons: nerd set…").

### REQ-008: Installers

**Statement:** The Copilot and Claude installers SHALL point `statusLine` at the HUD without replacing another custom status line, and the Copilot installer SHALL only disable copilot-hud while any Copilot CLI process runs.

**Acceptance Criteria:**
- [ ] An empty, harness, copilot-hud or session-optimizer `statusLine` is replaced; any other command is kept unless `--force`.
- [ ] With `pgrep -x copilot` matching, copilot-hud is disabled and its hook scripts stay on disk.
- [ ] Installers live at `scripts/install/<host>.sh` and pass `bash -n`.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| `copilot plugin disable` | Applies to future sessions; running sessions keep their loaded hooks |

**Test Cases:**
- TC-REQ008-01: manual — fixtures: copilot-hud command replaced; `~/mine.sh` kept, then replaced with `--force`; missing file created.
- TC-REQ008-02: manual — reading `copilot.sh` step 7: the `pgrep -x copilot` branch calls only `copilot plugin disable`.
- TC-REQ008-03: `bash -n` on all four installers → exit 0.

---

## Non-Functional Requirements

### Performance

| NFR | Enforceability | Target | Measurement | Load condition |
|-----|---------------|--------|-------------|---------------|
| Render time (p95) | MUST | < 150 ms | 30 runs, wall clock (measured p95 63 ms) | One session, 3 agents, git repo |
| Render time (p50) | SHOULD | < 100 ms | Same (measured 59 ms) | Same |
| Feeder git calls | MUST | ≤ 1 per new directory | Resolver cache | Any |
| Event-log replay | MUST | ≤ 512 KiB read on join | `REPLAY_BYTES` | Any session size |
| Availability | N/A | — | — | Local tool; a failure prints nothing and exits 0 |

### Security

| NFR | Enforceability | Target |
|-----|---------------|--------|
| Authentication | N/A | Local files only, no network |
| Authorization | N/A | Runs as the user |
| Encryption at rest | N/A | State holds agent names and paths, no secrets |
| Encryption in transit | N/A | No network |
| Compliance | MUST | None — no personal or regulated data |
| Path safety | MUST | Ids used as path segments match `SAFE_ID` (REQ-002) |

### Scalability

| NFR | Enforceability | Target |
|-----|---------------|--------|
| Concurrent sessions | MUST | Unlimited; one directory each, no shared write except quota |
| Agents per session | SHOULD | 8 rows shown, any number stored |
| Horizontal scalability | N/A | Single-machine tool |

---

## Assumptions

| ID | Assumption | Impact if Wrong | Verified By |
|----|-----------|----------------|-------------|
| ASM-001 | Copilot extension processes start in the session's cwd | Worktree comparison uses the wrong base | `lsof` cwd of extension pids matched each session |
| ASM-002 | Copilot re-runs `statusLine.command` every `refreshInterval` | Agent rows go stale | Traced 8 renders in 20 s |
| ASM-003 | Claude hook payloads match the docs | Claude agent rows wrong | Not verified live: Claude CLI was logged out |

## Test Coverage Matrix

| REQ-ID | Requirement | Test Cases | Status |
|--------|-------------|-----------|--------|
| REQ-001 | Agent lifecycle states | TC-REQ001-01, TC-REQ001-02, TC-REQ001-03, TC-REQ001-04, TC-REQ001-05 | 🟢 Passing |
| REQ-002 | Session isolation | TC-REQ002-01, TC-REQ002-02, TC-REQ002-03 | 🟢 Passing |
| REQ-003 | Agent rows | TC-REQ003-01, TC-REQ003-02, TC-REQ003-03, TC-REQ003-04 | 🟢 Passing |
| REQ-004 | Quota | TC-REQ004-01, TC-REQ004-02, TC-REQ004-03, TC-REQ004-04 | 🟢 Passing |
| REQ-005 | Worktree following | TC-REQ005-01, TC-REQ005-02, TC-REQ005-03, TC-REQ005-04, TC-REQ005-05, TC-REQ005-06 | 🟢 Passing |
| REQ-006 | Host payloads | TC-REQ006-01, TC-REQ006-02, TC-REQ006-03, TC-REQ006-04 | 🟢 Passing (Claude live: not run) |
| REQ-007 | Presentation | TC-REQ007-01, TC-REQ007-02, TC-REQ007-03, TC-REQ007-04, TC-REQ007-05 | 🟢 Passing |
| REQ-008 | Installers | TC-REQ008-01, TC-REQ008-02, TC-REQ008-03 | 🟢 Passing |
