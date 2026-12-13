---
name: sound-toggle
description: >
  Invoke when the user asks to toggle, mute, unmute, turn off, turn on, or check
  the status of harness hook audio / beep sounds (`assets/sounds/`).
---

# Sound Toggle

Controls the harness's shared audio sentinel (`~/.private-ai-harness/beep-disabled`),
which `scripts/hook-beep.sh` checks before playing any sound under `assets/sounds/`
across Claude Code, GitHub Copilot CLI, Codex, and opencode.

## Action

Determine the requested mode from the user's message or arguments:
- **toggle** (default, no explicit mode): flip the current state
- **off / mute**: create `~/.private-ai-harness/beep-disabled`
- **on / unmute**: remove `~/.private-ai-harness/beep-disabled`
- **status**: report current state without changing it

Run the matching shell command (works from any directory):

- **toggle**:
  ```bash
  SENTINEL="$HOME/.private-ai-harness/beep-disabled"
  if [[ -f "$SENTINEL" ]]; then rm -f "$SENTINEL" && echo "sound: ON"; else mkdir -p "$(dirname "$SENTINEL")" && date -u +"%Y-%m-%dT%H:%M:%SZ" > "$SENTINEL" && echo "sound: OFF (muted)"; fi
  ```
- **off / mute**:
  ```bash
  mkdir -p "$HOME/.private-ai-harness" && date -u +"%Y-%m-%dT%H:%M:%SZ" > "$HOME/.private-ai-harness/beep-disabled" && echo "sound: OFF (muted)"
  ```
- **on / unmute**:
  ```bash
  rm -f "$HOME/.private-ai-harness/beep-disabled" && echo "sound: ON"
  ```
- **status**:
  ```bash
  [[ -f "$HOME/.private-ai-harness/beep-disabled" ]] && echo "sound: OFF (muted)" || echo "sound: ON"
  ```

Reply with only the resulting state (one line). In Copilot CLI, `/sound:toggle`
also runs this instantly without a model turn.
