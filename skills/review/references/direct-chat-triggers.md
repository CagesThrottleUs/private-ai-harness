# Direct Chat Triggers

Moved verbatim from `SKILL.md` (private-ai-harness 5.0.0) to keep the skill
under the 20,000-byte limit Claude Code applies when it re-attaches skills
after compaction. Read it at the step that points here.

| Phrase | Routes to |
|--------|-----------|
| "review my PR" / "review this PR" | `/review pr` |
| "check my tests" / "test quality" | `/review tests` |
| "review my test scenarios" / "check test scenarios" | `/review scenarios` |
| "security review" / "check for vulnerabilities" | `/review security` |
| "language review" / "C++ review" / "Rust review" / "Kotlin review" / "expert review" / "check idioms" | `/review lang` |
| "review the HLD" / "check the design doc" / "review architecture doc" / "validate HLD" | `/review hld` |
| "check linter" / "lint gate" | `/review lint` |
| "full review" / "audit the codebase" | `/review full` |
| "review everything" / "full suite" | `/review all` |
| "review auto" / "choose reviewers for this codebase" / "review my codebase and pick agents" | `/review auto` |
