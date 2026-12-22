#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# dependencies = ["pypdf>=4.0"]
# ///
"""Extract Acrobat PDF comments and exact CTM-transformed highlighted text.

Computes exact page-space glyph positions via the full PDF text-to-page affine
transform (M = tm x cm) from pypdf's visitor_text callback, then intersects
characters against each annotation's /QuadPoints (preferred) or /Rect.

Handles Headless Chrome / Skia PDFs (which emit flipped Y-axis CTM matrices
such as [0.75, 0, 0, -0.75, 0, 540]), Acrobat highlights, underlines,
strikethroughs, sticky notes (/Text), free text, and threaded /IRT replies.

Usage:
    python3 extract-pdf-comments.py <annotated.pdf> [--json]
    python3 extract-pdf-comments.py --selftest
"""

from __future__ import annotations

import argparse
import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def _ensure_pypdf() -> None:
    """Re-exec with uv or another local Python if the active interpreter lacks pypdf."""
    try:
        import pypdf  # noqa: F401
        return
    except ModuleNotFoundError:
        pass

    if os.environ.get("PAH_PDF_COMMENTS_REEXEC") == "1":
        print(
            "error: pypdf is required. Install with `pip install pypdf` or run via `uv run --with pypdf python3 ...`.",
            file=sys.stderr,
        )
        sys.exit(2)

    env = dict(os.environ, PAH_PDF_COMMENTS_REEXEC="1")

    for candidate in (
        "/opt/homebrew/bin/python3.14",
        "/opt/homebrew/bin/python3.13",
        "/opt/homebrew/bin/python3.12",
        shutil.which("python3.14"),
        shutil.which("python3.13"),
        shutil.which("python3.12"),
    ):
        if not candidate or not os.path.exists(candidate):
            continue
        if os.path.realpath(candidate) == os.path.realpath(sys.executable):
            continue
        probe = subprocess.run(
            [candidate, "-c", "import pypdf"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        if probe.returncode == 0:
            os.execve(candidate, [candidate, *sys.argv], env)

    uv = shutil.which("uv")
    if uv:
        os.execve(uv, [uv, "run", "--quiet", "--with", "pypdf", "python3", *sys.argv], env)

    print(
        "error: pypdf is required and neither a local Python with pypdf nor `uv` was found.\n"
        "Install with: pip install pypdf",
        file=sys.stderr,
    )
    sys.exit(2)


_ensure_pypdf()

from pypdf import PdfReader  # noqa: E402


# Proportional width heuristics relative to em-square when exact ToUnicode->Widths
# mapping is unavailable (common in subset Type0/Type3 fonts emitted by Chrome/Skia).
_NARROW_CHARS = set("ilI1.,:;!|'`[]() ")
_WIDE_CHARS = set("mwMW@#%&QGO")
_SEMI_NARROW = set("fjrt-_/\\")

# Annotation subtypes that represent human comments/markup (exclude pure navigation chrome).
_SKIP_SUBTYPES = {"/Link", "/Popup", "/Widget", "/PrinterMark", "/TrapNet"}


def matmul_2d(tm: list[float], cm: list[float]) -> tuple[float, float, float, float, float, float]:
    """Multiply two 6-element PDF 2D affine matrices: M = tm x cm (row-vector convention).

    In PDF coordinates, a point (x, y, 1) in text space is transformed first by tm
    and then by cm:
        [x', y', 1] = [x, y, 1] * tm * cm
    """
    a1, b1, c1, d1, e1, f1 = (float(v) for v in tm)
    a2, b2, c2, d2, e2, f2 = (float(v) for v in cm)
    return (
        a1 * a2 + b1 * c2,
        a1 * b2 + b1 * d2,
        c1 * a2 + d1 * c2,
        c1 * b2 + d1 * d2,
        e1 * a2 + f1 * c2 + e2,
        e1 * b2 + f1 * d2 + f2,
    )


def apply_matrix(m: tuple[float, float, float, float, float, float], x: float, y: float) -> tuple[float, float]:
    a, b, c, d, e, f = m
    return (a * x + c * y + e, b * x + d * y + f)


def _char_weight(ch: str) -> float:
    if ch in _NARROW_CHARS:
        return 0.28
    if ch in _SEMI_NARROW:
        return 0.38
    if ch in _WIDE_CHARS:
        return 0.78
    if ch.isupper():
        return 0.62
    return 0.52


def _is_monospace_font(font_dict: Any) -> bool:
    if font_dict is None:
        return False
    try:
        base = str(font_dict.get("/BaseFont", "") or "").lower()
        return any(tok in base for tok in ("mono", "code", "courier", "menlo", "consolas", "fira"))
    except Exception:
        return False


def _estimate_char_advances(text: str, font_dict: Any, font_size: float, horiz_scale: float) -> list[float]:
    """Return estimated page-space advance width (in PDF points) for each character."""
    fs = abs(font_size) if font_size else 10.0
    if not text:
        return []

    # Try exact /Widths lookup for simple single-byte fonts (Type1 / TrueType)
    # when character codes fall cleanly within /FirstChar../LastChar.
    if font_dict is not None:
        try:
            subtype = str(font_dict.get("/Subtype", ""))
            widths = font_dict.get("/Widths")
            first_char = font_dict.get("/FirstChar")
            if widths is not None and first_char is not None and subtype in ("/Type1", "/TrueType"):
                widths_obj = widths.get_object() if hasattr(widths, "get_object") else widths
                fc = int(first_char)
                advances: list[float] = []
                all_mapped = True
                for ch in text:
                    code = ord(ch)
                    idx = code - fc
                    if 0 <= idx < len(widths_obj):
                        w = float(widths_obj[idx])
                        if w > 0:
                            advances.append((w / 1000.0) * fs * horiz_scale)
                            continue
                    all_mapped = False
                    break
                if all_mapped and advances:
                    return advances
        except Exception:
            pass

    if _is_monospace_font(font_dict):
        return [0.60 * fs * horiz_scale for _ in text]

    return [_char_weight(ch) * fs * horiz_scale for ch in text]


@dataclass
class CharBox:
    ch: str
    x0: float
    y0: float
    x1: float
    y1: float
    cx: float
    cy: float
    baseline_y: float
    font_size_pt: float
    run_idx: int


@dataclass
class TextRun:
    text: str
    x: float
    y: float
    ux: float
    uy: float
    vx: float
    vy: float
    font_size_pt: float
    advances: list[float]
    run_idx: int


def extract_page_char_boxes(page: Any) -> list[CharBox]:
    """Extract per-character page-space bounding boxes using M = tm x cm."""
    runs: list[TextRun] = []

    def visitor_text(text: str, cm: list[float], tm: list[float], font_dict: Any, font_size: float) -> None:
        if not text:
            return
        # Strip pure newlines emitted as layout separators by pypdf; keep spaces inside runs.
        cleaned = text.replace("\r", "").replace("\n", "")
        if not cleaned:
            return

        m = matmul_2d(tm, cm)
        a, b, c, d, e, f = m
        horiz_scale = math.hypot(a, b) or 1.0
        vert_scale = math.hypot(c, d) or 1.0
        fs = abs(float(font_size)) if font_size else 1.0
        fs_pt = fs * vert_scale
        if fs_pt < 0.5:
            fs_pt = 10.0

        # Unit vectors along baseline (u) and ascender (v) in page space.
        ux, uy = a / horiz_scale, b / horiz_scale
        vx, vy = c / vert_scale, d / vert_scale

        advances = _estimate_char_advances(cleaned, font_dict, fs, horiz_scale)
        runs.append(
            TextRun(
                text=cleaned,
                x=e,
                y=f,
                ux=ux,
                uy=uy,
                vx=vx,
                vy=vy,
                font_size_pt=fs_pt,
                advances=advances,
                run_idx=len(runs),
            )
        )

    page.extract_text(visitor_text=visitor_text)

    # Tighten horizontal advance estimates when the next run sits on the exact same
    # horizontal baseline: never let a run's estimated end overshoot the next run's
    # exact CTM origin.
    horizontal_runs = [r for r in runs if abs(r.ux) > 0.9 and abs(r.uy) < 0.2]
    horizontal_runs.sort(key=lambda r: (-round(r.y, 1), r.x))
    for i in range(len(horizontal_runs) - 1):
        cur = horizontal_runs[i]
        nxt = horizontal_runs[i + 1]
        if abs(cur.y - nxt.y) <= max(2.0, 0.35 * cur.font_size_pt) and nxt.x > cur.x:
            gap_to_next = nxt.x - cur.x
            est_total = sum(cur.advances)
            if est_total > gap_to_next > 0.5:
                scale = gap_to_next / est_total
                cur.advances = [w * scale for w in cur.advances]

    chars: list[CharBox] = []
    for run in runs:
        cursor = 0.0
        descent = -0.22 * run.font_size_pt
        ascent = 0.85 * run.font_size_pt
        mid_v = 0.32 * run.font_size_pt
        for ch, adv in zip(run.text, run.advances):
            bx0 = run.x + run.ux * cursor
            by0 = run.y + run.uy * cursor
            bx1 = run.x + run.ux * (cursor + adv)
            by1 = run.y + run.uy * (cursor + adv)

            corners_x = [
                bx0 + run.vx * descent,
                bx0 + run.vx * ascent,
                bx1 + run.vx * descent,
                bx1 + run.vx * ascent,
            ]
            corners_y = [
                by0 + run.vy * descent,
                by0 + run.vy * ascent,
                by1 + run.vy * descent,
                by1 + run.vy * ascent,
            ]
            cx = 0.5 * (bx0 + bx1) + run.vx * mid_v
            cy = 0.5 * (by0 + by1) + run.vy * mid_v
            chars.append(
                CharBox(
                    ch=ch,
                    x0=min(corners_x),
                    y0=min(corners_y),
                    x1=max(corners_x),
                    y1=max(corners_y),
                    cx=cx,
                    cy=cy,
                    baseline_y=0.5 * (by0 + by1),
                    font_size_pt=run.font_size_pt,
                    run_idx=run.run_idx,
                )
            )
            cursor += adv

    return chars


def _rects_from_annotation(annot: Any) -> tuple[list[tuple[float, float, float, float]], int]:
    """Return list of (x0, y0, x1, y1) target rectangles from /QuadPoints or /Rect."""
    quad_points = annot.get("/QuadPoints")
    if quad_points is not None:
        qp = quad_points.get_object() if hasattr(quad_points, "get_object") else quad_points
        nums = [float(v) for v in qp]
        if len(nums) >= 8 and len(nums) % 8 == 0:
            rects: list[tuple[float, float, float, float]] = []
            for i in range(0, len(nums), 8):
                xs = nums[i : i + 8 : 2]
                ys = nums[i + 1 : i + 8 : 2]
                rects.append((min(xs), min(ys), max(xs), max(ys)))
            return rects, len(rects)

    rect = annot.get("/Rect")
    if rect is not None:
        r = rect.get_object() if hasattr(rect, "get_object") else rect
        x0, y0, x1, y1 = (float(v) for v in r)
        return [(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))], 0

    return [], 0


def _overlap_ratio(a0: float, a1: float, b0: float, b1: float) -> float:
    span = a1 - a0
    if span <= 0:
        return 0.0
    ov = max(0.0, min(a1, b1) - max(a0, b0))
    return ov / span


def _join_chars_reading_order(matched: list[CharBox]) -> str:
    if not matched:
        return ""
    # Group characters into visual lines by baseline_y (descending in PDF coordinates: top first).
    sorted_by_y = sorted(matched, key=lambda c: (-c.baseline_y, c.x0))
    lines: list[list[CharBox]] = []
    for ch in sorted_by_y:
        if not lines:
            lines.append([ch])
            continue
        ref = lines[-1][0]
        tol = max(2.5, 0.45 * min(ref.font_size_pt, ch.font_size_pt))
        if abs(ch.baseline_y - ref.baseline_y) <= tol:
            lines[-1].append(ch)
        else:
            lines.append([ch])

    rendered_lines: list[str] = []
    for line in lines:
        line.sort(key=lambda c: c.x0)
        parts: list[str] = []
        prev: CharBox | None = None
        for ch in line:
            if prev is not None and ch.run_idx != prev.run_idx:
                gap = ch.x0 - prev.x1
                if gap > max(1.2, 0.18 * min(prev.font_size_pt, ch.font_size_pt)):
                    if not (parts and parts[-1].endswith(" ")) and ch.ch != " ":
                        parts.append(" ")
            parts.append(ch.ch)
            prev = ch
        line_str = " ".join("".join(parts).split())
        if line_str:
            rendered_lines.append(line_str)

    return " ".join(rendered_lines)


def _match_text_in_rects(
    chars: list[CharBox],
    rects: list[tuple[float, float, float, float]],
    pad_x: float = 1.5,
    pad_y: float = 1.5,
    snap_word_edges: bool = True,
) -> str:
    if not chars or not rects:
        return ""
    matched_idx: set[int] = set()
    for idx, c in enumerate(chars):
        for rx0, ry0, rx1, ry1 in rects:
            if (rx0 - pad_x <= c.cx <= rx1 + pad_x) and (ry0 - pad_y <= c.cy <= ry1 + pad_y):
                matched_idx.add(idx)
                break
            ox = _overlap_ratio(c.x0, c.x1, rx0 - pad_x, rx1 + pad_x)
            oy = _overlap_ratio(c.y0, c.y1, ry0 - pad_y, ry1 + pad_y)
            if ox >= 0.45 and oy >= 0.30:
                matched_idx.add(idx)
                break

    if snap_word_edges and matched_idx:
        # Recover a clipped leading/trailing character of a word within the same run
        # when >= 50% of that word's characters are already matched (never crossing spaces).
        n = len(chars)
        i = 0
        while i < n:
            if chars[i].ch.isspace():
                i += 1
                continue
            run_id = chars[i].run_idx
            j = i
            while j < n and chars[j].run_idx == run_id and not chars[j].ch.isspace():
                j += 1
            word_len = j - i
            hits = sum(1 for k in range(i, j) if k in matched_idx)
            if word_len >= 2 and hits * 2 >= word_len:
                for k in range(i, j):
                    matched_idx.add(k)
            i = j

    matched = [chars[i] for i in sorted(matched_idx)]
    return _join_chars_reading_order(matched)


@dataclass
class CommentItem:
    id: int
    page: int
    subtype: str
    author: str
    subject: str
    modified: str
    state: str
    contents: str
    highlighted_text: str
    nearby_text: str
    rect: list[float]
    quad_count: int
    warning: str = ""
    in_reply_to: int | None = None
    replies: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {
            "page": self.page,
            "subtype": self.subtype,
            "author": self.author,
            "contents": self.contents,
            "highlighted_text": self.highlighted_text,
            "rect": [round(v, 2) for v in self.rect],
        }
        if self.nearby_text:
            d["nearby_text"] = self.nearby_text
        if self.subject:
            d["subject"] = self.subject
        if self.modified:
            d["modified"] = self.modified
        if self.state:
            d["state"] = self.state
        if self.quad_count:
            d["quad_count"] = self.quad_count
        if self.warning:
            d["warning"] = self.warning
        if self.replies:
            d["replies"] = self.replies
        return d


def _strip_rich_text(rc_val: Any) -> str:
    if not rc_val:
        return ""
    raw = str(rc_val)
    no_tags = re.sub(r"<[^>]+>", " ", raw)
    return " ".join(html.unescape(no_tags).split())


def _extract_note_contents(obj: Any) -> str:
    """Resolve comment text across /Contents, rich-text /RC, and linked /Popup."""
    direct = str(obj.get("/Contents", "") or "").strip()
    if direct:
        return direct
    rc = _strip_rich_text(obj.get("/RC"))
    if rc:
        return rc
    popup_ref = obj.get("/Popup")
    if popup_ref is not None:
        try:
            popup = popup_ref.get_object() if hasattr(popup_ref, "get_object") else popup_ref
            pop_text = str(popup.get("/Contents", "") or "").strip()
            if pop_text:
                return pop_text
            pop_rc = _strip_rich_text(popup.get("/RC"))
            if pop_rc:
                return pop_rc
        except Exception:
            pass
    return ""


def extract_comments(pdf_path: str | Path) -> list[dict[str, Any]]:
    """Extract all human comments and CTM-matched phrases from a PDF."""
    reader = PdfReader(str(pdf_path))
    all_items: list[CommentItem] = []
    by_id: dict[int, CommentItem] = {}

    for page_idx, page in enumerate(reader.pages, start=1):
        annots_ref = page.get("/Annots")
        if not annots_ref:
            continue
        annots = annots_ref.get_object() if hasattr(annots_ref, "get_object") else annots_ref
        if not annots:
            continue

        # Only parse page text once per page that actually has non-skipped annotations.
        parsed_annots: list[tuple[int, Any, str]] = []
        for idx, ref in enumerate(annots):
            obj = ref.get_object()
            subtype = str(obj.get("/Subtype", ""))
            if subtype in _SKIP_SUBTYPES:
                continue
            obj_id = getattr(ref, "idnum", None)
            if obj_id is None:
                obj_id = -(page_idx * 100000 + idx)
            parsed_annots.append((obj_id, obj, subtype))

        if not parsed_annots:
            continue

        chars = extract_page_char_boxes(page)
        page_warning = (
            "Page has 0 extractable text glyphs (PDF may be rasterized or outlined; inspect page visually)."
            if not chars
            else ""
        )

        for obj_id, obj, subtype in parsed_annots:
            rects, quad_count = _rects_from_annotation(obj)
            raw_rect = obj.get("/Rect")
            rect_list = (
                [float(v) for v in (raw_rect.get_object() if hasattr(raw_rect, "get_object") else raw_rect)]
                if raw_rect is not None
                else []
            )
            highlighted = _match_text_in_rects(chars, rects)
            nearby = ""
            if not highlighted and subtype in ("/Text", "/Caret", "/Stamp") and rects:
                rx0, ry0, rx1, ry1 = rects[0]
                cx, cy = 0.5 * (rx0 + rx1), 0.5 * (ry0 + ry1)
                nearby = _match_text_in_rects(
                    chars,
                    [(cx - 140.0, cy - 24.0, cx + 140.0, cy + 24.0)],
                    pad_x=0.0,
                    pad_y=0.0,
                    snap_word_edges=True,
                )

            irt_ref = obj.get("/IRT")
            irt_id = getattr(irt_ref, "idnum", None) if irt_ref is not None else None

            item = CommentItem(
                id=obj_id,
                page=page_idx,
                subtype=subtype.lstrip("/"),
                author=str(obj.get("/T", "") or ""),
                subject=str(obj.get("/Subj", "") or ""),
                modified=str(obj.get("/M", "") or ""),
                state=str(obj.get("/State", "") or ""),
                contents=_extract_note_contents(obj),
                highlighted_text=highlighted,
                nearby_text=nearby,
                rect=rect_list,
                quad_count=quad_count,
                warning=page_warning,
                in_reply_to=irt_id,
            )
            all_items.append(item)
            by_id[obj_id] = item

    # Attach threaded replies (/IRT) to their root parent annotation.
    roots: list[CommentItem] = []
    for item in all_items:
        if item.in_reply_to is not None and item.in_reply_to in by_id:
            parent = by_id[item.in_reply_to]
            seen = {item.id}
            while parent.in_reply_to is not None and parent.in_reply_to in by_id and parent.in_reply_to not in seen:
                seen.add(parent.id)
                parent = by_id[parent.in_reply_to]
            parent.replies.append(
                {
                    "author": item.author,
                    "modified": item.modified,
                    "state": item.state,
                    "contents": item.contents,
                }
            )
        else:
            roots.append(item)

    # Sort comments by page ascending, then top-to-bottom (higher PDF y first), then left-to-right.
    roots.sort(
        key=lambda c: (
            c.page,
            -(max(c.rect[1], c.rect[3]) if len(c.rect) == 4 else 0.0),
            min(c.rect[0], c.rect[2]) if len(c.rect) == 4 else 0.0,
        )
    )
    return [r.to_dict() for r in roots]


def format_markdown(pdf_path: str | Path, comments: list[dict[str, Any]]) -> str:
    if not comments:
        return f"No markup or review comments found in {pdf_path}."

    lines = [f"# PDF Comments: {Path(pdf_path).name}", f"Total top-level comments: {len(comments)}", ""]
    for idx, c in enumerate(comments, start=1):
        author = f" ({c['author']})" if c.get("author") else ""
        lines.append(f"## {idx}. Page {c['page']} — {c['subtype']}{author}")
        if c.get("highlighted_text"):
            lines.append(f"- **Highlighted text:** \"{c['highlighted_text']}\"")
        elif c.get("nearby_text"):
            lines.append(f"- **Nearby text (pin):** \"{c['nearby_text']}\"")
        if c.get("warning"):
            lines.append(f"- **Warning:** {c['warning']}")
        if c.get("contents"):
            lines.append(f"- **Comment:** {c['contents']}")
        else:
            lines.append("- **Comment:** *(highlight only, no note text)*")
        if c.get("state"):
            lines.append(f"- **State:** {c['state']}")
        for r_idx, rep in enumerate(c.get("replies", []), start=1):
            r_auth = f" ({rep['author']})" if rep.get("author") else ""
            lines.append(f"  - **Reply {r_idx}{r_auth}:** {rep.get('contents', '')}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def run_selftest() -> int:
    """Build a synthetic PDF with Chrome-like flipped CTM + Acrobat annotations and verify extraction."""
    import io
    from pypdf import PdfWriter
    from pypdf.generic import (
        ArrayObject,
        DecodedStreamObject,
        DictionaryObject,
        FloatObject,
        NameObject,
        NumberObject,
        TextStringObject,
    )

    writer = PdfWriter()
    page = writer.add_blank_page(width=960, height=540)

    # Register Helvetica Type1 font
    font_dict = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font_dict)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
    )

    # Emit Chrome/Skia-style flipped CTM: cm = [0.75, 0, 0, -0.75, 0, 540], tm = [1, 0, 0, -1, x, y]
    # Run 1 at CSS (100, 120) -> PDF (75.0, 450.0)
    # Run 2 at CSS (320, 120) -> PDF (240.0, 450.0)
    # Run 3 at CSS (100, 180) -> PDF (75.0, 405.0)
    stream_bytes = (
        b"q\n"
        b"0.75 0 0 -0.75 0 540 cm\n"
        b"BT\n"
        b"/F1 20 Tf\n"
        b"1 0 0 -1 100 120 Tm (Intro prefix ) Tj\n"
        b"1 0 0 -1 220 120 Tm (staged rollout gate) Tj\n"
        b"1 0 0 -1 100 180 Tm (Second line fallback notes) Tj\n"
        b"ET\n"
        b"Q\n"
    )
    content = DecodedStreamObject()
    content.set_data(stream_bytes)
    page[NameObject("/Contents")] = writer._add_object(content)

    # Highlight Run 2: PDF x ~ [165, 310], PDF y ~ [446, 466]
    hl = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Highlight"),
            NameObject("/Rect"): ArrayObject(
                [FloatObject(164), FloatObject(446), FloatObject(310), FloatObject(466)]
            ),
            NameObject("/QuadPoints"): ArrayObject(
                [
                    FloatObject(164), FloatObject(466),
                    FloatObject(310), FloatObject(466),
                    FloatObject(164), FloatObject(446),
                    FloatObject(310), FloatObject(446),
                ]
            ),
            NameObject("/T"): TextStringObject("Reviewer"),
            NameObject("/Contents"): TextStringObject("Can we simplify this gate?"),
        }
    )
    hl_ref = writer._add_object(hl)

    # Threaded reply to the highlight via /IRT
    reply = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Text"),
            NameObject("/Rect"): ArrayObject(
                [FloatObject(164), FloatObject(446), FloatObject(184), FloatObject(466)]
            ),
            NameObject("/IRT"): hl_ref,
            NameObject("/T"): TextStringObject("Author"),
            NameObject("/Contents"): TextStringObject("Yes, collapsing to 1 flag."),
        }
    )
    reply_ref = writer._add_object(reply)

    # Sticky note pinned near Run 3 (PDF y ~ 405), storing text in /Popup + /RC fallback
    popup_dict = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Popup"),
            NameObject("/Contents"): TextStringObject("Clarify fallback timeout."),
        }
    )
    popup_ref = writer._add_object(popup_dict)
    note = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Text"),
            NameObject("/Rect"): ArrayObject(
                [FloatObject(50), FloatObject(400), FloatObject(68), FloatObject(418)]
            ),
            NameObject("/T"): TextStringObject("Reviewer"),
            NameObject("/Popup"): popup_ref,
        }
    )
    note_ref = writer._add_object(note)

    # FreeText annotation storing rich text only in /RC
    rc_annot = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/FreeText"),
            NameObject("/Rect"): ArrayObject(
                [FloatObject(70), FloatObject(350), FloatObject(200), FloatObject(375)]
            ),
            NameObject("/T"): TextStringObject("Reviewer"),
            NameObject("/RC"): TextStringObject("<body><p>Check <b>backpressure</b> cap &amp; queue.</p></body>"),
        }
    )
    rc_ref = writer._add_object(rc_annot)

    page[NameObject("/Annots")] = ArrayObject([hl_ref, reply_ref, note_ref, popup_ref, rc_ref])

    # Page 2: zero text glyphs (simulating a rasterized/outlined slide) with an annotation
    page2 = writer.add_blank_page(width=960, height=540)
    p2_note = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Highlight"),
            NameObject("/Rect"): ArrayObject(
                [FloatObject(100), FloatObject(200), FloatObject(220), FloatObject(220)]
            ),
            NameObject("/Contents"): TextStringObject("Rasterized page check"),
        }
    )
    page2[NameObject("/Annots")] = ArrayObject([writer._add_object(p2_note)])

    buf = io.BytesIO()
    writer.write(buf)
    buf.seek(0)

    # Write to a temp path to test the public extract_comments(path) API end-to-end
    import tempfile

    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
        tf.write(buf.getvalue())
        tmp_pdf = tf.name

    try:
        results = extract_comments(tmp_pdf)
    finally:
        os.unlink(tmp_pdf)

    assert len(results) == 4, f"Expected 4 top-level comments (reply threaded, popup skipped), got {len(results)}: {results}"
    hl_out = results[0]
    assert hl_out["subtype"] == "Highlight", hl_out
    assert "staged rollout gate" in hl_out["highlighted_text"], f"Wrong highlight text: {hl_out['highlighted_text']!r}"
    assert "Intro prefix" not in hl_out["highlighted_text"], f"Leaked unhighlighted text: {hl_out['highlighted_text']!r}"
    assert hl_out["contents"] == "Can we simplify this gate?"
    assert len(hl_out.get("replies", [])) == 1, hl_out
    assert hl_out["replies"][0]["contents"] == "Yes, collapsing to 1 flag."

    note_out = results[1]
    assert note_out["subtype"] == "Text", note_out
    assert note_out["contents"] == "Clarify fallback timeout.", f"Popup fallback failed: {note_out}"
    assert "Second line fallback" in note_out.get("nearby_text", ""), f"Missing nearby text: {note_out}"

    rc_out = results[2]
    assert rc_out["contents"] == "Check backpressure cap & queue.", f"/RC extraction failed: {rc_out}"

    p2_out = results[3]
    assert p2_out["page"] == 2 and "0 extractable text glyphs" in p2_out.get("warning", ""), f"Missing zero-glyph warning: {p2_out}"

    print("extract-pdf-comments selftest PASS (CTM tm x cm highlight, /IRT reply threading, /Popup+/RC fallback, zero-glyph warning)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract Acrobat PDF comments with exact CTM-transformed highlighted text."
    )
    parser.add_argument("pdf", nargs="?", help="Path to annotated PDF")
    parser.add_argument("--json", action="store_true", help="Output structured JSON")
    parser.add_argument("--selftest", action="store_true", help="Run built-in CTM & threading self-test")
    args = parser.parse_args()

    if args.selftest:
        return run_selftest()
    if not args.pdf:
        parser.error("provide a PDF path or --selftest")

    pdf_path = Path(args.pdf).expanduser().resolve()
    if not pdf_path.is_file():
        print(f"error: file not found: {pdf_path}", file=sys.stderr)
        return 1

    comments = extract_comments(pdf_path)
    if args.json:
        print(json.dumps({"pdf": str(pdf_path), "count": len(comments), "comments": comments}, indent=2))
    else:
        print(format_markdown(pdf_path, comments), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
