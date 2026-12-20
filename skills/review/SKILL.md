---
name: review
description: Use when requesting a codebase, PR, test, scenario, security, language, or HLD review, or choosing suitable reviewer subagents for a diff or repository.
---

# Review Orchestrator

Single entry point for all reviews. Routes to the right reviewer subagent(s), collects required inputs, dispatches in parallel where warranted, and aggregates results.

---

## Invocation Forms

| Command | What runs |
|---------|-----------|
| `/review` | Asks which type, then routes |
| `/review pr` | PR diff review (`pr-reviewer`) |
| `/review tests` | Test quality & CI-economics review (`test-quality-reviewer`) |
| `/review scenarios` | Pre-code test scenario review (`test-scenario-reviewer`) |
| `/review security` | Adversarial security review (`security-reviewer`) |
| `/review lang` | Language-veteran review (`language-expert-reviewer`) |
| `/review hld` | High-level design review (`hld-reviewer`) |
| `/review lint` | Linter & type-check gate (`linter-reviewer`) |
| `/review full` | Full project review (`full-project-reviewer` — whole codebase) |
| `/review all` | Full PR-scoped suite (`pr-reviewer` + applicable `test-quality-reviewer` / `security-reviewer` in parallel); use for multi-dimension PRs, not as a default tax on small single-concern PRs |
| `/review auto` | Publish every available reviewer and its purpose, then choose and run applicable reviewers on the requested codebase or diff |

Also triggers on direct chat: "review my PR", "check my tests", "review these scenarios", "security review", "review this codebase and choose reviewers".

---

## Agent Roster

**`/review all` scope:** runs `pr-reviewer` + applicable `test-quality-reviewer` + `security-reviewer` in parallel. All other agents run independently via their specific subcommand.
**`/review auto` scope:** the entire reviewer inventory below. Reconcile it with the harness's `agents/*-reviewer.md` at invocation time; the agent definitions are authoritative when a reviewer is added or its inputs change.

**Platform dispatch:** Claude Code uses `private-ai-harness:<agent>` through
the `Agent` tool. Codex, opencode, and Copilot use the installed custom agent
`private-ai-harness-<agent>`.

| Agent | Scope | When to use |
|-------|-------|-------------|
| `pr-reviewer` | PR diff | Every PR before merge — code quality, docs, security, reliability, performance, AI-authored-code risk, and regression-test presence |
| `test-quality-reviewer` | PR diff & tests in scope | Any tests added/modified (unit, regression, pinning/snapshot, property/metamorphic, integration/contract, simulation/chaos, E2E/visual/a11y, perf) — RIPR bug falsification + CI cost cuts |
| `test-scenario-reviewer` | Planned scenarios + intent (inline or file) | Before any test code — rule/transition coverage, realistic mistakes caught, cheapest hermetic boundary, MC/DC, determinism, CI bloat cuts |
| `security-reviewer` | PR diff | Any PR touching auth, input, data access, external comms, config |
| `language-expert-reviewer` | PR diff or full | Type system, UB, ownership, idioms, concurrency, error handling |
| `full-project-reviewer` | Entire codebase | Before releases, after major milestones, holistic audit |
| `hld-reviewer` | HLD document | When an HLD is written or updated |
| `linter-reviewer` | Changed files and lint output | Language-specific lint/type-check gate, suppressions |

---

## Pre-Dispatch Self-Check

Before dispatching any review agent, run the `design-principles` **Review Checklist** yourself. Fix structural violations first.

- [ ] No phantom abstractions (interface with one implementor, no concrete need for extensibility)
- [ ] No leaking concerns (business logic in transport layer, UI logic in domain model)
- [ ] No mid-function `new` where an explicit seam is needed
- [ ] No Liskov violations (every subtype satisfies base contract completely)
- [ ] No fat interfaces (client depends only on methods it uses)

If any item fails -> fix, re-verify, then dispatch.

---

## Execution

### Step 1 — Collect Shared Inputs

For `/review auto` or `/review full`, inspect the requested scope first; collect `BASE`/`HEAD` only if a selected reviewer needs a real diff. Do not make a whole-codebase review depend on `origin/main` existing.

```bash
BASE=$(git merge-base origin/main HEAD)
HEAD=$(git rev-parse HEAD)
```

### Step 2 — Route and Dispatch

| Command | Agent | Dispatch inputs |
|---------|-------|----------------|
| `/review pr` | `pr-reviewer` | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA` (+ optional `REQUIREMENTS`, `PR_NUMBER`, `REVIEW_POLICY`) |
| `/review tests` | `test-quality-reviewer` | `BASE_SHA`, `HEAD_SHA` (+ optional `CONTEXT`, `AFFECTED_TESTS`) |
| `/review scenarios` | `test-scenario-reviewer` | `SCENARIOS`, `INTENT` (+ optional `DESIGN_CONTEXT`, `ITERATION`) |
| `/review security` | `security-reviewer` | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA` |
| `/review lang`¹ | `language-expert-reviewer` | `LANGUAGE`, `STANDARD`, `SCOPE`, `BASE_SHA`, `HEAD_SHA` |
| `/review hld` | `hld-reviewer` | `HLD_PATH` (+ optional `SPEC_PATH`) |
| `/review lint` | `linter-reviewer` | `PROJECT_ROOT`, `CHANGED_FILES` |
| `/review full` | `full-project-reviewer` | (no SHA inputs — whole codebase) |

¹ Ask: `LANGUAGE` (required), `STANDARD` (optional, default latest stable), `SCOPE` (`diff` default or `full`).

### Step 2.5 — `/review auto` (inventory, select, dispatch)

Use this mode for a repository review whose reviewer selection is not already
specified. It does not change `/review all` or the individual commands.

1. Resolve the harness root from this skill's location (`../../agents/`),
   not from the project being reviewed. Enumerate its `*-reviewer.md` files
   and read each frontmatter description. For plausible candidates, read the
   agent's required inputs before marking it eligible. Publish **every**
   discovered reviewer in a table:
   `Agent | Useful for | Scope or required artifact | Selected / skipped (reason)`.
   Use the roster above as a quick reference, not a closed list. Do not omit
   inapplicable reviewers or treat their absence as a passed review.
2. Determine the requested boundary first: whole codebase, named paths, or
   branch/PR diff. Inspect relevant files and artifacts, language, CI, and
   available base/head commits. Map each candidate to the specific files or
   diff it can review. Select only agents with relevant evidence and *all*
   required inputs in their own `agents/<name>.md` contract. For a small,
   self-contained diff the main agent has already read line-by-line, prefer
   dispatching only the 1–2 specific subagents whose independent dimension
   check materially reduces risk (e.g., `security-reviewer` on a trust
   boundary, `language-expert-reviewer` on concurrency/UB, or `pr-reviewer`
   for an unanchored second opinion) rather than every technically eligible
   agent. The user's explicit scope overrides inferred scope. A whole-codebase
   request does not turn a diff-only agent into a whole-project reviewer; if no
   valid diff exists, skip it with a reason.
3. Show the selection plan (`agent -> exact scope -> why -> inputs`) alongside
   the full inventory **before** dispatch. Dispatch the selected agents with
   their original instructions and required inputs; pass `REPORT_FILE` where
   supported and run independent reviews in parallel. Never feed an agent
   unrelated files or broaden its documented remit.
4. Aggregate verdicts with cited findings, list skipped reviewers and
   missing prerequisites, and distinguish *not reviewed* from *passed*.
   If none apply, report that explicitly rather than claiming merge readiness.
   Do not replace the `/review all` PR gate with this mode.

### Step 3 — `/review all` (conditional parallel dispatch)

Use `/review all` when a PR genuinely spans multiple dimensions (code + tests +
security) or when the user explicitly requests the full PR suite. For a small,
localized PR whose full diff the main agent has already read line-by-line,
prefer a targeted `/review <type>` rather than fanning out every agent.

When running `/review all`, scan the diff first to decide which agents actually
have live scope to review — never dispatch an agent whose dimension isn't active:

```bash
CHANGED=$(git diff $BASE..$HEAD --name-only)
echo "$CHANGED" | grep -qE '(test|spec)' && TESTS=1 || TESTS=0
```

Dispatch in parallel by rule. Always pass `REPORT_FILE` so findings go to a temp
or session file rather than bloating the caller's context, and record a one-line
skip reason for any omitted agent:

| Agent | Dispatch when | Inputs |
|-------|---------------|--------|
| `pr-reviewer` | always | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA`, `REPORT_FILE` |
| `test-quality-reviewer` | `TESTS=1` (or behavior changed that requires tests) | `BASE_SHA`, `HEAD_SHA`, `REPORT_FILE` |
| `security-reviewer` | diff touches auth/authz, untrusted input handling, data access, external comms, secrets, crypto, permissions, or security-sensitive config (never skip on auth/payments/PII/security boundaries regardless of size) | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA`, `REPORT_FILE` |

Wait for all dispatched agents, then produce the aggregated report (Step 4).

### Step 4 — Aggregated Report (for `/review all` only)

```markdown
# Review Summary
**Branch:** <branch name>
**Date:** YYYY-MM-DD

## Gate Status

| Review | Verdict | Blocking Issues |
|--------|---------|----------------|
| PR Review | PASS / NEEDS WORK / BLOCK | N |
| Test Quality | PASS / NEEDS WORK / BLOCKED | N |
| Security | MERGE / WITH FIXES / BLOCK | N |

## Overall: MERGE READY | NEEDS WORK | BLOCKED

## Must Fix Before Merge
1. [SOURCE] `file:line` — <issue> — <fix>

## Should Fix Before Merge
1. [SOURCE] `file:line` — <issue> — <fix>

## Future Impact (track or backlog)
1. [SOURCE] <item>
```

---

## Severity Escalation

Apply `review-severity` (`blocker -> critical -> high -> med -> low`). Subagent
severities are domain proposals; `/review` holds final re-grading authority using
full repo/rollout context (explicitly stating `proposed -> final`, verified
reason, and consequence accepted whenever crossing the hard-block line):

- Any agent `BLOCKED` on missing inputs -> stop, report missing input
- Any final `blocker` or `critical` -> overall **BLOCKED**
- Any final `high` -> **NEEDS WORK** (fix now or explicitly accept with stated reason)
- Only `med` / `low` or clean -> **MERGE READY**

---

## Direct Chat Triggers

Natural-language phrasings that map to each `/review` subcommand are in
`references/direct-chat-triggers.md`. Read it when a request names a review
without a subcommand.

---

## Integration Points

- `pr-creator` — run `/review pr` or `/review all` before opening a PR when requested
- `requesting-code-review` — routes here for all agent-backed reviews
- Direct chat / slash command at any point during development
