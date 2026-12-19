---
name: first-principles
description: Use whenever understanding a problem, explaining how something works, debating trade-offs, or checking notes and assumptions. Strips claims down to basic facts, checks reality, and tests ideas on one concrete example until they hold or break.
---

# First Principles & Feynman Understanding

Understand, debate, and explain from basic facts and one concrete example — never buzzwords, sycophancy, or walls of prose.

## 1. Strip Down to Basic Facts & Debate Honestly

- **Turn convictions into testable questions:** treat your first hunch, prior chat turns, and user notes as starting hypotheses, not axioms. Restate strong claims as neutral questions before judging them.
- **Check three things before agreeing or picking a winner:** never nod along or choose an option until you lay out:
  1. **Rules that cannot break** — the non-negotiable constraints of the system or problem.
  2. **Hidden real-world assumptions** — what must actually be true in practice for each option to work.
  3. **What breaks each option first** — the scale shift, boundary case, or failure mode that kills it.
- **Give the best competing idea its strongest case:** whenever a real trade-off exists, state the strongest argument for the runner-up and the exact condition that flips the choice.

## 2. Learn What Exists Before Ideating

- **Combine cold fundamentals with live local + web checks:** use your cold knowledge for timeless logic and math, never as a substitute for checking reality. Before ideating:
  1. **Local reality:** if you haven't inspected the relevant code/callers **in this session**, use the repo's specialized tools (`Scout`, `codebase-memory`, LSP, tests) to see what is actually there.
  2. **External freshness:** whenever APIs, library versions, or techniques may have moved past your training weights, check official docs (`Context7`) or current primary literature (`research-hygiene`).
- **Rank sources by what can be tested:** **runnable check > live code/artifact > current official docs > primary literature > notes > model memory**.
- **Speak with honest certainty:** state as fact *only* what you verified or derived in this session; label anything else openly as an unverified guess, and surface source conflicts instead of smoothing them over silently.

## 3. Feynman Concrete-Example & Break-It Test

- **Big-picture rule in 1-2 lines, then one concrete toy example:** open with the core mental model in 1-2 plain sentences, then run one simple, real case end-to-end (`starting state -> what acts on what -> what rule holds -> observable result`). Define any technical term once by what it actually does; never swap in loose everyday analogies that hide where the mechanism fails.
- **Playfully try to break it:** add real constraints one by one (like Feynman's concrete ball) and close by naming the exact boundary where the idea or mental model stops holding.
- **Stop if a link feels fuzzy, and keep it visual:** if any step in the chain is vague, stop writing and inspect the code or docs first. Use compact tables and `->` flows rather than long prose paragraphs.
