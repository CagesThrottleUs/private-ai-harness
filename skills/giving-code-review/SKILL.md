---
name: giving-code-review
description: Use when acting as the reviewer for a pull request via gh — reviewing someone else's PR, drafting inline PR comments or an approve/request-changes verdict, or self-reviewing your own PR before requesting external review (distinct from requesting-code-review, which dispatches harness reviewers on an in-progress branch).
---

# Giving Code Review

`requesting-code-review` is about asking for a review of your own work.
This skill is about *being* the reviewer — for someone else's PR, or your own
PR before you ask anyone else to look at it.

---

## Step 0: Whose PR is this?

```bash
gh pr view <number> --json author --jq .author.login
gh api user -q .login
```

Match → **self-review mode**. No match → **external-review mode**. Both run
Steps 1-5; self-review adds Step 6 and doubles the rigor on every step.

---

## Step 1: Map the change — walk every commit

```bash
gh pr view <number> --json headRefName,baseRefName,title,body,commits
git fetch origin <branch>
git log --reverse --format='%h %s' main..origin/<branch>
```

Do not stop at the tip — review every commit in the range, oldest first. Flag:
- Commits mixing unrelated changes (refactor + feature + fix together)
- Code added then reverted within the same range (net-zero noise)
- Commit messages that contradict what their diff actually does

If the range exceeds ~30 commits or ~1000 changed lines, say so up front and
recommend splitting rather than rushing a partial pass — a review that skips
commits to fit a budget is worse than an honest "this needs to be split."

---

## Step 2: Explain the change first — Feynman technique

Before any finding, explain to the user what the PR does, so they can judge
the findings rather than take them on trust. Post this as its own message,
ahead of the review output.

- **What is happening before the change:** the current mechanism — the
  components involved, how data and control flow between them, and the
  invariants or contracts the system relies on today.
- **What the PR introduces or changes:** the new or altered mechanism, the
  design decision behind it, and which invariants, contracts, or failure
  modes move as a result (state ownership, concurrency, lifecycle, data
  shape, error paths, compatibility).
- **Technical, not babied.** Use the real terms of the domain and explain
  each idea once in plain words; skip analogies that lose precision. The bar
  is "could the user re-explain this to a peer from this alone".
- **Concepts and architecture, not files.** No file lists, line numbers, or
  diff walkthroughs here — those belong in the draft comments. A small
  before/after sketch (text or Mermaid) is welcome when the flow crosses
  several components.
- If you cannot explain a part simply, you don't understand it yet: read
  more of the surrounding code before reviewing it, and say which part is
  still unclear.

---

## Step 3: Review across dimensions — direct pass + targeted independent subagents

Do not fan out 3–5 subagents by default across every PR size. By Step 2 you
have already walked every commit and read the diff — start by deciding what
your own direct pass covers cleanly versus where a fresh, independent subagent
actually reduces risk.

1. **Always cover the core dimensions directly first:** code quality, docs,
   security, reliability, performance, AI-authored-code risk, an adversarial
   edge-case pass (empty/zero/negative/unicode inputs, loop bounds,
   concurrency, numeric edge cases), and `pr-review-non-negotiables` (the
   cross-cutting gate: backward compat, migration, performance, reuse,
   testing, security, why/ROI, UX, determinism, over/underengineering,
   compatibility matrix — sitting above the other dimensions).
2. **Dispatch subagents deliberately — only for dimensions that earn an
   independent second read.** A subagent's real value is **clean
   independence** (zero framing bias from the PR description or your Step 2
   mental model) and **specialist depth or context bandwidth**, not repeating
   a read you just finished:
   - **Small, self-contained PR you read line-by-line:** keep it lean. Zero
     subagents is fine when the change is straightforward and low-risk;
     otherwise dispatch **1–2 targeted subagents** specifically for the
     dimension(s) where a clean, unanchored second opinion matters (for
     example: `security-reviewer` when a real trust boundary moved,
     `language-expert-reviewer` on tricky concurrency/ownership/UB,
     `test-quality-reviewer` when test honesty is questionable, or a single
     cold `pr-reviewer` in **self-review mode** to break author confirmation
     bias).
   - **Larger or multi-subsystem PR (diff doesn't fit cleanly in one mental
     pass, or spans distinct high-risk surfaces):** dispatch the matching
     subset of reviewers **in parallel** so each dimension gets an isolated,
     unbiased context.
   - **Never skip `security-reviewer`** (nor human review) when AI-authored
     code touches authentication, authorization, payments, PII, crypto, or a
     security boundary — regardless of PR size.

Use the `/engineer` catalogue (the *Review* group and its subagents) as the
menu to choose from — never a mandatory checklist. Pick only what carries real
risk or benefits from independent verification, and state in one line why each
dispatched subagent was chosen (and what independent question it answers) and
why others were skipped:

- `pr-reviewer` — independent second-pair-of-eyes diff review (code quality,
  docs, security, reliability, performance, AI-authored-code risk, adversarial
  pass); high value in self-review mode or on large/complex diffs, unnecessary
  to double-read a tiny external PR you already inspected line-by-line.
- `language-expert-reviewer` — only when the diff has subtle language-level
  risk (UB, ownership/lifetimes, concurrency/races, type-system or ABI traps)
  in a language it covers.
- `security-reviewer` — when a real trust boundary moves (auth/authz,
  untrusted input handling, data access, external comms, secrets, crypto, or
  security-sensitive config) — not merely because any code file changed.
- `test-quality-reviewer` — when non-trivial test logic changed, or when
  behavior changed enough that test honesty / mutation resistance is a real
  risk.
- `spec-impl-reviewer` — when a spec or ticket with non-trivial acceptance
  criteria exists that could diverge subtly from the implementation.
- Any artifact-specific reviewer whose artifact materially changed (CI config,
  API contract, migrations, IaC, observability, E2E…), as `/review auto`
  would select it.
- A matching domain overlay first when its signals match (e.g.
  `android-advisor` for `.kt`/Compose), so domain specialists judge their
  part.

For each subagent you **do** dispatch, pass every required input from the
catalogue (`BASE_SHA`/`HEAD_SHA` from the PR's merge base and head,
`PR_NUMBER`, `SPEC_PATH` when one exists), a crisp focus stating what
independent check you want from it (without pre-judging findings or telling it
what to ignore), and a `REPORT_FILE` under the session workspace so long
reports stay out of the conversation. If no subagent is needed (or none can
run), rely on your direct pass and say so clearly.

Subagent findings are candidates, not verdicts. Before a finding becomes a
draft comment, open the cited code and confirm it; drop what doesn't hold,
merge duplicates across agents, and keep the dimension that best names the
risk.

---

## Step 4: Trust-but-verify pass on claims

Treat every claim in the PR description, commit messages, or a prior review
comment — "verified", "tested locally", "fixes the race", "backward
compatible" — as unproven until you've built the adversarial case yourself.
This is the `karpathy` skill's **Verify Load-Bearing Claims** guideline,
applied to the reviewer's side of the table:

- Read the actual source of the framework/dependency the claim leans on —
  not just its docs.
- Construct the smallest input that would falsify the claim, and check
  whether the diff actually handles it.
- For a change to a client-visible contract (API shape, config default, wire
  format), check what happens to a caller already running the old behavior
  in production — not just whether the new behavior works.
- A "confirmed" claim with no repro attached is still an open question, not
  a fact — say so rather than deferring to it.

---

## Step 5: Prior review threads

```bash
gh api repos/{owner}/{repo}/pulls/<number>/comments \
  --jq '.[] | "\(.user.login) on \(.path):\(.line): \(.body)"'
gh pr view <number> --json reviews --jq '.reviews[] | "\(.author.login) [\(.state)]: \(.body)"'
```

- **Adverse advice** — a comment that would make the PR worse if followed
  ("just catch and ignore this", "skip tests here"). Flag it explicitly;
  silence reads as agreement.
- **Good suggestions worth amplifying** — a real issue another reviewer
  raised that the author hasn't acted on. Restate and support it.
- **Don't re-raise** what's already been caught — cite the existing comment.

---

## Step 6 — Self-review mode: apply double the rigor

Authors carry a favorable bias toward their own code — the same blind spot
that let a bug through the first time is what a casual re-read reproduces.
Counter it explicitly rather than "looking it over again":

- **Checkout and run it**, don't eyeball the diff in the terminal — build,
  execute, exercise the golden path and the edge cases from Step 3.
- **Review after a context switch** — do something else first. Reviewing
  immediately after writing reuses the exact mental model that missed the
  issue.
- **Run every item in Step 3's adversarial pass anyway**, even though "you
  know what it does" — that assumption is exactly what hides bugs in your
  own code.
- **Don't shortcut Step 4** because you wrote the claim — "I tested this
  locally," written by you, is exactly as unverified as if a stranger wrote
  it. Re-derive the adversarial case that would break it.
- **Leave inline self-comments** on non-obvious changes, the way you'd want
  an external reviewer to flag them — this primes whoever reviews it next,
  and often surfaces the bug before anyone else sees the PR.
- Do not rubber-stamp your own PR to "just get to review." A self-review
  that finds nothing should be rare, not routine.

---

## Severity scale

Grade every draft comment on one scale, highest first. Reviewer agents use
their own labels (Critical/Important/Minor); re-grade each finding by the
risk it carries in this PR, not by the label it arrived with.

| Level | Meaning |
|---|---|
| **blocker** | Must not merge: data loss or corruption, security hole, broken build or release, breaking change to a shipped contract without migration |
| **critical** | Wrong behavior a user or caller will hit on a realistic path (crash, race, incorrect result, missing error handling on an external call) |
| **high** | Correct today but fragile or costly: missing tests for changed behavior, leaked abstraction, perf regression on a hot path, design that will force a rewrite |
| **med** | Maintainability or clarity issues worth fixing in this PR: duplication, misleading names or docs, weak assertions |
| **low** | Nits and optional polish |

Any blocker or critical means **request-changes**. Only high-and-below
findings allow **approve**; say in the verdict which highs you would still
want fixed before merge or as a follow-up.

---

## Output: draft PR review

After the Step 2 explanation, give the review as drafts the user can post
as-is:

1. **Overall status** — `approve` or `request-changes`, a one-paragraph
   reason, and a count per severity level.
2. **Reviewers run** — what you reviewed directly, each specific subagent
   dispatched (what independent dimension/check it ran), and any skipped with
   a one-line reason.
3. **Draft comments, grouped by file** in diff order. Each comment is pinned
   to the line (or `start-end` range) on the PR's head side, as it would
   appear inline on GitHub, carries its severity and dimension, and follows
   a required three-part anatomy — **what happens**, **the impact we believe
   it has (and why we are asking for the change)**, and **the ask**:

   ```
   ### path/to/file.ext

   **L42** · critical · reliability
   `exportInvoicesCsv` interpolates `customerName` and `notes` raw into the
   CSV row, so `"Acme, Inc."` or a multi-line note splits across columns.
   **Impact (user-facing):** Finance users opening the export in Excel or
   Sheets get shifted dollar amounts on every row containing a comma or
   newline (and leading `=`/`+`/`-`/`@` values can trigger spreadsheet formula
   execution) — that is why fields need RFC-4180 quoting before merge.
   **Ask:** Quote fields containing `,`, `"`, `\r`, or `\n` (doubling `"`),
   neutralize untrusted formula prefixes, and add a test that parses a row
   with `"Acme, Inc."` and an embedded newline.

   **L22** · med · maintainability
   `catch (err)` throws `new Error("Failed to export invoices")` without
   attaching `err` as `cause`.
   **Impact (developer lifecycle / operations):** Every DB failure on this
   endpoint will surface in logs as the same generic message with the driver
   error and stack stripped, forcing on-call engineers to reproduce locally
   just to tell a timeout from a bad query — which is why we're asking to
   preserve the error chain now rather than during an incident.
   **Ask:** Pass `{ cause: err }` to `new Error(...)` and assert `err.cause`
   in the failure test.
   ```

   Findings that don't belong to one line (architecture, missing tests,
   PR-level concerns) go under a final **General** heading with the same
   severity · dimension tag and the same three-part anatomy (`what happens`,
   `**Impact (<surface>):**`, `**Ask:**`).

---

## Every comment needs a concrete Impact and "Why"

A comment resolves fast when the author immediately sees *what is at stake*
and *why the change is worth making*:

- **Name the affected surface explicitly** in `**Impact (<surface>):**` —
  `user-facing` (wrong output, data loss, broken UX or accessibility, latency),
  `caller / API contract` (silent break or surprising edge behavior for
  consumers), `operations / on-call` (blind debugging, alert noise, unsafe
  rollout/migration), `security`, or `developer lifecycle` (false-green CI,
  wiped caches or slower local build/test loops, brittle abstractions that trap
  the next change).
- **Connect the impact directly to why you are asking — without canned
  boilerplate:**
  - When the consequence follows deterministically from the diff, state it
    plainly (`"Page 1 starts at offset 50, skipping the 50 newest events —
    which is why..."`).
  - When the consequence depends on runtime, caller, or workflow context not
    visible in the diff, state the premise you believe holds (`"Assuming this
    runs on developer machines with local data, --accept-data-loss will..."`),
    giving the author the exact assumption to confirm or refute in one reply
    instead of debating the ask in the abstract.
  - Vary phrasing naturally across comments; do not paste the same opener on
    every finding.
- **Restating code mechanics is not an impact.** "`err` isn't passed to
  `cause`, so the original error is lost" repeats the diff; the impact is the
  downstream consequence (on-call cannot distinguish a timeout from a bad query
  in production logs).
- **Keep real developer-lifecycle findings under pressure; drop pure style
  nits.** Do not self-censor real build-speed, CI-signal, debugging, or
  accessibility impacts just because a release is close — grade them honestly
  (`high`/`med`/`low`) and let the concrete `**Impact (...):**` justify them.
  Conversely, if the only honest `Impact` is personal taste ("I'd write or name
  this differently"), drop the comment before drafting it.

---

## Feedback etiquette

- Lead with the highest severity; don't open with a low when a blocker
  exists.
- Write asks as falsifiable test cases the author can act on today ("cover
  the limit-plus-one and malformed-override cases"), not "add more tests."
- Specific and respectful — pair every ask with its concrete impact and why,
  never an unexplained "just do X."

---

## Posting

Use `github-workflows`'s Review section for the mechanics: confirm identity,
post inline comments pinned to `file:line` via `gh api .../reviews` in one
atomic review (preserving the full three-part body — mechanism,
`**Impact (<surface>):**`, and `**Ask:**` — inside each `comments[].body`),
pick the right `event`, fall back to `gh pr comment` if the API call fails. Do
not auto-post — show findings to the user first and confirm Approve / Request
changes / Comment-only.
