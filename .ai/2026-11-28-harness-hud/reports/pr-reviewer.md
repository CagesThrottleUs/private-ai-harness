# PR Review
**PR Description:** PR #6 — replaces the unmaintained `griches/copilot-hud` plugin with a host-neutral HUD status line for Copilot CLI and Claude Code (renderer, per-session state, worktree resolver, Claude hook feeder, Copilot extension feeder, shared SDK loader, installer moves and HUD steps, docs, v8.0.0).
**Base:** 1561bc403b8f5868729e9320b71c6ce99045ce55
**Head:** ad8e162fec2105ed21a7468b38daaf0368ad07ef
**Date:** 2026-11-28
**Reviewer:** pr-reviewer (GitHub Copilot)
**Spec:** `.ai/2026-11-28-harness-hud/specs/specs-harness-hud.md` (SPEC-3, REQ-001…REQ-008). The spec gate passed.

---

## Summary

The PR delivers what it says. It adds a working HUD with session-isolated per-agent state, Copilot and Claude feeders, and installers that switch `statusLine` over. All selftests pass: statusline 32/32, claude-hook 7/7, HUD extension 18/18, keepalive 61/61, and catalogue-check is in sync. `bash -n` passes on all four installers. A local render took 69–91 ms, under the 150 ms NFR, and that figure includes Python timer overhead. The review found **0 Critical** and **5 Important** defects. Two of the Important defects break a spec acceptance criterion:
- The `PRIVATE_AI_HARNESS_HUD_ICONS` env var is dead.
- `set-statusline.py` overwrites a common custom status-line script.

The other three are a terminal-escape injection through agent names, the quota guard masking a second Copilot account, and an `rm -rf` prune that walks an env-overridable directory. The review also found one Important traceability gap: there are no `@spec_id`/`@req_id` annotations anywhere. All of these need fixing before merge, but none is dangerous to ship to the single user at once.

Commits walked (13): e072979, 2612a9c, 0326a10, fd7bfb5, 880b905, 70dcf49, df9d951, abf114f, c064afb, 50f7c07, e83bf3f, 5c802fa, ad8e162. The range is about 1.9k lines, which is over the ~1000-line split threshold. Most of it is one cohesive feature, so splitting is advised but not required. `fd7bfb5 docs(skills): map design symptoms to skills` is unrelated to SPEC-3 (see Advisory). No commit adds code and then reverts it.

---

## 1. Code Quality

### Critical
- None.

### Important
- `scripts/hud/statusline.mjs:240` (`iconSet`): **the `PRIVATE_AI_HARNESS_HUD_ICONS` env var is never consulted in production.** Without `--icons`, `argv.indexOf("--icons")` is `-1`, so `argv[0]` (the node binary path) becomes `flag`. `flag ?? env…` then never falls through to the env var. Reproduced: `PRIVATE_AI_HARNESS_HUD_ICONS=nerd node -e 'iconSet()===ICONS.nerd'` gives `false`, and a piped render with that env shows no Codicons. The selftest misses it because it passes `argv = []`, so `argv[-1+1]` is `undefined`. This violates REQ-007 ("icons SHALL come from the set chosen by `--icons`, `PRIVATE_AI_HARNESS_HUD_ICONS`, or Ghostty"). Graded Important rather than Critical because installers always pass `--icons`, so only hand-configured status lines are affected.
  **Fix:**
  ```js
  const i = argv.indexOf("--icons");
  const flag = argv.find(a => a.startsWith("--icons="))?.slice(8) ?? (i >= 0 ? argv[i + 1] : undefined);
  ```
  **Test:** `iconSet(["/usr/bin/node", "statusline.mjs"], { PRIVATE_AI_HARNESS_HUD_ICONS: "nerd" }) === ICONS.nerd`, and the same with `"unicode"` plus `TERM_PROGRAM=ghostty` returns `ICONS.unicode`.

### Minor
- `scripts/hud/workdir.mjs:62`: with `!home` (the session cwd is not in a git repo), **any** repository resolves: `return !home || …`. Probe: cwd `/nonrepo` and `view /etc/hosts` with a fake git returning `/other` gives `/other`. A session started outside a repo then shows the branch of whatever repo an agent last read, for example a plugin checkout. REQ-005 says "a git worktree of the session's own repository". **Fix:** return `null` when `home` is null. **Test:** a resolver with cwd → null and the target → `{top:"/other"}` returns `null`.
- `scripts/hud/statusline.mjs:165` (`truncate`): it appends `\x1b[0m` even when depth is `none`, so a truncated line under `NO_COLOR` still emits an SGR. **Fix:** append the reset only if the input contained an escape.
- `scripts/hud/statusline.mjs:37` (`visibleLength`): counts code points, not terminal cells. A wide CJK or emoji character in the session name or agent name overflows the width that REQ-007 promises ("every line SHALL fit the detected width"). This is only for those inputs; the spec fixtures are ASCII.
- `scripts/hud/statusline.mjs:336` (`agentText`): has 7 positional parameters. Consider an options object.
- `extensions/private-ai-harness-hud/extension.mjs:160`: `trackWorkdir` re-reads every agent file on each tool call from an `agentId` it has not yet mapped. This is O(agents) disk reads per call until the agent file appears. **Fix:** cache negative lookups and clear them when `subagent.started` arrives.

---

## 2. Wiki / Documentation

### Missing or Stale
- `AGENTS.md` row for `scripts/hud/state.mjs` claims "one file per agent per session (no write races)", and `README.md:254` says "concurrent sessions and writers never collide". `updateAgent` is read-modify-write, so this is not true:
  - Claude's `PostToolUse(Agent)` and `SubagentStart` for the same agent run as separate processes and can interleave. `SubagentStart` reads `prev` before the description name lands and writes `name: agent_type`.
  - `writeQuota` is a cross-session read-compare-write.

  **Fix:** reword to "no lost updates across agents; same-agent writes are last-writer-wins", or merge under an `O_EXCL` lock file.
- `README.md` HUD section and the `statusline.mjs` header "Config" block do not document `PRIVATE_AI_HARNESS_HUD_ICONS` (which is broken anyway, see §1) or `PRIVATE_AI_HARNESS_HUD_DIR`, which is only in the `state.mjs` header comment.

### Docstring Gaps
- No new exported symbol has a structured docstring (`@param`/`@returns`/`@throws`). Header comments are good prose, but they do not fill the required fields. Covered with the traceability gap in §7; not double-counted.

---

## 3. Security

### Critical
- None.

### Important
- `scripts/hud/statusline.mjs:337-340` (`agentText`): **agent names and types reach the terminal unsanitised.** The session name is scrubbed of C0 controls at line 263, but `a.name`, `a.type` and the `workdir` basename are not. Agent names come from model-written text: Copilot `agentDisplayName`/`description` and Claude `tool_input.description`. A prompt-injected agent name can therefore emit OSC sequences. Reproduced: name `evil\x1b]52;c;cHduZWQ=\x07\nINJECTED` renders verbatim, which is an OSC 52 clipboard write plus a forged extra line. **Fix:** apply the same `replace(/[\x00-\x1f\x7f]/g, " ")` scrub, ideally also stripping C1 `\x80-\x9f`, to `name`, `type` and `basename(workdir)`, either in one `clean()` helper or at write time in `updateAgent`. **Test:** a render of a name containing `\x1b`, `\x07` and `\n` contains none of them and stays a single row.

---

## 4. Reliability

### Critical
- None.

### Important
- `scripts/hud/state.mjs:15,101-113` (`pruneStaleSessions`): **`rm -rf` on every safe-named directory under an env-overridable root.** `HUD_DIR` honours `PRIVATE_AI_HARNESS_HUD_DIR`, and `pruneStaleSessions` deletes **every** directory whose name matches `SAFE_ID` and whose mtime is more than 7 days old. It does not check that the directory looks like a HUD session. A mis-set `PRIVATE_AI_HARNESS_HUD_DIR=$HOME` (or `~/Documents`) would delete user directories on the next feeder start. REQ-002's TC-REQ002-03 is manual only, so nothing automated covers this destructive path.
  **Fix:** prune a directory only if it contains `session.json` or `agents/`, and never if it contains `.git`.
  **Test:** in a temp dir, a session-shaped directory 8 days old is removed, a 1-day-old one is kept, and an 8-day-old directory without `session.json` or `agents/` is kept.
- `scripts/hud/state.mjs:79-90` + `extensions/private-ai-harness-hud/extension.mjs:198-201`: **the quota guard masks a second Copilot account.** Quota is one file per host (`quota-copilot.json`) with no account key. `newerQuota` keeps the higher `used` while `resetDate` is unchanged, and Copilot periods reset on the same date for every account. So if two GitHub accounts are used in parallel sessions, the lower-usage account can never write and its HUD permanently shows the other account's quota. This machine has several `gh` identities (the PR itself needs `--user CagesThrottleUs`), so the scenario is realistic. **Fix:** key the file by account, for example `quota-copilot-<login hash>.json` read from the session's auth or the `COPILOT_*` env, or keep the monotonic guard per session id plus account. **Test:** writes for accounts A=11720 and B=300 with the same reset date each read back their own value.

### Minor
- `extensions/private-ai-harness-hud/extension.mjs:131`: `session.rpc.tasks.list()` has no timeout. If it hangs once, `reconciling` stays `true` forever and every later reconcile is swallowed by `again = true`. The join-time replay (line 207) also waits on that `Promise.all`. **Fix:** race it against a timeout of about 5 s.
- `extensions/private-ai-harness-hud/extension.mjs:105`: `errors.jsonl` grows without bound. Cap it with a size check before appending.
- `scripts/install/claude.sh:518-522`: the session-optimizer statusline plugin is uninstalled even when the HUD step was skipped (no `node`) or `set-statusline.py` failed or kept a custom command. The user can end up with no status line. `copilot.sh:266-281` does the same for copilot-hud. **Fix:** gate the uninstall on the statusLine write succeeding.

---

## 5. Performance

### High Impact
- None. The render measured 69–91 ms over 15 runs, including Python timer startup, against the 150 ms p95 target. The git resolver caches per directory, and replay is bounded to 512 KiB.

---

## 6. AI-Authored-Code Risk

### Critical
- None. No hardcoded secrets were found. No new network or auth surface is added.

### Important
- `scripts/hud/statusline.mjs:240`: an example of happy-path-only testing. `iconSet` was tested with a synthetic `argv=[]` that hides the real `process.argv[0]`. The finding itself is in §1.
- `scripts/install/set-statusline.py:17`: an example of a contract assumption. `SUPERSEDED` includes `"statusline-command.sh"`, a generic filename. It is (to the reviewer's knowledge) the default script Claude Code's own `/statusline` setup writes to `~/.claude/statusline-command.sh` for a **user's custom** status line. The installer therefore replaces that custom line without `--force`. This contradicts REQ-008 ("any other command is kept unless `--force`") and non-negotiable #1, backward compatibility. The script file stays on disk, so the damage is recoverable. **Fix:** match session-optimizer by its plugin path, such as `session-optimizer` or the marketplace directory, not by the bare script name. **Test:** a fixture with `{"command":"bash ~/.claude/statusline-command.sh"}` is kept without `--force` and replaced with it.

---

## 6.5 Regression Test Check

**Fix commits in range:** `880b905 fix(plugin): keep HUD quota from going backwards`; `50f7c07 fix(plugin): replay recent tool calls when HUD joins`
**Regression test present:** Yes. Both commits add in-file selftest checks, which is this repo's convention:
- 880b905 adds `scripts/hud/statusline.mjs` checks "quota: an older snapshot from another session never lowers usage" and "quota: a new billing period resets usage".
- 50f7c07 adds `extensions/private-ai-harness-hud/extension.mjs` check "replay: tool starts from a log tail…".

No findings.

---

## 7. Traceability

No file in the diff carries `@spec_id`, `@req_id` or `@validates_req`. `git grep` returns 0 matches across `scripts/hud`, `extensions`, `hooks` and `set-statusline.py`. The spec's Test Cases name selftest `check(...)` labels, which gives partial reverse traceability (TC → check name). Nothing traces forward from code to REQ.

| Symbol / Test | File:Line | @spec_id | @req_id / @validates_req | Fully Traced |
|---|---|---|---|---|
| module (Tier 3) | `scripts/hud/statusline.mjs:1` | ❌ | ❌ (REQ-003/004/006/007) | ❌ |
| `normalize`, `render`, `visibleAgents`, `agentHues`, `iconSet`, `colorDepth`, `palette`, `projectHue`, `truncate`, `gitStatus`, `compact`, `duration`, `daysUntil`, `mix`, `visibleLength`, `THEME`, `PROJECT_HUES`, `AGENT_HUES`, `ICONS` | `scripts/hud/statusline.mjs:37-371` | ❌ | ❌ | ❌ |
| module + `isSafeId`, `readAgent`, `updateAgent`, `readAgents`, `writeSession`, `readSession`, `newerQuota`, `writeQuota`, `readQuota`, `pruneStaleSessions`, `HUD_DIR`, `STATUSES` | `scripts/hud/state.mjs:1-113` | ❌ | ❌ (REQ-002/004) | ❌ |
| module + `dirFromCommand`, `pathFromTool`, `createWorktreeResolver`, `isElsewhere` | `scripts/hud/workdir.mjs:1-77` | ❌ | ❌ (REQ-005) | ❌ |
| module + `handle` | `scripts/hud/claude-hook.mjs:26` | ❌ | ❌ (REQ-006) | ❌ |
| module + `agentPatchFromEvent`, `agentPatchFromTask`, `quotaFromSnapshots`, `toolStartsFromLog` | `extensions/private-ai-harness-hud/extension.mjs:44-100` | ❌ | ❌ (REQ-001/004/005) | ❌ |
| `resolveSdkExtension`, `detectCliVersion`, `loadJoinSession` | `extensions/lib/copilot-sdk.mjs:8-23` | ❌ | ❌ (no REQ; refactor) | ❌ |
| `main` | `scripts/install/set-statusline.py:20` | ❌ | ❌ (REQ-008) | ❌ |
| `selftest` (Tier 6) | `statusline.mjs:452`, `claude-hook.mjs:73`, `extension.mjs:212` | ❌ | ❌ `@validates_req` | ❌ |

### Missing Annotations (Important)
- About 45 Tier 1–5 exports across 7 files need `@spec_id SPEC-3` plus `@req_id REQ-00N`, and a file-level `@spec_id SPEC-3` on each module. The mapping is in the table above.
- 3 selftest functions need `@spec_id SPEC-3` and `@validates_req REQ-…`. Per-`check` tags would be better, matching the TC IDs.
- No orphaned `@spec_id` was found; SPEC-3 resolves to a real file.
- The rest of this repo carries no such annotations either. If the owner intends traceability-by-TC-label as the house convention, record that as a review-policy waiver; otherwise annotate.

---

## 8. Prior Review & Policy

- **PR #6 threads:** no reviews and no inline comments. The only comments are two cocogitto-bot "Conventional commits check succeeded" messages, so there is no adverse advice to flag.
- **Review policy:** no `.ai/review-policy.md` or root `review-policy.md` exists.

---

## 9. Non-Negotiables

- `scripts/install/set-statusline.py:17`: **Backward compatibility.** It overwrites the `statusline-command.sh` custom status line (see §6). Important.
- `scripts/install/claude.sh:518` / `copilot.sh:266`: **UX.** The old HUD is removed even when the new one was not installed (see §4 Minor). Minor.
- `scripts/hud/statusline.mjs:337`: **Security.** Terminal-escape injection via agent names (see §3). Important.
- `scripts/hud/state.mjs:101`: **Security / Reliability.** Unscoped recursive delete under an env-overridable root (see §4). Important.
- **Testing:** the iconSet selftest cannot fail on the real argv shape (§1), and the prune path has no automated test (§4). Folded into those findings.
- **Breaking-change migration:** installer paths moved (`scripts/install-*.sh` → `scripts/install/*.sh`). The major bump to 8.0.0 is correct, and `git grep` finds no stale old-path reference outside `.ai/`. Users with the old path in muscle memory or aliases get "No such file". A one-line shim at each old path would be cheap but is optional. No finding.

---

## Strengths

- **One file per agent per session**, keyed by `toolCallId` with a strict `SAFE_ID`, closes copilot-hud#17's cross-session overwrite. The selftest "other sessions' agents never shown" proves it.
- **Reconcile ordering guard** in `extension.mjs:132-140`: `eventAt` against `requestedAt` stops an older `tasks.list()` reply from undoing a newer `subagent.*` event, a real race handled explicitly.
- **Failure isolation:**
  - Every hook command is `… 2>/dev/null || true`.
  - The renderer's `main` catches errors and exits 0.
  - `updateAgent`/`writeSession` never throw.
  - Writes are atomic tmp-plus-rename.
- **`dirFromCommand`** refuses to guess `$`, backtick or glob paths, and the resolver caches per directory, as the NFR requires.
- **The shared SDK loader** in `extensions/lib/copilot-sdk.mjs` removes duplicated alias logic from keepalive without changing its behaviour; keepalive is still 61/61.
- **The copilot-hud retirement** handles the "running session rejects every tool call" hazard with a disable-only branch when `pgrep -x copilot` matches.

---

## Declined to Judge

- **Advisory:** `fd7bfb5 docs(skills): map design symptoms to skills` (engineer catalogue design list) has no SPEC-3 REQ. It is scope bundled into a feature PR, and it is a docs-only, `catalogue-check`-clean change, so it is not a defect. It could be split out.
- **Advisory:** the spec is self-declared "written after implementation" and `status: approved`. Its TCs mirror the selftests rather than constraining them, which is how the `iconSet` env gap passed. This is a process observation, not a code defect.
- **Advisory:** the installers silently `brew install --cask font-symbols-only-nerd-font`. That is an unprompted system change, but consistent with the installers' existing "install everything" style.
- `hooks/hud.json` in Copilot: Copilot is stated to run plugin hooks. Whether it honours the `"matcher": "Agent|Task"` field, or spawns `node` on every tool call, decides the per-call overhead. Set aside as runtime evidence.

---

## Verdict

**Ready to merge?** With fixes

**Blocking issues:** 0 Critical, 5 Important (code/security/reliability/compat), plus 1 Important traceability group (about 45 symbols and 3 selftests unannotated). Minor: 9. Advisory: 3.

**Must fix before merge:**
1. Fix the `iconSet` argv fallthrough in `statusline.mjs:240` so `PRIVATE_AI_HARNESS_HUD_ICONS` works (REQ-007), and add a selftest with a real-shaped argv.
2. Scrub control characters from agent `name`, `type` and the `workdir` basename before rendering (`statusline.mjs:337-340`), and add an injection selftest.
3. Restrict `pruneStaleSessions` to session-shaped directories (`state.mjs:101`) and add an automated prune test (TC-REQ002-03 → selftest).
4. Key Copilot quota by account so the monotonic guard cannot mask a second account (`state.mjs:85`, `extension.mjs:199`).
5. Drop the bare `"statusline-command.sh"` from `SUPERSEDED` (`set-statusline.py:17`) so a user's custom Claude status line is kept without `--force` (REQ-008).
6. Add `@spec_id SPEC-3` / `@req_id` / `@validates_req` annotations, or record a review-policy waiver that names TC-labelled selftests as the traceability mechanism.

**⚠️ Cannot verify from artifact:**
- Whether the `agentId` on `subagent.started` (stored as `agentId`) equals the `agentId` on that sub-agent's `tool.execution_start`, and whether `tasks.list().id` overwrites it with the same value. Per-agent worktree tags depend on it. The spec cites only a live manual check, TC-REQ005-06.
- Whether Copilot passes status-line output through raw. If Ink strips C0/C1 controls, §3 is Claude-only.
- Whether Copilot honours `matcher` in plugin hook manifests (cost of `hooks/hud.json` in Copilot).
- `pgrep -x copilot` matches the Homebrew SEA binary, which was confirmed on this machine. An npm-installed CLI runs as `node`, so the disable-only branch would be skipped and copilot-hud uninstalled under a live session.
- Path canonicalisation: `isElsewhere` compares git's realpath `--show-toplevel` with the stdin `cwd`. A symlinked checkout path would show a false `⌂` tag; this was not reproduced.
- Claude Code payload shapes (ASM-003 is unverified live) and whether Claude honours `refreshInterval` in `statusLine`.
