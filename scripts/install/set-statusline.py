#!/usr/bin/env python3
"""Point a host's statusLine at the harness HUD without discarding other settings.

Works for Copilot CLI and Claude Code, which share the statusLine shape:
{"type": "command", "command": ..., "refreshInterval": N}.

An existing statusLine is replaced only when it is empty, already the harness
HUD, or one of the HUDs it supersedes (griches/copilot-hud, the
session-optimizer statusline plugin). Any other command, including Claude
Code's own ~/.claude/statusline-command.sh, is kept unless --force is given.

Exit codes: 0 set or already set; 3 kept a custom statusLine (so installers
know not to retire the old HUD); 1 error.

@spec_id SPEC-3 @req_id REQ-008
"""

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

HARNESS_MARKER = "scripts/hud/statusline.mjs"
# Matched against the command string; plugin paths, never generic script names.
SUPERSEDED = ("copilot-hud", "session-optimizer")
KEPT = 3


def replaceable(command: str) -> bool:
    return not command or HARNESS_MARKER in command or any(name in command for name in SUPERSEDED)


def write_atomic(path: Path, settings: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def apply(path: Path, command: str, refresh: int | None, force: bool) -> tuple[int, str]:
    settings = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if not isinstance(settings, dict):
        raise SystemExit(f"{path}: expected a JSON object")
    current = settings.get("statusLine")
    current_cmd = current.get("command", "") if isinstance(current, dict) else ""
    if not replaceable(current_cmd) and not force:
        return KEPT, f"kept custom statusLine: {current_cmd} (re-run with --force to replace it)"
    updated = {"padding": current["padding"]} if isinstance(current, dict) and "padding" in current else {}
    updated.update({"type": "command", "command": command})
    if refresh:
        updated["refreshInterval"] = refresh
    if updated == current:
        return 0, "statusLine already set"
    settings["statusLine"] = updated
    write_atomic(path, settings)
    return 0, f"statusLine set (was: {current_cmd or 'unset'})"


def selftest() -> int:
    failures = []
    hud = 'node "/r/scripts/hud/statusline.mjs" --icons nerd'
    with tempfile.TemporaryDirectory() as d:
        def run(name, before, force=False):
            p = Path(d, name)
            if before is not None:
                p.write_text(json.dumps(before), encoding="utf-8")
            code, _ = apply(p, hud, 5, force)
            return code, json.loads(p.read_text(encoding="utf-8")) if p.exists() else None

        code, after = run("hud.json", {"a": 1, "statusLine": {"type": "command", "command": "~/.copilot/copilot-hud.sh", "padding": 1}})
        if not (code == 0 and after["statusLine"] == {"padding": 1, "type": "command", "command": hud, "refreshInterval": 5} and after["a"] == 1):
            failures.append("copilot-hud is replaced; padding and other settings survive")
        code, after = run("opt.json", {"statusLine": {"command": "bash ~/.claude/plugins/session-optimizer/statusline.sh"}})
        if not (code == 0 and after["statusLine"]["command"] == hud):
            failures.append("session-optimizer statusline is replaced")
        for name in ("claude-own.json", "mine.json"):
            cmd = "bash ~/.claude/statusline-command.sh" if name == "claude-own.json" else "~/mine.sh"
            code, after = run(name, {"statusLine": {"command": cmd}})
            if not (code == KEPT and after["statusLine"]["command"] == cmd):
                failures.append(f"custom statusLine kept without --force: {cmd}")
            code, after = run(name, None, force=True)
            if not (code == 0 and after["statusLine"]["command"] == hud):
                failures.append(f"--force replaces a custom statusLine: {cmd}")
        code, after = run("new/missing.json", None)
        if not (code == 0 and after["statusLine"]["command"] == hud):
            failures.append("a missing settings file is created")
        code, _ = run("hud.json", None)
        if code != 0 or len(list(Path(d).glob(".hud.json.*"))) != 0:
            failures.append("already set is a no-op and leaves no temp file")
    total = 7
    if failures:
        print(f"set-statusline selftest: {len(failures)}/{total} failed\n- " + "\n- ".join(failures), file=sys.stderr)
        return 1
    print(f"set-statusline selftest: {total}/{total} passed")
    return 0


def main() -> None:
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--command", required=True)
    parser.add_argument("--refresh", type=int, default=None, help="refreshInterval in seconds")
    parser.add_argument("--force", action="store_true", help="replace a custom statusLine too")
    args = parser.parse_args()
    code, message = apply(args.settings, args.command, args.refresh, args.force)
    print(message)
    sys.exit(code)


if __name__ == "__main__":
    main()
