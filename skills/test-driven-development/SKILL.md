---
name: test-driven-development
description: Use when writing or changing any production code, bug fix, refactor, or test — maps impacted callers and tests first, runs the right test loop (RED->GREEN, caller bug repro, or legacy pinning), and chooses the sharpest check (example, property/fuzz, exhaustive state/interleaving, metamorphic, differential) at the cheapest hermetic boundary.
---

# Test-Driven Development & Test Authoring

Every test exists to catch a realistic coding mistake at the cheapest deterministic boundary that can observe it. Map affected callers and existing tests **before** editing so passing one local test never breaks unseen callers, and watch every fault-catching test fail for the expected reason before trusting it.

## 1. Map Callers & Affected Tests First (`Graph Impact`)

- **Check blast radius before writing RED or code:** use repo graph/impact tools (`Scout changes_affected_tests`, `codebase-memory`, LSP references, or the repo's targeted test selector) to identify callers and existing covering tests.
- **Run affected tiers, not blind extremes:** neither trust a single new test file in isolation when shared callers exist, nor kick off a multi-hour whole-monorepo suite when the repo provides module/impact selection (e.g., `virgo-verdict`, Gradle module tasks, affected-test runners). Report every observed test failure by name, including pre-existing ones.

## 2. Match the Loop to the Job

| Job | Loop | Non-Negotiable Check |
|---|---|---|
| **New feature or behavior change** | `RED -> Verify RED -> Minimal GREEN -> Affected GREEN -> REFACTOR` | Watch `RED` fail because the behavior is missing (not a compile/setup typo). Implement the smallest complete code (`ponytail`) to pass, verify affected callers stay green, then refactor while green. |
| **Bug fix** | `Caller-Boundary RED -> Fix GREEN (+ Adjacent Case)` | Reproduce at the **public/caller boundary where the bug occurred** (`RED` before fix -> `GREEN` after), paired with **at least one adjacent input** in the same broken partition so narrow `if (x == trigger)` patches fail. On races, hold the window open with a deterministic latch/barrier or schedule checker (`Lincheck` / `Loom`), never `sleep()`. |
| **Legacy refactor (untested code)** | `GREEN Pinning First -> Structural Moves` | Write characterization/pinning tests that **pass on current behavior first** before moving code — never invent fake "watch it fail" theater on existing code, and never use self-stamped snapshots to "verify" brand-new code. |
| **Unknown API / UI exploration** | `Throwaway Spike -> Real RED/GREEN` | If external behavior is unknown, build a small probe to learn reality first, then discard or re-verify the real implementation via `RED -> GREEN`. |

## 3. Pick the Right Check Type (Examples, Properties, Exhaustive State, Metamorphic, Differential)

- **Specific rule or threshold -> Literal Example / Boundary Table:**
  - Cover `T - 1`, `T`, and `T + 1` (plus `0` / `1` / `max` edges), folding partitions of the same behavior into one `check(input, want)` helper or parameterized table instead of copy-pasted test bodies.
  - **Derive `want` by hand:** use literal expected values or hand-checked fixtures — never compute `expected` by calling the code under test or its helpers.
- **Universal law or parser -> Property-Based / Fuzz Generator:**
  - Whenever code obeys a general invariant — **round-trip** (`decode(encode(x)) == x`), **idempotence** (`f(f(x)) == f(x)`), **structural conservation** (sortedness, count/sum preservation, no duplicates), **algebraic law**, or **untrusted-input parsing** — use generated inputs instead of piling up hand-typed examples that miss Unicode, overflow, and nested edges.
  - Detect the repo's generator/fuzz tool from manifests (`Hypothesis`, `fast-check`, `jqwik`/`kotest-property`, `proptest`, `go test -fuzz`, `libFuzzer`) and check live syntax via `Context7` when unsure.
  - **Keep properties non-vacuous:** state the invariant in one plain sentence, verify it fails on a deliberately broken implementation (never assert only type/non-null or `f(x) == f(x)`), and **commit every shrunk counterexample as a permanent deterministic regression test**.
- **Small state machine, permission matrix, or async flow -> Exhaustive Sequence / Schedule Check:**
  - When high-consequence logic has a finite set of inputs or **out-of-order outside events** (mode switches, user cancel/back, retries, late callbacks from an earlier job), loop **all `N`-step event sequences or boolean combinations** in a fast in-memory test (or a schedule explorer like `Lincheck` / `Loom` for shared-memory threads) and assert the never-break rule after every step.
  - **No vacuous rules or assumed-away faults:** write the never-break rule in plain words first, do not filter out invalid/late event orderings in test setup if production code must handle them, and confirm breaking one transition makes the loop fail with the shortest trace.
- **Hard-to-compute single output -> Metamorphic or Differential Check:**
  - Check a known relation across transformed inputs (`f(transform(x))` vs `f(x)`) or compare a fast/complex path against a simple, independent reference model.

## 4. Public Contract Entry, Honest Fakes & Determinism

- **Enter through the public contract over fast seams:** test caller-visible behavior, not incidental private helpers or framework internals (if an internal refactor with identical behavior breaks the test, it is a change detector). Separate pure compute/state transitions from I/O (*functional core, imperative shell*) so most tests run in memory in `<10 ms` with zero mocks; if public behavior requires poking private state or sleeping to observe, fix the production seam first.
- **Mock only slow/external boundaries — and mock below needed side effects:**
  1. Check every real side effect of a dependency before replacing it; mock the external transport/process layer *below* any state side effects your test depends on.
  2. Mirror the **complete real payload/schema** in fakes and wire fixtures so downstream missing-field/`null` bugs cannot hide.
  3. **Never assert on the mock itself** — assert caller-visible output/state (or an unreturned outgoing command across a real external boundary).
  4. Keep test-only helpers and teardown in test utilities, never as test-only methods on production classes.
  5. For real DB/filesystem/wire/IPC adapters, write boundary integration tests against a real local engine (temp/in-memory DB with rollback, local wire server) rather than mocking the client being adapted.
- **Zero nondeterminism:** use fake/virtual clocks, structured concurrency (`TestScope`), logged seeds, isolated temp/DB state, and full teardown restoration of globals/flags — never `sleep()`, wall clock, shared mutable singletons, `logcat`/stdout scraping, or `@Retry` masks.

## 5. Pre-Commit Mental Mutation Check

Before finishing (especially on small changes where `test-quality-reviewer` is not run):
1. Mentally flip `<` <-> `<=`, invert each key condition, skip the state write/rollback, or return an empty default — **does at least one test fail for each realistic mistake?**
2. Could any duplicate or over-heavy test be collapsed or narrowed to a faster hermetic seam with zero loss of mistake-catching power? Trim it before committing.
