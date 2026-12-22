#!/usr/bin/env bash
# Deterministic HTML -> verified PDF renderer (+ pagination spillover check & optional Ghostscript PNG rasterizer).
#
# Usage:
#   render-pdf.sh <input.html> <output.pdf> [--rasterize <png-dir>] [--dpi 135] [--allow-portrait] [--skip-gate]
#   render-pdf.sh --selftest
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" == "--selftest" ]]; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  cat <<'HTML' > "$TMP_DIR/ok.html"
<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #F8FAFC; color: #0F172A; font-family: system-ui, sans-serif; }
.slide { width: 13.333in; height: 7.5in; padding: 40px 52px 54px; position: relative; display: flex; flex-direction: column; break-after: page; page-break-after: always; }
.slide:last-child { break-after: auto; page-break-after: auto; }
.box { flex: 1; background: #FFFFFF; border: 1px solid #CBD5E1; padding: 24px; }
footer { position: absolute; left: 52px; right: 52px; bottom: 16px; height: 22px; font-size: 12px; color: #334155; }
</style></head><body>
<section class="slide"><div class="box"><h1>Slide One Claim</h1><p>Closed-loop explanation body.</p></div><footer>1 / 2</footer></section>
<section class="slide" data-intentionally-sparse><div class="box"><h1>Slide Two Claim</h1><p>Second slide body.</p></div><footer>2 / 2</footer></section>
</body></html>
HTML

  bash "$0" "$TMP_DIR/ok.html" "$TMP_DIR/ok.pdf" >/dev/null 2>&1

  cat <<'HTML' > "$TMP_DIR/spill.html"
<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #F8FAFC; color: #0F172A; font-family: system-ui, sans-serif; }
.slide { width: 13.333in; height: 7.5in; padding: 40px 52px 54px; position: relative; display: flex; flex-direction: column; }
.box { flex: 1; background: #FFFFFF; border: 1px solid #CBD5E1; padding: 24px; }
footer { position: absolute; left: 52px; right: 52px; bottom: 16px; height: 22px; font-size: 12px; color: #334155; }
@media print { .slide { height: 9.2in !important; overflow: visible !important; } }
</style></head><body>
<section class="slide"><div class="box"><h1>Print Spillover Slide</h1></div><footer>1 / 1</footer></section>
</body></html>
HTML

  if bash "$0" "$TMP_DIR/spill.html" "$TMP_DIR/spill.pdf" >/dev/null 2>&1; then
    echo "error: expected print-spillover HTML to fail page-count gate" >&2
    exit 1
  fi
  echo "render-pdf selftest PASS (2-slide PDF matched 2 pages; @media print spillover onto extra PDF page caught)"
  exit 0
fi

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <input.html> <output.pdf> [--rasterize <png-dir>] [--dpi 135] [--allow-portrait] [--skip-gate]" >&2
  exit 2
fi

INPUT_HTML="$1"
OUTPUT_PDF="$2"
shift 2

RASTER_DIR=""
DPI="135"
SKIP_GATE=0
ALLOW_PORTRAIT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --rasterize)
      RASTER_DIR="${2:?--rasterize requires a directory path}"
      shift 2
      ;;
    --dpi)
      DPI="${2:?--dpi requires a numeric DPI}"
      shift 2
      ;;
    --allow-portrait)
      ALLOW_PORTRAIT=1
      shift
      ;;
    --skip-gate)
      SKIP_GATE=1
      shift
      ;;
    *)
      echo "error: unknown flag: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$INPUT_HTML" ]]; then
  echo "error: input HTML not found: $INPUT_HTML" >&2
  exit 1
fi

INPUT_ABS="$(cd "$(dirname "$INPUT_HTML")" && pwd)/$(basename "$INPUT_HTML")"
mkdir -p "$(dirname "$OUTPUT_PDF")"
OUTPUT_ABS="$(cd "$(dirname "$OUTPUT_PDF")" && pwd)/$(basename "$OUTPUT_PDF")"

# Locate Chrome / Chromium
CHROME_BIN="${CHROME_BIN:-}"
if [[ -z "$CHROME_BIN" ]]; then
  for cand in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "$(command -v google-chrome 2>/dev/null || true)" \
    "$(command -v chromium 2>/dev/null || true)" \
    "$(command -v chromium-browser 2>/dev/null || true)"; do
    if [[ -n "$cand" && -x "$cand" ]]; then
      CHROME_BIN="$cand"
      break
    fi
  done
fi

if [[ -z "$CHROME_BIN" ]]; then
  echo "error: Google Chrome / Chromium binary not found. Set CHROME_BIN." >&2
  exit 1
fi

# Step 1: Automated DOM + SVG + 16:9 Geometry + Contrast + Closure Gate
EXPECTED_SLIDES=""
if [[ "$SKIP_GATE" -eq 0 ]]; then
  GATE_ARGS=()
  if [[ "$ALLOW_PORTRAIT" -eq 1 ]]; then
    GATE_ARGS+=("--allow-portrait")
  fi
  GATE_OUT="$(CHROME_BIN="$CHROME_BIN" python3 "$SCRIPT_DIR/verify-layout.py" "$INPUT_ABS" "${GATE_ARGS[@]}")"
  echo "$GATE_OUT"
  EXPECTED_SLIDES="$(printf '%s\n' "$GATE_OUT" | sed -n 's/.*slides=\([0-9][0-9]*\).*/\1/p' | head -n 1)"
fi

# Step 2: Deterministic Headless Chrome PDF Render
"$CHROME_BIN" \
  --headless=new \
  --disable-gpu \
  --no-sandbox \
  --no-pdf-header-footer \
  --print-to-pdf="$OUTPUT_ABS" \
  "file://$INPUT_ABS"

if [[ ! -s "$OUTPUT_ABS" ]]; then
  echo "error: Chrome produced empty or missing PDF: $OUTPUT_ABS" >&2
  exit 1
fi

# Step 2.5: Verify rendered PDF page count matches .slide count (catches @media print / subpixel blank-page spillover)
if [[ "$SKIP_GATE" -eq 0 && "$ALLOW_PORTRAIT" -eq 0 && -n "$EXPECTED_SLIDES" ]]; then
  PDF_PAGES=""
  if command -v gs >/dev/null 2>&1; then
    PDF_PAGES="$(gs -q -dNODISPLAY --permit-file-read="$OUTPUT_ABS" -c "(${OUTPUT_ABS}) (r) file runpdfbegin pdfpagecount = quit" 2>/dev/null | tr -d '[:space:]' || true)"
  fi
  if [[ -z "$PDF_PAGES" ]]; then
    PDF_PAGES="$(python3 - "$OUTPUT_ABS" <<'PY'
import re, sys
data = open(sys.argv[1], "rb").read()
print(len(re.findall(rb"/Type\s*/Page\b(?![sS])", data)))
PY
)"
  fi
  if [[ "$PDF_PAGES" != "$EXPECTED_SLIDES" ]]; then
    echo "FAIL [pdf-pagination]: HTML defines ${EXPECTED_SLIDES} .slide frame(s), but rendered PDF has ${PDF_PAGES} page(s) — fix print height/margins or page-break spillover." >&2
    exit 1
  fi
fi

echo "Rendered PDF: $OUTPUT_ABS"

# Step 3: Optional Ghostscript rasterization for visual self-inspection
if [[ -n "$RASTER_DIR" ]]; then
  if ! command -v gs >/dev/null 2>&1; then
    echo "error: Ghostscript (gs) is required for --rasterize. Install via 'brew install ghostscript'." >&2
    exit 1
  fi
  mkdir -p "$RASTER_DIR"
  rm -f "$RASTER_DIR"/page-*.png
  gs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r"$DPI" -sOutputFile="$RASTER_DIR/page-%d.png" "$OUTPUT_ABS"
  echo "Rasterized pages (${DPI} DPI):"
  ls -1 "$RASTER_DIR"/page-*.png
fi
