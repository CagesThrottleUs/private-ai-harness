# Philosophy

## The Core Bet

Time is the only non-renewable resource. This harness exists for one reason: eliminate every second of friction between intention and result.

Not 10% faster. 10x faster.

## The Problem

The AI ecosystem is rich but fragmented. Dozens of tools, each excellent in isolation, each requiring a different interface, different mental context switch, different authentication, different workflow. The overhead of *orchestrating* AI tools has become its own tax.

The solution is not to build new tools. It's to build the glue that makes existing tools feel like one.

## The Principle: One Interface, Many Capabilities

This harness is a single entry point into a composable ecosystem of AI capabilities. The design constraints:

- **Personal only** — optimized for one workflow, one brain. No compromises for generalizability.
- **Reuse over build** — if a battle-tested plugin exists, wrap it. Don't reinvent.
- **Zero switching cost** — every capability accessible from the same surface, same context, same flow.
- **Progressive accumulation** — plugins install over time as needs emerge. The harness grows with the work.

## Ownership Through Understanding

Most code is now written by an agent and rarely read line by line, so
ownership cannot come from having typed it. It comes from holding the theory
of the system in your head: why this boundary, why this data structure, what
fails first and how you would know. Naur called this programming as theory
building ("Programming as Theory Building", 1985): the theory lives in people
and cannot be fully recovered from code or docs. You own a solution when you
can explain and teach it, from the highest level down to any line you choose.

That makes the harness a library, not a pipeline. A pipeline you hand a
request to and walk away from is the fastest way to stop understanding what
you ship.

- **Tools, not a workflow.** `/engineer` shows a catalogue of skills and
  subagents. You pick, or the AI picks with a one-line reason. Nothing chains
  on its own; when a tool works best after another, it says why and asks.
- **You think first; the AI fetches and attacks.** Write your own read of the
  problem before asking: the facts, what you infer from them, your first
  guess. The AI is fastest at retrieving facts (code paths, docs, prior art,
  numbers) and at attacking inferences. Drawing the inference is the skill,
  so keep it.
- **Validation points and asks; it does not hand over the fix.** In
  [Shen & Tamkin's 2026 randomized trial](https://arxiv.org/html/2601.20245v3)
  (52 developers learning a new library), developers using AI scored 15.4
  percentage points lower (`4.15/27` points) on an immediate comprehension
  quiz than those coding unaided, with no significant speed gain and the
  largest drop on debugging. Observational usage patterns pointed the same way:
  asking conceptual questions and interrogating generated code until it made
  sense preserved understanding, whereas delegating drafting or debugging
  eroded it.
- **Predict, then check.** Before a test runs, a root cause is revealed, or a
  reviewer reports, write down what you expect, then score it. Intuition
  becomes trustworthy only with fast, honest feedback (Kahneman & Klein,
  "Conditions for Intuitive Expertise", 2009). Repetition without scored
  predictions builds familiarity, not fingertip feel.
- **Explain it back.** People believe they understand mechanisms far better
  than they do until asked to explain them step by step (Rozenblit & Keil,
  "The Misunderstood Limits of Folk Science", 2002). The Feynman technique
  (explain simply, find the gap, go back to the source) is the test;
  `first-principles` runs it on every turn.
- **Choose how deeply you own each piece.** *Teach*: you could teach it line
  by line (the core). *Explain*: you know why it is shaped this way and what
  it trades off. *Trust*: tests prove it, and you deliberately don't
  internalize it. Owning every line of everything doesn't scale; drifting from
  teach to trust without deciding to is how the theory gets lost.
- **Space and vary the practice.** Re-solve a problem from a blank page weeks
  later, or apply its principle somewhere else. Spaced, effortful retrieval is
  what lasts (Bjork); doing the same thing again and again is not.

Skills teach reasoning, not recipes. Numbers, thresholds, and depth are
derived for the case at hand and shown with their basis, so you can challenge
an input instead of accepting a constant.

## The Measure of Success

Two measures, in this order:

1. **Owned understanding.** Can you explain and teach what was built, at the
   depth you chose for each piece? Track your prediction hit rate per area;
   when it rises, your judgment is calibrating.
2. **Time from intent to done.** Speed counts for work you understand. Quality
   has to be there from the start, because fixing it later costs more time
   than building it in.

If a new plugin adds friction instead of removing it, it doesn't belong here.
If it removes friction by removing your understanding, it doesn't belong here
either.

## What This Is Not

- Not a product. Not a platform. Not designed to scale to teams.
- Not a pipeline you hand a request to and stop thinking.
- Not a replacement for deep work. It handles the mechanical so you can go deeper.
- Not a one-time build. It evolves — discarding what slows down, absorbing what accelerates.

## The Operating Model

0. **Think first** — write down your own read of the problem (facts, constraints, first guess, open questions), then let the AI fetch live reality and stress-test your framing.
1. **Pick the fewest tools** — choose only what helps from `/engineer`; nothing chains behind your back.
2. **Lock invariants & test scenarios** — agree on the core rules, failure boundaries, and realistic coding mistakes to catch before writing code.
3. **Co-build & verify** — write tests and code over fast hermetic seams, interrogating every unasked assumption at the depth you chose (*Teach*, *Explain*, or *Trust*).
4. **Explain it back** — verify you hold the mental model via a concrete trace and exposed silent assumptions (`first-principles`), find any fuzzy link, and close it.
5. **Keep the harness lean** — prefer existing tools over new ones; cut anything that adds ceremony or trades away understanding.

## The Long Game

The harness is never finished. It is a living system that reflects the current shape of the work.

The goal is not to have more tools. The goal is to need fewer keystrokes, fewer decisions, fewer context switches — and to direct every freed second toward the work that actually matters.
