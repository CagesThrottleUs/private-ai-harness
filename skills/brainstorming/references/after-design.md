# After the Design

Part of the brainstorming skill: writing and committing the spec, running `spec-quality-gate` and the builder check, and getting user review before moving to `high-level-design` or `writing-plans`. Read from disk at Checklist step 7 so it survives compaction.

## Documentation

- Write the validated design (spec) to `.ai/YYYY-MM-DD-<topic-slug>/specs/specs-<topic-slug>-design.md` (user preferences for spec location override this default)
- Use `references/requirement-format.md` — every statement is a `REQ-NNN` with measurable acceptance criteria
- Pick `spec_id` by checking `grep -h '^spec_id:' .ai/*/specs/*.md 2>/dev/null` for the highest existing `SPEC-N` and incrementing; use `SPEC-1` if none exist
- Set `north_star` by copying the one north-star metric (and target) verbatim from the business-context doc read in the Pre-Condition gate. If this is a bug fix / config change with no business-context doc, set it to `N/A — <reason>`. This value threads forward into the plan's Global Constraints and the PR body — do not leave it blank.
- Commit the design document by path so nothing else already staged goes in with it: `git add -- "<path>" && git commit -m "<message>" -- "<path>"`

## Requirement Format, Quality Rules, and Spec Self-Review

Read `references/requirement-format.md` before writing the spec and follow it exactly — it is not optional. Run its self-review checklist (starting with `pre-lint.sh`) before the gate.

Fix inline, then invoke `spec-quality-gate` skill (which dispatches `spec-quality-reviewer` agent) for the formal pass. The agent still owns judgment calls the script can't make (2b/2c/2d, 3a-3d, north star) — the pre-lint only removes the mechanical failures that would otherwise cost a full round-trip for a typo-class issue.

## Builder Check

After `spec-quality-gate` passes, dispatch a fresh subagent with `builder-check-prompt.md` (in `skills/brainstorming/`) and the spec path; domain is usually "software engineer". It reads the spec as the person who must plan from it and lists what they'd still need to ask. When you tell the user you're writing it up, say a reviewer will read it first and you may come back once with a few questions. Don't hand over the spec until the check is back. Sort its questions into three piles:

- **Answered already** by the conversation or project: put the answer in the spec (as a REQ/AC/assumption — keep the format and re-run `pre-lint.sh`).
- **Minor:** a sensible builder could settle it without changing what gets built. Settle it yourself and mark it in the spec as your call (e.g. an `ASM-NNN` row).
- **Theirs:** only the user can answer it and the answer changes what gets built.

Bring the "theirs" pile in one message, most important first. Update the spec with their answers, re-run `spec-quality-gate` if requirements changed, then hand it over with a short list of the calls you made so they can check those while reading. That is the only round of questions the check produces. Without a subagent tool, read the spec as that builder yourself.

## User Review Gate

After the spec review loop passes, offer/use `visual-pdf-artifacts` (Editorial Letter/A4 mode for REQ specs; 16:9 deck for design pitches) to pair the committed Markdown spec with an annotation-ready `<spec-basename>.html` + `<spec-basename>.pdf` for human review, then ask the user to review:

> "Spec written and committed to `<path>` (paired visual PDF at `<pdf-path>`). Please review it — you can reply here or add comments directly in Acrobat — and let me know if you want to make any changes before we start writing out the implementation plan."

Wait for the user's response. If they add Acrobat comments, run `visual-pdf-artifacts`'s comment-extraction loop, regenerate the PDF in-place, sync the changes into the paired `.md` spec, and re-run the spec review loop if requirements changed. Only proceed once the user approves.

## Implementation Handoff

- For architectural changes (new services, data models, external integrations, security boundaries): invoke `high-level-design` skill. It produces C4 diagrams, technology selection records, threat model, failure modes, capacity planning, and ADRs before `writing-plans` activates.
- For non-architectural changes (bug fixes, config, isolated utilities): invoke `writing-plans` directly.
