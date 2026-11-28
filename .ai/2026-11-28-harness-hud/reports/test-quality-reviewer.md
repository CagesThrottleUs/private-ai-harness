# Test Quality Review
**Spec:** .ai/2026-11-28-harness-hud/specs/specs-harness-hud.md (SPEC-3)
**Base:** 1561bc403b8f5868729e9320b71c6ce99045ce55 → ad8e162fec2105ed21a7468b38daaf0368ad07ef (branch `feat/harness-hud`)
**Date:** 2026-11-28

## Method

- The tests are the inline `selftest()` functions in `scripts/hud/statusline.mjs` (32 checks),
  `scripts/hud/claude-hook.mjs` (7), `extensions/private-ai-harness-hud/extension.mjs` (18) and
  `extensions/private-ai-harness-keepalive/extension.mjs` (61, unchanged apart from the SDK import).
  All four pass at HEAD (`--selftest`, exit 0).
- **Mutation run.** I copied `scripts/` and `extensions/` into a temp directory, applied 29 one-line
  mutations one at a time, and ran the three HUD selftests after each. The repo was not modified.
  I chose the mutations to probe suspected gaps, so the kill rate is not a random-sample score.
  **Result: 5 killed, 24 survived.** The survivors are cited below as `SURVIVED: <mutation>`.
- Checked by hand: `echo garbage | node scripts/hud/claude-hook.mjs` exits 0, and the
  `hooks/hud.json` commands all end in `2>/dev/null || true`. This covers the manual check TC-REQ006-04.

Killed mutations (the checks that catch them work as intended):
- newerQuota ignores `resetDate`: killed by "quota: a new billing period resets usage"
- an idle task's `endedAt` comes from `completedAt`: killed by "task: idle maps to idle…"
- the agent-row cap is off by one: killed by "render: agent rows are capped…"
- a Claude render reads the Copilot quota: killed by "render: claude session never shows copilot quota"
- agent hues are assigned from visible agents instead of all agents: killed by "agents: a running name is full colour…"

---

## REQ-001: Agent lifecycle states

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ001-01 | started → running, name/type/mode | ✅ extension.mjs `started: keyed by toolCallId, running` | ✅ asserts id, status, name, type, mode, startedAt, agentId |
| TC-REQ001-02 | completed ± cancelled → done / cancelled | ✅ `completed: done`, `completed: cancelled flag wins over done` | ⚠️ status only; `endedAt` never asserted |
| TC-REQ001-03 | failed `boom` → `{status:"failed", error:"boom"}` | ✅ `failed: failed with error` | ❌ asserts only `error === "boom"`; `status` not checked |
| TC-REQ001-04 | idle → idle, endedAt=idleSince; running → endedAt null | ✅ `task: idle maps…`, `task: resumed idle agent…` | ✅ |
| TC-REQ001-05 | shell / `weird` → null | ✅ `task: shells and unknown statuses ignored` | ✅ |

### Test Anti-Patterns Found

#### Critical
- `extensions/private-ai-harness-hud/extension.mjs` selftest, `failed: failed with error`. **3c/Step 4 (TC mismatch).**
  The TC requires `status:"failed"`, but the check reads only `.error`.
  `SURVIVED: subagent.failed → status "done"`. A failed agent could show as ✓ done and nothing would fail.
  Fix: add `&& …[1].status === "failed"`.

#### Important
- `completed: done` and `completed: cancelled…` never assert `endedAt`. `SURVIVED: completed patch without endedAt`.
  `endedAt` decides when an agent leaves the HUD (REQ-003 AC2), so dropping it would keep finished agents
  on screen forever. That is the copilot-hud#16 symptom this PR exists to fix.
- **3j/3k: the reconcile logic lives in a closure inside `main()` and has no test.**
  - `reconcile()` marks background agents that `tasks.list()` no longer lists as done.
  - The `eventAt > requestedAt` guard stops an older list reply from undoing a newer event.
  - The `again` re-run loop also has no test.

  This is the core fix for copilot-hud#16 and #19, but the selftest covers only the pure mappers
  around it. No combination of mutations to `main()` can fail any check. The closure is reachable only by
  calling `joinSession`. Extract a pure `reconcilePlan(tasks, stored, eventAt, requestedAt)` and test it
  against: an unlisted background agent, an unlisted sync agent, and a stale reply after a newer event.

### Mutation Resistance

| Test | Off-by-one | Condition inversion | Missing return / field |
|------|-----------|---------------------|-----------------------|
| started: keyed by toolCallId | n/a | ✅ | ✅ |
| completed: done / cancelled | n/a | ✅ (cancelled flag) | ❌ endedAt |
| failed: failed with error | n/a | ❌ status | ❌ status |
| task: idle / resumed / completed / cancelled | n/a | ✅ (KILLED idleSince/completedAt swap) | ✅ |
| task: shells and unknown ignored | n/a | ✅ | ✅ |

---

## REQ-002: Session isolation

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ002-01 | s2 agent never in s1 render | ✅ statusline `render: other sessions' agents never shown` | ✅ |
| TC-REQ002-02 | `readAgents("../s1")` → `[]` | ✅ `render: unsafe session id reads nothing` | ❌ vacuous, see below |
| TC-REQ002-03 | prune 8-day-old dir, keep 1-day-old | ❌ manual only | — |

### Test Anti-Patterns Found

#### Critical
- statusline selftest, `render: unsafe session id reads nothing`. **3b (trivial assertion).**
  `readAgents("../s1", dir)` resolves to `<tmpdir>/s1/agents`, a path that never exists. The read
  returns `[]` with or without the guard.
  `SURVIVED: isSafeId = (id) => typeof id === "string"`, which removes the guard entirely.
  The spec marks path safety as a MUST NFR, and this is its only test, so the guard has no protection.
  Fix: create `join(dir, "..", "<name>", "agents", "x.json")` (or use a nested `dir`) so that
  traversal would find a real agent. Also assert that `updateAgent("../x", …)` and `updateAgent("s1", "../x", …)`
  return null and write nothing.

#### Important
- `pruneStaleSessions` runs `rm -rf` on session directories and has no automated test (TC-REQ002-03 is
  manual). The `SessionStart` branch of `claude-hook.mjs` that calls it is also untested.
  `SURVIVED: prune comparison inverted (<)`. That mutant would delete every **live** session the next time a
  feeder starts. A test is cheap: `utimesSync` two directories to 8 days and 1 day old, then assert the
  return value is 1 and that the right directory remains. Also cover the `agents/` mtime fallback in `lastTouchedMs`.

---

## REQ-003: Agent rows

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ003-01 | exact 5-line block; old and long-idle hidden | ✅ `render: running first, then idle…` | ⚠️ exact output, but only **one** running agent |
| TC-REQ003-02 | cap 2 → `  └ +2 more` | ✅ `render: agent rows are capped…` | ✅ (KILLED cap off-by-one) |
| TC-REQ003-03 | starts 3,1,2 → hues 2,0,1 | ✅ `agents: launch order…` | ✅ |
| TC-REQ003-04 | running exact SGR; idle faded, never unfaded | ✅ `agents: a running name is full colour…` | ✅ strong: exact SGR, negative assertion, `mix` known-answer |

### Test Anti-Patterns Found

#### Important
- `render: running first…`. **3f.** AC1 says running agents are ordered oldest first, but the fixture has a single
  running agent, so that order is never exercised. `SURVIVED: running agents sorted newest first`.
  Fix: add a second running agent with a different `startedAt`.
- **3f: missing boundary conditions** on the numeric acceptance criteria. Each mutant below survived:
  - Recent window: `SURVIVED: <= recentMs → < recentMs`. There is no agent at exactly 120 s, nor at 119 s / 121 s.
  - Name width cap 28: `SURVIVED: cap removed`. Every fixture name is shorter than 10 characters.
  - Hue wrap at 8: `SURVIVED: no modulo wrap`. No test uses 9 or more agents.
- No `failed` agent appears in any render fixture. Untested as a result:
  - the bold/unfaded name of a failed agent (`SURVIVED: failed agent rendered faded`)
  - the `failed` tail text
  - the `✗ N failed` summary count
  - the summary ordering between `idle` and `cancelled`

  Failed agents are the state that most needs to be visible (tier 1).

#### Advisory
- `agents: a running name is full colour…` derives the expected hue from `agentHues(readAgents(...))`, which
  is the same function the renderer calls. That is acceptable only because `agents: launch order…` tests
  `agentHues` independently, and the mutation using visible agents instead of all agents was killed.

### Mutation Resistance

| Test | Off-by-one | Condition inversion | Missing return |
|------|-----------|---------------------|----------------|
| render: running first… | ❌ recent boundary | ❌ running order | ✅ exact string |
| render: agent rows are capped | ✅ | ✅ | ✅ |
| agents: launch order | ❌ wrap at 8 | ✅ | ✅ |
| agents: running full / stopped faded | n/a | ⚠️ failed state not covered | ✅ |

---

## REQ-004: Quota

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ004-01 | `chat` unlimited + premium 11720 → premium | ✅ extension `quota: premium_interactions preferred` | ❌ fixture cannot tell "preferred" from "most used" |
| TC-REQ004-02 | 11720 then 11700 same reset → 11720 | ✅ `quota: an older snapshot…` | ✅ goes through the real `writeQuota`/`readQuota` |
| TC-REQ004-03 | new resetDate accepted when lower | ✅ `quota: a new billing period…` | ✅ (KILLED) |
| TC-REQ004-04 | Claude render lacks `quota` | ✅ `render: claude session never shows copilot quota` | ✅ (KILLED) |

### Test Anti-Patterns Found

#### Critical
- extension selftest, `quota: premium_interactions preferred`. **3b/Step 4.** In the fixture, `premium_interactions`
  (11720 used) is also the most-used limited quota (`cfi_overage` is 0), so the fallback picks it anyway.
  `SURVIVED: premium preference removed`. Fix: give another limited quota a higher `usedRequests` than premium.

#### Advisory
- `quota: unlimited or missing gives null`: the `chat` fixture is unlimited by flag *and* has entitlement −1,
  so `SURVIVED: isUnlimitedEntitlement ignored`. Add a case where the flag is true and the entitlement is positive.
- `newerQuota` with equal `used` (`>=` vs `>`) is untested. Both behaviours are acceptable, so this is advisory only.

---

## REQ-005: Worktree following

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ005-01 | cd parsing; `$HOME` → null | ✅ `workdir: last cd…`, `workdir: variables…` | ⚠️ `$` only; backtick, `*` and `pushd` (all named in the AC) untested |
| TC-REQ005-02 | different common dir → null; same → top | ✅ `workdir: a worktree of the same repository…` | ❌ negative half vacuous |
| TC-REQ005-03 | header `⎇ feat/task ⌂ repo-task-wt`; agent row `⌂` | ✅ `worktree: branch and folder…` | ⚠️ the branch is injected, so the folder is tested but the branch only restates the input |
| TC-REQ005-04 | workdir = cwd → no `⌂` | ✅ `worktree: no tag…` | ❌ vacuous, see below |
| TC-REQ005-05 | log tail → 2 tool starts | ✅ `replay: tool starts from a log tail…` | ✅ |
| TC-REQ005-06 | live worktree | manual | — |

### Test Anti-Patterns Found

#### Critical
- extension selftest, `workdir: a worktree of the same repository resolves, another repository does not`. **3b.**
  The negative case uses `{ path: "/" }`. `existingDir("/")` returns null because its loop requires
  `d !== dirname(d)`, so the call returns null before the fake git result for `"/"` is ever consulted.
  `SURVIVED: return hit.top` (the common-dir comparison deleted). The AC "a different git common dir
  resolves to nothing" has no real test. Fix: use a second real temp directory mapped to `{ common: "/other/.git" }`.
- statusline selftest, `worktree: no tag when the agent works in the shell's own checkout`. **3b.**
  The test sets `workdir = copilot.cwd = "/Users/x/PersonalCode/WallpaperMachine"`, a path that does not exist.
  `isElsewhere` returns false at `existsSync`, so the equality and sub-path comparison never runs.
  `SURVIVED: isElsewhere = workdir && cwd && existsSync(workdir)`. Fix: point `cwd` at a real temp directory and
  set `workdir` to the same path, or to a parent of `cwd`.

#### Important
- **3k/3j: worktree routing is untested.** `trackWorkdir` in `main()` sends main-agent calls to the session
  `workdir` and sub-agent calls (`agentId`) to that agent. That is REQ-005 AC3, and it has no TC and no test,
  because the routing is a closure inside `main()`. The spec's TC list has no entry for AC3 at all.
- `gitStatus` parsing has no positive test. Every render check injects `git: {...}`, and the only real call is
  `git: outside a repo gives null`. The following mutants survived:
  - `branch.head` slice off by one
  - `dirty` never set
  - header git taken from `n.cwd` instead of the worktree (`gitStatus(worktree ?? n.cwd)` → `gitStatus(n.cwd)`)

  So TC-REQ005-03 does not verify that the **worktree's** branch is shown, which is the point of the requirement.
  Fix: in a temp directory, `git init`, make a commit, and add a worktree on branch `feat/task`. Then render with
  `git` left undefined and assert the branch. Also cover the detached-HEAD short oid.
#### Advisory
- `dirFromCommand`: AC1 names backtick and `*` as ignored, and `pushd` as recognised, but only `$` is tested.
  `SURVIVED: guard /[$]/` and `SURVIVED: pushd removed`.
- The NFR "≤ 1 git call per new directory" is untested: `SURVIVED: resolver cache removed`. Counting calls to the
  injected `fakeGit` would cover it.
- `readTail` and the 512 KiB `REPLAY_BYTES` bound (AC5 / NFR) are untested. Only the parser is tested.

---

## REQ-006: Host payloads

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ006-01 | Copilot normalize; effort from session.json | ✅ `normalize: copilot fields`, `render: effort from the feeder…` | ✅ |
| TC-REQ006-02 | Claude ctx 40000, 20 %, `5h … 2h00m` | ✅ `normalize: claude fields`, `render: claude rate limit…` | ✅ exact string |
| TC-REQ006-03 | start / describe / stop / resume / killed | ✅ claude-hook selftest, 7 checks | ⚠️ see below |
| TC-REQ006-04 | hook exits 0 | manual | ✅ verified by hand (`garbage` stdin → exit 0) |

### Test Anti-Patterns Found

#### Important
- claude-hook, `stop: background_tasks status applied to known agents only`. **3b (partly vacuous).**
  - The `sh` shell task is not a known agent, so the `!agent` check already skips it. The `type !== "subagent"`
    filter is never exercised: `SURVIVED: type filter removed`. Fix: give the shell task the id of a known agent.
  - `endedAt` for the killed agent is not asserted: `SURVIVED: endedAt: null`. A cancelled agent with
    `endedAt: null` would never leave the HUD.

---

## REQ-007: Presentation

### Spec TC Coverage

| TC | Description | Test Found | Test Matches Scenario |
|----|-------------|------------|----------------------|
| TC-REQ007-01 | width 50, plain + truecolor | ✅ two checks | ✅ (`truncate` also covered by a known-answer check) |
| TC-REQ007-02 | depth from env | ✅ `colour: depth from env` | ⚠️ `TERM_PROGRAM` branch untested |
| TC-REQ007-03 | no purple hues | manual | — |
| TC-REQ007-04 | project hue pure function | ✅ `project: colour comes from the name…` | ✅ |
| TC-REQ007-05 | nerd prefixes; unicode outside the PUA | ✅ `icons: nerd set…` | ✅ |

#### Advisory
- `SURVIVED: Apple_Terminal → truecolor` and `SURVIVED: 16-colour fade drops the dim SGR`: the 16-colour and
  `TERM_PROGRAM` paths are untested.
- TC-REQ007-03 (purple scan) is manual but is a pure function of the exported `THEME`, `PROJECT_HUES` and
  `AGENT_HUES`. It could run as a selftest check so a future colour edit cannot add purple unnoticed.

---

## REQ-008: Installers

All three TCs are manual or `bash -n`. No selftest code was added for the installers, so this review does not cover them.
`set-statusline.py` (replace vs keep vs `--force`) is a pure decision that could take an inline selftest. Advisory only.

---

## Cross-cutting

#### Advisory
- `extensions/lib/copilot-sdk.mjs` holds the fix for copilot-hud#18 (`@microsoft` → `@github` alias fallback). It is
  now shared by two extensions and has no test. The keepalive selftest (61 checks) does not reach it. Taking the
  specifier list or resolver as a parameter would allow a test of the fallback order.
- **3e (no isolation of failure).** Several checks AND six or more conditions under one name, for example
  `normalize: copilot fields`, `icons: nerd set…`, `colour: depth from env` and `agents: a running name…`.
  A failure reports the name but not which conjunct failed. This is acceptable for a zero-dependency harness, but
  printing the failing sub-condition would speed up diagnosis.
- **3h (single strategy).** Every check is derived from spec examples. There is no coverage measurement, so branch gaps
  such as the `TERM_PROGRAM` path, the 16-colour fade, the failed row and `gitStatus` parsing went unnoticed.
  `node --test --experimental-test-coverage` cannot run on these inline selftests, but `c8 node … --selftest` can.

---

## Future Impact

**Brittleness risks**
- The statusline checks compare whole lines exactly: header, usage line and the 5-line agent block. This is intentional
  and gives strong mutation resistance, but any glyph, separator or padding change breaks several checks at once.
  That is acceptable for a renderer whose output is its contract.
- `colour: 256 fallback` depends on the exact `to256` cube index of `#82b6f0` (111). Retuning the model hue breaks it
  even when the mapping is correct. Assert `to256` on fixed RGB inputs instead.

**Coverage gaps that will matter**
- Reconcile and race handling in `main()`: this matters as soon as Copilot changes `tasks.list()` timing or
  status names. It is the bug class the PR exists to fix.
- `pruneStaleSessions`: it deletes data, and its only check is manual.
- The path-safety guard (`isSafeId`): it becomes important once any host sends ids taken from user-controllable input.
- Worktree/repository discrimination (common dir) and `gitStatus` parsing: these matter when users run several repos and
  worktrees side by side, which the spec's Context names as the main use case.

**Test coupling**
- The statusline selftest is one linear script over a shared `dir`. `writeSession("s1", {workdir: wt})` and
  `updateAgent("s1","t1",{workdir: wt})` are later reset by hand, and the cap, colour, nerd and hue checks all depend
  on the s1 fixture built earlier. Reordering or inserting a check between the worktree set and reset changes other
  checks' output. Use a fresh `dir` (or session id) per scenario.

---

## Summary

| REQ | TCs in Spec | TCs auto-tested | TCs effective | Anti-Patterns | Mutation Resistant |
|-----|-------------|-----------------|---------------|---------------|-------------------|
| REQ-001 | 5 | 5 | 4 | 3 | ⚠️ |
| REQ-002 | 3 | 2 | 1 | 2 | ❌ |
| REQ-003 | 4 | 4 | 4 (TC-01 partial) | 3 | ⚠️ |
| REQ-004 | 4 | 4 | 3 | 2 | ⚠️ |
| REQ-005 | 6 | 5 | 2 full, 1 partial | 6 | ❌ |
| REQ-006 | 4 | 3 | 3 (+1 manual, verified) | 1 | ⚠️ |
| REQ-007 | 5 | 4 | 4 | 2 | ✅/⚠️ |
| REQ-008 | 3 | 0 (manual or `bash -n`) | — | — | n/a |

**Mutation run:** 29 targeted mutants. 5 killed, 24 survived.

**Overall verdict:** NEEDS WORK

**Must fix before merge (Critical, 5):** each is a fixture or assertion change of one or two lines.
1. `failed: failed with error` (TC-REQ001-03): assert `status === "failed"`.
2. `render: unsafe session id reads nothing` (TC-REQ002-02): vacuous. Make the traversal target exist, and cover the write path.
3. `quota: premium_interactions preferred` (TC-REQ004-01): the fixture cannot tell "preferred" from "most used".
4. `workdir: … another repository does not` (TC-REQ005-02): `"/"` never reaches git. Use a real second directory.
5. `worktree: no tag …` (TC-REQ005-04): passes on `existsSync` alone. Use an existing cwd equal to the workdir.

**Important (9):**
1. Reconcile in `main()` (unlisted background agents → done; `eventAt` race guard) is untested and cannot be tested as written.
2. Worktree routing in `trackWorkdir` (REQ-005 AC3) is untested and has no TC.
3. `gitStatus` parsing has no positive test, and the header branch is not checked to come from the worktree.
4. `pruneStaleSessions` (an `rm -rf`) is untested; the inverted-comparison mutant survives.
5. Running agents' oldest-first order is untested (single running agent).
6. Boundaries untested: the 120 s recent window, the 28-character name cap, the 8-hue wrap.
7. No failed agent appears in any render fixture.
8. `subagent.completed` `endedAt` is never asserted.
9. In the claude-hook reconcile, the shell-type filter check is vacuous and `endedAt` is unasserted.

**Advisory (10):**
1. The unlimited-quota flag check is vacuous.
2. The `newerQuota` equal case is untested.
3. Backtick, `*` and `pushd` handling in `dirFromCommand` are untested.
4. The resolver-cache NFR is untested.
5. `readTail` / `REPLAY_BYTES` are untested.
6. The `TERM_PROGRAM` and 16-colour fade paths are untested.
7. The purple scan is manual and could be automated.
8. The `copilot-sdk.mjs` fallback is untested.
9. Compound checks hide which condition failed (3e).
10. The statusline selftest relies on shared fixture state, so checks are coupled by order.

**⚠️ Cannot verify from artifact:**
- Whether the live Copilot CLI emits `subagent.completed` with `cancelled: true` and `tasks.list()` with `idleSince`.
  The selftests use copied fixtures, and the spec cites session 913d2414.
- Claude Code hook payload shapes (ASM-003): not verified live. The selftests encode the documented shape only.
- Render p95 < 150 ms NFR: no automated measurement in the suite.
- Installer behaviour (REQ-008): manual only.
