# Spec-vs-Implementation Review
**Spec:** .ai/2026-11-28-harness-hud/specs/specs-harness-hud.md (SPEC-3)
**Base:** 1561bc403b8f5868729e9320b71c6ce99045ce55 → ad8e162fec2105ed21a7468b38daaf0368ad07ef (branch `feat/harness-hud`)
**Date:** 2026-11-28

## Evidence run during review

| Check | Result |
|---|---|
| `node scripts/hud/statusline.mjs --selftest` | 32/32 passed |
| `node scripts/hud/claude-hook.mjs --selftest` | 7/7 passed |
| `node extensions/private-ai-harness-hud/extension.mjs --selftest` | 18/18 passed |
| `bash -n scripts/install/{claude,codex,copilot,opencode}.sh` | all exit 0 |
| TC-REQ002-03 (manual): `pruneStaleSessions` on an 8-day-old and a 1-day-old dir in a temp `HUD_DIR` | removed 1; old gone, new kept ✅ |
| TC-REQ006-04 (manual): `env -u CLAUDE_PLUGIN_ROOT sh -c 'node "${CLAUDE_PLUGIN_ROOT}/scripts/hud/claude-hook.mjs" 2>/dev/null \|\| true'` | exit 0, no output ✅ |
| TC-REQ007-03 (manual): HSL scan of `THEME`, `PROJECT_HUES`, `AGENT_HUES` hex | 0 hex values in 240–335° with s>0.2 ✅; **but** 16-colour fallback SGR `95` (bright magenta) used by `THEME.title` and `AGENT_HUES[2]` |
| TC-REQ008-01 (manual): `set-statusline.py` fixtures | copilot-hud-free custom `~/mine.sh` kept, replaced with `--force`; missing file created ✅; **`bash ~/.claude/statusline-command.sh` replaced without `--force`** ❌ |
| Render time, 30 runs incl. ~20 ms python timer overhead | p50 84 ms, p95 92 ms (< 150 ms MUST) ✅ |
| `pgrep -x copilot` on this host (Homebrew cask binary) | matches ✅ (npm/node installs not verifiable here) |

Every TC that names a selftest check maps to an existing check with that name, and each check asserts what the TC says (caveats under "TC accuracy").

---

## REQ-001: Agent lifecycle states

| Criterion | Status | Evidence / Gap |
|---|---|---|
| `subagent.started` records `running` with display name, type, mode, start time | ✅ | `extension.mjs` `agentPatchFromEvent` case `subagent.started` |
| `subagent.completed` + `cancelled: true` → `cancelled`, else `done` | ✅ (at event time) | `agentPatchFromEvent` `d.cancelled ? "cancelled" : "done"` — see fragility below |
| `subagent.failed` → `failed` with error text | ✅ (at event time) | `error: d.error ?? null` — see fragility below |
| `tasks.list()` idle → `idle`, `endedAt` = `idleSince`; running clears `endedAt` | ✅ | `agentPatchFromTask` `finished ? ms(idleSince/completedAt) : null` |
| Shell tasks and unknown statuses record nothing | ✅ | `task?.type !== "agent" … !TASK_STATUS[task.status]` → null |

**Important — list reconcile overrides event truth.** `reconcile()` (extension.mjs `main`) applies every `tasks.list()` patch unless an event for that id landed *during* the in-flight request (`eventAt > requestedAt`). Each `session.background_tasks_changed` therefore re-applies the full list patch, which unconditionally writes `error: task.error ?? null`, `startedAt: ms(task.startedAt) ?? null`, `name`, `agentId: task.id`. If the list entry omits `error` (not promised by the dependency table), a `failed` agent loses the error text required by AC-3; if the runtime ever lists a stopped agent as `completed`, the `cancelled` from AC-2 is replaced by `done` — the exact copilot-hud#19 symptom the spec cites. Fix: merge list patches without clobbering non-null event fields, or prefer the event status once a terminal event was seen.

**Important — unspecified transition.** Background agents that are `running`/`idle` but absent from `tasks.list()` are forced to `done` (`updateAgent(…, { status: "done" … })`). No AC covers this; it can label a cancelled or failed agent as `done`. Add it to the spec (and pick the right terminal state) or remove it.

---

## REQ-002: Session isolation

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Agent of `s2` never in `s1` render | ✅ | `render` → `readAgents(n.sessionId)`; selftest "render: other sessions' agents never shown" |
| Unsafe session/agent id reads and writes nothing | ✅ | `state.mjs` `isSafeId` guards `agentsDir`, `readAgent`, `updateAgent`, `writeSession`, `readSession`, `writeQuota`; selftest covers read only |
| Session dirs untouched 7 days deleted when a feeder starts | ✅ | `pruneStaleSessions` called in extension `main()` and Claude `SessionStart`; manual run confirmed |

**Advisory — NFR "Path safety: ids used as path segments match SAFE_ID".** `extension.mjs` builds `session-state/<sessionId>/events.jsonl` from `session.sessionId` without `isSafeId`. Read-only and runtime-supplied, but the MUST is literal.

---

## REQ-003: Agent rows

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Order: running oldest first, then the rest newest-stopped first | ⚠️ PARTIAL | `statusline.mjs` `ORDER = { running:0, idle:1, failed/cancelled/done:2 }` — idle agents always precede finished ones regardless of stop time. Selftest name says "then idle, then recent finished newest first", so code/test agree; the AC text is wrong. |
| Agents stopped > RECENT_SECONDS (default 120) hidden | ✅ | `visibleAgents` filter; `main` default via `recent >= 0 ? … : undefined` |
| Names padded to longest shown name (max 28) | ✅ (Advisory) | `nameWidth = min(28, …)`; names > 28 are not truncated, so their rows mis-align |
| 4 visible, cap 2 → rows 3–4 agents, row 5 `  └ +2 more` (0-indexed) | ✅ | `agentsLines` `hidden` row; selftest checks `capped[5]` and `capped[4]` |
| One hue of 8 by launch order across all agents; stopped hue mixed 45 % toward `#1e1e1e` | ⚠️ PARTIAL | `agentHues(all)` ✅; but `agentText` `faded = status !== "running" && status !== "failed"` — a **failed** (stopped) agent is not faded. In 16-colour depth fading is SGR `2` dim, not a mix. |

**Important (spec accuracy) ×2:** AC-1 and AC-5 do not describe the shipped behaviour. Since the spec was written post-hoc as the review contract, amend: "running oldest first, then idle, then finished, each newest-stopped first" and "a stopped agent other than `failed` is mixed…".

---

## REQ-004: Quota

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Unlimited and missing snapshots store nothing | ✅ | `quotaFromSnapshots` → null; caller writes only when truthy |
| 11700 after 11720, same reset → 11720 | ✅ | `state.mjs` `newerQuota`; selftest via `writeQuota` |
| Different `resetDate` accepted even when lower | ✅ | `newerQuota` |
| Claude render never shows Copilot quota | ✅ | `readQuota(n.host)` → `quota-claude.json` (never written) |

**Important — fragility.** `newerQuota` accepts *any* different `resetDate`, including an older one. A stale session still holding last period's snapshot (e.g. 19000, reset 2026-12-01) overwrites a new period's 20 (reset 2027-01-01), and the next fresh write flips it back — the same "quota goes backwards" class that commit 880b905 fixed within a period. Accept a lower value only when `next.resetDate > prev.resetDate`.

---

## REQ-005: Worktree following

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Dir from `path`, first of `paths`, last `cd`/`pushd`/`git -C`; `$`, backtick, `*` ignored | ✅ | `workdir.mjs` `pathFromTool`, `dirFromCommand` |
| Different git common dir → nothing | ⚠️ PARTIAL | `createWorktreeResolver`: `!home \|\| hit.common === home.common` — when the session cwd is **not** in a repo, any repository resolves, contradicting the Statement "a git worktree of the session's own repository" |
| Main calls set session `workdir`; sub-agent calls set the agent's | ✅ | `trackWorkdir` (agentId → toolCallId via stored `agentId`) |
| Header `⎇ <branch> ⌂ <folder>`; agent row `⌂ <folder>`; neither for shell checkout | ✅ | `render` → `gitStatus(worktree ?? n.cwd)`, `worktreeTag`; `isElsewhere` |
| Replay last 512 KiB of `events.jsonl` on join | ✅ | `REPLAY_BYTES = 512 * 1024`, `readTail`, `toolStartsFromLog` |

**Important:** the no-home-repo case above. A session started in a parent folder (e.g. `~/Documents/PersonalCode`) adopts whichever repo it last read a file in as its "worktree".

**Advisory:**
- Relative `cd` targets resolve against the extension's start cwd, not the shell's current dir; `cd -` resolves to `-` under cwd.
- `isElsewhere` is a string-prefix test: symlinked cwd (`/tmp` vs `/private/tmp`) vs git's real path tags the shell's own checkout; a cwd inside a nested worktree under `workdir` is treated as the same checkout.
- Cannot verify: `tasks.list()` `task.id` equals the `agentId` on `tool.execution_start`; `agentPatchFromTask` overwrites the event's `agentId` with `task.id` on every reconcile, so a mismatch silently breaks per-agent worktrees.

---

## REQ-006: Host payloads

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Copilot: ctx tokens/limit, `ai_used.formatted`, effort from stdin or `session.json` | ✅ | `normalize`; `render` `n.effort ??= session?.effort` |
| Claude `Status`: `current_usage` sums, `effort.level`, `rate_limits` 5h/7d with reset | ✅ | `normalize`, `usageLine` limits loop |
| `SubagentStart` running (resume keeps first start/name); `SubagentStop` done; `Stop.background_tasks[]` known agents only | ✅ | `claude-hook.mjs` `handle`, `reconcile` (also run on `SubagentStop` — beyond AC, harmless) |
| Every hook command exits 0 | ✅ | `hooks/hud.json` `2>/dev/null \|\| true`; `main` swallows; manual TC run exit 0 |

Cannot verify: Claude payload shapes (ASM-003, not run live), `resets_at` in epoch seconds, `background_tasks` on `Stop`.

---

## REQ-007: Presentation

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Width 50 → every line visible length ≤ 50 (plain + truecolor) | ✅ | `fit`/`truncate`; selftests. Advisory: length is code points, not cells — CJK/emoji names overflow |
| Depth: forced, NO_COLOR, COLORTERM truecolor, TERM *256*, else 16 | ⚠️ PARTIAL | `colorDepth` adds an unspecified `TERM_PROGRAM` step (ghostty/iTerm/WezTerm/vscode → truecolor, Apple_Terminal → 256) and accepts `COLORTERM=24bit`; `TERM_PROGRAM=vscode TERM=xterm` → truecolor where the AC says 16 |
| No theme/project hue in 240–335° with s > 0.2 | ⚠️ PARTIAL | All hex pass. Statement says "no purple hue", but 16-colour fallback `"95"` (bright magenta) for `THEME.title` and `AGENT_HUES[2]` renders magenta/purple on 16-colour terminals |
| Project hue pure function of label | ✅ | `projectHue` hash |
| `nerd` prefixes each segment with its Codicon; `unicode` no PUA | ⚠️ PARTIAL | Claude `5h`/`7d` meters call `meter(l.label, …, col)` with no icon, so those segments have none in nerd mode; unicode PUA ✅ |

**Important:** SGR `95` fallback (pick a non-magenta 16-colour code, e.g. `91`/`31`). **Important (spec accuracy):** AC-2 must list the `TERM_PROGRAM` step. **Advisory:** missing icon on rate-limit meters.

---

## REQ-008: Installers

| Criterion | Status | Evidence / Gap |
|---|---|---|
| Empty / harness / copilot-hud / session-optimizer replaced; other commands kept unless `--force` | ❌ FAILS | `set-statusline.py` `SUPERSEDED = ("copilot-hud", "statusline-command.sh", "session-optimizer")` substring-matches `statusline-command.sh`, the default script name Claude Code's own `/statusline` setup writes. Verified: `bash ~/.claude/statusline-command.sh` → "statusLine set" without `--force` |
| `pgrep -x copilot` matching → copilot-hud disabled, hook scripts stay | ✅ | `copilot.sh` step 7 branch calls only `copilot plugin disable` |
| Installers at `scripts/install/<host>.sh`, pass `bash -n` | ✅ | 4 files, all exit 0 |

**Important:** narrow the marker to the session-optimizer plugin path (e.g. `session-optimizer`/plugin cache path) rather than a bare filename.

**Important — over-implementation:** both installers (`copilot.sh` step 7, `claude.sh` step 19) run `brew install --cask font-symbols-only-nerd-font` silently when the font is absent. No REQ covers installing third-party software; the spec lists "Detecting the terminal font" as out of scope. Add a REQ (with opt-out) or make it a printed suggestion.

**Advisory:** `pgrep -x copilot` relies on the process `comm` being `copilot` (true for the Homebrew binary here). An install launched as `node …/copilot` would not match, and the `else` branch uninstalls copilot-hud under running sessions — the failure the step's comment warns about. Cannot verify from artifact.

---

## Scope (over-implementation not governed by any REQ)
- Reconcile forcing unlisted background agents to `done` (REQ-001, Important above).
- `TERM_PROGRAM` colour detection (REQ-007, Important above).
- Homebrew font cask install (REQ-008, Important above).
- Minor, Advisory: `--preview` mode; `↳` parent marker; effort colour by cost (`EFFORT_COST`); `PRIVATE_AI_HARNESS_HUD=off` / `_COLUMNS`; `errors.jsonl`; Claude `total_cost_usd` as credits; `SubagentStop` also reconciling `background_tasks`.

## Under-implementation
- None missing outright; gaps are the PARTIAL/FAIL rows above.

## TC accuracy (Advisory)
- TC-REQ003-01 "fixture of 7 agents": session `s1` has 6; the 7th is the `s2` agent.
- TC-REQ005-03 injects `git: { branch: "feat/task" }`, so it does not test that the branch is read from the worktree (`gitStatus(worktree)`); the code does it, the test does not prove it.
- TC-REQ004-03 exercises `newerQuota` directly, not `writeQuota`.
- TC-REQ002-02 covers unsafe *read*; no test for unsafe agent-id *write*.
- TC-REQ002-03, -REQ007-03, -REQ008-01 are manual; all re-run here (results above).

## North Star Alignment
- North-star: N/A (internal tooling) — skipped per Step 4.5.

## Future Impact
- Hardcoded assumption: `statusline.mjs` `nameWidth` cap `28`, `BAR_CELLS 10`, `GIT_TIMEOUT_MS 800`; `workdir.mjs` `GIT_TIMEOUT_MS 500`; `state.mjs` `STALE_SESSION_MS` 7 d (spec-mandated); `extension.mjs` `RECONCILE_DEBOUNCE_MS 200` — not mandated.
- `AGENT_HUES` repeats after 8 agents; agents with null `startedAt` (e.g. list entries lacking it) sort first and shift every other agent's hue, breaking "keeps one hue".
- `main` treats `PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS=""` as 0 (`Number("")`) and hides every stopped agent immediately.
- Flexibility: ordering, fading and depth rules live in single tables (`ORDER`, `STATE_ROLE`, `colorDepth`) — cheap to change once the spec is amended.
- Evolution risk: REQ-001 (status) and REQ-005 (worktree) share the `agentId` field overwritten by reconcile; a change in either source breaks the other.
- Dependency fragility: tasks.list fields (`error`, `startedAt`, `id`) overwrite event data each reconcile; Claude payload shapes unverified (ASM-003); `pgrep` process name.

---

## Summary

| REQ | Criteria Total | Satisfied | Partial | Failed |
|---|---|---|---|---|
| REQ-001 | 5 | 5 | 0 | 0 |
| REQ-002 | 3 | 3 | 0 | 0 |
| REQ-003 | 5 | 3 | 2 | 0 |
| REQ-004 | 4 | 4 | 0 | 0 |
| REQ-005 | 5 | 4 | 1 | 0 |
| REQ-006 | 4 | 4 | 0 | 0 |
| REQ-007 | 5 | 2 | 3 | 0 |
| REQ-008 | 3 | 2 | 0 | 1 |
| **Total** | **34** | **27** | **6** | **1** |

**Overall verdict:** PARTIALLY SATISFIES

**Severity counts:** Critical 0 · Important 10 · Advisory 10

**Blocking gaps (fix code or amend spec before merge):**
1. REQ-008 AC-1 — `statusline-command.sh` marker overwrites a user's own Claude `/statusline` command without `--force` — `scripts/install/set-statusline.py` `SUPERSEDED`.
2. REQ-007 — 16-colour fallback `95` (magenta) for `THEME.title`/`AGENT_HUES[2]` breaks "no purple hue".
3. REQ-005 — resolver accepts any repo when cwd is not in a git repo (`!home ||` in `createWorktreeResolver`).
4. REQ-001 — `tasks.list()` reconcile clobbers event-derived `cancelled`/`error`/`startedAt`.
5. REQ-001 — reconcile forces unlisted background agents to `done` (unspecified transition).
6. REQ-004 — `newerQuota` accepts an *older* `resetDate`, letting stale sessions flip quota between periods.
7. Installers silently `brew install` a font cask — not in any REQ.
8–10. Spec text wrong vs shipped behaviour: REQ-003 AC-1 (idle before finished), REQ-003 AC-5 (failed not faded), REQ-007 AC-2 (`TERM_PROGRAM` step).

**Advisory (10):** rate-limit meters lack nerd icons; names > 28 mis-align; width counted in code points not cells; relative `cd`/`cd -` resolution; `isElsewhere` prefix/symlink edge; sessionId not `isSafeId`-checked for the events path; `pgrep -x copilot` on node-launched installs; hue drift for null `startedAt`/ >8 agents; empty RECENT_SECONDS → 0; TC wording/coverage nits.

**⚠️ Cannot verify from artifact:** Copilot `subagent.completed.cancelled` and `tasks.list()` field set/`task.id`==`agentId` on CLI ≥ 1.0.113; Claude hook/statusline payloads (ASM-003, incl. `resets_at` units and `Stop.background_tasks`); Codicon glyph identity in Symbols Nerd Font 3.5.1; `pgrep -x copilot` for non-Homebrew installs; live worktree demo (TC-REQ005-06).
