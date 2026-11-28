# Shared HUD step for scripts/install/{copilot,claude}.sh. Source it, then call
# `install_hud <settings.json>`. Needs ok/info/warn/check_cmd and REPO_ROOT.
# Sets HUD_SET=1 only when the statusLine now points at the harness HUD, so a
# caller retires an old HUD only once the new one is in place.
# @spec_id SPEC-3 @req_id REQ-008

install_hud() {
  local settings="$1" icons=unicode code=0
  HUD_SET=0
  if ! check_cmd node; then
    warn "node not found — the HUD needs Node.js 18+; skipping"
    return 0
  fi
  # Icons are Codicons from a Nerd Font. The icon-only Symbols Nerd Font sits
  # behind any text font, so it changes nothing else. PAH_NO_NERD_FONT=1 skips it.
  if ls "$HOME/Library/Fonts"/SymbolsNerdFont* &>/dev/null; then
    icons=nerd
  elif [[ "${PAH_NO_NERD_FONT:-}" != "1" ]] && check_cmd brew; then
    info "Installing Symbols Nerd Font (icons only) for HUD icons — PAH_NO_NERD_FONT=1 skips this"
    brew install --cask font-symbols-only-nerd-font &>/dev/null && icons=nerd \
      || warn "font install failed — the HUD uses plain Unicode symbols"
  fi
  if [[ "$icons" == nerd ]]; then
    ok "HUD icons on (Symbols Nerd Font)"
    info "VS Code: set \"terminal.integrated.fontFamily\": \"<your font>, Symbols Nerd Font Mono\""
  fi
  python3 "$REPO_ROOT/scripts/install/set-statusline.py" --settings "$settings" \
    --command "node \"$REPO_ROOT/scripts/hud/statusline.mjs\" --icons $icons" --refresh 5 || code=$?
  case "$code" in
    0) HUD_SET=1; ok "status line → scripts/hud/statusline.mjs" ;;
    3) info "kept your custom statusLine; run scripts/install/set-statusline.py with --force to use the HUD" ;;
    *) warn "could not update statusLine in $settings" ;;
  esac
}
