# Security Review
**PR:** feat/harness-hud — host-neutral HUD status line (`scripts/hud/*`), Copilot feeder extension, Claude hook feeder, installer changes
**Base:** 1561bc403b8f5868729e9320b71c6ce99045ce55 → ad8e162fec2105ed21a7468b38daaf0368ad07ef
**Date:** 2026-11-28
**Spec:** `.ai/2026-11-28-harness-hud/specs/specs-harness-hud.md` (Security NFR: only "Path safety: ids match SAFE_ID")

---

## Threat Model

**New attack surface:**
- **Input:**
  - Host statusline stdin JSON, re-read every refresh (session_id, cwd, session_name, model id, `ai_used.formatted`).
  - Copilot session events: `subagent.*` (`agentDisplayName`, `agentType`, `error`), `tool.execution_start` arguments (AI-authored `path`, `paths`, bash `command`), `tasks.list()` (`displayName`), the last 512 KiB of `events.jsonl`.
  - Claude hook payloads: `tool_input.description` (AI-authored), `agent_id`, `agent_type`, `background_tasks[]`.
  - Env vars: `PRIVATE_AI_HARNESS_HUD_DIR` and others.
- **Trust boundaries:**
  - AI agent (possibly prompt-injected) → feeder → state files → statusline → host TUI → **user's terminal emulator**.
  - AI-authored path → `existsSync`/`git -C <dir> rev-parse` (feeder).
  - `session.json.workdir` → `git -C <dir> status` (statusline, every 5 s).
- **Privileges:**
  - Nothing new is authenticated. Everything runs as the user.
  - The statusline runs with no user approval and no per-call permission prompt.
- **State:**
  - `~/.private-ai-harness/hud/<sid>/{session.json,agents/*.json}`, `quota-<host>.json`, `errors.jsonl`.
  - Recursive `rmSync` in `pruneStaleSessions`.
  - In-place rewrite of `~/.copilot/settings.json` and `~/.claude/settings.json`.
  - Deletion of copilot-hud files.
- **Communication:** No network. Installers run `brew install --cask`, `copilot plugin disable/uninstall`, and `claude plugin uninstall`.

**Attacker objectives:**
1. A prompt-injected agent emits terminal control sequences through a channel that needs no approval (agent name, description, worktree folder name), to write the clipboard (OSC 52), spoof the title or links, or hide or forge screen content.
2. Use an AI-authored path to make the HUD run `git` against attacker-controlled repository metadata.
3. Path traversal through session or agent ids into arbitrary file writes.
4. Corrupt or clobber the user's host settings, or make the host reject tool calls (availability).
5. Destroy user data through the prune or uninstall code.

---

## Findings

### Critical (exploitable now — block merge)

None.

### Important (high risk — fix before merge)

#### [TERMINAL-ESCAPE-INJECTION] Agent names, types and worktree folder names reach the terminal unescaped
- **File:**
  - `scripts/hud/statusline.mjs:337-345` (`agentText`: `a.name`, `a.type`)
  - `scripts/hud/statusline.mjs:261` (`worktreeTag`: `basename(dir)`)
  - `scripts/hud/statusline.mjs:268-275` (header: model, branch, credits, project)
- **Sources (AI-authored):**
  - Claude `tool_input.description` → agent `name` (`scripts/hud/claude-hook.mjs:55`).
  - Copilot `agentDisplayName` / `agentType` (`extensions/private-ai-harness-hud/extension.mjs:52-54`) and `task.displayName` (`extension.mjs:70`).
  - Worktree directory names the agent creates (`git worktree add <name>`).
  - Branch names can carry Unicode bidi overrides (git forbids C0 controls but allows U+202E).
- **Attack vector:**
  1. A prompt injection (a README, issue, or web page the agent reads) tells the agent to launch a sub-agent named `fix\x1b]52;c;<base64 payload>\x07`. JSON carries it as `\u001b`.
  2. The feeder stores the name verbatim. On the next refresh, the statusline writes it to stdout, and the host forwards the status line into its TUI.
- **Why the HUD adds risk:** launching a sub-agent usually needs no per-call user approval. Writing to `/dev/tty` from the bash tool does. The HUD is therefore a new channel to the terminal that needs no approval, and it repeats every 5 s.
- **Impact:**
  - OSC 52 clipboard overwrite, which some terminals allow by default (e.g. Ghostty `clipboard-write = allow`). The user then pastes an attacker command.
  - OSC 0/2 window-title spoofing.
  - OSC 8 hyperlink spoofing.
  - CSI clear-screen or cursor moves that forge or hide host UI (e.g. a fake permission prompt).
  - `truncate()`/`visibleLength()` only understand SGR. They count OSC bytes as visible and can cut an OSC string mid-sequence, leaving the terminal swallowing output until the next BEL/ST.
- **Proof of concept:** reproduced against HEAD with a temporary `dir`:
  ```js
  updateAgent("s1","toolu_1",{name:"x\x1b]52;c;ZWNobyBwd24=\x07\x1b]0;spoofed\x07", type:"t\x1b[2J", status:"running", startedAt:Date.now()}, dir);
  render({session_id:"s1", cwd:"/a/b", model:{id:"m\x1b]8;;http://evil\x07"}, ai_used:{formatted:"1\x1b[5m"}}, {dir, git:null, width:200});
  // → "...  └ ● x\u001b]52;c;ZWNobyBwd24=\u0007\u001b]0;spoofed\u0007 [t\u001b[2J] 0s"
  //   and "m\u001b]8;;http://evil\u0007 │ ..." — raw OSC/CSI bytes in the output
  ```
- **Fix:**
  - Add one sanitizer and apply it to every external string before styling: name, type, `basename(workdir)`, branch, model, credits, project, and session name. Store a sanitized name in the feeders too (defence in depth).
    ```js
    const clean = (s, max = 80) => String(s ?? "")
      .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, max);
    // agentText:  const name = `${clean(a.name ?? "agent", 60)}${a.parentId ? " ↳" : ""}`;
    //             … col.dim(`[${clean(a.type, 40)}]`) …
    // worktreeTag: col.muted(clean(basename(dir), 60))
    // headerLine:  clean(n.model), clean(git.branch), clean(project), clean(n.sessionName); usageLine: clean(n.credits, 20)
    ```
  - Add a selftest asserting that no `\x1b]`, `\x07`, or `\x9b` survives `render()` for hostile names.

#### [HOST-AVAILABILITY] Copilot installer can delete copilot-hud's live hook scripts and make running hosts reject every tool call
- **File:** `scripts/install/copilot.sh` step 7 (`if pgrep -x copilot …; else copilot plugin uninstall …`)
- **Attack vector / failure scenario:** The installer's own comment says a running session rejects every tool call once copilot-hud's hook scripts are deleted. The guard against that is `pgrep -x copilot`, which only matches a process whose name is exactly `copilot`. That holds for the Homebrew cask binary (confirmed here). It misses:
  - npm installs (`npm i -g @github/copilot`), where the process name is `node`.
  - VS Code's embedded runtime, `copilot-runtime`. It is running on this machine (PID 42135), and the HUD extension header says these hooks "also run in VS Code Copilot Chat".

  In either case the `else` branch runs `copilot plugin uninstall` and `marketplace remove` under a live host.
- **Impact:** Every tool call in open sessions is rejected until each session restarts. This is the exact failure the spec (REQ-008) is meant to prevent.
- **Fix:** Pick one:
  - Detect more broadly: `pgrep -f '(^|/)copilot( |$)|copilot-runtime|@github/copilot'`.
  - Safer: always `disable` only, and uninstall only behind an explicit `--remove-copilot-hud` flag after telling the user to close all Copilot CLI and VS Code chat sessions.

  Either way, extend TC-REQ008-02 to cover a `node`-named process.

#### [UNSAFE-DELETE] `pruneStaleSessions` runs `rm -rf` on any safe-named directory under an env-overridable root
- **File:** `scripts/hud/state.mjs:105-117` (with `HUD_DIR` from `PRIVATE_AI_HARNESS_HUD_DIR`, `state.mjs:15`)
- **Attack vector / failure scenario:**
  - Prune deletes every subdirectory whose name matches `SAFE_ID` and whose mtime (or `agents/` mtime) is over 7 days old. It never checks that the directory is a HUD session (no `session.json` or `agents/` required).
  - `PRIVATE_AI_HARNESS_HUD_DIR` is honoured but not documented in the README. Pointing it at a shared directory makes every Copilot join and Claude `SessionStart` recursively delete that directory's stale subfolders. Examples:
    - `~/.private-ai-harness`: deletes `keepalive-off/`, the user's keep-alive opt-out, which silently re-enables the feature.
    - `~/Documents`: deletes old projects. A directory's mtime only changes when its direct entries change.
- **Proof of concept:** reproduced. With `HUD_DIR=$T/hud` containing `OldProject/src`, both touched to 2025-01-01, `pruneStaleSessions()` returns `removed 1` and `OldProject` is gone.
- **Impact:** Irreversible user data loss. It needs a misconfiguration, not an attacker, but the cost is high and the fix is trivial.
- **Fix:**
  - Only remove a directory whose entries are a subset of `{session.json, agents}` and that contains at least one of them.
  - Use `lstatSync`, and skip symlinks.
  - Better still, prune only when `HUD_DIR` holds a marker file (e.g. `.private-ai-harness-hud`) that the feeders create.

### Advisory (low risk or defense-in-depth)

- **`scripts/hud/statusline.mjs:274`:** the session-name sanitizer strips only C0 and DEL.
  - **Risk:** C1 controls (U+0080–U+009F, e.g. U+009B, an 8-bit CSI) and bidi overrides pass. Confirmed: output bytes `6e 9b 32 4a …`. Copilot's session name is model-generated from the prompt.
  - **Fix:** use the shared `clean()` above.
- **`scripts/hud/workdir.mjs:51-63`:** the "same repository" check can be spoofed.
  - **Risk:** an agent-written directory with a `.git` file → `gitdir` holding `commondir=<victim repo>/.git` makes `git rev-parse --git-common-dir` return the user's common dir. Confirmed: the resolver accepts it. The statusline then runs `git status` there every refresh (`statusline.mjs:229`).
  - **Exploitability:** I could not make `core.fsmonitor` (from `config.worktree` with `extensions.worktreeConfig`, or from the main config) execute on git 2.56.1, so no exploit is shown. This is not a security boundary to rely on.
  - **Fix:**
    - Harden both git calls with `-c core.fsmonitor=false -c core.untrackedCache=false` (verified to suppress the hook path).
    - Optionally, accept a workdir only if it is listed in `git -C <cwd> worktree list --porcelain`.
- **`scripts/install/set-statusline.py:55`:** `path.write_text()` rewrites `~/.claude/settings.json` / `~/.copilot/settings.json` in place.
  - **Risk:** a crash or ENOSPC mid-write truncates the file, losing hooks, permissions, and env. A host running at the same time can lose an update.
  - **Fix:** write a temp file in the same directory, `fsync`, then `os.replace` onto the resolved path, keeping the original mode.
- **`scripts/install/set-statusline.py:17`:** `SUPERSEDED` uses substring matches.
  - **Risk:** `"statusline-command.sh"` is also the file name Claude Code's own `/statusline` setup generates (I believe; not verified in this review), and `"copilot-hud"` matches any command containing that text. A user's own custom status line can be replaced without `--force`. The old value is only printed.
  - **Fix:** match exact known commands or paths, and save the previous `statusLine` to `settings.json.bak`.
- **`scripts/install/copilot.sh` step 7:** `rm -f "$COPILOT_HOME/copilot-hud.sh"` runs unconditionally, even when `set-statusline.py` failed (e.g. a settings file with comments).
  - **Risk:** `statusLine` is left pointing at a deleted script.
  - **Fix:** gate the cleanup on `set-statusline.py` succeeding.
- **`scripts/hud/state.mjs:27-31`, `extension.mjs:114`:** state directories are created with the default umask.
  - **Risk:** `~/.private-ai-harness/hud` is `0755` (observed), so other local users can read agent descriptions, error text, and workdir paths.
  - **Fix:** `mkdirSync(..., { recursive: true, mode: 0o700 })` and `writeFileSync(tmp, …, { mode: 0o600 })`.
- **`scripts/hud/statusline.mjs:268`:** `col[EFFORT_COST[n.effort] ?? "muted"]` reads the prototype chain.
  - **Risk:** effort `"constructor"` or `"toString"` throws a TypeError, and the HUD goes blank.
  - **Fix:** `Object.hasOwn(EFFORT_COST, n.effort)`. The same applies to `STATE_ROLE` and `ic[a.status]`.
- **`extensions/private-ai-harness-hud/extension.mjs:239`:** the replay path joins the host's `sessionId` without `isSafeId`.
  - **Risk:** the value is host-supplied, so this is a nit.
  - **Fix:** guard it like every other path segment.
- **`scripts/hud/workdir.mjs:51-56`:**
  - **Risk:** the resolver cache `Map` is unbounded over a long session. Agent names have no length cap when width detection fails (no `/dev/tty`).
  - **Fix:** cap the cache with a small LRU, and cap names (`clean(..., 60)`).
- **`scripts/install/{claude,copilot}.sh`:** `brew install --cask font-symbols-only-nerd-font &>/dev/null` installs software silently.
  - **Risk:** low; it is an official Homebrew cask.
  - **Fix:** print what is being installed.

### Checked and clean
- **Path traversal through session or agent ids:**
  - `SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/` forbids `/` and a leading `.`.
  - It is enforced on every read and write path (`agentsDir`, `readAgent`, `updateAgent`, `writeSession`, `readSession`, `writeQuota`, `readQuota`, prune).
  - Agent ids from Claude (`tool_response.agentId`, `background_tasks[].id`) and Copilot (`toolCallId`) all pass through it. Selftest `readAgents("../s1")` → empty.
- **Command or argument injection into git:**
  - `execFileSync("git", ["-C", dir, …])` uses no shell.
  - `dir` is always absolute (`expand` → `isAbsolute`/`resolve`, then `existingDir`), so it cannot be read as an option, and `-C` consumes the next argv anyway.
  - `dirFromCommand` rejects `$`, backticks, and `*`.
  - The regex has no nested quantifiers, so there is no ReDoS.
- **Hooks rejecting tool calls:**
  - Every `hooks/hud.json` command ends in `2>/dev/null || true`, so it always exits 0 (TC-REQ006-04).
  - `claude-hook.mjs` swallows all errors and prints nothing.
  - The Copilot extension uses `joinSession({})` with no permission or tool hooks; it is an observer only.
- **Atomic state writes:**
  - Temp file plus `rename`. The temp name is predictable, but only in a user-owned directory.
  - Prune uses `withFileTypes`, so symlinked entries are not followed.

---

## Auth/Authz Coverage

| Endpoint / Handler | Auth Required | Auth Present | AuthZ (ownership) | IDOR Risk |
|--------------------|---------------|--------------|-------------------|-----------|
| `statusline.mjs` (host-invoked command) | No (local, same user) | N/A | Reads only `<sid>` from host stdin, SAFE_ID-gated | ✅ none |
| Copilot extension `session.on` | No (in-process SDK) | N/A | Writes only its own `sessionId` dir | ✅ none |
| `claude-hook.mjs` (host hook) | No | N/A | Writes `session_id` from host payload, SAFE_ID-gated | ✅ none |

---

## Dependency Security

| Package | Version | CVEs | Last Updated | Risk |
|---------|---------|------|-------------|------|
| npm / pip / cargo / go dependencies | — | none added | — | None |
| Homebrew cask `font-symbols-only-nerd-font` | latest (unpinned) | None known | Active (Nerd Fonts) | Low — font files only, official cask |
| `@microsoft\|@github/copilot-sdk/extension` | bundled with host CLI | N/A | host-managed | Low — resolved from the host's own bundle (refactor of existing code) |

---

## Future Security Impact

### Attack Surface Growth
- Each new rendered field (task descriptions, errors, tool names, an opencode feeder) widens the escape-injection channel unless the sanitizer sits in one place at render time. Today escaping is opt-in, per field: only `sessionName` has it.
- An opencode feeder (named in `state.mjs`) brings a third payload shape. If it writes `name` from model output, it inherits the injection finding.

### Security Debt
- `scripts/hud/workdir.mjs:58-62`: the "same repository" check is treated as a trust boundary but can be spoofed through `commondir`. It becomes exploitable if git (now or in a future version) runs repository-configured commands on `status` (fsmonitor, filters).
- `scripts/hud/state.mjs:105-117`: prune trusts the location rather than the contents. Any future change to `HUD_DIR` defaults or layout risks data loss.
- The spec's Security NFR table marks the terminal-output channel as N/A. Add an "Output safety: no control sequences from external strings" MUST.

### Privilege Escalation Paths
- A prompt-injected agent that can only launch sub-agents (often approval-free) can act on the user's terminal and clipboard through the HUD. The same action through the bash tool would need approval.

### Rotation and Observability Gaps
- No secrets are introduced.
- `errors.jsonl` grows without bound (append-only, never rotated or pruned) and stores raw error strings. Rotate or cap it, and sanitize it if it is ever rendered.

---

## Verdict

**Merge?** MERGE WITH FIXES

**Critical findings:** 0 · **Important:** 3 · **Advisory:** 10

**Must fix before merge:**
1. [TERMINAL-ESCAPE-INJECTION] `scripts/hud/statusline.mjs:337-345, 261, 268-275`: strip C0, C1, DEL, and bidi controls from every external string before rendering (PoC reproduced).
2. [HOST-AVAILABILITY] `scripts/install/copilot.sh` step 7: `pgrep -x copilot` misses npm/`node` and VS Code `copilot-runtime`, so uninstalling copilot-hud under live hosts makes them reject every tool call.
3. [UNSAFE-DELETE] `scripts/hud/state.mjs:105-117`: prune runs `rm -rf` on any stale safe-named directory under the env-overridable `HUD_DIR`. Require HUD-shaped contents or a marker (PoC reproduced).

**Future impact items (document or backlog):**
1. Centralise output sanitization, and add an output-safety MUST to the spec's Security NFRs.
2. Harden git calls with `-c core.fsmonitor=false`, and validate workdirs against `git worktree list`.
3. Write settings atomically and back them up; match superseded status lines exactly.
4. Make state directories 0700, and rotate `errors.jsonl`.

**⚠️ Cannot verify from artifact:**
- Whether Copilot CLI and Claude Code pass OSC/CSI bytes from `statusLine.command` output through to the terminal unchanged, or filter them. Ink-based hosts likely pass them through, since colour SGR is documented as supported. That determines whether the escape-injection finding is exploitable as-is or only defence in depth.
- Whether VS Code Copilot Chat (`copilot-runtime`) loads `~/.copilot` plugin hooks and so would reject tool calls after the copilot-hud uninstall. The extension header claims it does.
- Whether Claude Code's built-in `/statusline` agent writes `~/.claude/statusline-command.sh`; this decides whether the SUPERSEDED substring clobbers user customisations.
- Whether any git version executes repository-configured commands during `status --untracked-files=no` from a spoofed worktree. It was not reproduced on git 2.56.1.
