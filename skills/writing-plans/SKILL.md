---
name: writing-plans
description: Use when you have a spec or requirements for a multi-step task, before touching code
---

# Writing Plans

## Overview

Write implementation plans for an engineer who has not seen this codebase or this spec. Assume they write idiomatic code in the project's language once they know the exact interface and the exact test, and that they will make a reasonable choice wherever the plan leaves one open. What they cannot know is what you decided: which files, which names and signatures, which values from the spec, which tests prove each task. Document those. Give them the whole plan as bite-sized tasks. DRY. YAGNI. TDD. Frequent commits.

**Announce at start:** "I'm using the writing-plans skill to create the implementation plan."

**Context:** If working in an isolated worktree, it should have been created via the `superpowers:using-git-worktrees` skill at execution time.

**Save plans to:** `.ai/YYYY-MM-DD-<feature-name>/plans/plans-<feature-name>.md`
**Spec reference:** Link to `.ai/YYYY-MM-DD-<feature-name>/specs/specs-<feature-name>.md` in plan header.
- (User preferences for plan location override this default)

## Scope Check

If the spec covers multiple independent subsystems, it should have been broken into sub-project specs during brainstorming. If it wasn't, suggest breaking this into separate plans — one per subsystem. Each plan should produce working, testable software on its own.

## Design Principles Check

**Before defining file structure:** invoke the `design-principles` skill and run its **Planning Checklist** against the decomposition. This is mandatory — not a suggestion.

The checklist enforces: DRY (no duplicated logic across tasks), KISS (no abstraction layers with one concrete use), YAGNI (no components without a spec REQ backing them), SoC (no file mixing two concerns), loose coupling, SRP, and correct GoF pattern application.

## Karpathy Anti-Pattern Check

**Before finalizing task list:** apply the `karpathy` skill as a mandatory lens over the plan draft.

Catch these before code is written:
- **Unstated assumptions** — each task must name what it assumes. If ambiguous, surface the ambiguity in the task text so the implementer asks before coding.
- **Over-engineering** — no abstractions, flexibility, or error handling not directly required by a spec REQ. If a task has more than one concrete consumer, question the abstraction.
- **Weak success criteria** — every task's verification step must be a concrete, runnable check (command + expected output). "Make sure it works" is a plan failure.
- **Blast radius** — each task should touch only what it must. If a step modifies more than 2 files, consider splitting it.

## File Structure

Before defining tasks, map out which files will be created or modified and what each one is responsible for. This is where decomposition decisions get locked in.

- Each file has one clear responsibility (SRP). If you can't state it in one sentence, split the file.
- Files that change together live together. Split by responsibility, not by technical layer.
- Dependencies flow through interfaces, not concrete types (DIP). No `new ConcreteX()` at call sites.
- **Before finalizing any file boundary, ask: "What difficult design decision or volatile requirement does this file hide?"** A file that can only be described as a step in a sequence ("handle input", "run the sort", "write output") is process-decomposed. Rename it to describe what it hides, or merge it into the module that owns that secret. (Parnas, 1972)
- In existing codebases, follow established patterns. If a file you're modifying has grown unwieldy, include a targeted split in the plan.

This structure informs the task decomposition. Each task should produce self-contained changes that make sense independently.

## Task Right-Sizing

A task is the smallest unit that carries its own test cycle and is worth a
fresh reviewer's gate. When drawing task boundaries: fold setup,
configuration, scaffolding, and documentation steps into the task whose
deliverable needs them; split only where a reviewer could meaningfully
reject one task while approving its neighbor. Each task ends with an
independently testable deliverable.

## Oracle-Independence Gate (Critical-tier tasks only)

**Applies when:** the task implements a REQ that is Critical complexity per
`workflow.md`'s table (auth, payment, PII, or a public API breaking change) —
never to Small/Medium/Large tasks; doubling dispatch cost on every task buys
nothing there. It exists because a single continuous-context agent that both
reasons about the implementation and writes the "independent" RED test isn't
actually independent — an LLM that has already planned the fix in-context
tends to write tests asserting what it's about to build rather than what the
spec requires (the misguidance-effect finding: buggy or intended code already
visible in context steers test generation toward confirming it, not
falsifying it).

**Mark the task** with `**Oracle:** independent` in its header, alongside
`Interfaces:`. This tells `subagent-driven-development` to split the task
into two dispatches instead of one:

1. **Oracle dispatch** — a fresh subagent whose brief contains ONLY the REQ
   statement, its Acceptance Criteria, and its Test Cases from the spec —
   never the current implementation, never a suggested approach, never the
   controller's own reasoning about how to fix it. Its job stops at RED:
   write the failing test(s), verify they fail for the right reason, commit,
   report DONE. It never sees GREEN.
2. **Implementer dispatch** — the normal task brief, plus the oracle's test
   file path, with the instruction: "This test file was written by a
   separate agent from the spec alone, before any implementation existed.
   Make it pass. If an assertion looks wrong per the spec, stop and report
   the discrepancy — do not edit the assertion yourself." Editing the
   oracle's assertions is a Critical task-review finding, not a normal code
   change — it collapses the independence the gate exists to buy.

The task reviewer checks both: does GREEN satisfy the oracle's RED test
unmodified, and does the oracle's test itself pass `test-quality-reviewer`'s
anti-pattern check (3a-3h, or 3i for a property-based oracle test)?
Independence buys nothing if the independent test is vacuous.

## Step Granularity

**Each step is one action with a checkable result:**
- "Write the failing test" - step
- "Run it to make sure it fails" - step
- "Implement the minimal code to make the test pass" - step
- "Run the tests and make sure they pass" - step
- "Commit" - step

## Plan Document Header

**Every plan MUST start with this header:**

```markdown
# [Feature Name] Implementation Plan

> **For agentic workers:** implement this plan task-by-task with `subagent-driven-development` or `executing-plans`; ask the user which if they haven't said. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [exact path to the spec this plan implements, e.g. `.ai/2026-08-13-feature-design/specs/specs-feature-design.md` — or "N/A" with reason for a spec-less trivial change. SDD reads this file at setup, so a plan conflict is resolved against the design's actual text, not guessed at.]

**Goal:** [One sentence describing what this builds]

**Architecture:** [2-3 sentences about approach]

**Tech Stack:** [Key technologies/libraries]

## Global Constraints

**North Star:** [copy the spec's `north_star:` value verbatim, and the input
metric from its `## North Star Alignment`. Every task should be answerable to
"which input metric of the north-star does this advance?" — a task that moves
no driver and traces to no REQ is scope creep. If the spec's north_star is
`N/A`, state that here too.]

[Then the spec's other project-wide requirements — version floors, dependency
limits, naming and copy rules, platform requirements — one line each, with
exact values copied verbatim from the spec. Every task's requirements
implicitly include this section.]

## Review Focus

[The up-to-five input classes or failure modes the spec *implies* but no
task's tests exercise, most likely to bite a real user first. One line each:
name the input or condition and the behavior a reasonable person would
expect. The spec is a vision document — it says what the software must do,
not every input it will meet, and its silence on an input is not permission
for that input to break. Write this list once with the spec in front of you,
then for each line add the pinning test to the task that owns the code, in
that task's own step style, and reference the REQ it defends (or note "no REQ
— spec-implied"). An empty section means you checked and found none, not that
you skipped the check.]

---
```

## Task Structure

````markdown
### Task N: [Component Name]

**Files:**
- Create: `exact/path/to/file.py`
- Modify: `exact/path/to/existing.py`
- Test: `tests/exact/path/to/test.py`

**Interfaces:**
- Consumes: [what this task uses from earlier tasks — exact signatures]
- Produces: [what later tasks rely on — exact function names, parameter
  and return types. A task's implementer sees only their own task; this
  block is how they learn the names and types neighboring tasks use.]

- [ ] **Step 1: Write the failing test**

```python
def test_specific_behavior():
    result = function(input)
    assert result == expected
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/path/test.py::test_name -v`
Expected: FAIL with "function not defined"

- [ ] **Step 3: Implement `function(input: InputType) -> ResultType` in `exact/path/to/file.py`**

One line on the approach when the signature and the test leave a choice
(which library call, which data structure); a code block only for an
algorithm they do not determine.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/path/test.py::test_name -v`
Expected: PASS

- [ ] **Step 5: Document public constructs added** (docstring + `@spec_id` + `@req_id`)

- [ ] **Step 6: Commit**

```bash
git add tests/path/test.py src/path/file.py
git commit -m "add specific feature"
```
````

## What a Step Contains

A step is done when the implementer can write exactly one reasonable thing
from it. That is the whole requirement: unambiguous, not complete. Each kind
of step carries what makes it unambiguous and nothing more:

- **A test step:** the test's name and its assertions, as code, with the
  spec's exact values in them.
- **A code step:** the exact signature (name, parameters, return type), the
  file it lives in, and the specific values the spec pins. The implementer
  writes the body. A body appears only for an algorithm the signature and
  tests do not determine, or for exact copy the spec fixes.
- **A verification step:** the command to run and the output that means it
  passed.
- **A reference to another task:** that task's Interfaces block says what
  to use; the plan does not repeat that task's code.

A plan is the set of decisions the implementer cannot make alone. A plan
longer than the code it describes has written the code instead. Lines that
decide nothing ("TBD", "handle edge cases", "add appropriate validation",
"write tests for the above", a type or function no task defines) are the
opposite failure, and the self-review catches both.

## Remember
- Exact file paths always
- Exact signatures and the spec's pinned values in every step; a full body only for an algorithm the signature and tests don't determine, or exact copy the spec fixes
- Exact commands with expected output
- DRY, YAGNI, KISS, SOLID, TDD, frequent commits
- Design principles are enforced by `design-principles` skill — run its Planning Checklist before finalizing structure
- Karpathy lens is enforced by `karpathy` skill — run its anti-pattern check before finalizing task list

## Self-Review

After writing the complete plan, look at the spec with fresh eyes and check the plan against it. This is a checklist you run yourself — not a subagent dispatch.

**1. Spec coverage:** Skim each section/requirement in the spec. Can you point to a task that implements it? List any gaps.

**2. Step scan:** Every step must let the implementer write exactly one reasonable thing, and no step may carry more than that: a line that decides nothing is a gap, a function body the signature and tests already determine is a transcript. Fix both.

**3. Type consistency:** Do the types, method signatures, and property names you used in later tasks match what you defined in earlier tasks? A function called `clearLayers()` in Task 3 but `clearFullLayers()` in Task 7 is a bug.

**4. Review Focus:** For each input class or failure mode the spec implies, is there a task whose tests exercise it? The five uncovered ones most likely to bite a real user go in the Review Focus section, and each gets its pinning test added to the owning task. An empty section means you checked and found none — not that you skipped the check.

**5. Proportion:** Compare the plan's length to the spec's. A plan several times longer than the spec it implements is a transcript of the program, not a plan. If code blocks are most of the document, replace bodies with signatures, test names and assertions, and check that each step is still unambiguous.

If you find issues, fix them inline. No need to re-review — just fix and move on. If you find a spec requirement with no task, add the task.

## Sequence Diagram Gate

**Before defining tasks for any flow crossing 3+ components:** confirm that `.ai/YYYY-MM-DD-<feature-slug>/lld/lld-<feature-slug>-sequences.md` exists. If absent and the flow has auth, async, or retry behavior → invoke `sequence-diagram` skill.

Sequence diagrams answer "what does the implementer do when the external service times out?" — a question that cannot be answered from the Container diagram alone.

## API Contract Gate

**Before defining tasks for any HTTP endpoint or gRPC service:** invoke `api-contract-first` skill.

The handler task must not appear in the plan until:
1. The API spec (`api/openapi.yaml` or `proto/**/*.proto`) exists
2. Spectral lint passes
3. `api-contract-reviewer` passes (no Critical findings)
4. Human approves the spec

Reference the spec in every handler task:
```markdown
- [ ] Implement handler per spec: `api/openapi.yaml#paths/~1resources/get`
```

A plan task that says "write the GET /resources endpoint" without a spec reference is a plan failure.

## Plan Review Gate

After the self-review, dispatch `plan-reviewer` agent before offering execution:

```
Agent(plan-reviewer, {
  PLAN_PATH: ".ai/YYYY-MM-DD-<feature-slug>/plans/plans-<feature-slug>.md",
  SPEC_PATH: ".ai/YYYY-MM-DD-<feature-slug>/specs/specs-<feature-slug>.md",
  HLD_PATH: ".ai/YYYY-MM-DD-<feature-slug>/hld/hld-<feature-slug>.md"  // omit if non-architectural
})
```

Fix all **Critical** findings before offering execution. **Important** findings should be fixed but are not blocking. **Advisory** findings may be deferred.

The plan-reviewer runs with fresh context — no brainstorming or spec history. If it finds spec coverage gaps or type inconsistencies you missed in self-review, fix them before dispatching to a subagent.

## Execution Handoff

After `plan-reviewer` passes:

- **Human review artifact (optional / recommended for multi-stage plans or stakeholder review):** Offer or use `visual-pdf-artifacts` (self-contained, closed-loop 16:9 presentation deck) to pair `.ai/<feature-slug>/plans/plans-<feature-slug>.md` with an annotation-ready `.html` + `.pdf` summarizing the architecture, staged rollout, safety gates, and open decision points with explicit recommendations, rationale, and assumptions (keeping the `.md` file as the executable task checklist for workers). If the user adds Acrobat comments to the PDF, run `visual-pdf-artifacts`'s comment-extraction loop, regenerate the PDF in-place, and sync approved changes back into `plans-<feature-slug>.md`.

Offer execution choice:

**"Plan complete and saved to `.ai/<feature-slug>/plans/plans-<feature-slug>.md`. Two execution options:**

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?"**

**If Subagent-Driven chosen:**
- Use `subagent-driven-development`
- Fresh subagent per task + two-stage review

**If Inline Execution chosen:**
- Use `executing-plans`
- Batch execution with checkpoints for review
