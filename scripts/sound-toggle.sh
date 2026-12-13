#!/usr/bin/env bash
# Toggle harness hook audio (assets/sounds/ via scripts/hook-beep.sh) across
# Claude Code, Copilot CLI, Codex, and opencode.
#
# Usage: bash scripts/sound-toggle.sh [toggle|on|off|mute|unmute|status|--selftest]
set -euo pipefail

SENTINEL="${PAH_BEEP_SENTINEL:-$HOME/.private-ai-harness/beep-disabled}"
ACTION="${1:-toggle}"

print_status() {
  if [[ -f "$SENTINEL" ]]; then
    echo "sound: OFF (muted)"
  elif [[ "${PAH_BEEP_ENABLED:-true}" == "false" ]]; then
    echo "sound: OFF (PAH_BEEP_ENABLED=false in current shell)"
  else
    echo "sound: ON"
  fi
}

set_muted() {
  mkdir -p "$(dirname "$SENTINEL")"
  date -u +"%Y-%m-%dT%H:%M:%SZ" > "$SENTINEL"
  echo "sound: OFF (muted)"
}

set_unmuted() {
  rm -f "$SENTINEL"
  if [[ "${PAH_BEEP_ENABLED:-true}" == "false" ]]; then
    echo "sound: ON (sentinel removed; note PAH_BEEP_ENABLED=false is still set in this shell)"
  else
    echo "sound: ON"
  fi
}

run_selftest() {
  local sentinel out
  _SELFTEST_TMP="$(mktemp -d)"
  trap 'rm -rf "${_SELFTEST_TMP:-}"' EXIT
  sentinel="$_SELFTEST_TMP/beep-disabled"

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0" status)"
  [[ "$out" == "sound: ON" ]] || { echo "FAIL initial status: $out" >&2; exit 1; }

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0")"
  [[ "$out" == "sound: OFF (muted)" && -f "$sentinel" ]] || { echo "FAIL toggle off: $out" >&2; exit 1; }

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0" status)"
  [[ "$out" == "sound: OFF (muted)" ]] || { echo "FAIL muted status: $out" >&2; exit 1; }

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0")"
  [[ "$out" == "sound: ON" && ! -f "$sentinel" ]] || { echo "FAIL toggle on: $out" >&2; exit 1; }

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0" mute)"
  [[ "$out" == "sound: OFF (muted)" && -f "$sentinel" ]] || { echo "FAIL mute: $out" >&2; exit 1; }

  out="$(PAH_BEEP_SENTINEL="$sentinel" PAH_BEEP_ENABLED=true bash "$0" unmute)"
  [[ "$out" == "sound: ON" && ! -f "$sentinel" ]] || { echo "FAIL unmute: $out" >&2; exit 1; }

  # Verify hook-beep.sh exits cleanly without invoking a player when muted.
  local script_dir fake_bin player_log
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  fake_bin="$_SELFTEST_TMP/bin"
  player_log="$_SELFTEST_TMP/player.log"
  mkdir -p "$fake_bin"
  for p in afplay paplay ffplay; do
    cat > "$fake_bin/$p" <<EOF
#!/usr/bin/env bash
echo "$p \$*" >> "$player_log"
EOF
    chmod +x "$fake_bin/$p"
  done

  PAH_BEEP_SENTINEL="$sentinel" bash "$0" off >/dev/null
  echo '{"hook_event_name":"Notification"}' \
    | PATH="$fake_bin:/usr/bin:/bin" PAH_BEEP_SENTINEL="$sentinel" bash "$script_dir/hook-beep.sh"
  [[ ! -s "$player_log" ]] || { echo "FAIL muted hook-beep invoked player" >&2; exit 1; }

  echo "sound-toggle selftest: 7/7 passed"
}

case "$ACTION" in
  toggle)
    if [[ -f "$SENTINEL" ]]; then set_unmuted; else set_muted; fi
    ;;
  off|mute)
    set_muted
    ;;
  on|unmute)
    set_unmuted
    ;;
  status)
    print_status
    ;;
  --selftest)
    run_selftest
    ;;
  *)
    echo "usage: bash scripts/sound-toggle.sh [toggle|on|off|mute|unmute|status|--selftest]" >&2
    exit 2
    ;;
esac
