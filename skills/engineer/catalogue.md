# Harness catalogue

Every skill and subagent in this harness, grouped by the job it does. Browse it
yourself, or let `/engineer` pick from it. Nothing here runs on its own: a tool
runs because you asked for it or because it fits the request. When a tool says
it works best after another, that is advice: it explains what the earlier tool
would catch and asks whether to run it first.

- **Skill**: instructions the main agent follows in your session.
- **Subagent**: a reviewer with its own context. It takes explicit inputs and
  returns a verdict plus findings. Dispatch it as `private-ai-harness:<name>`
  on Claude Code, or `private-ai-harness-<name>` on Codex, opencode, and Copilot.

Jobs: [Understand](#understand) · [Learn](#learn) · [Define](#define) ·
[Design](#design) · [Build](#build) · [Test](#test) · [Review](#review) ·
[Ship](#ship) · [Meta](#meta) · [Subagents](#subagents) ·
[Scripts and references](#scripts-and-references)

## Skills

### Understand

What is true today, before anything changes.

| Tool | Use when | You get |
|---|---|---|
| `codebase-comprehension` | You are about to change code you don't know well | The relevant symbols, callers, data flow, and dependencies, cited `file:line` |
| `systematic-debugging` | A bug, failing/flaky test, build/runtime failure, or suspected defect | Backward origin trace, upstream reachability check, bounded (`<=3`-try) dynamic cause proof (`UNVERIFIED` when env-blocked), and `A->B->A` causal fix verification |
| `research-spike` | Feasibility, an A-vs-B comparison, or a POC where the answer is the deliverable | Time-boxed findings or an ADR; spike code is thrown away |

### Learn

| Tool | Use when | You get |
|---|---|---|
| `teacher` | You want to check or deepen your own understanding of code or a concept | A cited actual-vs-ideal dossier, Socratic questions (never the answer), transfer exercises, a spaced re-quiz log |

### Define

What to build and why.

| Tool | Use when | You get |
|---|---|---|
| `brainstorming` | An idea is still fuzzy | Intent played back, approaches compared, then a lightweight design before coding |

### Design

| Tool | Use when | You get |
|---|---|---|
| `high-level-design` | A new service, data model, external integration, or security boundary | An HLD: C4 diagrams, STRIDE threat model, failure modes, capacity, ADRs |
| `design-principles` | Decomposing, planning, or reviewing structure | DRY, KISS, YAGNI, SOLID, and GoF applied as a lens |
| `partner-stance` | Every conversation: acting as a candid, warm co-builder rather than a yes-man or cold machine; always on in every host | Stress-tests claims without praise openers, holds ground under pushback unless facts change, isolates long-thread drift via blind subagent, and meets human moments in natural sentences without softening the bar |
| `first-principles` | Understanding a problem, explaining how something works, debating trade-offs, or checking notes and assumptions; always on in every host | Basic facts + three-part debate check before agreeing, verified-vs-guessed honesty (`research-hygiene`), and Feynman's 1-2 line core model + concrete toy example + break-it boundary test |
| `divide-and-conquer` | Solving, designing, or changing anything (code, specs, skills, fixes, refactors); always on in every host | Builds on `first-principles` (starting from the human's notes/hunch when shared): `0. Learn First -> 1. Core Idea -> 2. Smallest Parts -> 3. Edge Cases -> 4. Full Draft`, waiting for user `"apply"` before executing (`ponytail` for code) |
| `research-hygiene` | Searching to estimate a value (rates, prices, percentiles) or settle a factual question; always on in every host | Neutral queries with no smuggled guess, a distribution-first sample, and a verbatim search log |
| `emil-design-eng` | UI polish, component, and animation decisions | Design-engineering judgment on the details that make a UI feel right |
| `visual-pdf-artifacts` | Producing human-facing specs, architecture reviews, plans, work summaries, comprehension maps, or Feynman/teacher explanations — or iterating on Acrobat PDF comments | Self-contained, closed-loop 16:9 presentation PDF paired with editable HTML + inline vector SVG — dynamic per-deck art direction (`impeccable`, `taste-skill`, `emil-design-eng`), intentional 2D canvas density, explicit rationale/assumptions/open decisions, verified by headless Chrome DOM/SVG/geometry/density/closure gates and Ghostscript PNG inspection, plus a CTM-aware Acrobat comment-reading loop |
| `android-advisor` | Android, Kotlin, Compose, or KMP work | Which installed Android skill wins for each sub-task, and in what order |
| `domain-overlay` | Several installed skills overlap in one technology domain | The pattern for writing a `<domain>-advisor` like `android-advisor` |

#### Interface and visual design (installed alongside the harness)

These come from other repos (`pbakaus/impeccable`, `Leonxlnx/taste-skill`)
and are installed by `scripts/install/claude.sh` and
`scripts/install/copilot.sh`, so `catalogue-check` does not track them. Most
are written for the web; their principles (hierarchy, restraint, semantic
colour) carry to terminal UIs such as the HUD. Pick by the symptom:

- **Not sure what's wrong:** `critique` (hierarchy, information architecture,
  overall quality) or `audit` (accessibility, theming, responsiveness, with
  severities).
- **Too gray or flat:** `colorize`, a small purposeful palette with semantic
  colour.
- **Too loud:** `quieter`. **Too safe or boring:** `bolder`. **Too busy:**
  `distill`.
- **Almost done:** `polish` for alignment, spacing, and consistency;
  `normalize` to match a design system.
- **Specific concerns:** `clarify` (copy and labels), `adapt` (sizes and
  platforms), `harden` (overflow, errors, i18n), `animate` and `delight`
  (motion and personality), `onboard` (empty states, first run), `optimize`
  (rendering speed), `extract` (tokens and components).
- **Building from scratch:** `impeccable` (umbrella for all of the above),
  `frontend-design`, `design-taste-frontend`; `brandkit` for brand boards and
  identity images.

### Build

| Tool | Use when | You get |
|---|---|---|
| `dispatching-parallel-agents` | Two or more independent tasks | Concurrent subagents with clean hand-offs |
| `git-worktrees` | Creating a sibling worktree, delta-seeding its env via CoW/shared caches, syncing `main` or a branch, or cleaning up by PR status | A sibling `../<repo>-<slug>` workspace, synced components/builds, or donor-safe PR cleanup |
| `refactoring` | Code works but has the wrong shape | Behavior-preserving moves, one per micro-commit, tests green after each |
| `code-documentation` | Writing or changing a public construct | Full docs on public contracts and non-obvious invariants |

### Test

| Tool | Use when | You get |
|---|---|---|
| `test-driven-development` | Writing or changing any production code, bug fix, refactor, or test | Graph-impact caller check first, the right loop (`RED->GREEN`, caller bug repro + adjacent case, or legacy pinning), and the sharpest check (examples, property/fuzz, exhaustive state/interleaving, metamorphic, differential) over fast hermetic seams |

### Review

| Tool | Use when | You get |
|---|---|---|
| `review` | Any review; `/review auto` picks reviewers and scopes for a codebase or diff | The right subagents dispatched with exact inputs |
| `requesting-code-review` | You want your change reviewed | Review agents routed by what changed |
| `giving-code-review` | Reviewing a PR, someone else's or your own | A concept-level explanation of the change, direct multi-dimension review plus targeted independent subagents sized to the diff and risk, per-file draft PR comments stating concrete impact and why (graded blocker→low by dimension), and an approve/request-changes verdict |
| `receiving-code-review` | Acting on review feedback | Verified fixes, with every sibling occurrence fixed too |
| `closing-review-loops` | Fixes are done and you are about to re-trigger a reviewer | All findings batched, self-reviewed, pushed once |
| `pr-review-non-negotiables` | A checklist any review applies | Backward compatibility, migration, performance, reuse, tests, security, and more |
| `review-severity` | Grading findings across code, tests, scenarios, designs, or proofs | Shared 5-level scale (`blocker -> critical -> high -> med -> low`), gate consequences, and subagent-proposal vs. main-skill re-grading authority |
| `verification-before-completion` | Before saying done, committing, or opening a PR | Evidence: tests run, linter clean |

### Ship

| Tool | Use when | You get |
|---|---|---|
| `commit-discipline` | Writing a commit message | A Conventional Commit with a WHY body |
| `pr-creator` | Opening a pull request | A drafted and opened PR |
| `github-workflows` | GitHub Actions or PR automation | Workflow patterns |

### Meta

| Tool | Use when | You get |
|---|---|---|
| `engineer` | Browsing this catalogue or picking tools for a request | This catalogue, and a one-line reason for each pick |
| `using-superpowers` | Finding and invoking skills on Claude Code, Codex, Copilot, or Gemini | How skills load and which tool names map on each host |
| `writing-skills` | Creating or editing a skill | A skill tested against the failure it exists to prevent |
| `caveman` | You want terse, low-token replies | A compressed output mode |
| `sound-toggle` | You want to mute, unmute, toggle, or check harness hook audio (`assets/sounds/`) | Flips `~/.private-ai-harness/beep-disabled` across Claude Code, Copilot, Codex, and opencode |

## Subagents

**Needs** lists the required inputs; optional ones are in `agents/<name>.md`.
Every subagent also accepts `REPORT_FILE`, which writes the full findings to a
file and returns only the verdict.

### Design and Scenarios

| Subagent | Checks | Needs | Model |
|---|---|---|---|
| `test-scenario-reviewer` | Before tests or code (plain 1-line bullets, notes, or spec): every rule/transition covered, each scenario catches a realistic coding mistake at the cheapest hermetic boundary, open behavior questions surfaced, CI/E2E bloat cut | `SCENARIOS`, `INTENT` (paths or inline; optional `DESIGN_CONTEXT`, `ITERATION`, `REPORT_FILE`) | opus |
| `hld-reviewer` | C4, threat model, failure modes, capacity, ADRs, coverage | `HLD_PATH` (+ optional `SPEC_PATH`) | opus |

### Code and Tests

| Subagent | Checks | Needs | Model |
|---|---|---|---|
| `pr-reviewer` | A diff across six dimensions, including AI-authored-code risk, plus regression-test presence | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA` (+ optional `REQUIREMENTS`) | opus |
| `security-reviewer` | A threat model of the change, auth chains, crypto, injection, secrets | `DESCRIPTION`, `BASE_SHA`, `HEAD_SHA` | opus |
| `test-quality-reviewer` | Any test or diff coverage (unit, regression, pinning/snapshot, property/metamorphic, differential, integration/contract, seeded simulation/chaos, E2E/visual/a11y, tail-perf): RIPR bug falsification + CI/maintenance cost cuts | `BASE_SHA`, `HEAD_SHA` | opus |
| `language-expert-reviewer` | Behavior, invariants, and language fit, judged by a veteran of that language | `LANGUAGE`, `STANDARD`, `SCOPE` (+ SHAs for a diff) | opus |
| `full-project-reviewer` | A whole-codebase audit: quality, docs, security, reliability, performance | none (whole repo) | opus |
| `linter-reviewer` | The right linter and type checker ran, zero output, no new suppressions | `PROJECT_ROOT`, `CHANGED_FILES` | sonnet |

## Scripts and references

- `engineer/scripts/catalogue-check`: fails when this catalogue and the skills
  or agents on disk disagree.
- `engineer/references/review-discipline.md`: acting on review findings: fix
  the pattern everywhere, batch rounds, keep fixes proportionate.
- `visual-pdf-artifacts/scripts/`: `verify-layout.py` (DOM + SVG bounding-box gate via Chrome `--dump-dom`), `render-pdf.sh` (verified Chrome PDF render + Ghostscript PNG rasterization), and `extract-pdf-comments.py` (`pypdf` CTM `tm × cm` Acrobat comment & highlighted-text extractor).
