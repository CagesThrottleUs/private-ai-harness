#!/usr/bin/env bash
# Deterministic HTML -> verified PDF renderer (+ optional Ghostscript PNG rasterizer).
#
# Usage:
#   render-pdf.sh <input.html> <output.pdf> [--rasterize <png-dir>] [--dpi 135] [--allow-portrait] [--skip-gate]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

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

# Step 1: Automated DOM + SVG + 16:9 Geometry + Closure Gate
if [[ "$SKIP_GATE" -eq 0 ]]; then
  GATE_ARGS=()
  if [[ "$ALLOW_PORTRAIT" -eq 1 ]]; then
    GATE_ARGS+=("--allow-portrait")
  fi
  CHROME_BIN="$CHROME_BIN" python3 "$SCRIPT_DIR/verify-layout.py" "$INPUT_ABS" "${GATE_ARGS[@]}"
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
