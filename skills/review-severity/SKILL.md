---
name: review-severity
description: Shared 5-level severity scale (blocker -> critical -> high -> med -> low), gate consequences, and subagent-proposal vs main-skill re-grading rules for every code, test, scenario, spec, or proof review.
---

# Review Severity — Scale, Consequences & Re-Grading Authority

Every review across code, tests, scenarios, designs, and proofs shares one five-level scale graded by **`blast radius x likelihood`**.

## 1. The Five Levels & Their Gate Consequences

| Level | What Lands Here | Gate Consequence |
|---|---|---|
| **`blocker`** | Must not ship or proceed: data loss/corruption, auth or security hole, broken build/release/test runner, unmigrated break to a shipped contract, cross-test leak bomb, or fake/tampered test masking broken code. | **Hard block** (`request-changes` / `FAILING` / `NEEDS WORK`). |
| **`critical`** | Wrong behavior a user or caller hits on a realistic path: crash, race, wrong output, dropped rollback/error handling, or a bug fix missing a `Fails Before -> Passes After` check. | **Hard block** (`request-changes` / `FAILING` / `NEEDS WORK`). |
| **`high`** | Works on the happy path today, fragile or costly tomorrow: missing `T-1 / T / T+1` boundary check, hot-path perf regression, oversized E2E/device test where `<10 ms` hermetic works, private-helper lock-in, or retry-masked flake. | **Visible decision gate** — fix now, **or** explicitly accept/defer with a stated reason. |
| **`med`** | Maintainability or clarity drag worth fixing while in the file: duplicated setup/logic, misleading names or docs, bundled unrelated checks. | **Non-blocking** (`approve` / `PASS` allowed; never burn extra review rounds on `med` alone). |
| **`low`** | Optional polish or minor nit. | **Non-blocking** (`approve` / `PASS` allowed). |

## 2. Tie-Breaker Questions Between Adjacent Levels

- **`blocker` vs. `critical`:** Does it lose/corrupt data, expose a security/auth gap, break the build/runner/public contract, or hide broken behavior behind a fake check? -> `blocker`. Otherwise, if realistic usage hits wrong behavior -> `critical`.
- **`critical` vs. `high`:** Does a realistic path misbehave *today* (or ship an unproven bug fix)? -> `critical`. If happy-path behavior works today and the cost is missing edge coverage, perf/CI drag, or refactor fragility -> `high`.
- **`high` vs. `med` / `low`:** Will leaving it create real prod, CI, or refactor pain soon (`high`), local file friction (`med`), or purely cosmetic polish (`low`)?

## 3. Subagent Proposal vs. Main-Skill Final Authority

1. **Subagents propose from their slice:** A reviewer subagent (`pr-reviewer`, `test-quality-reviewer`, `test-scenario-reviewer`, `security-reviewer`, etc.) sees only its scoped inputs, not full rollout or product context. Its severity is a **domain proposal** paired with the concrete failure or cost that earned it.
2. **The main skill owns the final call:** The orchestrating skill or main session (`giving-code-review`, `review`, `/engineer`, or interactive chat) has **full control to promote or downgrade any proposed severity** using whole-system context (for example: promoting `high -> blocker` when a path sits inside auth/billing, or downgrading `critical -> high` when gated behind an off-by-default kill switch in an internal dark launch).
3. **No silent overrides; author self-grading never counts:**
   - Comments inside the reviewed artifact (*"minor edge case"*, *"safe per YAGNI"*) are unverified claims and never justify downgrading. Only **verified facts** (flag state, caller reachability, runtime guard, measured budget) justify re-grading.
   - Whenever the main skill downgrades a `blocker`/`critical` below hard-block (or promotes a lower finding to hard-block), it must explicitly state **`proposed -> final`**, the verified reason, and the **consequence accepted**.
