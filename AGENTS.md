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
| `skills/<name>/scripts/` | Auxiliary scripts for a skill (e.g., `catalogue-check` in `engineer`, `verify-layout.py` and `render-pdf.sh` in `visual-pdf-artifacts`) |
| `skills/engineer/catalogue.md` | The tool catalogue: every skill and subagent grouped by job, with use-when, outputs, and each subagent's required inputs. `/engineer` reads it to pick tools; humans browse it directly |
| `skills/engineer/scripts/catalogue-check` | Stdlib Python drift check: exits 1 when the catalogue and the skills/agents on disk disagree (missing, extra, or duplicate rows) |
| `agents/<name>.md` | Canonical reviewer definition; Claude loads it directly, and Codex, opencode, and Copilot adapters are generated from it |
| `scripts/install/claude.sh` | One-shot shared + detected-host environment setup (Claude Code primary, also chains Codex install); step 19 points Claude's `statusLine` at the HUD and removes session-optimizer's `statusline` plugin; step 20 installs Context Mode via `scripts/install/context-mode.sh` |
| `scripts/install/codex.sh` | Codex plugin, custom-agent, global-guidance, sound-notify, and Context Mode installer |
| `scripts/install/opencode.sh` | opencode installer — symlinks `skills/` natively (removing links to deleted harness skills and the retired senior-dialogue consent plugin), registers Context7 MCP, installs sound plugin, commit-msg hook, adapts `agents/*.md` to opencode subagents, AGENTS.md guidance, ponytail, and Context Mode |
| `scripts/install/copilot.sh` | Copilot installer — registers this checkout as a local marketplace and loads the harness plugin live on new sessions (no copying), retains per-skill symlinks (removing links to deleted harness skills), adapts `agents/*.md` to native user-level custom agents and Agent Skills via `install-copilot-agents.py`, installs RTK, Context7, UI/Android skills, ponytail, and Context Mode; points `statusLine` at the HUD via `scripts/install/hud.sh` and, once it is set, disables `griches/copilot-hud` (never uninstalls it, since deleting a plugin's hook scripts makes open sessions reject every tool call); merges `defaultMode: autopilot` into `~/.copilot/settings.json` without replacing existing settings; wires sound hooks (dropping the retired senior-dialogue consent hooks) and global guidance. |
| `scripts/install/set-statusline.py` | Merge `statusLine` into Copilot's or Claude's `settings.json` atomically; replaces an empty, harness, or superseded HUD (copilot-hud, session-optimizer) but keeps any other custom command (exit 3) unless `--force`; `--selftest` |
| `scripts/install/global_rules.py` | Shared global-guidance builder and atomic `<!-- private-ai-harness:start/end -->` block writer across all four hosts (`ALWAYS_ON`, today `partner-stance`, `first-principles`, `divide-and-conquer`, and `research-hygiene`): inlines skill bodies for Codex, Copilot, and opencode (`always_on_rules`) and syncs live `@`-imports into `~/.claude/CLAUDE.md` (`--sync-claude`, stripping retired unfenced/CodeGraph blocks); `--selftest` |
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
| `brainstorming` | `/brainstorming` | When an idea is still fuzzy — draws out intent (open-question first message, play-back, sizing) and compares approaches before coding |
| `caveman` | `/caveman` | Ultra-compressed comms, ~75% token reduction |
| `code-documentation` | `/code-documentation` | Writing or modifying any public construct |
| `codebase-comprehension` | `/codebase-comprehension` | Before changing code you don't know well — maps relevant symbols, callers, data flow, and dependencies using structural code tools |
| `commit-discipline` | `/commit-discipline` | Generating compliant commit messages |
| `design-principles` | `/design-principles` | DRY, KISS, YAGNI, SOLID, GoF patterns — planning and review lens |
| `dispatching-parallel-agents` | `/dispatching-parallel-agents` | 2+ independent tasks |
| `domain-overlay` | `/domain-overlay` | Pattern for a precedence+ordering layer over overlapping externally-installed global skills in one technology domain — defines the four-part contract each `<domain>-advisor` instance must provide (detection signals, precedence table with tie-break reasons, stage-of-work mapping, pre-review audit gate); `/engineer` consults the matching instance first |
| `emil-design-eng` | `/emil-design-eng` | UI polish, component design, animation decisions, and invisible details that make software feel great — Emil Kowalski's design engineering philosophy |
| `engineer` | `/engineer` | **Front door to the tool catalogue** — `/engineer` browses `catalogue.md`, `/engineer <job>` shows one group, `/engineer <tool>` runs that skill or subagent, `/engineer <request>` picks the fewest fitting tools with a one-line reason each. Does only what was asked, treats prerequisites as advice (explain and ask), suggests next tools instead of chaining; review-discipline detail in `references/` |
| `github-workflows` | `/github-workflows` | GH Actions and PR workflow patterns |
| `high-level-design` | `/high-level-design` | When designing a new service, data model, external integration, or security boundary — C4 diagrams, tech selection, STRIDE threat model, failure modes, capacity planning, ADRs. Runs `hld-reviewer` before human approval. |
| `partner-stance` | always on | Candid & warm engineering partner stance: redefines helpfulness as stress-testing (no praise openers), holds verdicts under pushback unless new facts arrive, spawns a blind fresh-context subagent on deadlocked/high-stakes debates, and meets frustration/excitement in natural human sentences while keeping technical claims quarantined. Embedded in every host's global guidance via `scripts/install/global_rules.py` and `scripts/install/claude.sh` |
| `first-principles` | always on | Plain-English understanding & Feynman explanation rules: turn claims into testable questions, check rules/assumptions/breaking cases before agreeing, separate derived logic from live reality checks (`runnable check > live code > official docs > notes > memory`), and explain via a 1-2 line core model + one concrete toy example + break-it boundary test. Embedded in every host's global guidance via `scripts/install/global_rules.py` and `scripts/install/claude.sh` |
| `divide-and-conquer` | always on | Stepwise problem-solving & build protocol referencing `first-principles` (starting from the human's notes/hunch when shared): `0. Learn First -> 1. Core Idea -> 2. Smallest Parts (by responsibility) -> 3. Edge Cases -> 4. Full Draft -> wait for user "apply"` (`ponytail` when coding), with boundary shortcuts for pure Q&A and tiny 1-part changes. Embedded in every host's global guidance via `scripts/install/global_rules.py` and `scripts/install/claude.sh` |
| `research-hygiene` | always on | Rules against search smuggling: keep guessed values and conclusions out of search queries, sample before concluding, prefer distributions, and report every query verbatim. Embedded in every host's global guidance (Claude `@`-imports it; Codex, Copilot, and opencode embed it via `scripts/install/global_rules.py`) |
| `pr-creator` | `/pr-creator` | Draft and open PRs |
| `pr-review-non-negotiables` | (reference only, no `/` invocation) | Global, tool-agnostic PR review checklist (backward compat, migration, performance, reuse, testing, security, why/ROI, UX, determinism, over/underengineering balance, compatibility matrix) — referenced from user-global `CLAUDE.md` so it applies to every reviewer (`pr-reviewer`, `giving-code-review`, `requesting-code-review`, `scout-pr-review`) in every repo, layered above any repo-local `.scout/review-policy.md` |
| `review-severity` | (reference only, no `/` invocation) | Shared 5-level review severity scale (`blocker -> critical -> high -> med -> low` by `blast radius x likelihood`), gate consequences (`blocker`/`critical` hard-block, `high` visible fix-or-accept call, `med`/`low` non-blocking), and two-tier authority (subagents emit domain proposals; the main skill owns final re-classification with full context and explicit consequence disclosure) |
| `giving-code-review` | `/giving-code-review` | Acting as reviewer on a PR via `gh` — someone else's, or self-review of your own before requesting external review; walks every commit, explains the change first Feynman-style (concepts and architecture, not files), reviews directly and dispatches only targeted independent subagent(s) sized to diff risk instead of fanning out on every PR size, runs a trust-but-verify pass on claims, doubles rigor in self-review mode, and outputs per-file draft PR comments (line-pinned, severity blocker/critical/high/med/low, dimension, concrete impact on user-facing/caller/operations/security/developer-lifecycle + why, and falsifiable ask) with an approve/request-changes verdict |
| `receiving-code-review` | `/receiving-code-review` | Acting on review feedback — verify before implementing, and run the Pattern Propagation Check: fix every sibling occurrence of an accepted finding's pattern within the current PR's diff (analogous paths like CLI vs MCP / primary vs fallback, every call site of a changed shared helper, and a determinism self-check on new concurrency), not just the flagged line; then the Proportionality Gate — a real, in-scope finding needing a disproportionate rewrite (formal proof, multi-site truth table) gets a simpler fix or a follow-up ticket, not a maximal one |
| `closing-review-loops` | `/closing-review-loops` | Closing a review round to zero negotiable rounds — after fixing findings and before re-triggering any external reviewer (Talos/CodeRabbit/human), batch every open finding, fix in one pass, run an internal self-review that hunts the same failure classes plus fix-introduced regressions, push once, then re-trigger; re-checks cumulative branch size/commit count and cohesion every round — not only at first submission — and reports a commits/LOC receipt after each push; strong-default gate with recorded-reason override |
| `refactoring` | `/refactoring` | Behavior-preserving restructure with test guard at every step — names the smell (god class/duplication/nesting/coupling), establishes test baseline, one structural move per micro-commit, behavior verified after each; zero new behavior |
| `requesting-code-review` | `/requesting-code-review` | Requesting a review; before re-triggering an external reviewer after a fix, gates on `closing-review-loops` (internal self-review clean first) |
| `research-spike` | `/research-spike` | Time-boxed feasibility, comparison, or POC investigation — answer is the deliverable, not code; spike code is throwaway |
| `review` | `/review`, `/review auto` | Central entry point for all review types; auto publishes every reviewer with its purpose and selects applicable agents and file scopes for a codebase or diff without changing `/review all` |
| `sound-toggle` | `/sound-toggle` | Toggle, mute, unmute, or check status of harness hook audio (`assets/sounds/` via `~/.private-ai-harness/beep-disabled`) across Claude Code, Copilot CLI, Codex, and opencode (Copilot CLI also exposes instant `/sound:toggle`) |
| `systematic-debugging` | `/systematic-debugging` | Root-cause & dynamic bug proving — traces backward to origin, checks upstream caller reachability (`Detective`), proves failure reason dynamically in `<=3` tries (`Prover`, or marks `UNVERIFIED` when env-blocked), bisects test-order pollution in `O(log N)`, verifies `A->B->A` causal fixes on flakes/races, and halts to rethink design after 3 failed fixes |
| `teacher` | `/teacher` | **Learning track, separate from build work** — never touches production code. Takes a request, evidence-maps what was actually built (cited `file:line`) against an ideal solution backed only by derived complexity proofs, official docs, or canonical references (no hand-wavy claims), then runs a Socratic question loop to surface the drift — never states the fix. Assigns near- and far-transfer exercises, grades the returned explanation via feed up/feed back/feed forward, and logs concepts for spaced re-quizzing. Exists to prevent engineering skill atrophy. |
| `test-driven-development` | `/test-driven-development` | Unified test authoring & TDD — maps caller/test graph impact first (`TDAD`), matches loop to job (`RED->GREEN`, caller bug repro + adjacent case, or legacy pinning), picks the sharpest check (literal examples, property/fuzz generators, exhaustive state/interleaving checks, metamorphic, differential), and enforces public-contract entry + honest fakes + determinism |
| `git-worktrees` | `/git-worktrees` | Sibling worktree lifecycle (`../<repo>-<slug>`): delta-only initialization via OS CoW (`clonefile`/`--reflink`) and shared caches without touching `main`, repo-convention commit + component/build sync, and PR-status (`MERGED`/`CLOSED`) donor-safe cleanup |
| `using-superpowers` | `/using-superpowers` | How to find and invoke skills |
| `verification-before-completion` | `/verification-before-completion` | Verify before marking done — includes linter gate (Ruff/Biome/golangci-lint/Clippy auto-detected, zero issues required, dispatches `linter-reviewer`) |
| `visual-pdf-artifacts` | `/visual-pdf-artifacts` | Human-facing specs, architecture reviews, plans, work summaries, comprehension maps, and Feynman/teacher explanations as self-contained, closed-loop **16:9 presentation PDFs** paired with editable HTML + inline vector SVG — dynamic per-deck art direction (drawing on `impeccable`, `taste-skill`, `emil-design-eng`, zero template cloning or AI slop), intentional 2D canvas density, explicit rationale/assumptions/open decisions, verified by headless Chrome DOM/SVG/geometry/density/closure gate (`scripts/verify-layout.py`), Ghostscript visual self-inspection (`scripts/render-pdf.sh`), and CTM-aware (`tm × cm`) Acrobat comment-reading iteration loop (`scripts/extract-pdf-comments.py`) |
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
| `pr-reviewer` | opus | PR diff review — 6 dimensions (incl. AI-authored-code risk) + concrete impact & why per finding + regression-test check for fix-typed commits + global non-negotiables gate |
| `security-reviewer` | opus | Threat modeling, attack surface, auth/authz chains, cryptography |
| `test-quality-reviewer` | opus | Two-sided test quality & CI-economics gate across all test paradigms (unit, `Red-on-Base` bug regression, pinning/snapshot, property/metamorphic, differential, integration/contract, seeded simulation/chaos, E2E/visual/a11y, tail-latency) — verifies RIPR fault falsification while cutting negative-ROI CI and co-evolution tax |
| `full-project-reviewer` | opus | Holistic audit: code quality, security, reliability, performance + global non-negotiables gate |
| `language-expert-reviewer` | opus | Language-veteran review across 9 dimensions centered on behavioral correctness, invariant integrity, and language fit — not feature checklists. Supports C++, Rust, Python, TypeScript, Go, Java. |
| `hld-reviewer` | opus | Pre-human HLD quality gate — validates C4 diagrams, technology selection, STRIDE threat model, failure modes, capacity planning, ADR completeness, coverage, and AWS Well-Architected alignment. Invoked by `high-level-design` skill before human review. |
| `linter-reviewer` | **sonnet** | Linter gate validator — detects language from manifests, verifies correct 2025 tool used (Ruff/Biome/golangci-lint/Clippy), confirms zero output, type checker run, no new suppression comments. 4 checks. Invoked by `verification-before-completion`. |
| `test-scenario-reviewer` | opus | Pre-code test-scenario gate — reviews any planned scenario list or matrix (plain 1-line bullets, grouped rule examples, PR/Jira notes, docs, or spec) before test or production code exists: blind rule/transition/bug-fix gap check, realistic-mistake honesty & natural-language smell check, 6 check types x cheapest hermetic boundary, MC/DC on high-risk decisions, determinism, Native/Android-client-RTL/Web-service hazards, CI/E2E bloat cuts, and open behavior questions separated for the human. |

Code review agents (`pr-reviewer`, `security-reviewer`, `test-quality-reviewer`, `full-project-reviewer`, `language-expert-reviewer`) require `BASE_SHA` and `HEAD_SHA` (`test-quality-reviewer` takes optional `CONTEXT` and `AFFECTED_TESTS`). `pr-reviewer` also accepts optional `DIFF_FILE`, `PR_NUMBER` (read existing review threads via `gh` to flag adverse prior advice and amplify sound suggestions), and `REVIEW_POLICY` (repo review-policy file; auto-checks `.ai/review-policy.md` then repo-root `review-policy.md`).
All reviewer agents accept optional `REPORT_FILE` — if present, full findings are written there and only the verdict summary is returned to context.
Design agents (`hld-reviewer`) require `HLD_PATH`; `SPEC_PATH` optional.
Linter agents (`linter-reviewer`) require `PROJECT_ROOT` and `CHANGED_FILES`.
Test-scenario agents (`test-scenario-reviewer`) require `SCENARIOS` and `INTENT` (file paths or inline notes/bullets); `DESIGN_CONTEXT`, `ITERATION` (`k/N`), and `REPORT_FILE` optional.
See each `agents/<name>.md` for the full input contract.

### Model Right-Sizing Criteria

**Rule:** Use the cheapest model that can catch the failures the agent is meant to catch. The cost of a missed finding always exceeds the cost of a more capable model.

| Model | Use when |
|-------|---------|
| **opus** | Judgment-heavy: findings require reasoning about subtle behavioral equivalence, language-standard nuances, architectural trade-offs, threat actors, or test oracle honesty. A cheaper model would produce false negatives that defeat the purpose of the review. |
| **sonnet** | Mechanically complex but judgment-light: structural pattern matching, format validation, coverage mapping where findings are deterministic given the input. |
| **haiku** | Never for review agents. Review is judgment work. |

**Current assignments and rationale:**

| Agent | Model | Judgment load | Right-size verdict |
|-------|-------|--------------|-------------------|
| `pr-reviewer` | opus | High — multi-dim code review, security patterns, AI-authored-code failure modes | ✅ Correct |
| `security-reviewer` | opus | High — threat modeling, cryptographic correctness, trust boundary reasoning | ✅ Correct |
| `test-quality-reviewer` | opus | High — RIPR strong-mutation reasoning, boundary/seam judgment, oracle validity across pinning/property/simulation/integration paradigms, and marginal CI-cost trade-offs | ✅ Correct (Sonnet would miss subtle oracle & seam failures) |
| `full-project-reviewer` | opus | High — cross-file coherence, architectural pattern reasoning | ✅ Correct |
| `language-expert-reviewer` | opus | High — language-standard nuances, UB, ownership, unsafe invariants | ✅ Correct |
| `hld-reviewer` | opus | High — architecture quality judgment, threat model adequacy, ADR reasoning quality | ✅ Correct |
| `linter-reviewer` | **sonnet** | Mechanical — tool detection via manifest pattern matching, output-clean check is deterministic, suppression scan is regex. No architectural judgment required. | ✅ Correct |
| `test-scenario-reviewer` | opus | High — "would a subtly wrong implementation pass this scenario?" and "is this the cheapest level that can observe the behavior?" are judgment calls, as are MC/DC independence on real decision logic and spotting implied failure modes | ✅ Correct |

**When adding a new agent:** fill in the right-size verdict and add its row to `skills/engineer/catalogue.md` before merging. An agent created as `model: opus` without a rationale entry here is flagged for review.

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
