---
name: requesting-code-review
description: Use when completing tasks, implementing major features, or before merging. Routes to the right review agent(s) based on context. For full suite use /review all. For targeted review use /review <type>.
---

# Requesting Code Review

Route to the right review agent(s) for what you've built. Reviews are mandatory before merge — the type and depth depend on what changed.

**Core principle:** Review early, review often — across completed changes and before merge.

`pr-reviewer` walks every commit in the range, not just the aggregate diff — if it flags the range as too large to review thoroughly, split the PR before re-requesting review rather than pushing for a faster pass.

---

## Review Latency Norm

Slow review decays the whole team's throughput (Google: review delay reduces
productivity super-linearly). Target a **first reviewer response within one
business day**. For AI reviewers this is immediate; the norm binds human
reviewers in the loop and any queued re-review after a fix.

## Reviewing AI-Authored Code (default assumption in this harness)

Most diffs here are AI-authored, so treat every review as an AI-code review
unless told otherwise. Two grounded facts set the posture:

- The **2024 DORA report** found AI adoption raises throughput but **lowers
  delivery stability (~7.2% per 25% adoption)** — "more code, more breakage."
  Small batch size is the named mitigation — an AI can emit 1,500 plausible
  lines in a minute; that is the exact shape the evidence says review misses.
- AI code **reads cleanly and passes the happy path** while hiding specific
  defect classes; ~76% of developers report frequent AI hallucinations.

**Inspect the assumptions behind the code, not just its surface** — inputs,
outputs, dependencies, permissions, failure modes. Explicitly check for:

| AI-specific risk | What to verify |
|---|---|
| Hallucinated APIs / non-existent packages | Every imported symbol and dependency actually exists and is the current, non-deprecated one |
| Insecure/outdated libraries | No known-vulnerable or abandoned deps introduced |
| Hardcoded secrets | No API keys/tokens/passwords in the diff (AI frequently inlines these) |
| Happy-path-only logic | Error paths, empty/nil/boundary inputs, and concurrency are handled, not just the nominal case |
| Missing authorization | Auth/authz checks present on every new path — never assume the AI added them |
| Confident-but-wrong behavior | Claimed library/framework behavior matches its real contract (read the source, not the docstring) |

**Never skip human review for AI-authored code touching authentication,
payments, PII, or security boundaries** — route it through `security-reviewer`
regardless of size. AI review tools catch ~42–48% of runtime bugs (vs <20% for
static analysis) but do not replace the human gate on high-blast-radius code.

---

## Review Agent Roster

| Agent | Invocation | Use when |
|-------|-----------|----------|
| `pr-reviewer` | `/review pr` | Independent diff review across 6 dimensions (code quality, docs, security, reliability, performance, AI-authored-code risk) + regression-test check. Use for a clean second-pair-of-eyes pass on small/medium PRs or as part of a wider suite. |
| `test-quality-reviewer` | `/review tests` | Any tests added or modified (unit, regression, pinning/snapshot, property/metamorphic, integration/contract, simulation/chaos, E2E/visual/a11y, perf). Two-sided RIPR bug falsification + CI/maintenance cost cuts. |
| `test-scenario-reviewer` | `/review scenarios` | Before tests or production code — checks every rule/transition has a scenario catching realistic coding mistakes at the cheapest hermetic boundary. |
| `security-reviewer` | `/review security` | PR touches auth, input handling, data access, external communication, config, or adds new endpoints/handlers. |
| `language-expert-reviewer` | `/review lang` | When language depth matters: C++/Rust/Go/Python/TS/Java/Kotlin. Checks type system, UB, ownership, idioms, concurrency, error handling, stdlib, performance, standard compliance, safety. |
| `hld-reviewer` | `/review hld` | When an HLD is written or updated. Validates C4 diagrams, tech selection, STRIDE threat model, failure modes, capacity planning, ADRs. |
| `linter-reviewer` | `/review lint` | Linter and type-checker zero-output gate with no new suppressions. |
| `full-project-reviewer` | `/review full` | Before releases, after major milestones, full codebase audit. Not per-PR. |
| **Full PR suite** | `/review all` | Multi-dimension PRs where code, tests, and security all warrant parallel independent subagents. Not required as a flat multi-agent tax on small, single-concern PRs. |

Every row above also carries `pr-review-non-negotiables` — a global,
tool-agnostic gate (backward compat, migration, performance, reuse, testing,
security, why/ROI, UX, determinism, over/underengineering, compatibility
matrix) layered above whichever agent's own dimensions run. `pr-reviewer` and
`full-project-reviewer` embed it as their own output section; other agents
inherit it as a standing check even where it isn't spelled out per-agent.

---

## When to Use Which

**Size and risk drive subagent selection — do not fan out 4 subagents on every PR by default.** Before dispatching, inspect what changed and ask what a clean, independent subagent adds that your own read cannot:

- **Independent verification (breaking framing bias):** a fresh subagent sees only the diff and contract, not the conversation that produced the code. On a small, localized PR whose full diff you already read line-by-line, **one targeted subagent** (or two when a distinct risk dimension like security is live) gives you clean independence without paying for 3–5 redundant reads.
- **Dimension depth & breadth:** dispatch additional specialists only for dimensions genuinely at risk in this diff — or when the PR is large enough that splitting dimensions across isolated contexts prevents blind spots.
- **Standing security rule:** never skip `security-reviewer` (or human review) when AI-authored code touches auth, payments, PII, or security boundaries — regardless of PR size.

### Small or single-concern PR (direct read + targeted independence)
```
/review pr
```
Or pair with one specific specialist whose risk is live (e.g. `/review security`, `/review tests`, `/review lang`).

### Multi-dimension feature PR (tests + code/security surfaces)
```
/review all
```
Runs the applicable subset of `pr-reviewer`, `test-quality-reviewer`, and `security-reviewer` in parallel, skipping any agent whose dimension isn't active in the diff (with a one-line reason). No merge if any `blocker` or `critical` finding.

### Full codebase audit (periodic)
```
/review full
```
Not per-PR. Use after significant milestones or before production releases.

### Language-expert review (on-demand)
```
/review lang
```
Use when: C++/Rust code with complex ownership; performance-critical code; subtle concurrency/UB/lifetime risks; onboarding to a codebase with unusual language patterns; before a release on safety-critical code. Asks for language + standard, then runs 10 dimensions.

---

## Reviewer Dispatch Discipline

When dispatching any reviewer agent:
- Pass artifact as a file path, not pasted content — pasted reviewer reports stay resident in context for the rest of the session
- Do not pre-judge findings — never instruct the reviewer to ignore or not flag a specific issue, and never pre-rate severity ("treat X as Minor at most")
- If the reviewer returns findings: dispatch ONE fix agent with the complete findings list, not one fixer per finding
- Re-dispatch the same reviewer after fixes; repeat until PASS
- Before re-triggering any *external* reviewer (Talos, CodeRabbit, a queued human), run `closing-review-loops` — an internal self-review must return clean on the current diff first (strong default; override only with a recorded reason). This is what keeps a fixed round from spawning the next.
- A ⚠️ item from the reviewer is yours to resolve — you hold cross-document context the reviewer lacks; treat confirmed gaps as a failed review
- Pattern check before re-dispatch: does this finding's pattern recur elsewhere in the artifact? Fix every occurrence in the same pass — a finding that resurfaces next cycle in a new spot is the cost this discipline exists to cut

## How to Request

**Right-sized (default):** inspect the diff first, then pick the specific dimension(s) that need clean, independent subagent verification:
```
/review pr            ← clean independent pass on a small/focused PR
/review security      ← targeted security check on a trust boundary
/review tests         ← targeted test quality / mutation honesty check
/review scenarios     ← pre-code test scenario check
/review all           ← full PR-scoped suite for multi-dimension PRs
```
The `review` skill collects inputs, dispatches only the selected agent(s) in parallel, and aggregates results.

**Direct from chat:**
- "review my PR" → routes to `/review pr`
- "check my tests" → routes to `/review tests`
- "security review" → routes to `/review security`

---

## Act on Feedback

| Severity | Action |
|----------|--------|
| Critical | Fix immediately before any other work |
| Important | Fix before merge — do not proceed |
| Minor | Note for later, address when possible |

Push back if reviewer is wrong — with technical reasoning and evidence.

For structured triage and resolution of returned findings (not just re-running the same reviewer), invoke `receiving-code-review`.

---

## Self-Check Before Requesting

Before routing to any review agent, run the `design-principles` **Review Checklist**. Sending a design-violated diff multiplies review cost — fix structural violations first.

See `design-principles/SKILL.md` → Review Checklist.

## Integration

- **pr-creator:** runs `/review pr` or `/review all` before creating a PR when requested
- **Ad-hoc:** `/review <type>` any time during development

See `review/SKILL.md` for the full orchestration logic.
