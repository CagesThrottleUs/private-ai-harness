// Where is the agent actually working? A session starts in one checkout, but
// the agent may create a git worktree and work there, so the shell's own cwd
// keeps showing the starting branch. This reads the working directory off each
// tool call and resolves it to the git worktree that contains it.
// @spec_id SPEC-3 @req_id REQ-005
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";

const GIT_TIMEOUT_MS = 500;

const expand = (p, base) => {
  const home = p === "~" || p.startsWith("~/") ? homedir() + p.slice(1) : p;
  return isAbsolute(home) ? home : base ? resolve(base, home) : null;
};

// The last `cd <dir>` or `git -C <dir>` in a shell command; paths built from
// variables or substitutions are skipped rather than guessed.
export function dirFromCommand(command) {
  if (typeof command !== "string") return null;
  const arg = `(?:"([^"]+)"|'([^']+)'|([^"'\\s;&|)]+))`;
  const re = new RegExp(`(?:^|&&|\\|\\||;|\\n|\\()\\s*(?:cd|pushd)\\s+(?:--\\s+)?${arg}|\\bgit\\s+-C\\s+${arg}`, "g");
  let found = null;
  for (const m of command.matchAll(re)) found = m.slice(1).find((g) => g !== undefined);
  return found && !/[$`*]/.test(found) ? found : null;
}

// A path a tool call works on, or null.
export function pathFromTool(toolName, args) {
  if (!args || typeof args !== "object") return null;
  if (toolName === "bash") return dirFromCommand(args.command);
  if (typeof args.path === "string") return args.path;
  if (typeof args.paths === "string") return args.paths;
  if (Array.isArray(args.paths) && typeof args.paths[0] === "string") return args.paths[0];
  return null;
}

// Nearest existing directory at or above `p`.
function existingDir(p) {
  for (let d = p; d && d !== dirname(d); d = dirname(d)) {
    try { if (existsSync(d)) return statSync(d).isDirectory() ? d : dirname(d); } catch { /* keep walking */ }
  }
  return null;
}

// Resolves tool calls to worktree roots of the session's own repository (a
// worktree shares the main checkout's git common dir); a file read in some
// other repo is not "working there". Caches per directory, so git runs once
// per new directory, not once per tool call.
export function createWorktreeResolver({ cwd = process.cwd(), git = defaultGit } = {}) {
  const cache = new Map();
  const lookup = (dir) => {
    if (!cache.has(dir)) cache.set(dir, git(dir));
    return cache.get(dir);
  };
  return (toolName, args) => {
    const raw = pathFromTool(toolName, args);
    const abs = raw && expand(raw, cwd);
    const dir = abs && existingDir(abs);
    const hit = dir && lookup(dir);
    if (!hit) return null;
    // A session that did not start in a repository has no "own" repository.
    const home = lookup(cwd);
    return home && hit.common === home.common ? hit.top : null;
  };
}

function defaultGit(dir) {
  try {
    // fsmonitor off: a repository's config must not get to start a process here.
    const [top, common] = execFileSync("git", ["-c", "core.fsmonitor=false", "-C", dir, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      { encoding: "utf8", timeout: GIT_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    return top && common ? { top, common } : null;
  } catch { return null; }
}

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

// True when `workdir` is a different tree from the one `cwd` sits in. Both are
// resolved through symlinks, since git reports real paths and a shell may not.
export function isElsewhere(workdir, cwd) {
  if (!workdir || !cwd || !existsSync(workdir)) return false;
  const [w, c] = [real(workdir), real(cwd)];
  return !(c === w || c.startsWith(`${w}/`));
}
