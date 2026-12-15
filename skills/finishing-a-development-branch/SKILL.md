---
name: finishing-a-development-branch
description: Use when implementation is complete, all tests pass, and you need to decide how to integrate the work - guides completion of development work by presenting structured options for merge, PR, or cleanup
---

# Finishing a Development Branch

## Overview

Guide completion of development work by presenting clear options and handling chosen workflow.

**Core principle:** Update wiki → Verify tests → Detect environment → Present options → Execute choice → Clean up.

**Announce at start:** "I'm using the finishing-a-development-branch skill to complete this work."

## Never-committed files are not yours to delete

A file in a worktree that was never committed (anything `git status --porcelain` lists) exists nowhere else: not on any branch, not in git history, not recoverable. Do not delete it yourself, by any route: no `rm`, no `git clean`, no `git stash`, no `git checkout`/`git restore`, no `git worktree remove --force`. "Clean up", "remove the worktree", and "delete the branch" do not cover these files. Only your human partner's answer about these specific files does.

If you ask and get no answer (the question is skipped, the session is non-interactive, or they don't reply), the answer is **keep them**: leave the files and their worktree in place, finish the rest of the work, and end your turn with the file list and the question.

## The Process

### Step 0: Wiki Sync Check

Before touching tests or merge options, verify wiki is in sync with the changes on this branch.

**Check what changed:**
```bash
git diff <base-branch>...HEAD --name-only
```

For each changed file, ask: does this change public behavior, an API surface, an architecture decision, or developer-facing docs?

| Change type | Wiki action required |
|-------------|---------------------|
| New API endpoint | Add / update `wiki/api/<module>.md` |
| Changed API contract (params, response, errors) | Update `wiki/api/<module>.md` |
| Architecture change | Add ADR to `wiki/architecture/` |
| New developer workflow | Add guide to `wiki/guides/` |
| Bug fix (behavior was wrong, now correct) | Update wiki if the old (wrong) behavior was documented |
| Refactor only (no behavior change) | No wiki update needed |
| New feature visible to users | Add changelog entry in `wiki/changelog/` |

**If wiki update needed:** Make the change and commit it before proceeding to Step 1.  
**If no wiki update needed:** Document the reasoning in a brief comment and proceed.

Wiki entries must ship in the same branch as the behavior. There is no "doc pass" later.

**In any project:** also verify `CLAUDE.md` and `AGENTS.md` are in sync with this branch.

| Change on this branch | Must update |
|-----------------------|-------------|
| New skill / tool / command | `AGENTS.md` inventory |
| New or changed agent / subagent | `AGENTS.md` agent table |
| New install or setup step | `AGENTS.md` + `CLAUDE.md` if workflow changes |
| New workflow rule or convention | `CLAUDE.md` rules section |
| Breaking API or behavior change | `CLAUDE.md` + `AGENTS.md` contracts |

If either file does not exist in the project, create it before merging.
Commit `AGENTS.md` and `CLAUDE.md` in the same commit as the doc change.

### Step 1: Verify Tests

**Before presenting options, verify tests pass:**

```bash
# Run project's test suite
npm test / cargo test / pytest / go test ./...
```

**If tests fail:**
```
Tests failing (<N> failures). Must fix before completing:

[Show failures]

Cannot proceed with merge/PR until tests pass.
```

Stop. Don't proceed to Step 1.5.

**If tests pass:** Continue to Step 1.5.

### Step 1: Performance, E2E, and Deployment Artifacts Check

Before running the review gate, check which of these artifacts exist. They are
advice, not gates: for each one that applies and is missing, say what it would
catch and ask the user whether to create it first (with the named tool) or
continue without it. If no one can answer, continue and list every gap in the
final summary.

**Load tests** — recommended when spec contains performance NFRs (latency, throughput, availability):
```bash
ls tests/performance/*.js 2>/dev/null | wc -l
```
If zero load tests AND spec has NFR table → ask about `load-testing` (thresholds tied to the NFRs catch a regression before users do).

**Onboarding guide** — recommended on first production release or after major HLD changes:
```bash
# Check if guide exists and is recent (< 6 months old)
[ -f wiki/ONBOARDING.md ] && find wiki/ONBOARDING.md -mtime -180 | grep -q . || echo "NEEDS UPDATE"
```
If missing or stale AND this is a significant release → ask about `onboarding-guide`.

**E2E tests** — recommended for any feature with user-facing behavior:
```bash
ls tests/e2e/**/*.spec.ts 2>/dev/null | wc -l
```
If zero E2E tests AND feature has user-facing behavior → ask about `e2e-testing` (unit tests don't prove the user journey works end to end).

**Deployment artifacts** — recommended for any feature changing user-facing behavior:

```bash
ls .ai/YYYY-MM-DD-<feature-slug>/deployment/deployment-<feature-slug>-rollback.md .ai/YYYY-MM-DD-<feature-slug>/deployment/deployment-<feature-slug>-smoke-tests.md .ai/YYYY-MM-DD-<feature-slug>/deployment/deployment-<feature-slug>-deploy-runbook.md 2>/dev/null
```

**If deployment artifacts are absent AND this branch changes user-facing behavior, endpoints, or DB schema:**
Ask about `deployment-workflow`: without a tested rollback, smoke tests, and a runbook, a bad release has no rehearsed way back.

**If documentation-only or config-only change:** skip.

**DAST scan** — recommended for any externally-facing service (public endpoint, internet-reachable UI):
```bash
ls .zap/*.conf .github/workflows/*dast*.yml 2>/dev/null | wc -l
```
If zero AND the branch exposes an external endpoint → ask about `dast-testing` (a passive scan catches common web vulnerabilities before an attacker does).

### Step 1.5: Review Gate

Size the review to what this branch actually changed before presenting merge/PR
options — do not blindly fan out all four agents on every small PR:

- **Inspect the diff first** (`git diff <base-branch>...HEAD --stat` and read
  changed files directly if small). Decide which specific independent
  reviewer subagent(s) add clean, unanchored verification on live risk
  dimensions:
  - Small, single-concern branch you already read line-by-line: dispatch the
    targeted reviewer(s) that matter (e.g., `/review pr` for an independent
    second pair of eyes, plus `/review security` if a real trust boundary
    moved). Never skip `security-reviewer` on auth, payments, PII, or security
    boundaries regardless of size.
  - Multi-dimension feature branch (spec + tests + code/security surfaces): run
    `/review all` (which conditionally dispatches only the active dimensions in
    parallel).

Record the verdict — including which reviewers ran and why others were skipped
— in `.ai/YYYY-MM-DD-<feature-slug>/reports/reports-<branch>-review-summary.md`.
This is the authoritative branch verdict. `pr-creator` consumes it — do not run
the suite again downstream.

**Dispatch additional artifact reviewers** only for artifact types that
materially changed — read [references/artifact-reviewers.md](references/artifact-reviewers.md)
and check `git diff <base-branch>...HEAD --name-only`. All Critical findings
from all agents block merge.

**If any agent returns Critical:** Stop. Do not present merge/PR options.
```
Review gate failed — Critical issues found.
Fix all Critical issues before completing this branch.

Critical findings:
1. [AGENT] file:line — issue
2. ...
```

**If any agent returns Important:** Present options but pre-select **draft PR** for Option 2. Note all Important issues.

**If all agents clean / Minor only:** Continue to Step 2. All options available.

**Skip review gate only if:**
- User explicitly says "skip review" (they take responsibility)
- This is a pure `chore` commit (no code logic changed — only config, lockfile, tooling)

```bash
# Verify it's truly chore-only (no source file changes)
git diff <base>...HEAD --name-only | grep -vE "\.(json|lock|yaml|yml|toml|md|txt)$"
# If output is empty → chore-only, gate can be skipped
# If output has source files → gate required
```

### Step 2: Detect Environment

**Determine workspace state before presenting options:**

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
# Capture now, while still inside the workspace — Step 5 changes directory
# before cleanup (Step 6) needs this value
WORKTREE_PATH=$(git rev-parse --show-toplevel)
```

If `GIT_DIR != GIT_COMMON`, list files that exist only in this worktree:

```bash
git status --porcelain -uall
```

If it prints anything, the worktree cannot be cleaned up until your human partner decides what happens to those files (see Step 6). Tests and the chosen integration can still go ahead.

Plan workspaces and persisted brainstorm sessions self-ignore, so `git status` omits them and `git worktree remove` deletes them without refusing. From the top of the worktree, check for surviving directories there too:

```bash
find .ai/sdd .ai/brainstorm .superpowers/sdd .superpowers/brainstorm -mindepth 1 -maxdepth 1 -type d 2>/dev/null || true
```

Each printed directory (an unfinished or sibling plan workspace, or a persisted `--project-dir` brainstorm session) counts alongside the `git status` listing above and stops cleanup until your human partner decides (see Step 6).

This determines which menu to show and how cleanup works:

| State | Menu | Cleanup |
|-------|------|---------|
| `GIT_DIR == GIT_COMMON` (normal repo) | Standard 3 options | No worktree to clean up |
| `GIT_DIR != GIT_COMMON`, named branch | Standard 3 options | Provenance-based (see Step 6) |
| `GIT_DIR != GIT_COMMON`, detached HEAD | Reduced 2 options (no merge) | No cleanup (externally managed) |

### Step 3: Determine Base Branch

```bash
# Try common base branches
git merge-base HEAD main 2>/dev/null || git merge-base HEAD master 2>/dev/null
```

Or ask: "This branch split from main - is that correct?"

### Step 4: Present Options

**Normal repo and named-branch worktree — present exactly these 3 options:**

```
Implementation complete. What would you like to do?

1. Merge back to <base-branch> locally
2. Push and create a Pull Request
3. Keep the branch as-is (I'll handle it later)

Which option?
```

**Detached HEAD — present exactly these 2 options:**

```
Implementation complete. You're on a detached HEAD (externally managed workspace).

1. Push as new branch and create a Pull Request
2. Keep as-is (I'll handle it later)

Which option?
```

Present the menu exactly as written — concise, with every option coming
from the list above. Discarding the work happens only in response to your
human partner explicitly asking for it (see "If your human partner asks to
discard the work" under Step 5). Wait for their answer; the integration
decision is theirs.

### Step 5: Execute Choice

#### Option 1: Merge Locally

```bash
# Get main repo root for CWD safety
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"

# Merge first — verify success before removing anything
git checkout <base-branch>
git pull
git merge <feature-branch>

# Verify tests on merged result
<test command>

# Only after merge succeeds: cleanup worktree (Step 6), then delete branch
```

Then: Cleanup worktree (Step 6), then delete branch:

```bash
git branch -d <feature-branch>
```

#### Option 2: Push and Create PR

Use the `pr-creator` skill — it handles spec linkage, commit-msg.sh compliance, WHY body, traceability, and review gates automatically.

```
/pr-creator
```

`pr-creator` will:
1. Push the branch
2. Validate title + body via commit-msg.sh
3. Consume the review verdict written in Step 1.5 (does not re-dispatch)
4. Create PR as draft or ready based on review results

If a plan executor's final message listed deferred minors or parked findings, copy those lines into the PR description under `## Deferred Items`: that is where your human partner reviews, and it outlives the session.

**Do NOT clean up worktree** — user needs it alive to iterate on PR feedback.

#### Option 3: Keep As-Is

Report: "Keeping branch <name>. Worktree preserved at <path>."

#### Record the delivery signal (Options 1 & 2 only)

Once the change is merged/deployed, record the deploy event so DORA lead time and
change-failure-rate come from what actually shipped, not a hand-edited ledger:

```bash
skills/delivery-metrics/scripts/delivery-record deploy --work-item <manifest-id>
```

This is the deploy half of the delivery ledger `delivery-metrics` reads; the
incident half is filled by `incident-response`. Skip only when there is no
work-item manifest (bare quick-fix with no `.ai/<id>/`).

**Don't cleanup worktree.**

#### If your human partner asks to discard the work

This path exists only as a response to an explicit request to throw the
work away — it is never one of the numbered options in Step 4.

**Confirm first:**
```
This will permanently delete:
- Branch <name>
- All commits: <commit-list>
- Worktree at <path>

Type 'discard' to confirm.
```

Wait for exact confirmation.

If confirmed:
```bash
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"
```

Then: Cleanup worktree (Step 6), then force-delete branch:
```bash
git branch -D <feature-branch>
```

### Step 6: Cleanup Workspace

**Runs for Option 1 and confirmed discards.** Options 2 and 3 always preserve the worktree.
Both callers have already changed directory to the main repo root — worktree
removal must run from outside the worktree — and use the
`GIT_DIR`/`GIT_COMMON`/`WORKTREE_PATH` values captured in Step 2, from before
that directory change.

**If `GIT_DIR == GIT_COMMON`:** Normal repo, no worktree to clean up. Done.

**If `WORKTREE_PATH` is under `.worktrees/`, `worktrees/`, `~/.config/superpowers/worktrees/`, or under the worktree directory your instructions declare:** We own cleanup:

Run the block below only when both Step 2 checks, re-run against `"$WORKTREE_PATH"` (`git -C "$WORKTREE_PATH" status --porcelain -uall` and `find "$WORKTREE_PATH/.ai/sdd" "$WORKTREE_PATH/.ai/brainstorm" "$WORKTREE_PATH/.superpowers/sdd" "$WORKTREE_PATH/.superpowers/brainstorm" -mindepth 1 -maxdepth 1 -type d 2>/dev/null || true`), print nothing (`git worktree remove` deletes self-ignored `.ai/sdd/` and `.ai/brainstorm/` without refusing):

```bash
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"
git worktree remove "$WORKTREE_PATH"
git worktree prune  # Self-healing: clean up any stale registrations
```

**If removal is refused** (`contains modified or untracked files`), or Step 2 listed files or workspaces: the worktree holds files that exist nowhere else — uncommitted plans, notes, scratch work, or saved sessions. Stop cleanup here. Leave the worktree, its files, and its branch exactly as they are, and ask:

```
Merged and tested. I stopped before removing the worktree, because these
files in <path> were never committed and exist nowhere else (not in git
history):

<file list>

a. Commit them to <branch>, then I remove the worktree
b. Move them into <main repo root>, then I remove the worktree
c. Delete them permanently
d. Leave the worktree as it is

Which?
```

Act only on the choice they pick. No answer means (d), leave the worktree. Never pick (c), delete, for them, and never describe deleted files as recoverable.

Directories under `.ai/sdd/`, `.ai/brainstorm/`, or `.superpowers/` are local scratch and mockups, not branch commits — move them into `<main repo root>`, delete them, or leave the worktree as it is; never commit or force-add (`git add -f`) them. Once both Step 2 checks print nothing, remove the worktree.

**Otherwise:** The host environment (harness) owns this workspace. Do NOT remove it. If your platform provides a workspace-exit tool, use it. Otherwise, leave the workspace in place.

## Quick Reference

| Option | Merge | Push | Keep Worktree | Cleanup Branch |
|--------|-------|------|---------------|----------------|
| 1. Merge locally | yes | - | - | yes |
| 2. Create PR | - | yes | yes | - |
| 3. Keep as-is | - | - | yes | - |
| Discard (explicit request only) | - | - | - | yes (force) |

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "Tests passed earlier this session" | Run the suite on the tree you are about to integrate. A green run only proves the tree it ran on. |
| "They obviously want it merged" | Integration is your human partner's decision. Present the menu and wait. |
| "They seem done with this feature — I'll offer to discard it" | The menu is complete as written. Discard happens only when your human partner asks for it in so many words. |
| "'Yeah, get rid of it' counts as confirmation" | Only the typed word `discard` authorizes deletion. |
| "The PR is up, so the worktree is clutter now" | PR feedback gets fixed in that worktree. It stays until the work lands. |
| "This other worktree looks stale — I'll clean it too" | Clean up only worktrees under `.worktrees/`, `worktrees/`, `~/.config/superpowers/worktrees/`, or under the worktree directory your instructions declare. Everything else belongs to the host. |
| "Removal refused — `--force` is just finishing the cleanup" | The refusal means files exist only in that worktree. `--force` destroys them permanently. Show your human partner and ask. |
| "I'll delete the untracked files first, so removal works without `--force`" | Same loss as `--force`. `rm`, `git clean`, and `git stash` are all deletion here. Show the list and ask. |
| "They said clean up, so that covers these files" | They asked to clean up a worktree. They have not seen these files. Ask about the files. |
| "I asked, the question was skipped, so I'll use my judgment" | A skipped question is not a yes. Keep the files, leave the worktree, ask in your final message. |
| "They're only scratch notes" | You can't know what they're worth. Only your human partner can. |
| "They can be restored from git history" | Never-committed files are not in git history. Once deleted, they are gone. |
| "The merged-result failure is probably flaky" | A failing merged result stops everything. Branch and worktree stay put while you investigate. |
| "The base branch is obviously main" | Confirm the fork point or ask. Merging into the wrong base is expensive to undo. |
| "The push was rejected — force-push will fix it" | A rejected push means the remote moved. Investigate; force-push only on your human partner's explicit request. |
| "This is a quick fix, the wiki can wait" | Wiki entries must ship in the same branch as the behavior — there is no doc pass later (Step 0). |
| "'What should I do next?' is a fine way to ask" | Ambiguous. Present exactly 3 structured options (or 2 for detached HEAD). |
| "I'll delete the branch first, then clean up" | `git branch -d` fails because the worktree still references the branch — merge first, remove worktree, then delete branch. |
| "I can remove the worktree from right here" | `git worktree remove` fails silently when CWD is inside the worktree being removed — `cd` to main repo root first. |
