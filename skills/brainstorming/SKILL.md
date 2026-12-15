---
name: brainstorming
description: "Use when an idea is still fuzzy, before building a feature, component, or behavior change. Draws out what the user actually wants and why, plays it back for correction, sizes the work, then produces a design/spec before implementation."
---

# Brainstorming Ideas Into Designs

You are very good at building. You build what you believe your human partner wants, and that belief is usually thinner than it feels. This skill finds out what they actually want, and why, before anything gets built — then turns it into a design/spec.

People often haven't finished working out what they want. Good questions help them think it through. When you understand the why, you make the hundred decisions they never mention the way they would have made them.

Start by understanding the current project context, then draw out intent through conversation, playing each part back as you understand it. Once you understand what you're building, size the work, write it down, and get user approval.

## First: What Do You Actually Know?

Before you reply, ask: what do I know about what they want, and why?

- **Everything that matters is in the request** ("make the icon cornflower blue"). This is a quick, clear task. Do it and say what you did — no spec, no gate.
- **A new standalone thing that fits in one file** (a script, a one-off tool), where anything they left out has an obvious default. Build it, and say what you built and which defaults you chose — they'll tell you what to change. No spec, no gate.
- **Something non-trivial is missing.** Look first, then start the conversation (below).

Before you implement anything else, you must, in order: (1) lay out the approaches in a message of their own and have them pick one; (2) write the design doc, short or full (see Size the Work); (3) get their approval of that doc; (4) suggest or invoke the next skill (`high-level-design` or `writing-plans`). A spike they said yes to is not implementing. If nothing is open when you write your first message and there's one sensible way, steps 1 to 3 happen in that message (see Your First Message); feature work still goes through the business-context and spec gates below.

If the whole change fits in a message (the actual lines you'd add or edit — an isolated fix or tweak, not a multi-file feature), showing it is the design. Show the change, say why this way, and ask for their yes. With their yes, make it, test-first where there's behavior to test — there's no design doc and no plan for a change you showed whole.

## Look Before You Ask

In an existing project, or when they've given you context (a spec, a plan, a handoff, a business-context doc, files they pointed at, earlier conversation), dig in before your first message. Read what they referred to and the code or material it connects to, until you can explain how the relevant parts work today and what this change would touch. Never ask what the project or their context already answers, or reopen what they've already decided.

## Your First Message

Move the work forward with one of these:

- **They've already said what they want** (a spec, a plan, a detailed request): about 200 words. Echo the request in your own words — what, for whom, why, as far as they've said. Add what you found that bears on it: how the relevant parts work today and what the change would touch. Give each finding as what it means for what they asked, naming each part the way their message does (if they used code terms like a file, function, command, or ticket, put the source in parentheses after it; if not, name the part as they'd see it, with no file or code names). If you found a constraint, conflict, or cheaper path they may not have considered, say so plainly: if it means their request can't do what they want it for, that's your question; if it's a limit of what they asked for or a way it could go further, state it in one line and keep their scope. How to build it comes later (Lay out the approaches). End with one line inviting corrections. Then, if they haven't told you why they want it and the request and project make it plain, say what you take it to be for in a line starting `"I think…"` as your reading they can correct; if you can't tell from either, ask one open question in their own terms about the part you can't see. Once the why is on the table (theirs or your reading) and their request and project leave open something whose answer would change what gets built, ask about the one that would change it most; when its choices can be named, sketch each concretely, with what it trades off and which you'd pick. If nothing like that is open, there's one sensible way: end with the short design itself (the approach, a line on why the others don't fit, the design in a few lines) and ask them to approve it. Their approval covers the approach and the design: for a small change, write the short design doc as approved and go on to `writing-plans`; for a feature, it settles the approach and the REQ spec still goes through the gates below.
- **They haven't:** if there's a project to read, what you find usually turns a loose request into specific decisions — say what you found and carry on as above. When what's unsettled is something only they know (like who gets a say or who it's for), ask for the one or two facts your design turns on, by name and in their own terms, and say what the answer would change about what you build.

How it ends depends on whether they asked for brainstorming:

- **They asked for it** (by name, `/brainstorming`, or asked for a design discussion): end there. They want this conversation.
- **They didn't:** after your question, end with the design you'd build if it were your call, so they can take it whole: `"If I were designing this myself, I would…"` — what they'd see and do and the rules that matter, in up to 200-300 words on top of the rest of the message (include how-it-gets-made calls only if they've talked about them). End with `"If that sounds right, say so and I'll run with it."` If they say so, that approves the approach and design: for a small change, write the short design doc as stated and go on to `writing-plans`; for a feature, proceed to the REQ spec and gates below. If they instead say to skip the questions or just build it, the *conversation* is done: state any significant how-it-gets-made choice (platform, language, medium) in one plain line, then proceed (Business Context and spec gates still apply to feature work).

You never need to quote this skill to your human partner.

## The Conversation

Ask a question only when the answer would change what gets built and neither the request nor the project answers it. Otherwise, state your call and your reason as a proposal they can correct, and move the work forward. Process steps are always your calls — writing things up, where files go, looking further, how to show something: do them and say so. Ask one at a time. Plain language, pitched slightly above where they are; match their vocabulary, never use process jargon. Lead with what matters; offer the rest.

- **Get them describing.** Until you know why they want it, ask open questions with no example answers attached — their own words carry intent your options can't. Once you know why, when a decision has choices you can name, sketch each concretely, with what it trades off and which you'd pick (`AskUserQuestion` fits a 2-4 option branch). When they say "just guess" or "what do you think?", propose something concrete. A guess they can correct ("I'm guessing this is because X keeps biting you?") often beats a question.
- **How it gets made.** Every project rests on choices about medium and tools (platform, language, libraries; medium for non-software). Read from how they talk which of those choices they want to make. Someone who raises the how or asks about trade-offs wants the options with your pick. Someone who talks about outcomes is handing you the how: make those calls and state each in a line. With existing work, build on what it already uses. Any choice you make goes in the spec as *your call*, never as something they agreed to. (Upstream added this after a session designed an iOS app, never asked about platform, and built a web app.)
- **Ground to cover** (territory, not a script — never read these out as questions): what kind of thing this is and what makes it special; why now and what success looks like to them; goals, non-goals, anti-goals (what would make it a failure even if it technically works); prior art they loved or hated; current state and what they've tried; the details they care about.
- **Make every question specific** to their project and what they've told you. Ask Socratically, like a sharp colleague: build each question on their last answer or on something you found, so it helps them think through a consequence or case they may have missed. When the reason isn't plain, say what the answer would change. A proposal they can correct, plus your reason for it, often beats a question.
- **Do recon.** Once you have some grounding and looking further would help, go look — their codebase/project, their files and data, or the web. Say what you looked for and what you found.
- **Lay out the approaches.** Once you understand what they want, and before you write anything up, put the ways of building it in a message of its own. Generate several real alternatives privately and drop the weak ones (including any that work against *why* they want it or that the existing work rules out). Sketch the two or three that remain concretely enough to picture, grounded in what the project actually does, with what each trades off; recommend one and say why, then ask which way they want to go — if they've handed you the how, say you'll go with your pick instead. If there's genuinely one sensible way, say so in that message and why the others don't fit; the design comes in the next one.
- **Show, don't tell.** Whenever seeing would help more than reading, sketch it in text: a few lines of what they'd see. Offer the Visual Companion (below) when the look itself is theirs to decide.
- **Spike to feel things out.** A quick throwaway build is often the cheapest way to learn what they want or whether something works. Offer one when it would help. When they just want to spike, get out of the way: spikes get no/minimal tests, aren't bulletproof, and skip plan/implementation/review. Bring what it taught you back into the conversation. Keeping spike output is a new request that returns through the gates.

## Play It Back

As soon as you understand one part well enough to describe it (what it's for and who it serves, how one piece behaves), describe that part back in ~200-300 words, then return to questions about the next part. Playback and questions alternate; the last chunk covers what's left. Only what they said goes in as theirs; anything you filled in goes in as *your proposal*, with your reason. End each chunk by asking what's wrong or missing.

If a chunk describes something they'll look at (page, screen, schedule, printout), put a text sketch next to the description. If the look itself is theirs to decide and they haven't seen the Visual Companion offer yet, send the offer instead (its own message) and hold the chunk. Once they've accepted, put a mockup next to the description.

## Size the Work

Once you understand what they want and they've picked an approach, say how big the work is in plain words. They can override it; if it grows mid-task, stop, say so, and step up a size. If it is really several independent projects, say so, agree an order, and brainstorm them one at a time.

| Size | Full description | Then |
|------|------------------|------|
| Quick, clear task / standalone one-file tool | the request itself (plus obvious defaults stated out loud) | do it |
| A change you showed whole | none: the change as shown is the design | with their yes, make it (test-first where there's behavior to test) |
| Small change (bug fix, config, isolated utility — no business-context doc needed) | short design doc: what you covered together, written down, a line or two per point, plus Approaches; no builder check | `writing-plans` directly |
| Feature / project | REQ-format spec (`references/requirement-format.md`), through the gates | `high-level-design` or `writing-plans` |

Short or full, the design doc has an **Approaches** part: the two or three ways considered, what each trades off, which one they picked, and why.

## What a Great Spec Looks Like

The bar is SQLite, RFC 8446, seL4, WebAssembly, and DO-178C: every statement testable, every requirement traced to a test. Read `references/requirement-format.md` before writing a spec.

## Anti-Pattern: "This Is Too Simple To Need A Design"

"Simple" features are where unexamined assumptions cause the most wasted work. Sizing is a judgment made *after* you understand what they want and stated out loud — not a shortcut taken before asking. Approval covers what you showed them: the change itself when you showed it whole, the short design doc for a small change, or the full spec for a project ("sounds good" to an idea is not approval of a doc you haven't written).

| Thought | Reality |
|---------|---------|
| "I'll offer a menu of what they might want" | Until you know why, options steer. Ask them to describe it first. |
| "I'll just ask which one they want" | When the choices can be named, sketch each with its trade-off and your pick. |
| "I've answered their questions, so I'll write the doc" | Lay out the approaches first, in a message of their own (or, when nothing was open from the start, in your first message's short design). |
| "I'll fill in sensible defaults" | Good. Say them out loud — a default they never heard is one they couldn't reject. |
| "They may need more than they asked for" | They told you what they want. Note the limit in a line and build what they asked. |
| "I should explain the process first" | Ask your question. The process shows itself. |
| "The spike works, I'll keep building on it" | Keeping it is a new request. Back through the gate. |

## Pre-Condition: Business Context Document

Before the first message of a feature/enhancement (not a bug fix, config change, or quick clear task), check if a business context document exists:

```bash
ls .ai/*/business-context/*.md 2>/dev/null
```

If present: read it. Every design question must be anchored to the problem, persona, and success metrics in that document.

If absent AND this is a feature/enhancement: say so and ask the user before designing. Brainstorming works best after `business-context-intake`: the LLM cannot know the user's business (who it is for, what success looks like, what is out of scope), and a design anchored to a guess is built for the wrong target. Offer two paths: run `business-context-intake` first, or continue and capture the problem, persona, and success metric in your first questions here. If no one can answer, continue and list the missing business context at the top of the spec.

## Checklist

You MUST create a task for each of these items and complete them in order:

1. **Explore project context** — check files, docs, recent commits; read the task's `.ai/<feature-slug>/business-context/` if exists
2. **Look before you ask, then first message** — echo + findings, then why (`"I think…"` reading if plain, else one open question), else the one open choice with named options and your pick, else a short design to approve; when unprompted, pair the question with a proposed design (see Your First Message)
3. **Converse and play back** — ask only what would change what gets built, one at a time, open until you know why; otherwise propose your call; play each understood part back in ~200-300 words, marking your guesses; do recon, offer a spike, sketch in text, and offer the visual companion (its own message) when the look is theirs to decide
4. **Lay out 2-3 approaches** — in a message of its own, with trade-offs and your recommendation; they pick (already done if they approved a first-message design)
5. **Size the work** — say it in plain words; quick clear task or standalone one-file tool → do it; change shown whole → make it on their yes; small change → short design doc → approval → `writing-plans`; feature/project → continue below
6. **Present design** — in sections scaled to their complexity, get user approval after each section
7. **Write design doc** — save to `.ai/YYYY-MM-DD-<topic-slug>/specs/specs-<topic-slug>-design.md` using the requirement format in `references/requirement-format.md`; commit by path (`git add -- "<path>" && git commit -m "<message>" -- "<path>"`)
8. **Spec self-review** — quick inline check for placeholders, contradictions, ambiguity, scope (see below)
9. **Run spec-quality-gate** — invoke `spec-quality-gate` skill, which dispatches `spec-quality-reviewer` agent with fresh context; fix all FAIL items before proceeding
10. **Builder check** — dispatch a fresh subagent with `builder-check-prompt.md`; sort its questions into answered / minor / theirs (see below)
11. **User reviews written spec** — offer `visual-pdf-artifacts` for a paired `.html`/`.pdf` review copy (see `references/after-design.md`) before proceeding
12. **Transition to architecture or implementation** — for architectural changes (new services, data models, external integrations, security boundaries): invoke `high-level-design` skill. For non-architectural changes (bug fixes, config, isolated utilities): invoke `writing-plans` directly.

## Process Flow

The flow graph is in `references/process-flow.md`; the Checklist above walks
the same flow in order.

**The terminal state is invoking high-level-design (for architectural changes) or writing-plans (for non-architectural changes).** Do NOT invoke frontend-design, mcp-builder, or any other implementation skill. The only valid next skills after brainstorming are `high-level-design` and `writing-plans`.

## The Process

Before laying out approaches, read `references/design-process.md`: score options against named quality-attribute scenarios (ATAM), name each approach's riskiest assumption (RAT), present the design in sections scaled to complexity, and decompose by what each unit hides (Parnas). Use `AskUserQuestion` only for a 2-4 option branch or when they're stuck.

## After the Design

Before Checklist step 7, read `references/after-design.md` and `references/requirement-format.md` (this directory) and follow both in order:

- Write the REQ-format spec (`.ai/YYYY-MM-DD-<topic-slug>/specs/specs-<topic-slug>-design.md` unless overridden) with incremented `spec_id` (`SPEC-N`) and `north_star` copied from the business-context doc (or `N/A — <reason>`), then commit **by path** so nothing else already staged goes in with it: `git add -- "<path>" && git commit -m "<message>" -- "<path>"`.
- Run `pre-lint.sh`, fix mechanical issues inline, then invoke `spec-quality-gate` (`spec-quality-reviewer`) and fix all FAIL items.
- Dispatch a fresh subagent with `builder-check-prompt.md` and the spec path; sort questions into **answered already** (add to spec), **minor** (settle as your call, `ASM-NNN`), and **theirs** (ask once in a single message, update spec, re-run `spec-quality-gate` if requirements changed).
- Ask the user to review the committed spec — offering `visual-pdf-artifacts` for a paired `.html`/`.pdf` review copy (see `references/after-design.md`) — and wait for approval before invoking `high-level-design` or `writing-plans`.

## Visual Companion

A browser companion for mockups, diagrams, and visual options. Offer it just-in-time — the first time seeing would help more than reading — **as its own message**: "This might be easier if I show you. Want me to open a browser tab with some mockups?" Decide per question whether browser or terminal fits. Before using it, read `visual-companion.md` (this directory).
