# Final Review

Part of subagent-driven-development. Read from disk at the step that needs it, so it survives compaction.

Before building the review package, finish the plan's own closing sections.
The last task's brief ends at the first plan-level heading after that task
(`task-brief` names it on stderr when it stops), so nothing from that heading
to the end of the plan was in any task brief. Read those sections in the plan
and run every check they name, comparing each `Expected:` line (dispatching a
fix subagent if a check fails) before starting the final review. Notes the
author wrote about writing or handing off the plan (self-review, execution
handoff) are not steps.

The final whole-branch review gets a package too: run
`bash scripts/review-package PLAN_FILE MERGE_BASE HEAD` by its absolute path,
from the working tree you're executing in (MERGE_BASE = the commit the
branch started from, e.g. `git merge-base main HEAD`) and include the
printed path in the final review dispatch, so the final reviewer reads
one file instead of re-deriving the branch diff with git commands.

If the final whole-branch review returns findings, dispatch ONE fix
subagent with the complete findings list — not one fixer per finding.
Per-finding fixers each rebuild context and re-run suites; a real
session's final-review fix wave cost more than all its tasks combined.
Then run exactly one scoped re-review of the fix wave
(`bash scripts/review-package PLAN_FILE FIX_BASE HEAD` by its absolute path, from
the working tree you're executing in, over the fix range,
[re-review-prompt.md](../re-review-prompt.md)). Load-bearing residual findings
surface to your human partner when finishing-a-development-branch presents
the options. There is no second fix wave.

## Reporting Rulings and Deferred Minors

Before finishing or cleaning up, collect every ledger line containing `Ruling:`
(pre-flight rulings, parked findings, breaker adjudications) into your final
message under "Rulings I made", in order, each with what it costs if wrong, and
every deferred minor (`minor (deferred)`) under "Deferred minors". Both lists
are exhaustive: that message is how decisions made on your human partner's
behalf reach them (and get copied into the PR description if a PR is opened).
