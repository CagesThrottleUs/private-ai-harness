# private-ai-harness

Personal Claude Code + Codex + GitHub Copilot harness. One shared skill tree,
full stack: Karpathy guidelines, commit discipline, parallel agent patterns,
TDD workflows, systematic debugging, code review, and caveman mode.

Not a product, and not a pipeline: a catalogue of tools you pick from. Browse
it with `/engineer`, or read [`skills/engineer/catalogue.md`](skills/engineer/catalogue.md).
See [PHILOSOPHY.md](PHILOSOPHY.md) for why.

---

## What's inside

| Directory | Contents |
|-----------|----------|
| `skills/` | Shared skills loaded into Claude Code and Codex; the `skills/*/SKILL.md` layout is also GitHub's native Agent Skills convention, so Copilot discovers it unmodified |
| `skills/engineer/catalogue.md` | The tool catalogue: every skill and subagent grouped by job. Start here |
| `agents/` | Canonical reviewer prompts used directly by Claude and adapted to Codex custom agents, opencode subagents, and Copilot agent skills |
| `scripts/` | Shared installer, Codex installer/adapter, opencode installer/adapter, Copilot installer/adapter, and `commit-msg.sh` hook |
| `.claude-plugin/` | Claude Code manifest and local marketplace |
| `.codex-plugin/` | Native Codex plugin manifest |

### Skills

Use `/<name>` in Claude Code. In Codex, mention `$<name>` or choose the skill
from `/skills`; installed plugin UIs may show the `private-ai-harness:` prefix.

| Skill | Trigger | Purpose |
|-------|---------|---------|
| `android-advisor` | `/android-advisor` | First `domain-overlay` instance — routes overlapping installed Android/Kotlin/Compose/KMP global skills to a single winner per sub-task with a stated tie-break reason; `/engineer` consults it first on Android work |
| `brainstorming` | `/brainstorming` | Draw out what the user wants and why (open-question first message, play-back, sizing), then design/spec before implementing |
| `business-context-intake` | `/business-context-intake` | Before brainstorming — captures user problem, JTBD, measurable success metrics, compliance constraints, non-goals; best before design (advice, not a gate) |
| `caveman` | `/caveman` | 75% token reduction, full technical accuracy |
| `code-documentation` | `/code-documentation` | Spec-traceable docs at authorship time |
| `commit-discipline` | `/commit-discipline` | Conventional Commits + micro-commit rules |
| `design-principles` | `/design-principles` | DRY, KISS, YAGNI, SOLID, GoF patterns — planning and review lens |
| `dispatching-parallel-agents` | `/dispatching-parallel-agents` | Parallel agent patterns for independent tasks |
| `domain-overlay` | `/domain-overlay` | Pattern for a precedence+ordering layer over overlapping externally-installed global skills in one tech domain; `/engineer` consults the matching `<domain>-advisor` first |
| `executing-plans` | `/executing-plans` | Structured plan execution with checkpoints |
| `ci-pipeline-setup` | `/ci-pipeline-setup` | After worktree creation — platform-agnostic pipeline spec + config for GitHub Actions/GitLab CI/Jenkins/CircleCI/Azure DevOps/Bitbucket |
| `deployment-workflow` | `/deployment-workflow` | Before PR deployment-ready — deployment strategy, zero-downtime migration checklist, rollback procedure, smoke tests, release notes |
| `api-contract-first` | `/api-contract-first` | Before any handler/gRPC implementation — OpenAPI 3.1 or .proto spec, Spectral linting, Prism mock server, CI lint job; hard gate before handler code |
| `e2e-testing` | `/e2e-testing` | Before finishing a user-facing feature — Playwright POM + auth fixtures + semantic locators + CI post-deploy E2E job against staging |
| `load-testing` | `/load-testing` | Before finishing a feature with NFR targets — k6 smoke/load/stress/spike/soak scripts with thresholds tied to spec NFRs, CI performance job |
| `integration-testing` | `/integration-testing` | During TDD GREEN for components with external I/O — Testcontainers (real DB/queue/cache), transaction rollback isolation, factory pattern, Pact contract tests |
| `property-based-testing` | `/property-based-testing` | During TDD's white-box pass for invariant-bearing functions (round-trip, idempotence, algebraic law) — generates Hypothesis/fast-check/jqwik/proptest tests instead of hand-picked examples |
| `formal-verification` | `/formal-verification` | Risk-gated critical-core proof (crypto, auth/authz, money, consensus, `unsafe`) in a language with a verifier — full-deductive (Rust/Verus, Dafny, Ada/SPARK, C/Frama-C, Java/OpenJML) or bounded (C++/CBMC·ESBMC); escalates a property-based invariant to a machine-checked contract, web-confirms the toolchain, falls back to `property-based-testing` when no verifier exists; runs `formal-verification-reviewer` |
| `observability-standards` | `/observability-standards` | After first API endpoint — OTel structured logging, golden signal metrics, SLO doc, alert rules, per-alert runbooks |
| `github-workflows` | `/github-workflows` | GH Actions and PR workflow patterns |
| `high-level-design` | `/high-level-design` | After spec-quality-gate — C4 diagrams, tech selection, STRIDE threat model, failure modes, capacity planning, ADRs |
| `first-principles` | always on | Universal reasoning & meta-learning rules: constraints + breaking counterfactuals before verdicts, derived vs contingent live grounding, zero-analogy causal Feynman models, and no execution before confirmation (`ponytail` for code); embedded in every host's global guidance |
| `research-hygiene` | always on | Anti-search-smuggling rules: no guessed values in search queries, sample before concluding, report every query; embedded in every host's global guidance |
| `pr-creator` | `/pr-creator` | Draft and open PRs with compliant messages |
| `pr-review-non-negotiables` | reference only | Global tool-agnostic review checklist (backward compat, migration, perf, reuse, testing, security, why/ROI, UX, determinism, over/underengineering, compatibility matrix); referenced from user-global CLAUDE.md so it applies to every reviewer in every repo |
| `prefer-deterministic-over-ai` | `/prefer-deterministic-over-ai` | Reach for grep/ast before LLM |
| `giving-code-review` | `/giving-code-review` | Act as reviewer via `gh` on someone else's PR, or self-review your own first — explains the change first (concepts and architecture), reviews directly and dispatches targeted independent subagent(s) sized to diff risk instead of fanning out on every PR size, then drafts per-file PR comments graded blocker→low by dimension with concrete impact + why and an approve/request-changes verdict; doubled rigor + trust-but-verify in self-review mode |
| `receiving-code-review` | `/receiving-code-review` | How to act on review feedback — verify before implementing, propagate the fix to every sibling occurrence and analogous path (CLI vs MCP, primary vs fallback), every call site of a changed shared helper, plus a determinism check on new concurrency; then a Proportionality Gate — simpler fix or a follow-up ticket, not a maximal rewrite |
| `closing-review-loops` | `/closing-review-loops` | Close a review round to zero negotiable rounds — batch findings, fix once, internal self-review clean before re-triggering any external reviewer, push once; re-checks cumulative size/cohesion every round and reports a commits/LOC receipt |
| `requesting-code-review` | `/requesting-code-review` | How to request a review; gates external re-trigger on `closing-review-loops` |
| `review` | `/review`, `/review auto` | Multi-dimension review; auto lists every reviewer and its purpose, selects relevant agents and codebase/diff scopes, and reports skipped agents without changing `/review all` |
| `sound-toggle` | `/sound-toggle` | Toggle, mute, unmute, or check harness hook audio (`assets/sounds/` via `~/.private-ai-harness/beep-disabled`) across Claude Code, Copilot CLI, Codex, and opencode |
| `feature-flags` | `/feature-flags` | For gradual rollout/A/B test/kill switch — OpenFeature SDK, naming conventions, flag registry, CI hygiene |
| `infrastructure-as-code` | `/infrastructure-as-code` | When feature needs new infrastructure — Terraform/Pulumi with pinned versions, remote state, environment separation, tfsec CI |
| `database-erd` | `/database-erd` | During HLD or writing-plans for DB changes — Mermaid erDiagram with entities, FKs, cardinality, index strategy |
| `visual-regression` | `/visual-regression` | For UI features — Playwright toHaveScreenshot(), animations disabled, baselines in git, pinned Docker CI |
| `chaos-engineering` | `/chaos-engineering` | For resilience NFR services — k6 fault injection, Toxiproxy network faults, steady state hypothesis, CI chaos job |
| `deterministic-simulation-testing` | `/deterministic-simulation-testing` | For concurrent/distributed components — seeded, replayable fault injection (TigerBeetle VOPR / FoundationDB style) so a failing multi-fault interleaving reproduces exactly from its seed |
| `incident-response` | `/incident-response` | For production services — severity matrix, IC role, postmortem template (Google SRE standard), MTTD/MTTR targets |
| `delivery-metrics` | `/delivery-metrics` | Score the harness's own delivery — DORA four keys + reliability and Flow Framework flow efficiency, derived from manifest phase timestamps + cost-ledger; never fabricates failure-dependent keys; runs `delivery-metrics-reviewer` |
| `onboarding-guide` | `/onboarding-guide` | On first production release — synthesizes HLD, ADRs, OpenAPI, SLOs into wiki/ONBOARDING.md with 8 required sections |
| `outcome-review` | `/outcome-review` | After ship (and at HEART-aligned checkpoints) — measures north-star + input metrics vs target with cited sources, renders persevere/iterate/kill, feeds the portfolio; rejects fabricated numbers; closes the measurement loop |
| `dast-testing` | `/dast-testing` | DAST for externally-facing services — ZAP baseline (PRs), API scan (staging), Nuclei, SARIF to Security tab, fails on HIGH |
| `api-versioning` | `/api-versioning` | For externally-facing APIs — versioning strategy ADR, breaking change policy, Sunset headers, migration guide template, CI oasdiff breaking change detection |
| `sequence-diagram` | `/sequence-diagram` | During HLD §5 or writing-plans for 3+ component flows — Mermaid sequenceDiagram with auth, error paths, sync/async, retry; runs `sequence-diagram-reviewer` |
| `portfolio-management` | `/portfolio-management` | Layer above one epic — SAFe Portfolio Kanban, WSJF ranking, WIP limits (Little's Law), cross-epic dependency DAG, OKR linkage; proposes the next epic to start; runs `portfolio-reviewer` |
| `service-scaffolding` | `/service-scaffolding` | Golden-path scaffold for a NEW service (CNCF Platform Eng L3) — CI, observability, contract stub, tests, runbook, resource limits, catalog entry, scorecard from birth; runs `service-scaffolding-reviewer` |
| `spec-quality-gate` | `/spec-quality-gate` | Gate on spec completeness before coding — zero-cost `pre-lint.sh` format check (incl. required `north_star` field) runs before the Opus reviewer |
| `subagent-driven-development` | `/subagent-driven-development` | Orchestrate subagents for implementation |
| `systematic-debugging` | `/systematic-debugging` | Scientific debugging with condition-based waiting |
| `teacher` | `/teacher` | Learning track, separate from build work, that checks and deepens your own understanding — evidence-maps actual vs. ideal solution (cited, no hand-waving), Socratic-questions the drift without ever stating the fix, assigns near/far transfer exercises, grades on return, logs for spaced re-quizzing |
| `engineer` | `/engineer` | Front door to the tool catalogue — browse it, run a named skill or subagent, or describe a problem and get the fewest fitting tools with a reason each; does only what was asked and suggests next tools instead of chaining |
| `test-driven-development` | `/test-driven-development` | Red-green-refactor TDD loop |
| `git-worktrees` | `/git-worktrees` | Sibling worktree lifecycle (`../<repo>-<slug>`): CoW/cache delta-seeding without mutating `main`, repo-convention commit + build sync, and PR-status donor-safe cleanup |
| `using-superpowers` | `/using-superpowers` | Leverage MCP tools effectively |
| `verification-before-completion` | `/verification-before-completion` | Verify before marking done |
| `visual-pdf-artifacts` | `/visual-pdf-artifacts` | Human-facing specs, architecture reviews, plans, work summaries, comprehension maps, and Feynman explanations as self-contained, closed-loop 16:9 presentation PDFs paired with editable HTML + vector SVG — dynamic per-deck art direction (`impeccable`, `taste-skill`, `emil-design-eng`), intentional 2D canvas density, explicit rationale/assumptions/open decisions, verified by Chrome DOM/SVG/geometry/density/closure gate, Ghostscript visual inspection, and CTM-aware Acrobat comment iteration loop |
| `writing-plans` | `/writing-plans` | Plan documents that agents can execute |
| `writing-skills` | `/writing-skills` | Author new skills |

### Agents

Claude Code exposes agents as `private-ai-harness:<name>`. The Codex installer
generates equivalent `private-ai-harness-<name>` custom agents from the same
Markdown definitions, the opencode installer generates
`private-ai-harness-<name>` subagents the same way, and the Copilot installer
renders each into a `~/.agents/skills/<name>/SKILL.md` Agent Skill — so
reviewer prompts do not drift between hosts.

| Agent | Purpose |
|-------|---------|
| `pr-reviewer` | PR review across code, security, design, completeness, fix-commit regression-test presence, and the global non-negotiables gate |
| `security-reviewer` | Threat modeling, attack surface, auth/authz chains |
| `spec-impl-reviewer` | Verify implementation satisfies each REQ statement |
| `test-quality-reviewer` | Verify tests (incl. property-based) are meaningful, not just annotated |
| `formal-verification-reviewer` | Verify a proof discharges against the live toolchain, no obligation is silently skipped, bounded results don't overclaim, and the specification proven is the correct one |
| `full-project-reviewer` | Holistic audit across quality, security, reliability, performance |
| `language-expert-reviewer` | Language-veteran review: type system, UB, ownership, idioms, concurrency, error handling, stdlib, performance, standard compliance, safety — C++/Rust/Python/TS/Go/Java |
| `business-context-reviewer` | Business context quality gate — problem statement user-focused, JTBD complete, metrics measurable with baselines, compliance explicit, non-goals present, stakeholders mapped |
| `hld-reviewer` | Pre-human HLD quality gate — validates C4 diagrams, STRIDE threat model, failure modes, capacity planning, ADRs, spec coverage, AWS Well-Architected alignment |
| `spec-quality-reviewer` | Spec quality gate — falsifiability, TC coverage, TC honesty, error path ownership, consistency, dependency declaration, ISO 29148 requirements-smell lint (individual + set) against SQLite/RFC/DO-178C standards |
| `plan-reviewer` | Plan quality gate — spec coverage, task granularity, Karpathy anti-patterns, placeholder detection, type consistency, design principles, commit discipline |
| `portfolio-reviewer` | Portfolio Kanban gate — WSJF computed not gut-ranked, WIP limits respected (Little's Law), depends_on a valid DAG, OKR linkage, pull order respects WSJF + dependencies |
| `ci-reviewer` | CI/CD pipeline quality gate — stage completeness, fail-fast ordering, coverage gate, mutation-testing gate, security hygiene, artifact immutability, DORA readiness. Platform-agnostic. |
| `observability-reviewer` | Observability quality gate — OTel logging compliance, golden signal coverage, SLO quality, alert design, runbook completeness, distributed tracing, SLO-to-alert alignment |
| `deployment-reviewer` | Deployment quality gate — rollback procedure, DB migration safety (expand-contract), smoke test coverage, deployment runbook, release notes, strategy-migration alignment |
| `integration-test-reviewer` | Integration test quality gate — no mocks at boundary, test isolation, factory pattern, Testcontainers config, spec AC coverage, contract tests, CI wiring |
| `api-contract-reviewer` | API contract quality gate — completeness, error taxonomy, security, breaking changes, schema quality (money-as-float Critical), REQ coverage, naming conventions |
| `e2e-reviewer` | E2E test quality gate — critical journey coverage, semantic selectors, no hardcoded waits, test independence, POM, auth fixtures, CI integration |
| `load-test-reviewer` | Load test quality gate — NFR-aligned thresholds, smoke test, realistic traffic, test type coverage (soak for availability NFRs), CI against staging |
| `feature-flag-reviewer` | **Sonnet** — Flag gate: naming conventions, registry completeness, CI expired-flag block, safe defaults, cleanup queue |
| `iac-reviewer` | **Sonnet** — IaC gate: versions pinned, remote state+locking, sensitive vars, env separation, tfsec/checkov scan, no secrets in code |
| `service-scaffolding-reviewer` | **Sonnet** — Scaffold completeness gate: CI, observability, contract stub, tests, runbook, resource limits (not unbounded), catalog entry with owner, scorecard all present |
| `database-erd-reviewer` | **Sonnet** — ERD gate: PKs present, FKs valid, crow's foot cardinality, no money-as-float, index strategy, design decisions |
| `visual-regression-reviewer` | **Sonnet** — VRT gate: screenshots on critical pages, animations off, baselines committed, dynamic content masked, pinned Docker CI |
| `chaos-reviewer` | **Sonnet** — Chaos + deterministic-simulation test gate: steady state/hypothesis, scenarios match HLD, thresholds allow degradation, abort criteria, CI on staging, seed reproducibility |
| `incident-response-reviewer` | **Sonnet** — IR docs gate: severity matrix, IC role, 7-section postmortem, MTTD/MTTR, communication templates |
| `production-readiness-reviewer` | PRR gate — SRE Launch Coordination Checklist seven dimensions; accepts a readiness claim only when evidenced (tested rollback, sourced SLO, verified dependency, exercised runbook), not when plausibly written; flags AI-plausible-but-unverified readiness |
| `onboarding-reviewer` | Onboarding guide gate — 8 required sections, executable dev setup, C4 diagram, ADRs, contribution path, actionable ops section |
| `outcome-review-reviewer` | Post-launch outcome gate — every metric measured against a re-runnable source (fabricated = Critical), no premature failure before HEART horizon, decision follows evidence |
| `dast-reviewer` | **Sonnet** — DAST config gate: ZAP baseline on PRs, API scan on staging, HIGH fails CI, SARIF uploaded, auth configured |
| `accessibility-reviewer` | **Sonnet** — Accessibility gate: axe-playwright on critical pages, WCAG 2.1/2.2 AA tags, violations fail CI, exclusions documented |
| `linter-reviewer` | **Sonnet** — Linter gate validator: language detection, correct 2025 tool (Ruff/Biome/golangci-lint/Clippy), zero output, type checker, no new suppressions |
| `delivery-metrics-reviewer` | **Sonnet** — Delivery-metrics honesty gate: DORA bands match 2024 clusters, no fabricated failure-dependent key, flow efficiency formula-correct or withheld, every key cites its source, no delivery metric sold as a business outcome |
| `test-scenario-reviewer` | Pre-code test-scenario gate — REQ→TC traceability, honest kills, level fit, MC/DC on Critical-tier logic, determinism, C/C++ and web hazards; use before writing tests or code for a spec |

### Hooks

Claude Code plays a short sound on `PreToolUse`, `PostToolUse`,
`Notification`, `Stop`, `PreCompact`, and `PermissionRequest` — the same
default beep set shipped by [voicemode](https://github.com/mbailey/voicemode)
(MIT), ported here so it keeps working if that plugin is uninstalled. Codex
maps its single `notify` hook onto the closest event via
`scripts/codex-notify.sh`. Copilot CLI has its own hooks system
(`sessionStart`/`agentStop`/`preToolUse`/`postToolUse`/...; no `preCompact`
event exists) configured via personal hook files in `~/.copilot/hooks/*.json`
— NOT `config.json`, which silently ignores an unrecognized `hooks` key.
`scripts/install/copilot.sh` writes `~/.copilot/hooks/private-ai-harness.json`,
wiring `scripts/copilot-notify.sh` into `SessionStart`/`Stop`/`PreToolUse`/
`PostToolUse` there — without the tool-use pair, the only audible cue all
session is the single Stop beep at the end.

- Script: `scripts/hook-beep.sh`
- Sounds: `assets/sounds/<Event>/default.mp3`, falls back to `assets/sounds/fallback.mp3`
- Toggle on/off anytime:
  - **Copilot CLI (instant, 0 tokens):** `/sound:toggle` (optional: `on`, `off`, `status`)
  - **Claude Code / Codex / opencode:** `/sound-toggle` (optional: `on`, `off`, `status`)
  - **Terminal:** `bash scripts/sound-toggle.sh [toggle|on|off|status]`
  - All three flip the shared sentinel `~/.private-ai-harness/beep-disabled` (or override per-shell with `PAH_BEEP_ENABLED=false`)

### Copilot cache keepalive

Copilot keeps a Claude model's prompt cache for 5 minutes. A message sent after
that rebuilds the whole context at the cache-write price (25× the read price on
Opus). `extensions/private-ai-harness-keepalive/extension.mjs` keeps the cache
warm automatically while you are away:

- **When:** one short message about 30s before the cache expires, whenever the
  main agent is between turns, including while background agents or shells run.
  Expiry, context size, and prices (including Claude 1-hour `cache_write_1h` and
  HydraFusion root vs review phases) come from each call's usage event and
  `session.usage_checkpoint`, so it adapts to every model's cache lifetime.
  Implicit-cache models that do not report `cacheExpiresAt` (Gemini, Grok, MAI)
  use `implicitTtlSeconds` (default 600s; `0` disables).
- **Until:** keepalive spend plus the next keepalive would exceed the smaller of
  your cap (default $1) and what one rebuild would cost extra. Then it compacts
  while the cache is still warm (whenever a rebuild would cost more than
  compacting, including when `capUsd` is `0`) and waits. Your next message resets
  the spend. On an explicit expiry, a keepalive that finds the prompt changed
  (a new canvas, tool, or instruction) rebuilds the cache and is left out of the
  spend once per away period; on an estimated implicit TTL, a cold keepalive
  stops immediately at turn end without auto-compacting a cold cache and pauses
  implicit keepalives for that model in the session (as does a full cold eviction
  inside the implicit window), re-arming only if you lower `implicitTtlSeconds`
  or a later return past the hold window hits warm.
- **Mid-turn:** no message reaches the model while a tool blocks, so a 10-minute
  build would expire the cache. A main-agent pre-tool hook caps sync `bash`
  `initial_wait`, `read_bash` `delay`, and `read_agent` (`wait: true`) `timeout`
  at the time left before expiry minus the lead, and runs a sync `task` subagent
  in background when an explicit cache has under 10 minutes left. The shell keeps
  running; each poll is a cache read instead of a rebuild. GPT's 30-minute cache
  is never capped.
- **`/break:long`:** compact now; keepalives pause until you type again.
- **`/break:exit`:** compact now and, only once that compaction has completed,
  exit Copilot CLI (a graceful shutdown that saves the session). If the
  compaction fails, or if you send a new message while compacting, the exit is
  cancelled and Copilot stays open. Survives extension reloads (such as Copilot
  CLI's hourly managed-settings refresh) via per-session state bound to the
  parent CLI process. Typed mid-turn, it waits for the turn to end.
- **`/compact`:** a successful manual compaction pauses keepalives the same
  way; automatic compactions and keepalive's own compactions don't.
- **`/break:toggle`:** switch cache keepalives and wait capping off or on for
  this session (optional `on` or `off` argument; persists across extension
  reloads).
- **`/break:savings`:** what keepalives saved over the last 30 days (the live
  window), per arm: saved − spent = net, each with the arithmetic behind it
  (returns × average rebuild avoided, keepalives × average cost), and a short
  note on how the figures are calculated.
- **`/break:cleanup`:** show how much disk the event log uses (live window and
  archive). `/break:cleanup --confirm` erases the archive; the live window is
  kept.
- **`/sound:toggle`:** toggle harness hook audio (`assets/sounds/`) off or on
  across all hosts (optional `on`, `off`, or `status`; stays active even when
  `PRIVATE_AI_HARNESS_KEEPALIVE=off`).

Copilot loads plugin extensions from this checkout (entrypoint in
`extensions/private-ai-harness-keepalive/extension.mjs`, modular library under
`extensions/lib/keepalive/`), so there is no install step.
Compaction is skipped when only keepalives ran since the last one (including
your own `/compact`), and never starts while another is running. A slow
compaction is waited out, not failed. If compaction really fails, a timeline
warning (with a beep) asks you to run `/compact`.
Disable with `PRIVATE_AI_HARNESS_KEEPALIVE=off`. Tune with
`PRIVATE_AI_HARNESS_KEEPALIVE_CAP_USD` / `_LEAD_SECONDS` /
`_IMPLICIT_TTL_SECONDS` or `~/.private-ai-harness/keepalive.json`
(`{"capUsd": 1, "leadSeconds": 30, "implicitTtlSeconds": 600}`).
To test on short windows, `_TTL_SECONDS` / `"ttlSeconds": 60` shortens the
cache lifetime the extension assumes (it never lengthens it).
Log: `~/.private-ai-harness/keepalive/`, one JSONL file per UTC day, written by
the shared store in `extensions/lib/event-log.mjs`. Every event carries `ns`,
nanoseconds since 2026-01-01T00:00:00Z (a decimal string), and `at`. `live/`
holds the last 30 days; older days move to `archive/` in `ns` order when a
session starts or a `/break:` command reads the log. The archive keeps the full
history until `/break:cleanup --confirm`. The old single-file log
`~/.private-ai-harness/keepalive.jsonl` is folded in once, without loss.
Selftest:
`node extensions/private-ai-harness-keepalive/extension.mjs --selftest`.

**Measuring savings.** Each away period opens with a `break` event: a
`breakId` that tags every decision until the human returns, plus the arm and
why (`requestedArm`, `armSource`, `coin`), the config hash (`configVersion`)
and the plugin version. Every decision (`send`, `stop`, `missed`, `no-price`,
their shadow forms, and `lapsed` for an expiry that passes while paused or
off) logs the model, cache expiry and input, output, cache-read and
cache-write prices. Each human message sent between turns logs a `return`
event with the first reply's real cache-read/write tokens, cost, model, prices
and the expiry in force, plus the keepalives of the away period. Every finished
compaction logs a `compaction` event with its real cost. The experiment arm is
set per user with `PRIVATE_AI_HARNESS_KEEPALIVE_ARM` or `"arm"` in
`keepalive.json` and fixed when a session joins:

- **`challenger`** (default): keepalives run as described above.
- **`control`**: measures only. The same decisions run in shadow
  (`shadow-send` / `shadow-stop` with estimated cost). Nothing is sent, no
  waits are capped, and nothing is compacted automatically.
- **`random`**: a coin flipped when the session joins picks one of the two;
  the coin is logged.

`node extensions/private-ai-harness-keepalive/extension.mjs --report [--json] [--days N] [file]`
summarizes each arm over the whole log (`--days 30` matches `/break:savings`;
a file argument reads one JSONL file instead). Challenger: rebuilds avoided on warm returns that a
keepalive kept warm, minus real keepalive spend and the cost of the
compactions the stop rule ran. Control: rebuilds paid on
cold returns that the shadow run would have kept warm, minus its estimated
spend (a projection). Both show net per week. Sessions joined before this
version or with a test TTL are left out.

### HUD status line

One status line for Copilot CLI and Claude Code, rendered by
`scripts/hud/statusline.mjs` from the JSON each host pipes to its
`statusLine.command`:

```
opus-5.5 high │ PersonalCode/private-ai-harness │ ⎇ main* │ Create Custom HUD │ 36m
ctx ━━━─────── 33% 329.5k/1.0M │ quota ━━━━━━──── 64% 12800/20000 · 3d │ credits 1325.03
agents ● 1 running · ○ 1 idle · ✓ 1 done
  ├ ● reviewer [explore] ⌂ repo-feat-x 2m
  ├ ○ planner  [task] idle
  └ ✓ probe    [explore] 41s
```

- **Agents:** a summary row of counts by state, then one row per sub-agent
  of this session, background ones included: running ●, idle ○ (waiting
  for a follow-up), done ✓, failed ✗, cancelled ⊘. Names are padded so the
  columns line up; at most 8 rows (`PRIVATE_AI_HARNESS_HUD_MAX_AGENTS`), then
  `+N more`.
  Each agent keeps one colour for its life, assigned in launch order, so
  agents started together never share one; a stopped agent fades to a
  darker shade of its colour.
- **Icons:** `--icons nerd` puts a Codicon (VS Code's icon set, from a Nerd
  Font) on every segment and agent state; `--icons unicode` (default) needs
  no special font; `PRIVATE_AI_HARNESS_HUD_ICONS=nerd|unicode` works too.
  The installers install the icon-only *Symbols Nerd Font* (announced;
  `PAH_NO_NERD_FONT=1` skips it) and switch to `nerd` when it is present;
  add it after your text font, e.g.
  VS Code `"terminal.integrated.fontFamily": "Fira Code, Symbols Nerd Font Mono"`.
  Ghostty bundles the glyphs, so it gets `nerd` without the flag.
  Stopped agents fade after 2 minutes (`PRIVATE_AI_HARNESS_HUD_RECENT_SECONDS`).
- **Copilot:** `extensions/private-ai-harness-hud/extension.mjs`, loaded live
  with the plugin, records agents from `subagent.*` events (a stopped agent
  arrives as `subagent.completed` with `cancelled: true`) and reconciles them
  with `session.rpc.tasks.list()` whenever background tasks change, which
  also catches an idle agent resumed by `write_agent` (a listing never
  downgrades a failed or cancelled agent). It also records the session's
  quota and reasoning effort, which Copilot's stdin lacks.
- **Claude Code:** `hooks/hud.json` runs `scripts/hud/claude-hook.mjs` on
  `SubagentStart`/`SubagentStop`/`Stop` (whose `background_tasks[]` gives the
  runtime's own status) and on the `Agent` tool for the task description.
  Claude's `rate_limits` windows show as `5h` / `7d` meters.
- **Codex and opencode:** not supported. Codex has no command status line
  (only an experimental MCP provider), and opencode v2 status UI is a TUI
  plugin slot.
- **State:** `~/.private-ai-harness/hud/<sessionId>/` (mode 0700, override
  with `PRIVATE_AI_HARNESS_HUD_DIR`): `session.json`, `quota.json` and one
  `agents/<id>.json` per agent. Nothing is shared between sessions, so two
  sessions (even on different accounts) never overwrite each other. Session
  directories idle for 7 days are pruned, and only ones holding nothing but
  those files.
- **Untrusted text:** agent names, branch and folder names, the model and
  the session title are cleaned of escape sequences and control characters
  before printing, so a prompt-injected agent name cannot drive the
  terminal (clipboard writes, extra lines).
- **Worktrees:** the branch follows the git worktree the agent works in,
  not the checkout the shell opened: `⎇ feat/x ⌂ repo-feat-x`. The
  extension reads the working directory off each tool call (`path`,
  `paths`, `cd`, `git -C`) and keeps only worktrees of the same repository.
  Each agent on the agents line carries its own `⌂ <worktree>` tag.
- **Colour:** four visibility tiers. Bold state colour for what to act on
  (ctx %, quota %, running or failed agents); one hue per identity (azure
  model, mint branch, rose title, sand time, coral credits; effort turns
  coral at `xhigh`); the project gets a colour chosen from its name, so
  shells on different projects look different; slate for context
  (labels, quiet agents); dim and faint for structure. No purple: it
  would blend into Copilot's own footer. Hues share one perceived lightness. 24-bit when
  the terminal supports it, then 256 and 16 colours; force with
  `PRIVATE_AI_HARNESS_HUD_COLORS=truecolor|256|16|none`, or `NO_COLOR`.

The installers set `statusLine` through `scripts/install/hud.sh`, keeping
any other custom status line (Claude's own `statusline-command.sh`
included) unless `scripts/install/set-statusline.py --force`. Old HUDs are
retired only once the new one is set, and copilot-hud is only disabled:
uninstall it yourself once no Copilot session is open. Disable with
`PRIVATE_AI_HARNESS_HUD=off`. Errors: `~/.private-ai-harness/hud/errors.jsonl`.
Preview every state in your terminal: `node scripts/hud/statusline.mjs --preview`.
Selftests: `--selftest` on `statusline.mjs`, `claude-hook.mjs`, the extension,
and `scripts/install/set-statusline.py`.

It replaces [`griches/copilot-hud`](https://github.com/griches/copilot-hud),
whose agent-status, cross-session and SDK-rename bugs
([#16](https://github.com/griches/copilot-hud/issues/16),
[#17](https://github.com/griches/copilot-hud/issues/17),
[#18](https://github.com/griches/copilot-hud/issues/18)) stayed unfixed
upstream.

---

## Installation

### Prerequisites

| Dependency | Why |
|------------|-----|
| macOS | scripts assume `zsh`/`bash` |
| [Node.js](https://nodejs.org/) ≥ 18 (≥ 24.15.0 for Context Mode) | `npm`/`npx` for CodeGraph, Context7, claude-mem, skills, and `context-mode` (which uses built-in `node:sqlite`) |
| [Claude Code](https://claude.ai/code) CLI (`claude`) | plugin install, marketplace registration |
| [Codex](https://developers.openai.com/codex/) CLI (`codex`) | Codex plugin install and custom-agent dispatch |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli) (`copilot`) | Copilot agent-skill install and global instructions sync |
| Python ≥ 3.11 | validates and renders Codex custom-agent TOML files and Copilot agent-skill files |
| [GitHub CLI](https://cli.github.com/) (`gh`) | checking upstream skill repos for updates |

### Upstream skills to monitor for updates

These skills are sourced from external repos and may drift from the upstream originals.
Check them periodically with `gh` and sync if they've changed:

| Skill | Upstream | Check command |
|-------|----------|---------------|
| `skills/caveman/SKILL.md` | [emilkowalski/skill](https://github.com/emilkowalski/skill) | `gh repo view emilkowalski/skill` |
| `skills/using-superpowers/SKILL.md` | [obra/superpowers](https://github.com/obra/superpowers) — reviewed against v7.1.0 | `gh api repos/obra/superpowers/tags --jq '.[0].name'` |

### Install every detected host

```bash
bash scripts/install/claude.sh
```

This script installs (in order):

1. **RTK** — Rust Token Killer, token-optimized CLI proxy (`rtk init -g`)
2. **CodeGraph** — AST knowledge graph MCP server (`npm i -g @colbymchenry/codegraph`)
3. **Context7** — live library docs MCP (`npx ctx7 setup`)
4. **claude-mem** — persistent memory MCP (`npx claude-mem install`)
5. **Skills** — `impeccable`, `emilkowalski/skill`, `taste-skill` (`mukul975/Anthropic-Cybersecurity-Skills` is commented out — uncomment in `install/claude.sh` to enable)
6. **Claude plugins** — `code-review`, `code-simplifier`, `skill-creator`, `claude-md-management`, `security-guidance`
7. **LSP plugins** — `clangd-lsp`, `gopls-lsp`, `jdtls-lsp`, `kotlin-lsp`, `rust-analyzer-lsp`, `typescript-lsp`
8. **Understand-Anything** — multimodal analysis plugin (`Lum1104/Understand-Anything`)
9. **FFmpeg** — `brew install ffmpeg` and `brew install ffmpeg-full`
10. **This repo for Claude Code** — registers the harness as a local marketplace and installs it at user scope
11. **This repo for Codex** — registers the same local marketplace, installs the native Codex plugin, generates custom-agent TOML adapters, and synchronizes global Codex guidance
12. **Global Claude guidance** — caveman (output style, default ultra, plus the skill for mid-session level switching), commit discipline, engineering catalogue pointer (re-running removes the pre-6.0 workflow import and retired Karpathy block), first-principles, and research-hygiene blocks
13. **commit-msg hook** — symlinks `scripts/commit-msg.sh` into `.git/hooks/commit-msg`
14. **Android team skills** — Kotlin/Compose/KMP pack (chrisbanes, skydoves testing + performance, rcosteira79, new-silvermoon, aldefy, hamen, Meet-Miyani, Drjacky, ceorkm, baoyu); overlapping on purpose — the `android-advisor` overlay resolves which wins per sub-task
15. **Cost-visibility plugins** — `context-guard` (context budget enforcement, subagent spend tracking) and `claude-context-optimizer` (`/cco*` dashboard, ROI reports, CLAUDE.md bloat audit)
16. **Ponytail** — `DietrichGebert/ponytail`, the YAGNI/lazy-dev ladder plugin (stdlib/native/existing-dependency before new code)
17. **HUD status line** — points `statusLine` in `~/.claude/settings.json` at the harness HUD (see [HUD status line](#hud-status-line)) unless you have another custom one, and removes session-optimizer's `statusline` plugin it supersedes
18. **Context Mode** — [`mksglu/context-mode`](https://github.com/mksglu/context-mode), local sandboxed tool-output compression (MCP, hooks, `/ctx-*` skills; requires Node.js ≥ 24.15.0) via Claude Code's plugin marketplace (and Codex's plugin + hook trust in step 11)

Host-specific steps are skipped when their CLI is not installed. GitHub
Copilot is not chained into this script — run `bash scripts/install/copilot.sh`
separately (see below).

### Codex-only install

```bash
bash scripts/install/codex.sh
```

Pass `--no-global-guidance` to install only the plugin and custom agents. The
installer uses `$CODEX_HOME` when set, otherwise `~/.codex`, and keeps the
existing Claude agent files as the single source of truth. It also wires
`scripts/codex-notify.sh` into `config.toml`'s `notify` key so Codex plays the
same sounds as Claude Code (`scripts/hook-beep.sh` / `assets/sounds/`) — Codex
has only one notify hook (turn-complete), not Claude's per-event hooks, so all
event types collapse onto `Stop`/`Notification`.

Also registers the `DietrichGebert/ponytail` marketplace and installs the
ponytail plugin (`codex plugin add ponytail@ponytail`) — same YAGNI/lazy-dev
ladder as the Claude Code install — and installs
[`mksglu/context-mode`](https://github.com/mksglu/context-mode) (`codex plugin
marketplace add mksglu/context-mode`, `codex plugin add
context-mode@context-mode`, plus `npm install -g context-mode` and
`context-mode setup --yes --agents codex` to trust the plugin hooks when
Node.js ≥ 24.15.0 is present).

After installation, start a new Codex session and open `/plugins`. Use `/agent`
to inspect reviewer agents.

### opencode-only install

```bash
bash scripts/install/opencode.sh
```

opencode's skill format is identical to Claude Code's (SKILL.md works
unmodified), so this symlinks the repo's `skills/` directory straight into
`~/.config/opencode/skills/` — every private-ai-harness skill auto-invokes
natively, no adapter needed. It also registers Context7 via `opencode mcp
add`, installs `rtk`/`ffmpeg`, drops a sound-notify plugin
(`scripts/opencode-notify-plugin.js`) into opencode's auto-loaded
`plugin/` directory (reusing `hook-beep.sh` + `assets/sounds/`), installs the
`commit-msg` git hook, and appends global guidance to opencode's `AGENTS.md`.
Reviewer agents (`agents/*.md`) are adapted by
`scripts/install-opencode-agents.py` into opencode subagents in
`~/.config/opencode/agents/`, named `private-ai-harness-<name>`; they inherit
the invoking primary agent's model and permissions (`mode: subagent`, no
`model` key) and are dispatched via the Task tool or @mention. Claude/Codex's
plugin marketplace, LSP servers, Android skill pack, and cost-visibility
plugins have no opencode equivalent and are skipped with a warning. It also
clones `DietrichGebert/ponytail`, symlinks its six `skills/` into the same
global skill dir, and registers `@dietrichgebert/ponytail` in the `plugin`
array of `~/.config/opencode/opencode.json` (opencode's global config, loaded
the same way as a project's `opencode.json`). When Node.js ≥ 24.15.0 is
present, it also installs
[`mksglu/context-mode`](https://github.com/mksglu/context-mode) using the
version-appropriate opencode plugin command (`opencode plugin add context-mode`
on 2.x, `opencode plugin context-mode --global --force` on 1.19) plus
`npm install -g context-mode` and `context-mode setup --yes --agents opencode`.

### Copilot-only install

```bash
bash scripts/install/copilot.sh
```

The installer registers this checkout as a **local Copilot marketplace** and
installs `private-ai-harness@private-ai-harness` from it. The plugin is loaded
live from this directory: edits to skills take effect on `/restart` or in a
new session, without reinstalling. Keep this checkout in place. There is no
need to symlink the whole plugin; existing per-skill symlinks remain for
compatibility. Edits to canonical `agents/*.md` require rerunning the
installer to regenerate native Copilot agent profiles and Agent Skills.

The harness's `skills/*/SKILL.md` layout is GitHub's native Agent Skills
discovery convention, so no adapter is needed for skills — the installer
symlinks each `skills/<name>` folder individually into `~/.copilot/skills/`
(not the whole tree at once, since that directory is shared with other
tools' own skill installs — this machine already had ~20 unrelated skill
folders there). Reviewer agents (`agents/*.md`) are rendered both as native user-level
Copilot custom agents (`~/.copilot/agents/private-ai-harness-<name>.agent.md`,
selectable via `/agent` or as subagents) and as Agent Skills at
`~/.agents/skills/<name>/SKILL.md` for backward-compatible skill discovery.
The Claude model tiers are not mapped to Copilot models.

Beyond the harness's own skills, the installer also ports what
`scripts/install/claude.sh` sets up, wherever a real Copilot equivalent exists,
verified against the actual CLIs rather than assumed:

- **RTK** — `rtk init -g --copilot` (its own documented Copilot integration: writes `~/.copilot/hooks/rtk-rewrite.json` and merges a block into `~/.copilot/copilot-instructions.md`)
- **CodeScene CodeHealth MCP** — every installer (Claude Code, Codex, opencode, Copilot) runs `npm install -g @codescene/codehealth-mcp` and registers the `cs-mcp` binary as the `codescene` MCP server
- **Context7** — `copilot mcp add context7 -- npx -y @upstash/context7-mcp` (MCP is host-agnostic)
- **UI + Android skills** (impeccable, taste-skill, chrisbanes/skills, ceorkm/mobile-app-ui-design, baoyu-skills, hamen/compose_skill, drjacky/claude-android-ninja) — the `skills` CLI (`npx skills add`) has a `github-copilot` agent target built in
- **skydoves, new-silvermoon, Meet-Miyani, rcosteira79, aldefy skill packs** — no Copilot-aware installer of their own, so cloned directly and their `SKILL.md` folders copied into `~/.copilot/skills/` (bypasses Claude's plugin marketplace, which rcosteira79/aldefy are normally installed through)
- **Sound notify hooks** — Copilot CLI has its own hooks system (`sessionStart`/`agentStop`/`preToolUse`/`postToolUse`/...; no `preCompact` event) read from personal hook files in `~/.copilot/hooks/*.json`, not `config.json`; the installer writes `~/.copilot/hooks/private-ai-harness.json` (merge, timestamped backup) wiring `scripts/copilot-notify.sh` into all four events, reusing `hook-beep.sh` + `assets/sounds/`
- **Ponytail** — Copilot CLI has the same plugin-marketplace mechanism as Claude/Codex (`copilot plugin marketplace add`/`copilot plugin install`), so `DietrichGebert/ponytail` installs the same way
- **Context Mode** — [`mksglu/context-mode`](https://github.com/mksglu/context-mode) via `npm install -g context-mode` and `context-mode setup --yes --agents copilot-cli` (registers the MCP server, writes `$COPILOT_HOME/hooks/context-mode.json`, and installs `/ctx-doctor`, `/ctx-stats`, `/ctx-upgrade` skills; requires Node.js ≥ 24.15.0)
- **HUD status line** — points `statusLine` in `~/.copilot/settings.json` at the harness [HUD](#hud-status-line), then removes `griches/copilot-hud`. While any Copilot CLI process runs it only disables that plugin (deleting it would break open sessions' hooks); re-run with no session open to remove it.
- **Always-on rules** — the global instructions block embeds `skills/first-principles/SKILL.md` and `skills/research-hygiene/SKILL.md` (rendered by `scripts/install/global_rules.py`); Codex and opencode embed the same text in their `AGENTS.md` blocks. Edit the skills, then rerun the installers.
- **Autopilot default** — sets `defaultMode` to `autopilot` in `~/.copilot/settings.json` (or `$COPILOT_HOME/settings.json`), preserving all other user settings. New interactive sessions start in autopilot; resumed and non-interactive sessions retain their own modes.
- **Cleanup from older installs** — removes the senior-dialogue consent hooks from `~/.copilot/hooks/private-ai-harness.json` and links in `~/.copilot/skills/` that point at deleted harness skills.
- **Cache keepalive extension** — nothing to install: the plugin ships `extensions/private-ai-harness-keepalive/`, which Copilot loads live with the plugin (see [Copilot cache keepalive](#copilot-cache-keepalive)).

Not portable, and skipped with a reason printed at the end of the run:
claude-mem (Claude-specific hook/plugin memory, no standalone MCP
mode), Claude's plugin-marketplace items with no skill-only mirror
(code-review, code-simplifier, skill-creator, claude-md-management,
security-guidance, the 6 LSP plugins, Understand-Anything, context-guard,
claude-context-optimizer). The status line needs no Claude plugin: the
harness HUD runs the same renderer on both hosts.

Check installed harness agents with `/agent` in a new Copilot session;
reviewers appear as `private-ai-harness-<name>`. Use `copilot skill list`
to check the separate Agent Skill copies.

### Claude Code manual steps

```
/reload-plugins       — activate private-ai-harness skills + agents
```

Verify the plugin loaded:

```
/plugin list
```

### Install the commit-msg hook in another project

```bash
ln -sf /path/to/private-ai-harness/scripts/commit-msg.sh \
       /path/to/your-project/.git/hooks/commit-msg
```

---

## Philosophy

See [PHILOSOPHY.md](PHILOSOPHY.md). Short version: time from intent to done is the only metric.

---

## License

MIT
