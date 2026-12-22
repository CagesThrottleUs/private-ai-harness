---
name: divide-and-conquer
description: Use whenever solving, designing, or changing anything (code, architecture, skills, fixes, or refactors). Builds on first-principles to step from Core Idea and measurable trade-offs to information-hiding parts, boundary/failure cases, and a Full Draft before applying.
---

# Divide & Conquer — Core Idea to Full Draft

When building or changing anything, first understand the problem with `first-principles` (basic facts + one concrete trace), then design and solve it step by step in plain words so the human owns every decision before anything is applied.

## The Steps

```text
Problem -> 0. Learn First    (available repo tools + live docs/research if weights may be stale)
        -> 1. Core Idea      (measurable trade-offs + riskiest assumption probe)
        -> 2. Smallest Parts (deep, information-hiding boundaries + cross-part contracts)
        -> 3. Edge Cases     (trust boundaries, failure modes & ordering races)
        -> 4. Full Draft     (assembled contract + blind builder check when needed)
        -> User says "apply" -> Execute cleanly in one pass
```

0. **Learn First (before ideating):** don't ask *"do I feel like I know enough?"* — check **(a)** whether you have already inspected the local code/callers **in this session** using available repo tools, and **(b)** whether external APIs, docs, or recent approaches could beat your cold training weights (`first-principles` + `research-hygiene`). Skip anything already verified in-session.
1. **Core Idea, Trade-offs & Riskiest Assumption:** when the human shares notebook notes, a hunch, or a rough sketch, start from their framing and stress-test it before proposing alternatives; otherwise state the problem and the 1-2 sentence central idea. Compare real alternatives on **measurable `stimulus -> response` scenarios** and **trade-off points** (what improving X costs Y in this domain — never vibes like *"clean"* or *"scalable"*), and name the **single riskiest untested assumption** (if false kills the choice, offer a 1-file/1-test throwaway probe before committing). Pause here if the core idea isn't settled.
2. **Smallest Parts (Information Hiding & Contracts):** split into the smallest distinct pieces by **what volatile decision or secret each boundary hides** (deep module with a narrow interface — skip shallow pass-through wrappers whose deletion merely removes indirection, and never split by sequential steps like `Input -> Process -> Output` or chase cosmetic "smells"). State the **exact contract** (inputs, invariants, ownership) crossing each boundary so files don't drift apart.
3. **Edge Cases, Trust Boundaries & Failure Modes:** test every part and boundary against **(a)** untrusted data / privilege crossings, **(b)** dependency, IO, timeout, or partial failures (name the concrete recovery or degradation mechanism — never *"log/monitor it"*), and **(c)** ordering/lifecycle races, reshaping parts when an edge case exposes hidden coupling.
4. **Full Draft -> Wait for "Apply":** assemble the Core Idea, contracts, and failure handling into **one readable draft** focused on *what rules hold and why trade-offs won* (never line-level code soup; record an immutable repo ADR only when a costly-to-reverse choice needs permanent history). On multi-part or written designs, if hidden ambiguity could bite, sanity-check with a **blind fresh-context subagent**: *"If you had to build this without talking to the author, where would you still have to guess and a wrong guess would matter?"* Wait for **"apply"** (unless already given an unambiguous command to execute), then apply edits, checks, and doc sync in one pass.

## Boundary Rules (When Not to Stretch the Loop)

- **Pure understanding / Q&A:** use `first-principles` alone — do not tack on build steps when nothing is being changed.
- **Tiny mechanical change:** when the target is already verified in-session and there is only one small part with no tricky edge cases, present `Core Idea + Full Draft` together in one short message and wait for **"apply"**.
