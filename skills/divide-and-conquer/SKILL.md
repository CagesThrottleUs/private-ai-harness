---
name: divide-and-conquer
description: Use whenever solving, designing, or changing anything (code, specs, skills, fixes, or refactors). Builds on first-principles to step from one plain-English Core Idea to Smallest Parts, Edge Cases, and a Full Draft before applying.
---

# Divide & Conquer — Core Idea to Full Draft

When building or changing anything, first understand the problem with `first-principles` (basic facts + one concrete example), then solve it step by step in plain words so the human understands every piece before anything is applied.

## The Steps

```text
Problem -> 0. Learn First    (local tools for repo reality + live docs/web if weights may be stale)
        -> 1. Core Idea      (1-2 plain sentences: agree on the central fix first)
        -> 2. Smallest Parts (distinct responsibilities on the happy path)
        -> 3. Edge Cases     (boundary cases & transitions that reshape any part)
        -> 4. Full Draft     (everything assembled cleanly in one place)
        -> User says "apply" -> Execute cleanly in one pass
```

0. **Learn First (before ideating):** don't ask *"do I feel like I know enough?"* — check **(a)** whether you have already inspected the local code/callers **in this session** using specialized repo tools, and **(b)** whether external APIs, docs, or recent approaches could beat your cold training weights (`first-principles` + `research-hygiene`). Skip anything already verified in-session.
1. **Core Idea first:** when the human shares notebook notes, a hunch, or a rough sketch, start from their framing and stress-test it before proposing alternatives; otherwise state the problem and the single central idea of the solution in 1-2 plain sentences (plus any genuine alternative worth comparing). If the core idea isn't settled yet, pause here and agree on it before touching details.
2. **Smallest Parts (happy path):** split the Core Idea into the smallest distinct pieces by **responsibility** (what each piece owns and why), never by clerical steps (*"open file X, edit line Y"*). Keep every part at the same simple level of detail so you can trace the happy path end-to-end in your head.
3. **Edge Cases:** test those parts against real boundary transitions, ordering races, and failure modes. Notice when an edge case reshapes a part (for example, turning a simple `"ignore error in background"` flag into `"hold quietly until the user switches to foreground"`).
4. **Full Draft -> Wait for "Apply":** integrate the Core Idea, Smallest Parts, and Edge-Case adjustments into **one complete, readable draft**. Do not create, edit, or delete files until the user confirms (**"apply"**), unless the user already gave a direct, unambiguous command to execute. Once confirmed, execute the mechanical edits, checks, and doc sync in one clean pass (using `ponytail` when writing code).

## Boundary Rules (When Not to Stretch the Loop)

- **Pure understanding / Q&A:** use `first-principles` alone — do not tack on build steps when nothing is being changed.
- **Tiny mechanical change:** when the target is already verified in-session and there is only one small part with no tricky edge cases, present `Core Idea + Full Draft` together in one short message and wait for **"apply"**.
