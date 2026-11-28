# Review Summary
**Branch:** feat/harness-hud (PR #6)
**Spec:** .ai/2026-11-28-harness-hud/specs/specs-harness-hud.md (SPEC-3)
**Date:** 2026-11-28
**Rounds:** 1 (the owner asked for a single `/review all` round; fixes were
verified by selftests and mutation checks instead of a second agent pass)

## Gate Status (round 1, reviewed at ad8e162)

| Review | Verdict | Blocking Issues |
|--------|---------|----------------|
| PR Review | WITH FIXES | 0 Critical, 5 Important + traceability |
| Spec Correctness | PARTIAL (27/34 AC) | 0 Critical, 10 Important |
| Test Quality | NEEDS WORK | 5 Critical, 9 Important |
| Security | MERGE WITH FIXES | 0 Critical, 3 Important |

Round-1 overall: **BLOCKED** (test-quality Criticals).

## Resolution

Every Critical and Important finding was fixed in one batch. Verification:
selftests (statusline 46/46, claude-hook 8/8, HUD extension 24/24, keepalive
61/61, set-statusline 7/7), catalogue-check, `bash -n` on every installer,
spec pre-lint, a live extension reload in session 2467523c, and 11 mutation
checks — each breaks one behaviour in a temp copy and every one turns a
selftest red (the round-1 tests caught 5 of 29 such mutations).

| # | Finding (source) | Fix |
|---|------------------|-----|
| 1 | Agent, branch, model, folder names printed raw — OSC 52 / CSI injection (PR, Security) | `clean()` strips ESC sequences and C0/DEL/C1 from every external string; REQ-009 + selftest |
| 2 | `pgrep -x copilot` misses npm/VS Code runtimes, so copilot-hud could be uninstalled under live sessions (Security) | Installer only ever disables copilot-hud; uninstall is left to the user |
| 3 | Prune `rm -rf` any safe-named dir under an overridable root (PR, Security) | Prunes only session-shaped dirs (no `.git`); automated test incl. a `keepalive-off`-like dir |
| 4 | `PRIVATE_AI_HARNESS_HUD_ICONS` ignored (PR) | Flag parsing fixed; selftest with a real argv |
| 5 | One quota file masks a second account; older reset date could win (PR, Spec) | Quota stored per session; `newerQuota` orders by reset date |
| 6 | `statusline-command.sh` treated as replaceable (PR, Spec, Security) | Removed from the superseded list; exit 3 when kept; atomic write; selftest |
| 7 | 16-colour magenta for title and agent hue 3 (Spec) | `97` / `91`; automated purple scan covers 16-colour codes |
| 8 | Non-git session accepted any repository (Spec, PR) | Resolves to nothing; selftest |
| 9 | `tasks.list` overwrote error/cancelled and start time (Spec) | Pure `reconcilePatches` keeps terminal states and filled fields; selftests |
| 10 | Unlisted background → done not specified (Spec) | REQ-001 AC + TC |
| 11 | Silent font install (Spec, Security) | Announced; `PAH_NO_NERD_FONT=1` skips; REQ-008 AC |
| 12 | Spec wording vs code: sort order, failed keeps hue, `TERM_PROGRAM` (Spec) | Spec 1.1 amended |
| 13 | Five unfalsifiable TCs (Test Quality) | Fixtures and assertions fixed; each now caught by a mutation |
| 14 | Untested reconcile, routing, git branch, prune, order, boundaries, failed row, end times, shell filter (Test Quality) | Extracted pure functions and added checks |
| 15 | Traceability annotations missing (PR) | File-level `@spec_id`/`@req_id` on each module, `@validates_req` on each selftest; per-symbol annotation recorded as out of scope in the spec |
| 16 | Minor: `tasks.list` timeout, unbounded `errors.jsonl`, NO_COLOR reset, wide chars, prototype keys, fsmonitor, 0700 state, symlinked cwd, retire old HUD only when the new one is set, stale doc claims | All fixed |

## Overall: MERGE READY

## Known limits (not blocking)
1. The Claude Code feeder has not run against a live Claude session: the
   local Claude CLI is logged out. It is selftested against the documented
   payloads and always exits 0.
2. A crafted `.git` file can still claim to share the session's repository
   (Security advisory); impact is a wrong worktree label only.
