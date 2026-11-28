# Harness HUD — Plan

**Spec:** `.ai/2026-11-28-harness-hud/specs/specs-harness-hud.md` (SPEC-3)
**Branch:** `feat/harness-hud` → PR #6
**Date:** 2026-11-28

> The plan records the order the work was done in, iterating with the user
> on screenshots of the live HUD. Each task names its commit and how it was
> verified.

## Global Constraints

- No build step: plain Node ESM scripts, loaded raw by Copilot and Claude Code.
- A HUD failure must never break its host: renderers print nothing on error,
  hooks exit 0, extensions catch and log to `~/.private-ai-harness/hud/errors.jsonl`.
- Every selftest stays green after each task:
  `statusline.mjs`, `claude-hook.mjs`, `private-ai-harness-hud/extension.mjs`,
  `private-ai-harness-keepalive/extension.mjs`, plus `catalogue-check`.
- Doc-sync: AGENTS.md, README.md, and catalogue.md change in the same commit
  as the behaviour they describe.

## Tasks

| # | Task | REQ | Commit | Verified by |
|---|------|-----|--------|-------------|
| 1 | Move installers to `scripts/install/<host>.sh`; fix `REPO_ROOT` and every reference | REQ-008 | e072979 | `bash -n` ×4; grep finds no old path |
| 2 | Share the Copilot SDK alias resolver in `extensions/lib/` | — | 2612a9c | keepalive selftest 61/61; both extensions load live |
| 3 | HUD: state, renderer, Copilot feeder, Claude feeder, installer steps, copilot-hud retirement | REQ-001, 002, 003, 006, 008 | 0326a10 | selftests; live background agent running → idle → running → idle |
| 4 | Catalogue: map design symptoms to the installed design skills | — | fd7bfb5 | `catalogue-check` |
| 5 | Quota never goes backwards across sessions | REQ-004 | 880b905 | render trace 13360 → 13320 → 13400 before; regression check after |
| 6 | Four visibility tiers; slate neutrals | REQ-007 | 70dcf49 | segment-to-role map of a truecolor render |
| 7 | One hue per header segment | REQ-007 | df9d951 | screenshot review with the user |
| 8 | Follow the worktree an agent works in; project hue from its name; no purple | REQ-005, 007 | abf114f, c064afb | live worktree `pah-wt-demo` in header and agent row; HSL scan |
| 9 | Replay recent tool calls on join | REQ-005 | 50f7c07 | dry run on session ac53f918 found both of its worktrees |
| 10 | Codicon icons; per-agent launch-order hues | REQ-003, 007 | e83bf3f | selftest; Symbols Nerd Font installed and rendered |
| 11 | One row per agent under a summary row | REQ-003 | 5c802fa | selftest exact five-line block |
| 12 | Spec, plan, review, PR ready | all | this commit | `/review all` verdict |
