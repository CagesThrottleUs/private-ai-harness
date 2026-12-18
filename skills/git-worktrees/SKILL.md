---
name: git-worktrees
description: Use when creating or isolating a branch workspace, initializing a worktree's dev environment, syncing main or a feature worktree with upstream changes and component builds, or cleaning up worktrees and branches after a PR merges or closes.
---

# Git Worktrees: Sibling Topology & Delta Reuse

Reason from how Git, the OS filesystem, and the project's build tools partition state. Never run blind setup scripts, mutate `main` unasked, or assume branch SHAs survive merge.

## Core Model

1. **Sibling workspaces, one Git object store:** `$GIT_COMMON_DIR` holds `objects/`, `refs/`, `hooks/`, and `rerere` once across all worktrees; each linked worktree holds only private `$GIT_DIR` state (`HEAD`, `index`, rebase/bisect state) with a branch-exclusivity lock. Always place worktrees as siblings (`../<repo>-<slug>`), never nested inside a checkout (`.worktrees/`, `.claude/worktrees/`), where parent-walking compilers, Gradle, linters, and indexers trip over nested `.git` files.
2. **Delta-only cost in time and disk:** a worktree should share physical storage and prior setup with an existing local checkout (`main` or a fresher sibling donor) so it allocates disk blocks and CPU only for what diverges in that branch.
3. **No silent side effects on `main`:** creating or deleting a sibling worktree never checks out, pulls, or modifies `main`. Updating `main` happens only when explicitly syncing `main`.

## 1. Create & Delta-Seed Sibling (`../<repo>-<slug>`)

- **Check current isolation first:** compare `git rev-parse --git-dir` vs `--git-common-dir` and check `git rev-parse --show-superproject-working-tree` (submodules also differ in `git-dir`, and `git-worktree(1)` warns against multi-checkout of submodule superprojects). In stateless-shell hosts where `cd` resets between tool calls, pass `-C <path>` or absolute paths.
- **Branch without touching `main`:** run `git fetch origin` (updates `origin/<trunk>` inside `$GIT_COMMON_DIR` while leaving `main`'s working tree untouched), then `git worktree add -b <branch> "../<repo>-<slug>" <base-ref>`.
- **Maximize time and space reuse during initialization:** inspect the host OS/filesystem, project build setup, and warmest clean donor (`main` or an up-to-date sibling) to pick the highest-reuse primitive per artifact class:
  - **Relocatable env & generated inputs** (e.g., `.worktreeinclude`, `.env*`, `local.properties`, gitignored codegen/resources/libs, lockfile-matched `node_modules`/`.venv`, Cargo `target/`): use kernel Copy-on-Write extents where supported — e.g., macOS APFS `clonefile(2)`/`copyfile(3)` via `cp -c -R -p` or Linux `FICLONE` via `cp --reflink=auto -a` — so new entries point at the **same physical disk blocks** in near-zero time and zero extra disk, allocating new blocks only on write.
  - **Component / multi-repo Git checkouts:** share `.git/objects` (`git worktree add` or `git clone --reference`), then CoW-seed their relocatable generated inputs.
  - **Workspace-path-bound metadata** (e.g., Gradle `.gradle/` configuration cache embedding absolute source paths, `CMakeCache.txt`, Xcode `DerivedData`): do not copy; let the tool create fresh workspace metadata and pull compiled artifacts from machine-wide content-addressed caches (`~/.gradle/caches/build-cache-1`, `sccache`, `pnpm` store).
  - **Mutable directories:** never `ln -s` mutable build, cache, or dependency directories into a donor — building or cleaning through a symlink corrupts the donor.

## 2. Sync (Feature Worktree or `main`)

Syncing has two halves: **commit history** and **workspace/build convergence**.

- **Step A — Sync commits per repo merge conventions:** `git pull` inside a feature worktree pulls `origin/<feature>`, not `<trunk>`. Fetch `origin/<trunk>` first, then inspect how the repository merges PRs (`gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed`, trunk `git log`, `CONTRIBUTING.md`):
  - *Squash-merge repos / active PR review:* `git merge origin/<trunk>` preserves reviewer interdiff without force-push; squash-merge collapses merge commits on landing.
  - *Rebase / linear-history repos:* `git rebase origin/<trunk>`.
  - *Stacked branch whose upstream parent PR was squash-merged:* plain `merge` and `rebase` conflict on rewritten parent SHAs -> `git rebase --onto origin/<trunk> <old-parent-tip>`.
  - *Explicitly syncing `main`:* run `git -C "$MAIN_WT" fetch --prune origin && git -C "$MAIN_WT" merge --ff-only "origin/$TRUNK"` (`fetch origin main:main` fails while `main` is checked out; `--ff-only` preserves gitignored seed files and stops if local commits sit on `main`).
- **Step B — Converge components & builds via delta reuse:** inspect `git diff --name-only <old-head>..<new-head>` for moved component pins, lockfiles, schemas, or codegen sources. Sync component repos, CoW-reuse updated artifacts if a synced donor already built `<new-head>`, and regenerate only what changed.

## 3. Cleanup (PR-Status Driven, Donor-Safe)

1. **Guard unsaved & unpushed work:** inspect `git -C <wt> status --porcelain` (tracked edits and non-ignored untracked files) and compare `git -C <wt> rev-parse HEAD` against PR `headRefOid` (`gh pr list --head <branch> --state all --json number,state,mergedAt,headRefOid`). Stop and ask if uncommitted or unpushed work exists.
2. **Remove worktree without touching donor caches:** never run `rm -rf <symlink>/` (trailing slash traverses into the donor). Unlink symlinks (`find <wt> -type l -delete`), clean external path-keyed caches bound to `<wt>` if any, then run `git worktree remove --force <wt>` (safe once Step 1 confirmed only gitignored CoW/build files remain) and `git worktree prune`. Deleting CoW clones frees only unique blocks; donor caches pay zero rebuild cost.
3. **Decide branch deletion from PR status (`ask_user` when ambiguous or closed):**
   - **PR `MERGED`:** delete local branch via `git branch -D <branch>` (squash/rebase merges rewrite SHAs so `-d` falsely fails) and delete remote branch if still on `origin` (`git push origin --delete <branch>`).
   - **PR `CLOSED` (unmerged) or no PR:** ask the user to select between *(a) remove worktree only (keep branch refs)* or *(b) remove worktree + delete local and remote branches*.

## Default Instincts to Override

| Default Instinct | Why It Fails | Reasoned Action |
|---|---|---|
| Auto-updating `main` on worktree create/delete | Breaks in-progress benchmarks, pins, or state in `main` | `git fetch origin` for refs; update `main` only during explicit Sync |
| Nesting `.worktrees/` or `.claude/worktrees/` | Breaks parent-walking build/lint tools and pollutes `.gitignore` | Sibling `../<repo>-<slug>` |
| Symlinking or blind-rebuilding env/deps | Symlinks mutate donor caches; fresh installs waste disk & minutes | CoW-clone relocatable blocks (`clonefile`/`--reflink`) + global build caches |
| `git pull` or blind `rebase` on sync | Pulls wrong ref or violates repo merge/interdiff conventions | Infer repo merge model + converge components/codegen after `HEAD` moves |
| `git branch -d` or blind remote delete on cleanup | `-d` fails after squash-merge; deleting closed PR refs loses parked work | Check PR `MERGED` vs `CLOSED` via `gh`, then `-D` or ask |
