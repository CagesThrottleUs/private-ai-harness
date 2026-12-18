# AGENTS.md — AI agent reference for private-ai-harness

This file is the authoritative index and rulebook for any AI (Claude Code, Codex,
Copilot, Gemini CLI, etc.) working inside this repo. `CLAUDE.md` only imports it
(`@AGENTS.md`); put every repo rule here. Keep it current whenever skills,
agents, or the install flow change.

---

## Repo contract

This repo is a **Claude Code, Codex, and GitHub Copilot plugin** — no
application code, no build step, no test suite. Skills are shared and loaded
raw by all three hosts. Claude refreshes them on `/reload-plugins`; Codex
loads plugin changes in a new session after reinstalling the local plugin;
Copilot picks up a re-run of `scripts/install/copilot.sh` on its next session (no
plugin-reload step of its own).

| Directory | Role |
|-----------|------|
| `skills/<name>/SKILL.md` | Shared skill loaded by Claude Code and Codex; the same `skills/*/SKILL.md` layout is GitHub's native Agent Skills discovery convention, so Copilot loads it unmodified too |
| `skills/<name>/scripts/` | Auxiliary bash scripts for a skill (e.g., `task-brief`, `review-package` in `subagent-driven-development`) |
| `skills/engineer/catalogue.md` | The tool catalogue: every skill and subagent grouped by job, with use-when, outputs, and each subagent's required inputs. `/engineer` reads it to pick tools; humans browse it directly |
| `skills/engineer/scripts/catalogue-check` | Stdlib Python drift check: exits 1 when the catalogue and the skills/agents on disk disagree (missing, extra, or duplicate rows) |
| `agents/<name>.md` | Canonical reviewer definition; Claude loads it directly, and Codex, opencode, and Copilot adapters are generated from it |
| `scripts/install/claude.sh` | One-shot shared + detected-host environment setup (Claude Code primary, also chains Codex install); step 19 points Claude's `statusLine` at the HUD and removes session-optimizer's `statusline` plugin; step 20 installs Context Mode via `scripts/install/context-mode.sh` |
| `scripts/install/codex.sh` | Codex plugin, custom-agent, global-guidance, sound-notify, and Context Mode installer |
| `scripts/install/opencode.sh` | opencode installer — symlinks `skills/` natively (removing links to deleted harness skills and the retired senior-dialogue consent plugin), registers Context7 MCP, installs sound plugin, commit-msg hook, adapts `agents/*.md` to opencode subagents, AGENTS.md guidance, ponytail, and Context Mode |
| `scripts/install/copilot.sh` | Copilot installer — registers this checkout as a local marketplace and loads the harness plugin live on new sessions (no copying), retains per-skill symlinks (removing links to deleted harness skills), adapts `agents/*.md` to native user-level custom agents and Agent Skills via `install-copilot-agents.py`, installs RTK, Context7, UI/Android skills, ponytail, and Context Mode; points `statusLine` at the HUD via `scripts/install/hud.sh` and, once it is set, disables `griches/copilot-hud` (never uninstalls it, since deleting a plugin's hook scripts makes open sessions reject every tool call); merges `defaultMode: autopilot` into `~/.copilot/settings.json` without replacing existing settings; wires sound hooks (dropping the retired senior-dialogue consent hooks) and global guidance. |
| `scripts/install/set-statusline.py` | Merge `statusLine` into Copilot's or Claude's `settings.json` atomically; replaces an empty, harness, or superseded HUD (copilot-hud, session-optimizer) but keeps any other custom command (exit 3) unless `--force`; `--selftest` |
| `scripts/install/global_rules.py` | Always-on rule skills (`ALWAYS_ON`, today `first-principles` and `research-hygiene`) whose SKILL.md body the Codex, Copilot, and opencode installers embed in their global guidance blocks, so the skill stays the single source; Claude `@`-imports the same files from `~/.claude/CLAUDE.md` |
| `scripts/install/hud.sh` | Shared installer step (`install_hud <settings>`): announced Symbols Nerd Font install (`PAH_NO_NERD_FONT=1` skips), then `set-statusline.py`; sets `HUD_SET=1` only when the HUD became the status line, so callers retire old HUDs only then |
| `scripts/install/context-mode.sh` | Shared installer step (`install_context_mode claude\|codex\|copilot\|opencode`) for `mksglu/context-mode`: checks Node.js ≥ 24.15.0, then installs the host-native plugin/MCP/hooks/skills (Claude Code via GitHub marketplace without conflicting `setup`, Codex via GitHub marketplace + `context-mode setup --yes --agents codex` to trust hooks, Copilot CLI via `npm i -g context-mode` + `context-mode setup --yes --agents copilot-cli`, opencode via version-aware `opencode plugin` + `context-mode setup --yes --agents opencode`); `--selftest` |
| `scripts/codex-notify.sh` | Adapter: Codex's single `notify` hook → `hook-beep.sh` event names |
| `scripts/copilot-notify.sh` | Adapter: Copilot CLI's per-event hooks (`sessionStart`/`agentStop`/`preToolUse`/`postToolUse`) → `hook-beep.sh` event names, invoked with the target event name as an argument since Copilot's own hook payloads don't always name the firing event |
| `scripts/opencode-notify-plugin.js` | opencode plugin (auto-loaded from `plugin/`): maps tool executes (blocking `tool.execute.before`/`after` hooks, NOT bus events) plus bus events (`session.idle`/`session.error`/`session.compacted`/`permission.asked`) → `hook-beep.sh` event names |
| `scripts/hud/statusline.mjs` | Host-neutral HUD renderer (Copilot and Claude Code `statusLine.command`); strips escape sequences and control characters from every host, agent and git string before printing; model/effort, project, branch, session, elapsed; context, quota or Claude rate limits, credits; and an agents line with running/idle/done/failed/cancelled sub-agents. Colour by role in four visibility tiers (state, identity, context, structure; project hue chosen from its name; each agent a launch-order hue, faded once stopped; no purple) at truecolor/256/16 depth; `--icons nerd` adds Codicons from a Nerd Font (installers install Symbols Nerd Font), `unicode` needs none; `--preview` shows every state, `--selftest` covers normalisation, layout and width fitting |
| `scripts/hud/state.mjs` | Shared HUD state under `~/.private-ai-harness/hud/`: per-session directory (mode 0700) with `session.json`, `quota.json` and one file per agent, so sessions never share a file; quota only moves forward; prunes only session-shaped directories idle 7 days |
| `scripts/hud/workdir.mjs` | Resolves each tool call's working directory (`path`, `paths`, `cd`, `git -C`) to a git worktree of the session's own repository (shared git common dir), cached per directory, so the HUD follows the worktree an agent works in rather than the shell's checkout |
| `scripts/hud/claude-hook.mjs` | Claude Code HUD feeder, wired by `hooks/hud.json`: `SubagentStart`/`SubagentStop`/`Stop` (`background_tasks[]`) and the `Agent` tool; ignores Copilot-shaped payloads and always exits 0 |
| `extensions/private-ai-harness-hud/extension.mjs` | Copilot CLI HUD feeder, loaded live with the plugin: sub-agents from `subagent.*` events (`cancelled: true` → cancelled) reconciled with `session.rpc.tasks.list()` on `session.background_tasks_changed` (catches idle agents resumed by `write_agent`), quota from `assistant.usage`, reasoning effort from `rpc.model.getCurrent()`, and per-session/per-agent worktrees from `tool.execution_start`; `--selftest` covers the mappings and command parsing |
| `extensions/lib/copilot-sdk.mjs` | Shared by the Copilot extensions (not an extension itself): resolves the SDK under either alias (`@microsoft` since CLI 1.0.113, `@github` before) and detects the CLI version |
| `extensions/lib/event-log.mjs` | Shared by the Copilot extensions: append-only JSONL event store with one file per UTC day; every event has `ns` (nanoseconds since 2026-01-01T00:00:00Z, decimal string) and `at`; `live/` holds the last N days (default 30), `rotate()` moves older days to a sorted, de-duplicated `archive/` under a lock and folds in a legacy single-file log without loss; `read()` merges in `ns` order; `clearArchive()` is the only erase path |
| `extensions/lib/keepalive/` | Modular keepalive library (never started as extensions on their own): `constants.mjs` (defaults/paths/replay types), `pricing.mjs` (pure Copilot `copilotUsage.tokenDetails`/`totalNanoAiu` 5m/1h/implicit pricing & savings math), `policy.mjs` (per-model/HydraFusion cache tracking, ski-rental stop rule + `worthAutoCompacting`, wait capping incl. `read_agent`, passive-message & own-compaction predicates, record builders), `state.mjs` (atomic 0700/0600 per-session state persistence under `~/.private-ai-harness/keepalive/state/<id>.json` with parent-CLI identity check & 7d pruning), `compaction.mjs` (compaction lifecycle, reload adoption, cancel-on-human-message `/break:exit`), `reconcile.mjs` (state restore + `eventLog.read` backward tail replay + `metadata.isProcessing`), `accounting.mjs` (pure `summarize` across all 8 break scenarios: warm returns, cold returns, stop-rule & `/break:*` compactions on return/resume, warm manual `/compact`), `report.mjs` (formatting, `--report`), `runtime.mjs` (`runKeepalive(deps)`), and `selftest.mjs` (unit + end-to-end runtime suite) |
| `extensions/private-ai-harness-keepalive/extension.mjs` | Copilot CLI extension entrypoint, loaded live with the plugin (no install step), delegating to `extensions/lib/keepalive/`: keeps the main session's prompt cache warm while the human is away — one message at `cacheExpiresAt` − lead (or estimated `implicitTtlSeconds`, default 600s, for implicit-cache models like Gemini/Grok/MAI that omit `cacheExpiresAt`), stopping when spend + next keepalive > min(cap, rebuild saved), then compacting while the cache is still warm whenever a rebuild outweighs compaction cost (a prefix-change rebuild on an explicit expiry is forgiven once per away period; on estimated implicit TTLs, a cold keepalive stops immediately at turn end without a cold auto-compaction and circuit-breaks further implicit keepalives for that model in the session — as does a full cold eviction inside the implicit window — until a shorter `implicitTtlSeconds` is configured or a warm return past the hold window proves the cache holds); handles Claude `cache_write_1h`, Grok omitted `cache_write`, HydraFusion non-root review phases, `session.usage_checkpoint.modelCacheState`, and `source: "memory"` injections without dropping return attribution; survives extension reloads (e.g. hourly managed-settings refresh) by persisting per-session state + adopting in-flight `/break:exit` / `/break:long` compactions via parent-CLI identity and `eventLog.read` tail replay; mid-turn, a main-agent pre-tool hook caps sync `bash`/`read_bash`/`read_agent(wait)` waits at expiry − lead and runs a sync `task` in background on short explicit caches; `/break:long` compacts now, `/break:exit` compacts and exits Copilot CLI unless compaction fails or the human sends a message mid-compaction, manual `/compact` pauses keepalives (own compactions never trigger false manual pauses), `/break:toggle` switches keepalives and wait capping off or on for the session (optional `on`/`off`), `/break:savings` reports 30-day savings, `/break:cleanup [--confirm]` manages the archive, `/sound:toggle` toggles hook audio (`~/.private-ai-harness/beep-disabled`) across hosts (even when keepalive is disabled); `--report [--days N]` and `--selftest` |
| `scripts/install-codex-agents.py` | Deterministic Markdown-to-Codex-TOML agent adapter |
| `scripts/install-opencode-agents.py` | Deterministic Markdown-to-opencode-subagent adapter (renders `agents/*.md` → `private-ai-harness-<name>.md` in opencode's global agents dir, `mode: subagent`, no `model` → inherits the invoking agent's model) |
| `scripts/install-copilot-agents.py` | Deterministic Copilot adapter: renders each `agents/*.md` as `~/.copilot/agents/private-ai-harness-<name>.agent.md` for native dispatch and `~/.agents/skills/<name>/SKILL.md` for skill discovery; replaces Claude model labels with "(GitHub Copilot)" without assuming model-tier mapping |
| `scripts/configure-copilot.py` | Merge `defaultMode: autopilot` into Copilot's `settings.json` without discarding other user settings |
| `scripts/commit-msg.sh` | Conventional Commits enforcement hook |
| `scripts/hook-beep.sh` | Claude Code hook: plays a sound on tool/notification/stop/compact/permission events |
| `scripts/sound-toggle.sh` | Toggle, mute, unmute, or check status of `~/.private-ai-harness/beep-disabled` (shared across Claude Code, Copilot CLI, Codex, and opencode); `--selftest` |
| `hooks/*.json` | Claude Code hook manifests: sound feedback via `scripts/hook-beep.sh`; `hooks/hud.json` feeds the HUD. Copilot also runs plugin hooks, so every hook command must exit 0 (`|| true`): a failing hook makes Copilot reject the tool call |
| `assets/sounds/` | Default beep sound files, ported from voicemode (MIT) so the sound survives uninstalling that plugin |
| `.claude-plugin/plugin.json` | Claude Code plugin manifest (name, version) |
| `.claude-plugin/marketplace.json` | Local marketplace manifest used by Claude and supported by Codex as a legacy-compatible marketplace |
| `.codex-plugin/plugin.json` | Native Codex plugin manifest and install-surface metadata |
| `PHILOSOPHY.md` | Design rationale — read before changing structure |
| `CLAUDE.md` | One line, `@AGENTS.md`, so Claude Code loads this file; holds no rules of its own |

---

## Available skills

Claude Code invokes skills with the `Skill` tool or `/<name>`. Codex loads the
same skills natively; mention `$<name>` or select them with `/skills` (installed
plugin UIs may display the `private-ai-harness:` namespace). Copilot
auto-loads them from `~/.copilot/skills/` once relevant to the task — describe
the task, or name the skill directly in the prompt.

The harness is a catalogue, not a pipeline: `/engineer` browses
[`skills/engineer/catalogue.md`](skills/engineer/catalogue.md), runs a named
tool, or picks the fewest tools for a request. No skill forces another to run;
when one works best after another, it explains why and asks.

| Skill name | Invocation | When to use |
|------------|------------|-------------|
| `android-advisor` | `/android-advisor` | First `domain-overlay` instance — for Android/Kotlin/Compose/KMP work with multiple overlapping installed global skills, resolves which specialist wins per sub-task (precedence table + tie-break reason), maps each to a stage of work, defines the hamen+skydoves-perf pre-review audit gate; `/engineer` consults it first on Android work |
| `brainstorming` | `/brainstorming` | When an idea is still fuzzy — draws out intent (open-question first message, play-back, sizing) then writes the spec; builder check after `spec-quality-gate` |
| `business-context-intake` | `/business-context-intake` | Before brainstorming — structured interview capturing user problem, JTBD, measurable success metrics, compliance, non-goals, stakeholder map; runs `business-context-reviewer`; best before brainstorming (advice, not a gate) |
| `caveman` | `/caveman` | Ultra-compressed comms, ~75% token reduction |
| `code-documentation` | `/code-documentation` | Writing or modifying any public construct |
| `codebase-comprehension` | `/codebase-comprehension` | Before changing code you don't know well — maps relevant symbols, callers, data flow, and dependencies using codegraph/scout; inline for small changes, writes `.ai/<id>/comprehension.md` for larger work |
| `commit-discipline` | `/commit-discipline` | Generating compliant commit messages |
| `design-principles` | `/design-principles` | DRY, KISS, YAGNI, SOLID, GoF patterns — planning and review lens |
| `dispatching-parallel-agents` | `/dispatching-parallel-agents` | 2+ independent tasks |
| `domain-overlay` | `/domain-overlay` | Pattern for a precedence+ordering layer over overlapping externally-installed global skills in one technology domain — defines the four-part contract each `<domain>-advisor` instance must provide (detection signals, precedence table with tie-break reasons, stage-of-work mapping, pre-review audit gate); `/engineer` consults the matching instance first |
| `executing-plans` | `/executing-plans` | Running a `.ai/<feature-slug>/plans/` plan with checkpoints |
| `ci-pipeline-setup` | `/ci-pipeline-setup` | After worktree creation — detects CI platform, generates platform-agnostic pipeline spec + config (GitHub Actions/GitLab CI/Jenkins/CircleCI/Azure DevOps/Bitbucket), runs `ci-reviewer` before committing |
| `observability-standards` | `/observability-standards` | After first API endpoint is created — instruments OTel structured logging, golden signal metrics, produces SLO definition doc, alert rules, per-alert runbooks; runs `observability-reviewer` before committing |
| `deployment-workflow` | `/deployment-workflow` | Before PR is deployment-ready — deployment strategy recommendation, zero-downtime migration checklist, rollback procedure, smoke test spec, release notes draft, deploy runbook; runs `deployment-reviewer` |
| `integration-testing` | `/integration-testing` | During TDD GREEN phase for components with external I/O — Testcontainers setup (real DB/queue/cache), transaction rollback isolation, factory pattern, Pact contract tests for service APIs, CI integration job; runs `integration-test-reviewer` |
| `property-based-testing` | `/property-based-testing` | During TDD's white-box pass for any function with a checkable invariant (round-trip, idempotence, algebraic law — parsers, serializers, sort/dedup logic) — generates Hypothesis/fast-check/jqwik/proptest/Go-fuzz tests instead of hand-picked examples; reviewed under `test-quality-reviewer`'s dimension 3i |
| `formal-verification` | `/formal-verification` | Risk-gated: a **critical-core** (crypto, auth/authz, monetary arithmetic, consensus/ordering, `unsafe` safety) in a language with a verifier — full-deductive (Rust/Verus, Dafny, Ada/SPARK, C/Frama-C, Java/OpenJML) or bounded (C++/CBMC·ESBMC). Escalates a property-based invariant to a machine-checked `requires`/`ensures` proof, web-confirms the live toolchain version before writing contracts, blocks on undischarged obligations, and falls back cleanly to `property-based-testing` when no verifier exists. Its verdict is evidence for `production-readiness-review`; runs `formal-verification-reviewer` |
| `api-contract-first` | `/api-contract-first` | Before any handler/gRPC service implementation — writes OpenAPI 3.1 spec or .proto file, sets up Spectral linting, Prism mock server, CI spec lint job; runs `api-contract-reviewer`; hard gate before handler code |
| `e2e-testing` | `/e2e-testing` | Before `finishing-a-development-branch` for user-facing features — identifies critical user journeys, sets up Playwright with POM/auth fixtures/semantic locators, adds post-deploy CI E2E job against staging; runs `e2e-reviewer` |
| `emil-design-eng` | `/emil-design-eng` | UI polish, component design, animation decisions, and invisible details that make software feel great — Emil Kowalski's design engineering philosophy |
| `engineer` | `/engineer` | **Front door to the tool catalogue** — `/engineer` browses `catalogue.md`, `/engineer <job>` shows one group, `/engineer <tool>` runs that skill or subagent, `/engineer <request>` picks the fewest fitting tools with a one-line reason each. Does only what was asked, treats prerequisites as advice (explain and ask), suggests next tools instead of chaining; optional cost ledger and review-discipline detail in `references/` |
| `epic-decomposition` | `/epic-decomposition` | After an HLD is approved (asks if not) — breaks epic into bounded stories, creates child work-item manifests under `.ai/<epic-slug>/children/`, identifies parallel vs sequential dependency waves |
| `portfolio-management` | `/portfolio-management` | The layer ABOVE a single epic — SAFe Portfolio Kanban (Funnel→Reviewing→Analyzing→Backlog→Implementing→Done), WSJF ranking (cost of delay ÷ job size), WIP limits (Little's Law), cross-epic dependency DAG, OKR linkage; proposes the top-WSJF unblocked epic when WIP allows; runs `portfolio-reviewer` |
| `service-scaffolding` | `/service-scaffolding` | Golden-path scaffolding for a NEW service (CNCF Platform Eng Maturity L3) — emits the paved starting artifact (CI, observability, API contract stub, test harness, runbook, resource limits, `catalog-info.yaml`, scorecard) so the service is born compliant; registers it in the service catalog; run it before child stories build into the new service; runs `service-scaffolding-reviewer` |
| `load-testing` | `/load-testing` | Before `finishing-a-development-branch` when spec has NFR targets — generates k6 scripts (smoke/load/stress/spike/soak), thresholds tied to spec NFRs, CI performance job against staging; runs `load-test-reviewer` |
| `github-workflows` | `/github-workflows` | GH Actions and PR workflow patterns |
| `high-level-design` | `/high-level-design` | After spec-quality-gate passes — C4 diagrams, tech selection, STRIDE threat model, failure modes, capacity planning, ADRs. Runs `hld-reviewer` before human approval. |
| `first-principles` | always on | Universal reasoning & meta-learning rules: invariants + assumptions + breaking counterfactuals before any verdict, derived-truth vs contingent-fact live grounding (`experiment > primary artifact > authoritative docs > secondary notes > memory`), zero-analogy causal Feynman mental models, and no execution until user confirmation (`ponytail` when coding). Embedded in every host's global guidance via `scripts/install/global_rules.py` and `scripts/install/claude.sh` |
| `research-hygiene` | always on | Rules against search smuggling: keep guessed values and conclusions out of search queries, sample before concluding, prefer distributions, and report every query verbatim. Embedded in every host's global guidance (Claude `@`-imports it; Codex, Copilot, and opencode embed it via `scripts/install/global_rules.py`) |
| `pr-creator` | `/pr-creator` | Draft and open PRs |
| `pr-review-non-negotiables` | (reference only, no `/` invocation) | Global, tool-agnostic PR review checklist (backward compat, migration, performance, reuse, testing, security, why/ROI, UX, determinism, over/underengineering balance, compatibility matrix) — referenced from user-global `CLAUDE.md` so it applies to every reviewer (`pr-reviewer`, `giving-code-review`, `requesting-code-review`, `scout-pr-review`) in every repo, layered above any repo-local `.scout/review-policy.md` |
| `giving-code-review` | `/giving-code-review` | Acting as reviewer on a PR via `gh` — someone else's, or self-review of your own before requesting external review; walks every commit, explains the change first Feynman-style (concepts and architecture, not files), reviews directly and dispatches only targeted independent subagent(s) sized to diff risk instead of fanning out on every PR size, runs a trust-but-verify pass on claims, doubles rigor in self-review mode, and outputs per-file draft PR comments (line-pinned, severity blocker/critical/high/med/low, dimension, concrete impact on user-facing/caller/operations/security/developer-lifecycle + why, and falsifiable ask) with an approve/request-changes verdict |
| `receiving-code-review` | `/receiving-code-review` | Acting on review feedback — verify before implementing, and run the Pattern Propagation Check: fix every sibling occurrence of an accepted finding's pattern within the current PR's diff (analogous paths like CLI vs MCP / primary vs fallback, every call site of a changed shared helper, and a determinism self-check on new concurrency), not just the flagged line; then the Proportionality Gate — a real, in-scope finding needing a disproportionate rewrite (formal proof, multi-site truth table) gets a simpler fix or a follow-up ticket, not a maximal one |
| `closing-review-loops` | `/closing-review-loops` | Closing a review round to zero negotiable rounds — after fixing findings and before re-triggering any external reviewer (Talos/CodeRabbit/human), batch every open finding, fix in one pass, run an internal self-review that hunts the same failure classes plus fix-introduced regressions, push once, then re-trigger; re-checks cumulative branch size/commit count and cohesion every round — not only at first submission — and reports a commits/LOC receipt after each push; strong-default gate with recorded-reason override |
| `refactoring` | `/refactoring` | Behavior-preserving restructure with test guard at every step — names the smell (god class/duplication/nesting/coupling), establishes test baseline, one structural move per micro-commit, behavior verified after each; zero new behavior |
| `requesting-code-review` | `/requesting-code-review` | Requesting a review; before re-triggering an external reviewer after a fix, gates on `closing-review-loops` (internal self-review clean first) |
| `research-spike` | `/research-spike` | Time-boxed feasibility, comparison, or POC investigation — answer is the deliverable, not code; produces decision artifact in `.ai/` or ADR in `wiki/architecture/`; spike code is throwaway |
| `feature-flags` | `/feature-flags` | For any feature needing gradual rollout, A/B test, kill switch, or permission gate — OpenFeature SDK setup, naming conventions, flag registry, progressive rollout pattern, CI flag hygiene check; runs `feature-flag-reviewer` |
| `infrastructure-as-code` | `/infrastructure-as-code` | When feature needs new infrastructure (compute, DB, storage, networking) — Terraform/Pulumi structure with pinned versions, remote state + locking, typed variables, environment separation, tfsec CI scan; runs `iac-reviewer` |
| `database-erd` | `/database-erd` | During HLD §5.2 or writing-plans for any feature with DB changes — Mermaid erDiagram with entities/FKs/cardinality, index strategy, design decisions section; runs `database-erd-reviewer` |
| `visual-regression` | `/visual-regression` | For UI-bearing features after E2E setup — Playwright `toHaveScreenshot()`, animations disabled, baselines committed to git, pinned Docker CI job; runs `visual-regression-reviewer` |
| `chaos-engineering` | `/chaos-engineering` | For services with resilience NFRs (circuit breakers, retries) — k6 fault injection (HTTP errors, timeouts, latency spikes), Toxiproxy for network faults, steady state + hypothesis per scenario, CI chaos job post-staging; runs `chaos-reviewer` |
| `deterministic-simulation-testing` | `/deterministic-simulation-testing` | For concurrent/distributed components (consensus, replication, multi-node coordination) — seeded, replayable fault injection through every nondeterministic boundary (network/disk/clock), modeled on TigerBeetle's VOPR and FoundationDB's simulation testing; runs `chaos-reviewer`'s DST dimension |
| `incident-response` | `/incident-response` | For any production service — severity matrix (SEV-1/2/3 with SLAs), IC role, declaration process, response playbook, blameless postmortem template, MTTD/MTTR targets; runs `incident-response-reviewer` |
| `production-readiness-review` | `/production-readiness-review` | Before first production traffic — one go/no-go PRR artifact over the SRE Launch Coordination Checklist's seven dimensions (Service Levels, Architecture & Dependencies, Performance & Capacity, Observability, Deployment & Rollback, Operability, Testing & Security); accepts a readiness claim only when evidenced, not when plausibly written; runs `production-readiness-reviewer`; the human makes the go/no-go call |
| `delivery-metrics` | `/delivery-metrics` | Score the harness's own delivery performance — DORA four keys + reliability and Flow Framework flow efficiency, derived from work-item manifest phase timestamps and the engineer cost-ledger via `scripts/dora-report`; withholds failure-dependent keys (CFR/MTTR/reliability) until a real incident linkage exists rather than fabricating them; runs `delivery-metrics-reviewer` |
| `onboarding-guide` | `/onboarding-guide` | On first production release or after major HLD changes — synthesizes HLD C4 diagrams, ADRs, OpenAPI spec, SLOs, runbooks into `wiki/ONBOARDING.md` with 8 required sections; runs `onboarding-reviewer` |
| `outcome-review` | `/outcome-review` | After a feature ships (and at HEART-aligned checkpoints) — measures the business-context north-star + input metrics against target with cited re-runnable sources, renders persevere/iterate/kill, feeds the portfolio; rejects any metric lacking a real data source (AI-fabrication guard); closes the "measure what you shipped" loop; runs `outcome-review-reviewer` |
| `dast-testing` | `/dast-testing` | Before `finishing-a-development-branch` for externally-facing services — ZAP baseline (every PR, passive), ZAP API scan (post-staging, uses OpenAPI spec), Nuclei targeted API scan, SARIF to Security tab, fails on HIGH; runs `dast-reviewer` |
| `api-versioning` | `/api-versioning` | During api-contract-first or HLD for externally-facing APIs — produces versioning strategy ADR, breaking change policy, deprecation timeline with Sunset headers, migration guide template, CI oasdiff check; runs `api-versioning-reviewer` |
| `sequence-diagram` | `/sequence-diagram` | During HLD §5 or writing-plans for flows crossing 3+ components — Mermaid sequenceDiagram with auth boundary, error paths, sync/async arrows, retry blocks; runs `sequence-diagram-reviewer` |
| `review` | `/review`, `/review auto` | Central entry point for all review types; auto publishes every reviewer with its purpose and selects applicable agents and file scopes for a codebase or diff without changing `/review all` |
| `sound-toggle` | `/sound-toggle` | Toggle, mute, unmute, or check status of harness hook audio (`assets/sounds/` via `~/.private-ai-harness/beep-disabled`) across Claude Code, Copilot CLI, Codex, and opencode (Copilot CLI also exposes instant `/sound:toggle`) |
| `spec-quality-gate` | `/spec-quality-gate` | Gate on spec completeness before coding — runs `scripts/pre-lint.sh` (zero-cost mechanical Section 1 format check) before ever dispatching the Opus reviewer, so specs stop failing the gate on frontmatter/heading defects the author can fix for free; pre-lint also requires the `north_star:` frontmatter field so a feature spec cannot pass without a declared business outcome |
| `subagent-driven-development` | `/subagent-driven-development` | Orchestrate subagents for implementation — file-based handoffs (`scripts/task-brief` + `scripts/review-package`), single-pass unified task reviewer (`task-reviewer-prompt.md`), plan-scoped progress ledger (`.ai/<feature-slug>/sdd/`), pre-flight plan scan, 5-round fix loop (resume implementer rounds 1-3, escalate fresh+stronger model rounds 4-5, scoped re-review via `re-review-prompt.md`, park/BLOCK adjudication at the cap) |
| `systematic-debugging` | `/systematic-debugging` | Scientific debugging |
| `teacher` | `/teacher` | **Learning track, separate from build work** — never touches production code. Takes a request, evidence-maps what was actually built (Scout/codegraph/git diff, cited `file:line`) against an ideal solution backed only by derived complexity proofs, official docs, or canonical references (no hand-wavy claims), then runs a Socratic question loop to surface the drift — never states the fix. Assigns near- and far-transfer exercises, grades the returned explanation via feed up/feed back/feed forward, and logs concepts for spaced re-quizzing. Exists to prevent engineering skill atrophy. |
| `test-driven-development` | `/test-driven-development` | Red-green-refactor TDD loop |
| `git-worktrees` | `/git-worktrees` | Sibling worktree lifecycle (`../<repo>-<slug>`): delta-only initialization via OS CoW (`clonefile`/`--reflink`) and shared caches without touching `main`, repo-convention commit + component/build sync, and PR-status (`MERGED`/`CLOSED`) donor-safe cleanup |
| `using-superpowers` | `/using-superpowers` | How to find and invoke skills |
| `verification-before-completion` | `/verification-before-completion` | Verify before marking done — includes linter gate (Ruff/Biome/golangci-lint/Clippy auto-detected, zero issues required, dispatches `linter-reviewer`) |
| `visual-pdf-artifacts` | `/visual-pdf-artifacts` | Human-facing specs, architecture reviews, plans, work summaries, comprehension maps, and Feynman/teacher explanations as self-contained, closed-loop **16:9 presentation PDFs** paired with editable HTML + inline vector SVG — dynamic per-deck art direction (drawing on `impeccable`, `taste-skill`, `emil-design-eng`, zero template cloning or AI slop), intentional 2D canvas density, explicit rationale/assumptions/open decisions, verified by headless Chrome DOM/SVG/geometry/density/closure gate (`scripts/verify-layout.py`), Ghostscript visual self-inspection (`scripts/render-pdf.sh`), and CTM-aware (`tm × cm`) Acrobat comment-reading iteration loop (`scripts/extract-pdf-comments.py`) |
| `writing-plans` | `/writing-plans` | Plan documents agents can execute |
| `writing-skills` | `/writing-skills` | Author new skills |

---

## Available agents

Claude Code dispatches with the `Agent` tool and
`subagent_type: "private-ai-harness:<name>"`. Codex dispatches the generated
custom agent `private-ai-harness-<name>`. `scripts/install-codex-agents.py`
maps `opus` to high reasoning, `sonnet` to medium, and `haiku` to low while
inheriting the parent Codex model. opencode dispatches the generated subagent
`private-ai-harness-<name>` (via Task tool or @mention) with no `model` key,
so it inherits the invoking primary agent's model and permissions. Copilot
supports user-level custom agents: `scripts/install-copilot-agents.py` renders
each definition as `~/.copilot/agents/private-ai-harness-<name>.agent.md`
for `/agent` and subagent dispatch, plus a backward-compatible Agent Skill at
`~/.agents/skills/<name>/SKILL.md`. No Claude model tier is mapped to a
Copilot model; the body uses a neutral "(GitHub Copilot)" label.
The harness plugin itself loads live from the checkout when installed from
the local marketplace, so skill changes apply on `/restart` or the next
session; generated native reviewer profiles still require re-running the
installer after an agent definition changes.

| Agent | Model | Purpose |
|-------|-------|---------|
| `pr-reviewer` | opus | PR diff review — 6 dimensions (incl. AI-authored-code risk) + concrete impact & why per finding + spec traceability + regression-test check for fix-typed commits + global non-negotiables gate |
| `security-reviewer` | opus | Threat modeling, attack surface, auth/authz chains, cryptography |
| `spec-impl-reviewer` | opus | Verify implementation satisfies each REQ acceptance criterion |
| `test-quality-reviewer` | opus | Verify tests (including property-based/fuzz tests) are meaningful, not just annotated |
| `formal-verification-reviewer` | opus | Verify a machine-checked proof actually discharges against the live verifier toolchain, no obligation was silently skipped, a bounded-model-checking result never overclaims an unbounded proof, and — primary job — the specification proven is the correct one (a valid proof of a wrong spec is Critical). Invoked by `formal-verification` skill |
| `full-project-reviewer` | opus | Holistic audit: code quality, security, reliability, performance + global non-negotiables gate |
| `language-expert-reviewer` | opus | Language-veteran review across 9 dimensions centered on behavioral correctness, invariant integrity, and language fit — not feature checklists. Supports C++, Rust, Python, TypeScript, Go, Java. |
| `sequence-diagram-reviewer` | opus | Sequence diagram quality gate — validates flow coverage (auth flows, error paths, async patterns), error path per external call, arrow type correctness (sync vs async), auth boundary placement, HLD participant alignment. 5 dimensions. Invoked by `sequence-diagram` skill. |
| `business-context-reviewer` | opus | Business context quality gate — validates problem statement is user-focused (not solution-framed), JTBD statement is complete, success metrics are measurable with baselines, compliance is explicitly addressed, non-goals present, stakeholders mapped, internal consistency. 6 dimensions. Invoked by `business-context-intake` skill. |
| `hld-reviewer` | opus | Pre-human HLD quality gate — validates C4 diagrams, technology selection, STRIDE threat model, failure modes, capacity planning, ADR completeness, spec coverage, and AWS Well-Architected alignment. Invoked by `high-level-design` skill before human review. |
| `spec-quality-reviewer` | opus | Spec quality gate — validates falsifiability, TC coverage, TC honesty, error path ownership, consistency, dependency declaration, and an ISO/IEC/IEEE 29148 requirements-smell lint (individual + set characteristics; Femmer/Smella trigger-word detectors, singularity) against SQLite/RFC 8446/DO-178C standards. Invoked by `spec-quality-gate` skill. |
| `plan-reviewer` | opus | Implementation plan quality gate — validates spec coverage, task granularity (incl. Right-Sizing), Karpathy anti-patterns, placeholder detection, type/interface + Interfaces-block chain consistency, design principle compliance, Global Constraints section presence, and commit discipline. Invoked by `writing-plans` skill before execution handoff. |
| `portfolio-reviewer` | opus | Portfolio Kanban quality gate — WSJF computed from cost-of-delay components (not gut-ranked), every non-Funnel state within its WIP limit (Little's Law), `depends_on` a valid DAG with no cycles, each epic links an OKR, pull order respects WSJF and dependencies. Invoked by `portfolio-management` skill. |
| `ci-reviewer` | opus | CI/CD pipeline quality gate — validates stage completeness, fail-fast ordering, security hygiene, supply-chain integrity (SLSA L2+ provenance, SBOM, and slopsquatting/dependency-existence defense for AI-suggested deps), coverage gate, mutation-testing gate, artifact immutability, environment gates, DORA readiness, and branch protection alignment. Platform-agnostic: GitHub Actions, GitLab CI, Jenkins, CircleCI, Azure DevOps, Bitbucket. Invoked by `ci-pipeline-setup` skill. |
| `observability-reviewer` | opus | Observability quality gate — validates OTel logging compliance (6 mandatory fields), golden signal coverage (all 4 signals), SLO quality vs spec NFRs, alert design (symptom-based, burn rate), runbook completeness (7 required sections), distributed tracing, SLO-to-alert alignment. Invoked by `observability-standards` skill. |
| `deployment-reviewer` | opus | Deployment quality gate — validates rollback procedure (7 sections, tested), DB migration safety (expand-contract pattern, dangerous patterns), smoke test coverage, deployment runbook, release notes quality (Keep a Changelog format), strategy-migration alignment. Invoked by `deployment-workflow` skill. |
| `integration-test-reviewer` | opus | Integration test quality gate — validates no mocks at boundary (cardinal rule), test isolation (transaction rollback), factory pattern, Testcontainers config (pinned versions, dynamic ports), spec AC coverage, contract tests (Pact), CI integration. 7 dimensions. Invoked by `integration-testing` skill. |
| `api-contract-reviewer` | opus | API contract quality gate — validates OpenAPI 3.1 or .proto completeness, error taxonomy, security definitions, breaking change safety, schema quality (money as float = Critical), REQ-NNN coverage, naming conventions. 7 dimensions. Invoked by `api-contract-first` skill. |
| `feature-flag-reviewer` | **sonnet** | Feature flag quality gate — naming conventions (type prefix, lowercase-hyphen), registry completeness (owner, expiry, rollout %), CI hygiene check blocks expired flags, no hardcoded true defaults on temporary flags, cleanup queue maintained. 5 dimensions. Invoked by `feature-flags` skill. |
| `service-scaffolding-reviewer` | **sonnet** | Golden-path scaffold completeness gate — mechanically checks every paved-road component exists (CI, observability, API contract stub, tests, runbook, resource limits set not unbounded, infra as a curated golden-path module call not bespoke HCL, catalog entry with owner, scorecard). Deterministic file-presence checks. Invoked by `service-scaffolding` skill. |
| `iac-reviewer` | **sonnet** | IaC configuration gate — provider versions pinned, remote state with locking, sensitive variables marked, environment separation, security scan (tfsec/checkov) in CI, no secrets in code. 6 dimensions. Invoked by `infrastructure-as-code` skill. |
| `database-erd-reviewer` | **sonnet** | Database ERD quality gate — all entities have PK, FK references valid, cardinality with crow's foot notation, no money as float, index strategy documented, design decisions explained. 6 dimensions. Invoked by `database-erd` skill. |
| `visual-regression-reviewer` | **sonnet** | Visual regression test gate — screenshots on critical pages, animations disabled, baselines committed to git, dynamic content masked, CI uses pinned Docker image. 5 dimensions. Invoked by `visual-regression` skill. |
| `chaos-reviewer` | **sonnet** | Chaos + deterministic-simulation test gate — steady state + hypothesis defined, scenarios match HLD failure modes, thresholds allow graceful degradation (not zero failures), abort criteria present, CI on staging only, seed reproducibility for simulation artifacts. 6 dimensions. Invoked by `chaos-engineering` and `deterministic-simulation-testing` skills. |
| `incident-response-reviewer` | **sonnet** | Incident response docs gate — severity matrix (3 levels, SLAs), IC role documented, postmortem template has 7 required sections, MTTD/MTTR targets, communication templates, action-item closure loop (tracked tickets + closure review, not just a table), DiRT/game-day drill cadence. Invoked by `incident-response` skill. |
| `production-readiness-reviewer` | opus | Production readiness gate — validates the PRR covers the SRE Launch Coordination Checklist's seven dimensions and, critically, that each readiness claim is *evidenced* not plausibly restated (tested rollback linked, SLO/capacity numbers sourced, dependencies verified to exist, runbooks exercised); flags AI-plausible-but-unverified readiness. Advisory to the human go/no-go. Invoked by `production-readiness-review` skill. |
| `onboarding-reviewer` | opus | Onboarding guide quality gate — validates 8 required sections, dev setup has executable commands with verification steps, C4 Container diagram present, ADRs referenced with daily-impact explanations, first contribution path names the harness tools it uses, ops section actionable. Invoked by `onboarding-guide` skill. |
| `outcome-review-reviewer` | opus | Post-launch outcome quality gate — every promised metric present (no cherry-picking), every realized value cites a re-runnable source (fabricated-number = Critical), no metric failed before its HEART-aligned earliest read (premature-failure guard), unmeasurable metrics routed to instrumentation not guessed, persevere/iterate/kill follows the evidence. Invoked by `outcome-review` skill. |
| `dast-reviewer` | **sonnet** | DAST configuration gate — validates ZAP baseline on PRs, API scan on staging with OpenAPI spec, HIGH findings fail CI, SARIF uploaded, authentication configured. 5 dimensions. Invoked by `dast-testing` skill. |
| `accessibility-reviewer` | **sonnet** | Accessibility test gate — validates axe-playwright present on critical pages, correct WCAG tags (wcag21aa, wcag22aa for EU), violations fail CI (not just logged), exclusions documented. 4 dimensions. Invoked by `e2e-testing` skill. |
| `e2e-reviewer` | opus | E2E test quality gate — validates critical journey coverage, semantic selectors (CSS class selectors = Critical), no hardcoded waits (waitForTimeout = Critical), test independence, POM structure, auth fixtures, CI integration against staging. 7 dimensions. Invoked by `e2e-testing` skill. |
| `load-test-reviewer` | opus | Load test quality gate — validates NFR-aligned thresholds (arbitrary numbers = Critical), smoke test presence, realistic traffic modeling, appropriate test types (no soak for 99.9% availability = Critical), CI integration against staging (localhost = Critical), script quality. 6 dimensions. Invoked by `load-testing` skill. |
| `linter-reviewer` | **sonnet** | Linter gate validator — detects language from manifests, verifies correct 2025 tool used (Ruff/Biome/golangci-lint/Clippy), confirms zero output, type checker run, no new suppression comments. 4 checks. Invoked by `verification-before-completion`. First Sonnet review agent. |
| `delivery-metrics-reviewer` | **sonnet** | Delivery-metrics honesty gate — DORA bands match the 2024 clusters, no failure-dependent key (lead time/CFR/MTTR/reliability) fabricated when its signal is absent, flow efficiency formula-correct or withheld, every key cites its source, no delivery metric sold as a business outcome. 5 checks. Invoked by `delivery-metrics` skill. |
| `test-scenario-reviewer` | opus | Pre-code test-scenario gate — validates the REQ→TC matrix before any test or production code exists: traceability (every REQ/AC covered, no orphans), honesty (each TC names the wrong implementation it kills), level fit (unit/integration/contract/e2e/property/fuzz/simulation/perf/chaos/a11y/visual/security), MC/DC on Critical-tier decision logic, boundaries and error paths, determinism, C/C++ UB/ABI and web-frontend hazards; splits findings into mechanical vs substantive so substantive ones return to the human for a decision. Use before writing tests or code for a spec. |

Code review agents (`pr-reviewer`, `security-reviewer`, `spec-impl-reviewer`, `test-quality-reviewer`, `full-project-reviewer`, `language-expert-reviewer`) require `BASE_SHA` and `HEAD_SHA` (and usually `SPEC_PATH`). `pr-reviewer` and `spec-impl-reviewer` accept optional `DIFF_FILE` (pre-generated by `scripts/review-package PLAN_FILE BASE HEAD`) — if present, the agent reads it instead of running git commands. `pr-reviewer` also accepts optional `PR_NUMBER` (read existing review threads via `gh` to flag adverse prior advice and amplify sound suggestions) and `REVIEW_POLICY` (repo review-policy file; auto-checks `.ai/review-policy.md` then repo-root `review-policy.md`) — both portable, `gh`/file-read only, no code-index dependency.
All reviewer agents accept optional `REPORT_FILE` — if present, full findings are written there and only the verdict summary is returned to context.
Formal-verification agents (`formal-verification-reviewer`) require `VERDICT_PATH` and `SOURCE_PATH`; `SPEC_PATH` optional.
Business context agents (`business-context-reviewer`) require `CONTEXT_PATH`.
Design agents (`hld-reviewer`) require `HLD_PATH` and `SPEC_PATH`.
Spec agents (`spec-quality-reviewer`) require `SPEC_PATH`.
Plan agents (`plan-reviewer`) require `PLAN_PATH` and `SPEC_PATH`; `HLD_PATH` optional.
CI agents (`ci-reviewer`) require `CI_CONFIG_PATH` and `PROJECT_ROOT`; `PIPELINE_SPEC_PATH` optional.
Observability agents (`observability-reviewer`) require `SLO_PATH` and `ALERTS_PATH`; `RUNBOOK_DIR` and `SPEC_PATH` optional.
Deployment agents (`deployment-reviewer`) require `ROLLBACK_PATH` and `SMOKE_TEST_PATH`; `RUNBOOK_PATH`, `MIGRATION_CHECKLIST_PATH`, `SPEC_PATH` optional.
Integration test agents (`integration-test-reviewer`) require `TEST_FILES`; `SPEC_PATH` optional.
API contract agents (`api-contract-reviewer`) require `SPEC_PATH` and `PROTOCOL`; `SPEC_SOURCE_PATH` and `HLD_PATH` optional.
E2E test agents (`e2e-reviewer`) require `TEST_FILES`; `SPEC_PATH` optional.
Load test agents (`load-test-reviewer`) require `SCRIPT_PATH`; `SPEC_PATH` and `SLO_PATH` optional.
API versioning agents (`api-versioning-reviewer`) require `ADR_PATH` and `POLICY_PATH`; `OPENAPI_PATH` optional.
Sequence diagram agents (`sequence-diagram-reviewer`) require `DIAGRAM_PATH`; `HLD_PATH` and `SPEC_PATH` optional.
Feature flag agents (`feature-flag-reviewer`) require `REGISTRY_PATH`; `CODE_PATH` optional.
IaC agents (`iac-reviewer`) require `IAC_DIR` and `TOOL`.
Database ERD agents (`database-erd-reviewer`) require `ERD_PATH`; `SPEC_PATH` optional.
Visual regression agents (`visual-regression-reviewer`) require `TEST_FILES` and `SNAPSHOT_DIR`.
Chaos agents (`chaos-reviewer`) require `TEST_FILES`; `HLD_PATH` and `SPEC_PATH` optional.
Incident response agents (`incident-response-reviewer`) require `PROCESS_PATH` and `POSTMORTEM_PATH`; `SLO_PATH` optional.
Production readiness agents (`production-readiness-reviewer`) require `PRR_PATH`; `SLO_PATH`, `ROLLBACK_PATH`, and `SPEC_PATH` optional.
Portfolio agents (`portfolio-reviewer`) require `PORTFOLIO_PATH`; `WIP_LIMIT` optional.
Service scaffolding agents (`service-scaffolding-reviewer`) require `SCAFFOLD_DIR`; `CATALOG_PATH` and `SCORECARD_PATH` optional.
Onboarding agents (`onboarding-reviewer`) require `ONBOARDING_PATH`; `HLD_PATH` and `SPEC_PATH` optional.
Outcome review agents (`outcome-review-reviewer`) require `OUTCOME_PATH` and `CONTEXT_PATH`.
DAST agents (`dast-reviewer`) require `CI_CONFIG_PATH`; `OPENAPI_PATH` and `ZAP_RULES_PATH` optional.
Accessibility agents (`accessibility-reviewer`) require `TEST_FILES`; `SPEC_PATH` and `BUSINESS_CONTEXT_PATH` optional.
Linter agents (`linter-reviewer`) require `PROJECT_ROOT` and `CHANGED_FILES`.
Delivery-metrics agents (`delivery-metrics-reviewer`) require `REPORT_PATH`; `LEDGER_PATH` optional.
Test-scenario agents (`test-scenario-reviewer`) require `SCENARIOS_PATH` and `SPEC_PATH`; `LLD_PATH` and `ITERATION` (`k/N`) optional.
See each `agents/<name>.md` for the full input contract.

### Model Right-Sizing Criteria

**Rule:** Use the cheapest model that can catch the failures the agent is meant to catch. The cost of a missed finding always exceeds the cost of a more capable model.

| Model | Use when |
|-------|---------|
| **opus** | Judgment-heavy: findings require reasoning about subtle behavioral equivalence, language-standard nuances, architectural trade-offs, threat actors, or spec falsifiability. A cheaper model would produce false negatives that defeat the purpose of the review. |
| **sonnet** | Mechanically complex but judgment-light: structural pattern matching, format validation, coverage mapping where findings are deterministic given the input. |
| **haiku** | Never for review agents. Review is judgment work. |

**Current assignments and rationale:**

| Agent | Model | Judgment load | Right-size verdict |
|-------|-------|--------------|-------------------|
| `pr-reviewer` | opus | High — multi-dim code review, security patterns, spec traceability | ✅ Correct |
| `security-reviewer` | opus | High — threat modeling, cryptographic correctness, trust boundary reasoning | ✅ Correct |
| `spec-impl-reviewer` | opus | High — behavioral equivalence: "does code actually satisfy AC?" | ✅ Correct |
| `test-quality-reviewer` | opus | Medium-high — mock boundary judgment, mutation reasoning ("would this catch a subtle bug?") | ✅ Correct (Sonnet would miss TC honesty failures) |
| `formal-verification-reviewer` | opus | High — spec-correctness judgment ("is this the right contract, or a vacuous/over-strong one?"), guarantee-vs-tool-output reasoning (bounded vs unbounded), detecting silently-discharged obligations. A cheaper model would rubber-stamp a proof of a wrong spec | ✅ Correct |
| `full-project-reviewer` | opus | High — cross-file coherence, architectural pattern reasoning | ✅ Correct |
| `language-expert-reviewer` | opus | High — language-standard nuances, UB, ownership, unsafe invariants | ✅ Correct |
| `business-context-reviewer` | opus | High — product judgment ("is this solution-framed?"), metric measurability assessment, JTBD completeness, internal consistency across problem/metric/non-goals | ✅ Correct |
| `hld-reviewer` | opus | High — architecture quality judgment, threat model adequacy, ADR reasoning quality | ✅ Correct |
| `spec-quality-reviewer` | opus | High — falsifiability judgment, TC honesty ("would a wrong impl pass this?") | ✅ Correct (Sonnet handles format checks; Opus needed for quality checks 2a-2d) |
| `plan-reviewer` | opus | Medium-high — Karpathy anti-pattern judgment, YAGNI/SOLID violations, type consistency tracking | ✅ Correct |
| `portfolio-reviewer` | opus | High — distinguishing genuine WSJF economic sequencing from gut-ranking, and judging whether a WIP-limit breach is a real capacity call or AI-throughput rationalization, is reasoning a checklist-matcher would miss | ✅ Correct |
| `ci-reviewer` | opus | Medium-high — security hygiene judgment (OIDC vs secrets, pinning), DORA readiness reasoning, environment gate adequacy | ✅ Correct |
| `observability-reviewer` | opus | Medium-high — SLO quality judgment (are targets meaningful?), alert design (symptom vs cause reasoning), runbook adequacy ("investigate" ≠ remediation) | ✅ Correct |
| `deployment-reviewer` | opus | High — DB migration safety requires deep judgment (subtle lock patterns, backward-compatibility reasoning), rollback adequacy ("revert" ≠ command), strategy-migration alignment requires systems reasoning | ✅ Correct |
| `integration-test-reviewer` | opus | High — "is this testing the real behavior or the mock's behavior?" is a judgment call, SQLite-vs-PostgreSQL behavioral differences require deep knowledge, isolation violation detection requires understanding test execution model | ✅ Correct |
| `api-contract-reviewer` | opus | High — breaking change detection requires deep API versioning knowledge, security gap assessment requires auth/authz reasoning, schema quality (float vs string for money) requires financial systems knowledge | ✅ Correct |
| `e2e-reviewer` | opus | Medium-high — "is this a critical journey?" requires product judgment, selector quality assessment requires Playwright internals knowledge, test independence detection requires understanding of test execution model | ✅ Correct |
| `load-test-reviewer` | opus | High — threshold-to-NFR alignment requires reading both spec and script, appropriate test type selection (soak vs spike vs load) requires performance engineering knowledge, traffic modeling realism requires domain understanding | ✅ Correct |

| `api-versioning-reviewer` | opus | High — breaking change policy completeness requires API design expertise, sunset header RFC 8594 compliance requires standards knowledge, migration guide adequacy requires consumer empathy | ✅ Correct |
| `sequence-diagram-reviewer` | opus | High — "is this error path sufficient?" requires systems thinking, auth boundary placement requires security judgment, sync vs async distinction requires architecture knowledge | ✅ Correct |
| `feature-flag-reviewer` | sonnet | Mechanical — naming prefix match (regex), expiry field present (registry scan), CI job present (config check), defaultValue=false on temp flags (code scan) | ✅ Correct — Sonnet |
| `iac-reviewer` | sonnet | Mechanical — versions.tf present? (file check), backend not local? (keyword scan), sensitive flag? (variable scan), tfvars exist? (file check), tfsec in CI? (step detection), no plaintext secrets? (regex scan) | ✅ Correct — Sonnet |
| `service-scaffolding-reviewer` | sonnet | Mechanical — is each paved-road component present? (file-presence checks: CI config, SLO stub, contract stub, tests, runbook, resource limits, catalog entry, scorecard). Deterministic given the scaffold; no architecture judgment | ✅ Correct — Sonnet |
| `database-erd-reviewer` | sonnet | Mechanical — PK annotation present? (scan), FK references valid? (cross-check), cardinality notation? (symbol match), money as float? (field name + type scan) | ✅ Correct — Sonnet |
| `visual-regression-reviewer` | sonnet | Mechanical — toHaveScreenshot present? (pattern), animations disabled? (config check), snapshots in git? (.gitignore check), Docker pinned? (image tag check) | ✅ Correct — Sonnet |
| `chaos-reviewer` | sonnet | Mechanical — hypothesis present? (comment pattern), threshold allows failures? (number check), abort criteria? (documentation check), CI target? (URL pattern), seed reproducibility for DST artifacts? (pattern match) | ✅ Correct — Sonnet |
| `incident-response-reviewer` | sonnet | Mechanical — severity levels present? (count check), SLAs are numbers not prose? (format check), 7 postmortem sections present? (section count), MTTD/MTTR defined? (pattern match) | ✅ Correct — Sonnet |
| `onboarding-reviewer` | opus | High — "could a new engineer be productive in one day?" requires genuine newcomer perspective, narrative clarity judgment, cross-checking diagrams against HLD for staleness | ✅ Correct |
| `outcome-review-reviewer` | opus | High — "is this realized number measured or fabricated?" is the same evidence-vs-plausible-prose judgment as the PRR reviewer, and "flat but too-early vs genuinely failed" requires reasoning about HEART metric timelines a checklist-matcher would miss | ✅ Correct |
| `production-readiness-reviewer` | opus | High — "is this claim evidenced or just plausibly written?" is judgment work, especially on AI-authored PRRs; distinguishing a sourced SLO from a guessed one and a real dependency from a hallucinated one requires reasoning a checklist-matcher would miss | ✅ Correct |
| `dast-reviewer` | sonnet | Mechanical — ZAP action present? (pattern match), fail_action set? (config check), SARIF upload present? (step detection), auth configured? (secret reference check) | ✅ Correct — Sonnet |
| `accessibility-reviewer` | sonnet | Mechanical — is axe called? (pattern match), correct tags? (set comparison), assertion pattern? (code pattern), exclusion comments? (text search). No accessibility judgment required. | ✅ Correct — Sonnet |
| `linter-reviewer` | sonnet | Mechanical — tool detection via manifest pattern matching, output-clean check is deterministic, suppression scan is regex. No architectural judgment required. First Sonnet review agent. | ✅ Correct |
| `delivery-metrics-reviewer` | sonnet | Mechanical — band label vs 2024 DORA cluster (table lookup), fabricated-key detection (number present with no ledger/incident row = deterministic cross-check), flow-efficiency formula/withhold check, source-citation presence, delivery-vs-outcome keyword scan. No performance judgment. | ✅ Correct — Sonnet |
| `test-scenario-reviewer` | opus | High — "would a subtly wrong implementation pass this scenario?" and "is this the cheapest level that can observe the behavior?" are judgment calls, as are MC/DC independence on real decision logic and spotting failure modes the spec implies but never states; a checklist-matcher would pass vague oracles | ✅ Correct |

**When adding a new agent:** fill in the right-size verdict and add its row to `skills/engineer/catalogue.md` before merging. An agent created as `model: opus` without a rationale entry here is flagged for review.

---

## Metrics vocabulary: delivery metric ≠ business north-star

The harness measures two different things, and conflating them is a documented failure mode. Every skill and agent that touches a metric must respect this split:

| Aspect | **Delivery / operational metric** | **Business north-star** |
|---|---|---|
| Question | How fast and how reliably do we ship? | Did the shipped thing move the outcome it was justified by? |
| Examples | DORA four keys, flow efficiency, SLO/error budget, p99 latency, MTTD/MTTR, uptime | weekly active creators, activation rate, paid conversion, tickets deflected |
| Framework | DORA (dora.dev), Flow Framework | North Star Metric (Amplitude/Sean Ellis), HEART/GSM (Google) |
| Owned by | `delivery-metrics`, `observability-standards`, `ci-pipeline-setup`, `deployment-workflow`, `incident-response` | `business-context-intake` (defines) → spec `north_star` → `outcome-review` (measures) |

A delivery metric is a **guardrail**, not the needle. "Deployment frequency is elite" or "p99 is under target" says the machine runs well — it does **not** say the feature succeeded. That question belongs to `outcome-review` against the business north-star. A skill that presents a DORA/SLO number as evidence of business success has confused the layers; `delivery-metrics-reviewer` (D5) and `spec-quality-reviewer` (§2f) both reject that confusion.

---

## External skills loaded at install time

These are installed via `scripts/install/claude.sh` and available alongside this plugin.

| Source | What it adds |
|--------|-------------|
| `pbakaus/impeccable` | UI quality review |
| `emilkowalski/skill` | Frontend component patterns |
| `Leonxlnx/taste-skill` | Visual taste heuristics |
| `DietrichGebert/ponytail` | YAGNI/lazy-dev ladder — reach for stdlib/native/existing-dependency before new code; installed for every host (Claude Code and Copilot via `plugin marketplace add`/`plugin install`, Codex via `codex plugin marketplace add`/`codex plugin add`, opencode via a `plugin` entry in `~/.config/opencode/opencode.json` plus its `skills/` symlinked into opencode's global skill dir) |
| `mksglu/context-mode` | Local sandboxed tool-output compression (MCP server, hooks, and `/ctx-doctor`, `/ctx-stats`, `/ctx-upgrade` skills; requires Node.js ≥ 24.15.0) — installed for every host via `scripts/install/context-mode.sh` (Claude Code via plugin marketplace, Codex via plugin marketplace + `context-mode setup --yes --agents codex` to trust hooks, Copilot CLI via `npm i -g context-mode` + `context-mode setup --yes --agents copilot-cli`, opencode via version-aware `opencode plugin` + `context-mode setup --yes --agents opencode`) |
| Android skill pack (step 16) | Kotlin/Compose/KMP: `chrisbanes/skills`, `skydoves/android-testing-skills`, `skydoves/compose-performance-skills`, `rcosteira79/android-skills`, `new-silvermoon/awesome-android-agent-skills`, `aldefy/compose-skill`, `hamen/compose_skill`, `Meet-Miyani/compose-skill`, `Drjacky/claude-android-ninja`, `ceorkm/mobile-app-ui-design`, `jimliu/baoyu-skills` — overlapping by design; the `android-advisor` overlay resolves precedence per sub-task |

> `mukul975/Anthropic-Cybersecurity-Skills` (754 skills) is commented out in `scripts/install/claude.sh` — uncomment to enable.

---

## Editing skills

Each skill lives in `skills/<name>/SKILL.md` with YAML frontmatter:

```yaml
---
name: <kebab-case>
description: >
  One sentence that tells an AI host WHEN to invoke this skill automatically.
  This text is the trigger — be specific and actionable.
---
```

The body is the prompt the host receives when the skill is invoked.

Rules:
- **Catalogue row, always.** Adding, renaming, or removing a skill, or changing
  what it is for or what it produces, updates its row in
  `skills/engineer/catalogue.md` in the same commit. Then run
  `python3 skills/engineer/scripts/catalogue-check` (must exit 0).
- **No forced hand-offs.** A skill never makes another skill run. If it works
  best after another, it says what the earlier skill would catch and asks the
  user whether to run it first or continue.
- `description` must answer "invoke this when…" — vague descriptions kill auto-trigger
- Keep body focused — one skill, one responsibility
- Auxiliary files (examples, prompts, references) go in `skills/<name>/` alongside SKILL.md
- Do not nest skills inside other skill directories
- **Teach reasoning, don't hardcode it.** A skill explains how to think about
  its job and how to iterate with the human; it does not hand the model fixed
  numbers, thresholds, word counts, or step counts to apply mechanically.
  Estimates, thresholds, and depth are derived at runtime for the case at
  hand, with the reasoning shown. Hardcode only what is intrinsic to the
  skill — a security mechanism, a host or API limit, a standard's own
  definition (MC/DC, Core Web Vitals), or a format another tool parses.
  Worked numbers belong in clearly labeled examples, never in rules.
- **SKILL.md stays under 20,000 bytes.** Claude Code truncates re-attached
  skills after compaction. Move detail into `references/` and point to it
  from the step that needs it.

---

## Editing agents

Agents live in `agents/<name>.md`. Frontmatter controls model routing and tool access:

```yaml
---
name: <name>
description: <one-line purpose>
model: opus   # or sonnet, haiku
---
```

These Markdown files are the source of truth. Every agent also has a row in
`skills/engineer/catalogue.md` (what it checks, its required inputs, its
model); adding, renaming, or removing an agent, or changing its purpose,
required inputs, or model, updates that row in the same commit, then run
`python3 skills/engineer/scripts/catalogue-check`. Do not hand-maintain
duplicate Codex, opencode, or Copilot prompts: the adapters described under
*Available agents* generate them, and the native agent profiles need an
installer re-run after a source change.

---

## Editing Copilot extensions

`extensions/<name>/extension.mjs` files are Copilot CLI extensions. Copilot
loads them live from this checkout as part of the plugin; there is no install
step and no build. After changing one, run `extensions_reload` (or start a new
session) and its `--selftest`. Shared code goes in `extensions/lib/` (Copilot
only loads `extensions/<name>/extension.mjs`, so a lib file is never started
on its own); load the SDK through `extensions/lib/copilot-sdk.mjs`, never by a
hardcoded alias. Live-test keepalive timing
with a short `ttlSeconds` in `~/.private-ai-harness/keepalive.json`, then delete
it: the file is shared by every session. Don't return `additionalContext` from
an extension pre-tool hook: Copilot delivers it as a steering message, which
interrupts `read_bash` and reads as human input. Claude Code, Codex, and
opencode ignore this directory.

---

## Doc-sync rule

**Any change to skills, agents, install steps, or plugin structure must update:**

1. `AGENTS.md` — skill/agent tables, external skill list, input contracts, and the rules below
2. `README.md` — install step list, prerequisites, skill/agent tables
3. `skills/engineer/catalogue.md` — **always** when a skill or agent is added, renamed, removed, or changes what it is for, what it produces, or what inputs it needs. The catalogue is how humans and `/engineer` find tools; a tool missing from it is effectively invisible.

Treat these three files as one synchronized set: if one changes, check the
others, and update them in the same commit. `CLAUDE.md` only imports this
file, so it never needs a sync edit.

| Change | Must update |
|--------|-------------|
| New, renamed, or removed skill | `AGENTS.md` skill table, `README.md` skill table, `catalogue.md` row |
| New or changed agent (purpose, inputs, model) | `AGENTS.md` agent table, `README.md` agent table, `catalogue.md` row |
| Skill's purpose or output changes | `catalogue.md` row (and the AGENTS/README rows if their summary is now wrong) |
| New install step | `README.md` install list, `AGENTS.md` external skills (if applicable) |
| Version bump rule change | `AGENTS.md` version bump table |
| Upstream skill change | `AGENTS.md` upstream section |
| New repo rule or convention | The matching `AGENTS.md` section |

Before committing, run `python3 skills/engineer/scripts/catalogue-check`; it
must print `catalogue in sync` (exit 0).

---

## Upstream skills to monitor

Two local skills are sourced from external references and can drift:

| Skill | Upstream | Check |
|-------|----------|-------|
| `skills/caveman/SKILL.md` | [emilkowalski/skill](https://github.com/emilkowalski/skill) | `gh repo view emilkowalski/skill --web` |
| `skills/using-superpowers/SKILL.md` | [obra/superpowers](https://github.com/obra/superpowers) — **local deviation since 6.0.0:** forced hand-offs (`REQUIRED SUB-SKILL`, HARD-GATEs that start another skill) in brainstorming, writing-plans, executing-plans, and subagent-driven-development are rewritten as "explain the intent and ask"; keep that when syncing. Reviewed against v7.1.0 (v7.1.0 integrated: brainstorming states an `"I think…"` reading instead of asking why when the request and project make it plain, pairs an unprompted question with a proposed design to approve in one reply, skips doc and plan when the whole fix fits in one message, builds standalone one-file tools directly with stated defaults, and commits specs by path; visual companion adds keyboard Enter/Space + `aria-pressed` selection, vertical `.card-image` stacking, flag-value checks, Cursor auto-foreground, and session-dir stop example; `using-git-worktrees` verifies `START_HEAD` in native worktrees, checks ignore status on the chosen directory, avoids clobbering Zsh `path`/`PATH`, gates `poetry install` on `poetry.lock`/`[tool.poetry]`, and covers multi-repo plans; `finishing-a-development-branch` refuses deleting uncommitted files or `.ai/sdd`/`.ai/brainstorm` scratch without an explicit choice, recognizes configured worktree paths, and carries deferred findings into PR bodies; `writing-plans` drops `(recommended)`, stale line numbers, and `feat:` from its template; SDD and `executing-plans` branch off `main`/`master` via `references/branch-guard.md`, invoke helpers via `bash`, run plan closing sections before final review, and harden `sdd-workspace`/`task-brief`/`review-package` for plan-header briefs, footer bounding, temp-staged writes, concurrent claims, deleted plans, `^{commit}` checks, and full commit messages; `requesting-code-review` drops duplicate per-task SDD reviews; `systematic-debugging`, `writing-skills`, `render-graphs.js`, `.gitattributes`, and Codex/Gemini/OpenCode tool notes updated. Skipped: `diagnosing-superpowers`, `executing-plans` `task-start`/`task-done`, polyglot/POSIX `session-start` hooks, and Pi/Hermes/Muse/Kimi/Antigravity plugins not present locally. v7.0.2 integrated: brainstorming asks only when the answer changes what gets built and otherwise proposes its call, asks why first with no options attached, shows named choices with trade-offs and a pick, reads from how the human talks whether they want the technical choices, opens with a short design to approve when nothing is open, does recon and process steps without asking, and sketches in text before offering the visual companion; `start-server.sh --project-dir` resolves relative paths; SDD helpers act on the current directory's repo via new `sdd-repo`, take `-C DIR`, are run by absolute path from the working tree, `task-brief` matches IDs like `A1`/`6b`/`2.1` exactly and refuses briefs swallowed by an unclosed fence, `review-package` guards empty or non-descendant ranges, and `sdd-workspace` disambiguates plans sharing a basename; opencode guidance maps namespaced skill ids to bare ids; systematic-debugging pressure-test prompts removed from the installed skill. Skipped: Pi/Hermes/Muse/Windows-hook bootstrap fixes and executing-plans `task-start`/`task-done` (not present locally). v7.0.1 integrated: brainstorming looks before it asks, echoes a detailed request with findings and asks the one open question, offers to skip only when not invoked by name, asks Socratic questions, lays out approaches in a message of their own, and writes a short design doc even for small changes; compaction-survival split — brainstorming, subagent-driven-development, and writing-skills SKILL.md files kept under 20,000 bytes with detail moved to `references/` read at the step that needs it; local writing-skills replaced with upstream 7.0.1 (it had missed 7.0.0's form-to-failure and micro-test guidance); executing-plans Example Workflow trim was a no-op (local variant has none); issue/PR templates and diagnosing-superpowers skipped as not present locally. Earlier, v7.0.0's brainstorming rebuild integrated — open-question first message, play-back chunks, sizing, how-it-gets-made ownership, builder check replacing the spec-document reviewer prompt — layered under the local business-context/REQ-spec/spec-quality-gate hard gates; also integrated the visual-companion literal-replace fix, systematic-debugging secret-safe example, and sdd-workspace `.gitignore` preservation; Antigravity/Hermes/Windows-hook/`task-done` changes skipped as unsupported or not present locally; v6.4.2's writing-plans philosophy shift previously integrated; upstream `plan-document-reviewer-prompt.md` dropped, superseded by the local `plan-reviewer` agent) | `gh api repos/obra/superpowers/tags --jq '.[0].name'` |

When upgrading: diff upstream against local, preserve local customizations, bump patch version.

---

## Version bump rules

Version lives in `.claude-plugin/plugin.json`,
`.claude-plugin/marketplace.json`, and `.codex-plugin/plugin.json`.

| Change | Bump |
|--------|------|
| Typo, description tweak, prompt fix | patch |
| New skill or agent; new auxiliary files in a skill directory (scripts, prompt templates) that add capability | minor |
| Structural change (manifest format, install flow, breaking rename or removal) | major |

Always bump all three before committing a skill/agent change. Claude Code then
uses `/reload-plugins`; Codex reinstalls the local plugin and starts a new
session.

---

## Commit discipline

Enforced by `scripts/commit-msg.sh` (installed as `.git/hooks/commit-msg`).

```
type(scope): imperative summary   ← ≤50 chars aim, ≤72 hard
<blank line>
WHY body — required when >1 file staged
```

Types: `feat` `fix` `docs` `refactor` `chore`
Scopes: `skills` `agents` `scripts` `plugin` `docs`

Sign off every commit (`git commit -s`): pull requests fail the DCO check
without a `Signed-off-by` line.

---

## PR review protocol

A session that opens on an already-open PR — answering bot comments (Talos,
CodeRabbit), a queued human review, or "address the review" — is **re-entering**
work, not starting fresh. Before the first fix:

- Invoke `closing-review-loops` explicitly. Its step 0 (MEASURE) asks "is
  this still one describable change?" — run it even if you don't yet know
  the branch's full history, because a branch can drift through many
  individually-small rounds that never re-trigger a first-submission-only
  gate.
- Never fix comment-by-comment. Batch every open finding, fix in one pass,
  run an internal self-review, push once, then re-trigger the external
  reviewer — the Iron Law in `closing-review-loops`.

This binds in every repo the harness touches, not just this one.

For an exploratory codebase review, `/review auto` publishes the entire
reviewer inventory (including inapplicable agents) and their purposes, selects
agents with valid artifacts and exact scopes, then runs them. `/review all`
remains the four-agent, PR-scoped gate; auto does not replace it.

---

## What not to do

- Don't create application code, test files, or CI pipelines in this repo
- Don't put repo rules in `CLAUDE.md`; it stays a one-line `@AGENTS.md` import
- Don't add, rename, or remove a skill or agent without its `skills/engineer/catalogue.md` row
- Don't make one skill force another to run; explain the intent and ask
- Don't add a build step — the plugin is loaded raw by every host
- Don't flatten `skills/` — each skill must be its own subdirectory
- Don't modify `scripts/commit-msg.sh` without testing the hook: `printf 'test(x): subject\n\nbody' | bash scripts/commit-msg.sh /dev/stdin`
