---
name: pr-review
description: Use whenever reviewing a PR or branch diff (giving inline GitHub-style comments with technical explanation, dimension, concrete impact, and criticality) OR addressing received PR review comments (unpacking the mental-model gap before batched fixing, self-review, pushing once, and replying).
user-invocable: true
---

# PR Review — Giving Reviews & Addressing Feedback

One skill for **both sides of code review**, centered on building an accurate mental model first and keeping signal-to-noise high. Subagents are selected via `engineer/catalogue.md` based on live scenario risk — never fanned out blindly.

## Shared Taxonomy: Dimensions & Downstream Impact Surfaces

Every review comment tags **criticality** (`review-severity`: `blocker | critical | high | med | low`), **dimension**, and **impact surface**:

- **7 Defect Dimensions** *(leave whitespace/formatting to automated linters)*:
  `correctness` (logic, boundaries, state invariants, error paths) · `contracts-compat` (backward compat, wire/API/schema contracts, automatic expand-contract migration, multi-mode matrix) · `concurrency-lifetime` (races, ordering, cancellation, resource/handle leaks) · `security` (trust boundaries, authn/authz, injection, secrets, crypto, untrusted input) · `performance-reliability` (hot-path regressions, unbounded work/memory, timeouts/degradation) · `tests` (missing regression proof, assertion honesty, flakiness, slow seam choice) · `design-evolvability` (shallow pass-through wrappers, premature single-use abstractions, duplicated logic, misleading names/public docs).
- **6 Downstream Impact Surfaces** *(always state cause -> downstream consequence, never restate the diff)*:
  `runtime / user` (crash, data loss/corruption, wrong output, broken UX, latency) · `caller / contract` (silent break, unmigrated client, surprising edge contract) · `security / privacy` (bypass, privilege escalation, secret/data leak, injection) · `operations / on-call` (stripped error causes/telemetry, blind debugging, noisy alerts, surprise restart/reindex) · `ci / dev-lifecycle` (false-green or flaky CI, invalidated build caches, slower build/test loop, stale workflow docs) · `evolvability / cognitive-load` (shotgun-surgery coupling, shallow indirection, misleading contract trapping future edits).

---

## Mode A — Giving / Auditing a Review (`#123`, URL, or Local Diff)

### 1. Subagent-Backed Technical Explanation First (Build Confidence Before Judging)
- Check author identity on GitHub PRs (`self-review` if `author == current user`, doubling rigor; otherwise `external review`), walk **every commit** oldest-first (`git log --reverse`, flagging mixed concerns, add-revert churn, or `>30 commits / >1,000 LOC` split candidates), and read existing review threads (warn on adverse advice, amplify unresolved valid points, skip duplicates).
- Dispatch an exploration/review subagent (or inspect directly on small diffs) to trace **live callers, callees, and surrounding contracts** — never review diff-only.
- **Post the technical explanation first** (plain English on the surface, full technical precision underneath): **(a)** how the mechanism and invariants worked *before*, **(b)** what this change alters across state, concurrency, contracts, and blast radius, and **(c)** silent assumptions baked in.

### 2. Risk-Matched Specialist Hunt -> Falsifier Gate
- Hunt **direct** (in-diff), **contextual** (caller/callee/config interaction), and **latent** (race, partial failure, scale, multi-mode) defects across the 7 dimensions + AI-code traps (hallucinated APIs/packages, happy-path-only paths, missing authz, hardcoded secrets, misread library contracts).
- Consult any matching `<domain>-advisor` when domain signals fire, and dispatch **only** the fresh-context specialist subagent(s) from `engineer/catalogue.md` that reduce live risk (`pr-reviewer`, `security-reviewer` — mandatory on auth/payments/PII/crypto/trust boundaries, `language-expert-reviewer`, `test-quality-reviewer`), passing file paths/SHAs + `REPORT_FILE` without pre-judging severity.
- **Falsifier / Reachability Gate:** treat every candidate finding (yours or a subagent's) as noise until verified in live code — check upstream caller guards (`systematic-debugging`), read real dependency source, drop personal-taste style nits, and label runtime-blocked checks `UNVERIFIED`. In **self-review mode**, build/run and test adversarial inputs directly instead of eyeballing your own diff.

### 3. GitHub-Mirrored Per-File Output & Verdict
- Re-grade surviving findings on `review-severity` (`blocker -> low`; state `proposed -> final` + verified fact + accepted consequence whenever crossing the hard-block line; any `blocker`/`critical` => `request-changes`).
- Output **(1) Verdict + severity counts**, **(2) Direct & subagent coverage**, and **(3) Inline comments grouped by file in diff order** (plus `### General` for cross-cutting issues), matching GitHub's review layout:

```markdown
### path/to/file.ext

**L42-L49** · critical · contracts-compat
`parseHeader` now rejects missing `x-client-version` instead of defaulting to `v1`, while `legacyWebhookCaller` (`webhooks/dispatch.ts:88`) still omits that header.
**Impact (caller / contract):** Existing v1 webhook producers fail with `400` immediately on deploy without an expand-contract migration window — which is why the old path must stay accepted until caller telemetry hits zero.
**Ask:** Fall back to `v1` when the header is absent, log legacy caller count, and add a compatibility test covering headerless requests.
```

*(Post to GitHub only when asked — confirm `gh api user -q .login` first, then submit one atomic `gh api -X POST "repos/{owner}/{repo}/pulls/<n>/reviews" --input -` payload with `commit_id: <headRefOid>`, `event`, summary `body`, and `comments[{path, line, side: "RIGHT", body}]` so comments pin inline rather than dumping one top-level comment.)*

---

## Mode B — Receiving & Addressing PR Comments (Mental Model Before Code)

```text
HARD STOP: Never jump straight from "address PR comments" to patching, pushing,
and replying. Unpack what the comment teaches and confirm the plan first.
```

### 1. Measure Cohesion & Unpack the Mental-Model Gap First
1. **Check branch cohesion** (`git log` / `git diff --stat` vs. base) — even on cold session re-entry. If prior rounds drifted into multiple concerns, flag splitting before adding commits.
2. **Batch & verify every new comment** against live callers, platform/version constraints, tests, and `divide-and-conquer` §2 (no speculative single-use abstractions or shallow wrappers).
3. **Present a concise Mental-Model X-Ray BEFORE editing files:**
   - **What happened & why we missed it:** explain each comment's real technical mechanism and **the specific assumption or blind spot in our mental model** it exposed — or, if the reviewer's premise is wrong/out-of-context/YAGNI, lay out the codebase proof for pushing back (deferring on pure style conventions so pushback stays on substance).
   - **Pattern Propagation & Proportionality:** list every sibling site in this PR's changed files (analogous paths: `CLI vs API`, `primary vs fallback`, `read vs write`, `sync vs async`) and every caller of any modified shared helper (`>=2` call sites) carrying the same slip, plus whether any heavy fix should be simplified or split to a follow-up issue.
4. **Pause for confirmation (`"apply"` or pushback adjustments)** so you own both the mental model update and the decision.

### 2. Close in One Clean Round (`1 Fix Pass -> Cold Self-Review -> 1 Push -> Reply`)
1. Implement all confirmed fixes + sibling propagations in one pass; run repo-native build, lint/typecheck, and behavioral/concurrency-determinism tests.
2. Run a **cold adversarial self-review** on the current diff hunting **(a) the exact failure classes already caught in this PR** across analogous paths and **(b) regressions introduced by the fixes**; loop until clean (never push or re-trigger external review comment-by-comment).
3. **Push once**, reply inside each GitHub comment thread (`pulls/<pr>/comments/<id>/replies`) citing the commit + propagated paths, and report the **cumulative commits + LOC delta vs. base receipt** (proposing a permanent repo rule or lint check if the same defect class recurs across PRs).
