#!/usr/bin/env python3
"""Point a host's statusLine at the harness HUD without discarding other settings.

Works for Copilot CLI and Claude Code, which share the statusLine shape:
{"type": "command", "command": ..., "refreshInterval": N}.

An existing statusLine is replaced only when it is empty, already the harness
HUD, or one of the HUDs it supersedes (copilot-hud, session-optimizer's
statusline). Any other custom command is kept unless --force is given.
"""

import argparse
import json
from pathlib import Path

HARNESS_MARKER = "scripts/hud/statusline.mjs"
SUPERSEDED = ("copilot-hud", "statusline-command.sh", "session-optimizer")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--command", required=True)
    parser.add_argument("--refresh", type=int, default=None, help="refreshInterval in seconds")
    parser.add_argument("--force", action="store_true", help="replace a custom statusLine too")
    args = parser.parse_args()

    path = args.settings
    settings = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if not isinstance(settings, dict):
        raise SystemExit(f"{path}: expected a JSON object")

    current = settings.get("statusLine")
    current_cmd = current.get("command", "") if isinstance(current, dict) else ""
    replaceable = (
        not current_cmd
        or HARNESS_MARKER in current_cmd
        or any(name in current_cmd for name in SUPERSEDED)
    )
    if not replaceable and not args.force:
        print(f"kept custom statusLine: {current_cmd} (re-run with --force to replace it)")
        return

    updated = {k: v for k, v in (current or {}).items() if k == "padding"} if isinstance(current, dict) else {}
    updated.update({"type": "command", "command": args.command})
    if args.refresh:
        updated["refreshInterval"] = args.refresh
    if updated == current:
        print("statusLine already set")
        return
    settings["statusLine"] = updated
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(settings, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"statusLine set (was: {current_cmd or 'unset'})")


if __name__ == "__main__":
    main()
