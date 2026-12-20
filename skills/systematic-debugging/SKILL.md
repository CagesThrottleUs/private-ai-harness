---
name: systematic-debugging
description: Use before proposing any fix or raising a high-severity bug claim when facing a bug, failing or flaky test, build/runtime failure, or suspected defect — traces backward to the origin, checks upstream reachability, proves the cause dynamically within bounded attempts, and verifies causal fixes.
---

# Systematic Debugging & Dynamic Cause Proving

Every suspected bug, flake, or failure is an **unverified hypothesis** until its cause is traced to its origin and observed failing for the predicted reason. Fixing where the symptom crashes — or patching before understanding why — manufactures new bugs and hides real ones.

```text
Symptom / Suspect -> 1. Trace Backward & Check Reachability (Detective)
                  -> 2. Prove Dynamically in <=3 Tries      (Prover — or mark UNVERIFIED)
                  -> 3. Fix at Origin & Prove Causality     (Fail -> Pass [-> Toggle-Off Fail])
                  -> 3 failed fixes? STOP and rethink the design with the human
```

## 1. Trace Backward & Check Reachability (`Detective`)

Before proposing any code change or declaring a defect real:

- **Read the exact failure signal:** read the complete error, stack trace, exit code, and recent changes — never skim the top line and guess.
- **Trace backward to the origin, not the crash site:** use available code-navigation tools across the codebase to follow the bad value or state upstream (`crash site <- immediate caller <- ... <- origin where valid state turned invalid`).
- **Inspect the glue and the boundaries:**
  - *Working units, broken behavior:* inspect the **wiring between units** (call order, state handoff, dropped errors, lifecycle transitions), where bugs hide between passing unit tests.
  - *Multi-hop pipeline:* log or inspect what enters and exits each boundary in a single diagnostic pass to isolate which hop corrupts or drops state before touching code.
  - *Working sibling comparison:* compare line-by-line against a similar path in the codebase that works; list every real difference instead of assuming *"that difference can't matter."*
- **Verify upstream reachability:** before claiming an internal function has a bug or vulnerability, check its real callers and entry guards. If upstream invariants already make that input unreachable in normal or attacker-controlled flows, do not patch ghosts or raise false alarms.

## 2. Prove Dynamically in `<=3` Tries (`Prover`)

- **State one falsifiable hypothesis:** write down *"X causes Y when Z"* — one mechanism, one variable at a time.
- **Trigger at the caller boundary and check *why* it failed:** build the smallest check that reaches the path through its real contract and confirm it fails **for the exact predicted reason** (never count setup, compile, wiring, or unrelated failures as reproduction).
- **Turn intermittent failures deterministic:**
  - *Order-dependent / state-pollution failures (`passes alone, fails in suite`):* **bisect the preceding test list in halves** (`O(log N)` runs) until a minimal `[Polluter, Victim]` pair fails reliably every run, then inspect the shared state left behind.
  - *Concurrency / timing flakes:* hold the window open with deterministic synchronization or controlled scheduling rather than arbitrary sleeps, and repeat enough runs to confirm stability.
- **Bound setup retries at `<=3` (`Blocked != Not a Bug`):**
  - If the environment cannot execute the check after `<=3` concrete attempts, **stop retrying** and label the hypothesis **`UNVERIFIED (environment-blocked: <exact blocker>)`** alongside the static trace.
  - Never spin unbounded retries, never declare an unrunnable bug absent, and on remote-only failures extract the suspect state transition into a minimal local check or add targeted boundary diagnostics before changing behavior.

## 3. Fix at Origin & Prove Causality

- **Fix where the bad state is born:** repair the root cause at the origin or real trust boundary — one change at a time, no bundled refactors, and no sprinkling duplicate defensive checks across internal layers that already trust upstream contracts.
- **Verify causal link (`Fail -> Pass`, and `A -> B -> A` on flakes/races):**
  1. Unmodified reproduction check **fails** before the fix (`A`), **passes** with the fix (`B`), and surrounding impacted checks stay green (adding permanent regression + adjacent-case coverage via `test-driven-development`).
  2. On intermittent bugs, races, or noisy environments, **temporarily toggle only the fix off** and confirm the exact failure returns (`A` again), then restore it — proving your change, not timing luck, resolved the fault. Never "fix" a flake by weakening its assertion.
- **3-Fix Circuit Breaker (Question the Design):**
  - If **3 fix attempts fail** — or each fix exposes a new symptom or coupling problem somewhere else — **STOP patching immediately**.
  - Lay out what each attempt revealed and discuss with your human partner whether the underlying design or state model needs rethinking before touching code again.
