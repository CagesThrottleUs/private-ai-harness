# Shared Context Mode (https://github.com/mksglu/context-mode) installer step
# for scripts/install/{claude,codex,copilot,opencode}.sh.
#
# Source this file, then call:
#   install_context_mode claude|codex|copilot|opencode
#
# Needs ok/info/warn from the caller. Respects CODEX_HOME, COPILOT_HOME, and
# OPENCODE_HOME / OPENCODE_CONFIG_DIR when set.
# Run directly with --selftest to verify every host branch against stub CLIs.

_context_mode_node_ok() {
  if ! command -v node >/dev/null 2>&1; then
    warn "node not found — context-mode requires Node.js >= 24.15.0; skipping"
    return 1
  fi
  local raw major minor
  raw="$(node -p 'process.versions.node' 2>/dev/null || true)"
  raw="${raw#v}"
  IFS='.' read -r major minor _ <<< "$raw"
  if ! [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] \
     || (( major < 24 || (major == 24 && minor < 15) )); then
    warn "Node.js ${raw:-unknown} found — context-mode requires Node.js >= 24.15.0; skipping"
    return 1
  fi
  return 0
}

_context_mode_install_cli() {
  if ! command -v npm >/dev/null 2>&1; then
    warn "npm not found — cannot install context-mode CLI"
    return 1
  fi
  info "Installing context-mode CLI globally via npm..."
  if npm install -g context-mode; then
    hash -r 2>/dev/null || true
    ok "context-mode CLI installed"
  else
    warn "npm install -g context-mode failed"
    return 1
  fi
  if ! command -v context-mode >/dev/null 2>&1; then
    warn "context-mode installed, but not on PATH — add \$(npm prefix -g)/bin to PATH"
    return 1
  fi
  return 0
}

install_context_mode() {
  local target="${1:-}"
  case "$target" in
    claude|codex|copilot|opencode) ;;
    *)
      warn "install_context_mode: unknown target '$target'"
      return 1
      ;;
  esac

  _context_mode_node_ok || return 0

  case "$target" in
    claude)
      # Native GitHub marketplace route only — do NOT also run
      # `context-mode setup --agents claude-code` (which registers the npm
      # package folder as a conflicting second marketplace).
      if command -v claude >/dev/null 2>&1; then
        info "Registering mksglu/context-mode marketplace..."
        claude plugin marketplace add mksglu/context-mode \
          && ok "context-mode marketplace registered" \
          || warn "context-mode marketplace add failed — may already be registered"

        info "Installing context-mode plugin..."
        claude plugin install context-mode@context-mode \
          && ok "context-mode plugin installed" \
          || warn "context-mode plugin install failed"

        if ! command -v context-mode >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
          _context_mode_install_cli || true
        fi
      else
        warn "claude CLI not found — run these manually:"
        warn "  claude plugin marketplace add mksglu/context-mode"
        warn "  claude plugin install context-mode@context-mode"
      fi
      ;;

    codex)
      local codex_home="${CODEX_HOME:-$HOME/.codex}"
      if command -v codex >/dev/null 2>&1; then
        info "Registering mksglu/context-mode marketplace..."
        if CODEX_HOME="$codex_home" codex plugin marketplace add mksglu/context-mode; then
          ok "context-mode marketplace registered"
        else
          warn "context-mode marketplace registration returned an error; it may already be registered"
        fi

        info "Installing context-mode plugin for Codex..."
        CODEX_HOME="$codex_home" codex plugin add context-mode@context-mode \
          && ok "context-mode plugin installed" \
          || warn "context-mode plugin install failed"
      else
        warn "codex CLI not found — skipping native plugin step"
      fi

      # Codex marks plugin hooks untrusted until approved; `context-mode setup`
      # writes [hooks.state] trust entries in config.toml without duplicating
      # plugin hooks (and serves as fallback if the plugin install failed).
      if _context_mode_install_cli; then
        info "Running: context-mode setup --yes --agents codex"
        CODEX_HOME="$codex_home" context-mode setup --yes --agents codex \
          && ok "context-mode configured for Codex (hooks trusted)" \
          || warn "context-mode setup --yes --agents codex failed — run /hooks in Codex to trust plugin hooks"
      else
        warn "Run /hooks in Codex (or install npm and run: npm i -g context-mode && context-mode setup --yes --agents codex)"
      fi
      ;;

    copilot)
      local copilot_home="${COPILOT_HOME:-$HOME/.copilot}"
      if _context_mode_install_cli; then
        info "Running: context-mode setup --yes --agents copilot-cli"
        COPILOT_HOME="$copilot_home" context-mode setup --yes --agents copilot-cli \
          && ok "context-mode configured for Copilot CLI (MCP, hooks, skills)" \
          || warn "context-mode setup --yes --agents copilot-cli failed"
      else
        warn "Skipping context-mode for Copilot CLI — install Node.js >= 24.15.0 + npm, then run:"
        warn "  npm i -g context-mode && context-mode setup --yes --agents copilot-cli"
      fi
      ;;

    opencode)
      local oc_dir="${OPENCODE_HOME:-${OPENCODE_CONFIG_DIR:-$HOME/.config/opencode}}"
      if command -v opencode >/dev/null 2>&1; then
        # OpenCode 2.x uses `opencode plugin add context-mode`;
        # OpenCode 1.19 uses `opencode plugin context-mode --global --force`.
        local oc_ver oc_major
        oc_ver="$(opencode --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+' | head -1 || true)"
        oc_major="${oc_ver%%.*}"
        if [[ "$oc_major" =~ ^[0-9]+$ ]] && (( oc_major >= 2 )); then
          info "Running: opencode plugin add context-mode"
          OPENCODE_CONFIG_DIR="$oc_dir" opencode plugin add context-mode \
            && ok "context-mode opencode plugin added" \
            || warn "opencode plugin add context-mode failed"
        else
          info "Running: opencode plugin context-mode --global --force"
          OPENCODE_CONFIG_DIR="$oc_dir" opencode plugin context-mode --global --force \
            && ok "context-mode opencode plugin installed" \
            || warn "opencode plugin context-mode --global --force failed"
        fi
      else
        warn "opencode CLI not found — skipping native plugin step (falling back to context-mode setup)"
      fi

      # Ensures MCP entry, skills, and doctor work without duplicating a native
      # plugin entry (setup detects the bare `context-mode` plugin entry).
      if _context_mode_install_cli; then
        info "Running: context-mode setup --yes --agents opencode"
        OPENCODE_CONFIG_DIR="$oc_dir" context-mode setup --yes --agents opencode \
          && ok "context-mode configured for opencode (MCP, hooks, skills)" \
          || warn "context-mode setup --yes --agents opencode failed"
      fi
      ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  if [[ "${1:-}" != "--selftest" ]]; then
    echo "usage: bash scripts/install/context-mode.sh --selftest" >&2
    exit 2
  fi

  ok()   { echo "OK: $*"; }
  info() { echo "INFO: $*"; }
  warn() { echo "WARN: $*"; }

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  bin="$tmp/bin"
  log="$tmp/calls.log"
  mkdir -p "$bin"

  make_stub() {
    local name="$1" body="$2"
    cat > "$bin/$name" <<EOF
#!/usr/bin/env bash
$body
EOF
    chmod +x "$bin/$name"
  }

  assert_log_contains() {
    local needle="$1"
    if ! grep -Fq -- "$needle" "$log"; then
      echo "FAIL: expected call log to contain: $needle" >&2
      echo "--- actual log ---" >&2
      cat "$log" >&2
      exit 1
    fi
  }

  assert_log_not_contains() {
    local needle="$1"
    if grep -Fq -- "$needle" "$log"; then
      echo "FAIL: did not expect call log to contain: $needle" >&2
      cat "$log" >&2
      exit 1
    fi
  }

  # Stub binaries recording invocations
  make_stub node 'echo "$MOCK_NODE_VER"'
  make_stub npm 'echo "npm $*" >> "'"$log"'"'
  make_stub claude 'echo "claude $*" >> "'"$log"'"'
  make_stub codex 'echo "codex CODEX_HOME=${CODEX_HOME:-} $*" >> "'"$log"'"'
  make_stub context-mode 'echo "context-mode CODEX_HOME=${CODEX_HOME:-} COPILOT_HOME=${COPILOT_HOME:-} OPENCODE_CONFIG_DIR=${OPENCODE_CONFIG_DIR:-} $*" >> "'"$log"'"'
  make_stub opencode 'if [[ "${1:-}" == "--version" ]]; then echo "$MOCK_OC_VER"; else echo "opencode OPENCODE_CONFIG_DIR=${OPENCODE_CONFIG_DIR:-} $*" >> "'"$log"'" ; fi'

  # Keep standard utilities (grep, head, etc.) reachable while preferring stubs
  export PATH="$bin:/usr/bin:/bin"

  # 1. Node < 24.15.0 skips cleanly without invoking any host CLI
  : > "$log"
  MOCK_NODE_VER="24.14.9" install_context_mode claude >/dev/null
  MOCK_NODE_VER="22.10.0" install_context_mode copilot >/dev/null
  [[ ! -s "$log" ]] || { echo "FAIL: expected no commands on old Node" >&2; cat "$log" >&2; exit 1; }

  # 2. Claude Code: native plugin only, never calls context-mode setup
  : > "$log"
  MOCK_NODE_VER="24.15.0" install_context_mode claude >/dev/null
  assert_log_contains "claude plugin marketplace add mksglu/context-mode"
  assert_log_contains "claude plugin install context-mode@context-mode"
  assert_log_not_contains "context-mode setup"

  # 3. Codex: native plugin + npm + setup --yes with CODEX_HOME
  : > "$log"
  MOCK_NODE_VER="26.15.0" CODEX_HOME="$tmp/codex" install_context_mode codex >/dev/null
  assert_log_contains "codex CODEX_HOME=$tmp/codex plugin marketplace add mksglu/context-mode"
  assert_log_contains "codex CODEX_HOME=$tmp/codex plugin add context-mode@context-mode"
  assert_log_contains "npm install -g context-mode"
  assert_log_contains "context-mode CODEX_HOME=$tmp/codex COPILOT_HOME= OPENCODE_CONFIG_DIR= setup --yes --agents codex"

  # 4. Copilot CLI: npm + setup --yes with COPILOT_HOME
  : > "$log"
  MOCK_NODE_VER="26.15.0" COPILOT_HOME="$tmp/copilot" install_context_mode copilot >/dev/null
  assert_log_contains "npm install -g context-mode"
  assert_log_contains "context-mode CODEX_HOME= COPILOT_HOME=$tmp/copilot OPENCODE_CONFIG_DIR= setup --yes --agents copilot-cli"

  # 5. OpenCode 1.19: `plugin context-mode --global --force` + setup --yes
  : > "$log"
  MOCK_NODE_VER="26.15.0" MOCK_OC_VER="1.19.6" OPENCODE_HOME="$tmp/oc1" install_context_mode opencode >/dev/null
  assert_log_contains "opencode OPENCODE_CONFIG_DIR=$tmp/oc1 plugin context-mode --global --force"
  assert_log_not_contains "plugin add context-mode"
  assert_log_contains "context-mode CODEX_HOME= COPILOT_HOME= OPENCODE_CONFIG_DIR=$tmp/oc1 setup --yes --agents opencode"

  # 6. OpenCode 2.x: `plugin add context-mode` + setup --yes
  : > "$log"
  MOCK_NODE_VER="26.15.0" MOCK_OC_VER="2.5.1" OPENCODE_HOME="$tmp/oc2" install_context_mode opencode >/dev/null
  assert_log_contains "opencode OPENCODE_CONFIG_DIR=$tmp/oc2 plugin add context-mode"
  assert_log_not_contains "--global --force"
  assert_log_contains "context-mode CODEX_HOME= COPILOT_HOME= OPENCODE_CONFIG_DIR=$tmp/oc2 setup --yes --agents opencode"

  # 7. OpenCode CLI absent: falls back cleanly to npm + setup --yes
  : > "$log"
  rm "$bin/opencode"
  hash -r
  MOCK_NODE_VER="26.15.0" OPENCODE_HOME="$tmp/oc0" install_context_mode opencode >/dev/null
  assert_log_not_contains "opencode "
  assert_log_contains "npm install -g context-mode"
  assert_log_contains "context-mode CODEX_HOME= COPILOT_HOME= OPENCODE_CONFIG_DIR=$tmp/oc0 setup --yes --agents opencode"

  echo "selftest: 7/7 passed"
fi
