---
spec_id: SPEC-3
title: Harness HUD status line
status: approved
north_star: N/A — internal developer tooling with no business-context; it replaces an unmaintained dependency
---

# Harness HUD status line — Specification

**Version:** 1.1 | **Date:** 2026-11-28 (1.1: amended after the `/review all` round)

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
- Detecting the terminal's font at render time; icons are chosen by flag, env, or Ghostty (installers detect the installed font file).
- Traceability annotations on every exported symbol: modules carry file-level `@spec_id`/`@req_id`, selftests `@validates_req`, and each TC names its selftest check.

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
- [ ] A `tasks.list()` reply never downgrades `failed` or `cancelled` to `done`, never clears `error`, `startedAt` or `agentId`, and never overrides an event newer than the request.
- [ ] A background agent recorded `running` or `idle` that `tasks.list()` no longer lists is recorded `done`; a sync agent is left as it is.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Copilot CLI ≥ 1.0.113 session events | Emits `subagent.started/completed/failed` with `data.toolCallId`; `completed` carries `cancelled: true` for a stopped agent (observed in session 913d2414, CLI 1.0.117) |
| `session.rpc.tasks.list()` | Returns agent tasks with `toolCallId`, `status` ∈ running/idle/completed/failed/cancelled, `idleSince` |

**Test Cases:**
- TC-REQ001-01: started event for `toolu_1` → `[toolu_1, {status:"running", name:"task3-wiring", type:"general-purpose", mode:"background"}]` (extension selftest "started: keyed by toolCallId, running").
- TC-REQ001-02: completed with and without `cancelled: true` → `cancelled` and `done` (selftest "completed: done", "completed: cancelled flag wins over done").
- TC-REQ001-03: failed event with error `boom` → `{status:"failed", error:"boom", endedAt: event time}` (selftest "failed: failed with error and end time").
- TC-REQ001-04: idle task with `idleSince` → `idle`, `endedAt` = idleSince; same task `running` → `endedAt` null (selftest "task: idle maps to idle…", "task: resumed idle agent goes back to running").
- TC-REQ001-05: shell task, status `weird` → null (selftest "task: shells and unknown statuses ignored").
- TC-REQ001-06: stored failed (with error) and cancelled agents listed as `completed` → no status, error or start-time change; an event newer than the request → no patch (selftests "reconcile: failed and cancelled are not downgraded…", "reconcile: an unlisted background agent is done…").
- TC-REQ001-07: unlisted background `running` agent → `done` with `endedAt` = request time; unlisted sync agent → no patch (selftest "reconcile: an unlisted background agent is done; sync agents and newer events are left alone").

### REQ-002: Session isolation

**Statement:** State SHALL be stored per session as one file per agent under `~/.private-ai-harness/hud/<sessionId>/agents/`, and a render SHALL read only the session named by its stdin `session_id`.

**Acceptance Criteria:**
- [ ] An agent recorded for session `s2` never appears in the render for session `s1`.
- [ ] A session or agent id that does not match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` reads and writes nothing.
- [ ] Session directories untouched for 7 days are deleted when a feeder starts, but only directories holding nothing except `agents/`, `session.json`, `quota.json` and temp files, and never one containing `.git`.
- [ ] State directories are created mode 0700 and state files 0600.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Host stdin | Carries `session_id` equal to the id the feeder sees |

**Test Cases:**
- TC-REQ002-01: agents in `s1` and `s2`; render `s1` → output contains no `other-session` (statusline selftest "render: other sessions' agents never shown").
- TC-REQ002-02: `readAgents("s1/../s1")` → `[]` while `readAgents("s1")` is non-empty; `updateAgent` with an unsafe session or agent id → null (selftest "render: unsafe session id reads and writes nothing").
- TC-REQ002-03: 8-day-old session dir removed; 1-day-old kept; 30-day-old `keepalive-off` (a non-session file) and a session-shaped dir with `.git` kept (selftest "prune: only session directories older than 7 days are removed").

### REQ-003: Agent rows

**Statement:** The renderer SHALL show a summary row of agent counts by state, then one row per visible agent, at most `PRIVATE_AI_HARNESS_HUD_MAX_AGENTS` rows (default 8) followed by `+N more`.

**Acceptance Criteria:**
- [ ] Order: running agents oldest first, then idle agents, then failed, cancelled and done agents newest-stopped first.
- [ ] Agents stopped (`endedAt`) more than `PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS` (default 120) ago are hidden.
- [ ] Names are padded to the longest shown name (max 28) so later columns align.
- [ ] With 4 visible agents and a cap of 2, rows 3–4 are agents and row 5 is `  └ +2 more`.
- [ ] Each agent keeps one hue from 8, assigned by launch order across all of the session's agents (the ninth wraps to the first); an idle, done or cancelled agent's hue is mixed 45 % toward `#1e1e1e`; a failed agent keeps its full hue.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| REQ-001 state files | Carry `status`, `startedAt`, `endedAt` |

**Depends on:** REQ-001

**Test Cases:**
- TC-REQ003-01: fixture of 7 agents → exactly the 5-line block `agents ● 1 running · ○ 1 idle · ⊘ 1 cancelled · ✓ 1 done` / `├ ● reviewer…` / `├ ○ planner …` / `├ ⊘ stopped …` / `└ ✓ probe …`; the 30-minute-old and long-idle agents absent (selftest "render: running first…").
- TC-REQ003-02: `maxAgents: 2` → 6 lines, last `  └ +2 more` (selftest "render: agent rows are capped…").
- TC-REQ003-03: start times 3,1,2 → hues 2,0,1; nine agents → the ninth gets hue 0 (selftests "agents: launch order gives each agent its own colour", "agents: the ninth agent wraps to the first hue").
- TC-REQ003-05: two running agents started 5 and 1, an idle, a failed and a done agent → order `early,late,idle,d,f`; stopped exactly 120 000 ms ago → shown, 120 001 ms → hidden; a 40-cell name → padding capped at 28; a failed agent row reads `✗ ab<26 spaces> failed` (selftests "agents: running oldest first…", "agents: the recent window…", "agents: names pad to the longest…").
- TC-REQ003-04: running name uses its hue's exact SGR; idle name uses `mix(hue, #1e1e1e, 0.45)` and never the unfaded SGR (selftest "agents: a running name is full colour…").

### REQ-004: Quota

**Statement:** The Copilot feeder SHALL store, per session, the `premium_interactions` quota (else the most-used limited quota) and SHALL never accept an older snapshot than the one stored.

**Acceptance Criteria:**
- [ ] Unlimited and missing snapshots store nothing.
- [ ] A write of `used: 11700` after `11720` with the same `resetDate` leaves `11720`.
- [ ] A write with a later `resetDate` is accepted even when lower; one with an earlier `resetDate` is rejected.
- [ ] Each session reads only its own quota, so two sessions on different accounts each show their own; a Claude Code session, which writes none, shows none.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| `assistant.usage.quotaSnapshots` | Same values as `session.rpc.quota.get()` (verified equal, 13340 = 13340); carry no account id, hence per-session storage |

**Test Cases:**
- TC-REQ004-01: snapshots with `chat` unlimited, `premium_interactions` 11720/20000 and a more-used `other_limit` 40000/50000 → `premium_interactions` 11720 (extension selftest "quota: premium_interactions preferred over a more-used limit").
- TC-REQ004-02: 11720 then 11700, same reset → 11720 stored; session `s2` at 300 reads 300 while `s1` reads 11720 (statusline selftests "quota: an out-of-order older snapshot…", "quota: each session keeps its own account's quota").
- TC-REQ004-03: 19000 (Dec) → 20 (Jan) accepted; 20 (Jan) → 19000 (Dec) rejected (selftest "quota: a later billing period replaces, an earlier one never does").
- TC-REQ004-04: Claude-shaped stdin → output lacks `quota` (selftest "render: claude session never shows copilot quota").

### REQ-005: Worktree following

**Statement:** The feeder SHALL resolve each tool call's working directory to a git worktree of the session's own repository and the renderer SHALL show that worktree's branch and folder when it differs from the shell's checkout.

**Acceptance Criteria:**
- [ ] The directory comes from `path`, the first of `paths`, or the last `cd`/`pushd`/`git -C` in a shell command; paths with `$`, backticks or `*` are ignored.
- [ ] A directory in a repository with a different git common dir resolves to nothing; so does every directory when the session did not start inside a repository.
- [ ] Git runs with `-c core.fsmonitor=false`; workdir and cwd are compared after resolving symlinks.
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
- TC-REQ005-02: existing directories, fake git: same common dir → top, different → null, session cwd not in a repo → null (selftests "workdir: a worktree of the same repository resolves…", "workdir: a session not started in a repository follows none").
- TC-REQ005-03: session and agent `workdir` = `repo-task-wt` → header contains `⎇ feat/task ⌂ repo-task-wt`, agent row contains `⌂ repo-task-wt` (statusline selftest "worktree: branch and folder…").
- TC-REQ005-04: real directories: workdir = shell cwd or its parent → no `⌂`; shell elsewhere → `⌂ repo-main`; a real git worktree's branch is read from it (selftests "worktree: no tag…", "worktree: the header reads the branch from the worktree itself", "git: branch read from the repository…").
- TC-REQ005-07: main-agent call → session; known sub-agent → its file; unknown sub-agent → nothing (extension selftest "route: …").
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
- [ ] Colour depth: forced value, else `NO_COLOR` → none, `COLORTERM=truecolor` → truecolor, `TERM_PROGRAM` ghostty/iTerm.app/WezTerm/vscode → truecolor (Apple_Terminal → 256), `TERM=*256*` → 256, else 16.
- [ ] No theme, project or agent hue has HSL hue in 240–335° with saturation > 0.2, and no 16-colour fallback is magenta (`35`/`95`).
- [ ] Wide (East Asian, emoji) characters count two cells; a truncated line under `NO_COLOR` carries no escape sequence.
- [ ] The project hue is a pure function of the project label.
- [ ] `nerd` prefixes each segment with its Codicon; `unicode` uses no private-use code point.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Symbols Nerd Font Mono 3.5.1 | Codicons at U+EA60–U+EC7E, single cell wide |

**Test Cases:**
- TC-REQ007-01: width 50 → all lines ≤ 50 (selftests "render: every line fits the width", "render: coloured lines fit the same width").
- TC-REQ007-02: env table → expected depth (selftest "colour: depth from env").
- TC-REQ007-03: HSL scan of `THEME`, `PROJECT_HUES` and `AGENT_HUES`, plus their 16-colour codes → no purple (selftest "colour: no purple…"); `界a` → 3 cells and a 50-cell render with a CJK title fits; `truncate("abcdef", 4)` has no `\x1b` (selftests "width: …").
- TC-REQ007-04: same label twice → same hue; 5 labels → >1 hue (selftest "project: colour comes from the name…").
- TC-REQ007-05: nerd render starts `\uec10 opus-5.5`, ctx row `\uebd2 ctx`; every unicode glyph outside U+E000–U+F8FF; with no flag, `PRIVATE_AI_HARNESS_HUD_ICONS=nerd` → nerd, `unicode` under Ghostty → unicode, `__proto__` → unicode (selftests "icons: nerd set…", "icons: env var picks the set…").

### REQ-008: Installers

**Statement:** The Copilot and Claude installers SHALL point `statusLine` at the HUD without replacing another custom status line, SHALL retire an old HUD only after the new one is set, and the Copilot installer SHALL only disable copilot-hud, never uninstall it.

**Acceptance Criteria:**
- [ ] An empty, harness, copilot-hud or session-optimizer `statusLine` is replaced; any other command, including Claude Code's own `statusline-command.sh`, is kept unless `--force` and exits 3.
- [ ] The settings file is written atomically (temp file + rename).
- [ ] copilot-hud is disabled, never uninstalled, and its hook scripts stay on disk; the old HUD files and plugins are touched only when the HUD became the status line.
- [ ] The Symbols Nerd Font is installed only with an announcement, and `PAH_NO_NERD_FONT=1` skips it.
- [ ] Installers live at `scripts/install/<host>.sh` and pass `bash -n`.

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| `copilot plugin disable` | Applies to future sessions; running sessions keep their loaded hooks |

**Test Cases:**
- TC-REQ008-01: `python3 scripts/install/set-statusline.py --selftest`: copilot-hud and session-optimizer replaced with padding kept; `statusline-command.sh` and `~/mine.sh` kept (exit 3) then replaced with `--force`; missing file created; no temp file left (7 checks).
- TC-REQ008-02: `install_hud` on a custom statusLine → `HUD_SET=0`; on `{}` → `HUD_SET=1` and the HUD command written; `copilot.sh` step 7 contains `copilot plugin disable` and no `uninstall`.
- TC-REQ008-03: `bash -n` on all four installers → exit 0.

### REQ-009: Untrusted text

**Statement:** Every string the HUD prints that comes from the host, an agent or git SHALL reach the terminal without escape sequences or control characters.

**Acceptance Criteria:**
- [ ] OSC (`ESC ]` … `BEL`/`ST`), CSI and other `ESC` sequences are removed from model id, effort, session name, credits, branch, worktree folder, agent name and agent type.
- [ ] Every remaining C0 (U+0000–U+001F), DEL and C1 (U+0080–U+009F) character becomes a space, so no value can add a line.
- [ ] Each value is capped (40 cells for names and models, 80 for the session name).

**Dependencies:**
| Dependency | Assumed Behavior |
|-----------|-----------------|
| Agent names | Written by the model, so attacker-influenced under prompt injection |

**Test Cases:**
- TC-REQ009-01: agent name, session name and model id `evil ESC]52;c;…BEL \n INJECTED U+009B 31m ESC[2J` → truecolor render has no `ESC]`, BEL, U+009B or `ESC[2J`, stays 3 lines; `clean()` → `evil INJECTED 31m` (selftest "text: escape sequences and C0/C1 controls…").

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
| REQ-001 | Agent lifecycle states | TC-REQ001-01, TC-REQ001-02, TC-REQ001-03, TC-REQ001-04, TC-REQ001-05, TC-REQ001-06, TC-REQ001-07 | 🟢 Passing |
| REQ-002 | Session isolation | TC-REQ002-01, TC-REQ002-02, TC-REQ002-03 | 🟢 Passing |
| REQ-003 | Agent rows | TC-REQ003-01, TC-REQ003-02, TC-REQ003-03, TC-REQ003-04, TC-REQ003-05 | 🟢 Passing |
| REQ-004 | Quota | TC-REQ004-01, TC-REQ004-02, TC-REQ004-03, TC-REQ004-04 | 🟢 Passing |
| REQ-005 | Worktree following | TC-REQ005-01, TC-REQ005-02, TC-REQ005-03, TC-REQ005-04, TC-REQ005-05, TC-REQ005-06, TC-REQ005-07 | 🟢 Passing |
| REQ-006 | Host payloads | TC-REQ006-01, TC-REQ006-02, TC-REQ006-03, TC-REQ006-04 | 🟢 Passing (Claude live: not run) |
| REQ-007 | Presentation | TC-REQ007-01, TC-REQ007-02, TC-REQ007-03, TC-REQ007-04, TC-REQ007-05 | 🟢 Passing |
| REQ-008 | Installers | TC-REQ008-01, TC-REQ008-02, TC-REQ008-03 | 🟢 Passing |
| REQ-009 | Untrusted text | TC-REQ009-01 | 🟢 Passing |
