#!/usr/bin/env python3
"""Automated DOM + SVG Bounding-Box, Presentation Geometry, Density & Closure Gate for visual-pdf-artifacts.

Runs Headless Chrome `--dump-dom` with an injected verification script to enforce:
  (a) Zero HTML elements inside <svg> (both static raw-HTML check and live DOM check)
  (b) Every .slide body stays cleanly above its footer (.slide-foot, [data-slide-footer], or direct <footer>) and within slide bounds
  (c) Zero horizontal or vertical scroll overflow on slides, pages, panels, tables, and bubbles
  (d) Every SVG <text> getBBox() stays within its containing <rect> and parent <svg> viewBox
  (e) Landscape presentation geometry: explicit landscape @page size (e.g. 13.333in 7.5in)
      and .slide frames present (blocks accidental A4/Letter portrait dumps unless --allow-portrait)
  (f) Self-contained, closed document: zero external http(s) CSS/JS/img/@import dependencies,
      zero broken images, and zero unfinished placeholder markers (TBD, Lorem ipsum, [insert ...])
  (g) Per-slide canvas density telemetry (verticalReachPct & canvasFillPct) to surface wasted negative space

Usage:
    python3 verify-layout.py <input.html> [--json] [--allow-portrait]
    python3 verify-layout.py --selftest
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any


CHROME_CANDIDATES = [
    os.environ.get("CHROME_BIN", ""),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
]

# HTML tags that must NEVER appear inside <svg> (use <tspan> instead).
HTML_IN_SVG_RE = re.compile(
    r"<\s*(code|strong|b|i|em|span|div|p|br|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|pre|mark|small|foreignObject)\b",
    re.IGNORECASE,
)
SVG_BLOCK_RE = re.compile(r"<svg\b[^>]*>.*?</svg>", re.IGNORECASE | re.DOTALL)

# External network asset patterns that violate technical self-containment.
EXTERNAL_ASSET_PATTERNS = [
    (
        re.compile(r"<link\b[^>]*\bhref\s*=\s*['\"]https?://[^'\"]+['\"][^>]*>", re.IGNORECASE),
        "External <link> stylesheet/font dependency found; embed styles/fonts inline so the artifact is self-contained offline.",
    ),
    (
        re.compile(r"<script\b[^>]*\bsrc\s*=\s*['\"]https?://[^'\"]+['\"][^>]*>", re.IGNORECASE),
        "External <script src> dependency found; PDF artifacts must be self-contained with zero external runtime scripts.",
    ),
    (
        re.compile(r"<img\b[^>]*\bsrc\s*=\s*['\"]https?://[^'\"]+['\"][^>]*>", re.IGNORECASE),
        "External remote <img src> found; prefer inline vector <svg> or embedded data URIs for a closed document.",
    ),
    (
        re.compile(r"@import\s+(?:url\(\s*)?['\"]?https?://", re.IGNORECASE),
        "External CSS @import URL found; embed all styling inline so the HTML/PDF renders deterministically offline.",
    ),
]

# Unfinished placeholder patterns that violate narrative closure.
PLACEHOLDER_PATTERNS = [
    (re.compile(r"\blorem\s+ipsum\b", re.IGNORECASE), "Lorem ipsum placeholder text"),
    (re.compile(r"\[\s*(?:insert|placeholder|todo|tbd)\b[^\]]*\]", re.IGNORECASE), "Bracketed placeholder marker"),
    (re.compile(r"(?<![A-Za-z0-9_-])TBD(?![A-Za-z0-9_-])"), "Unresolved 'TBD' placeholder"),
]


def find_chrome() -> str:
    for candidate in CHROME_CANDIDATES:
        if candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    raise RuntimeError(
        "Headless Chrome not found. Install Google Chrome or set CHROME_BIN to the binary path."
    )


def parse_page_size(html: str) -> tuple[int, int] | None:
    """Parse @page { size: ... } into CSS pixel dimensions (96 px per inch), or None if absent."""
    m = re.search(r"@page\s*\{[^}]*size\s*:\s*([^;}]+)", html, re.IGNORECASE | re.DOTALL)
    if not m:
        return None
    val = m.group(1).strip().lower()
    if "a4" in val:
        return (1123, 794) if "landscape" in val else (794, 1123)
    if "letter" in val:
        return (1056, 816) if "landscape" in val else (816, 1056)
    dims = re.findall(r"([0-9.]+)\s*(in|px|mm|cm|pt)", val)
    if len(dims) >= 2:
        def to_px(num: float, unit: str) -> int:
            if unit == "in":
                return int(round(num * 96))
            if unit == "pt":
                return int(round(num * 96 / 72))
            if unit == "mm":
                return int(round(num * 96 / 25.4))
            if unit == "cm":
                return int(round(num * 96 / 2.54))
            return int(round(num))

        return (to_px(float(dims[0][0]), dims[0][1]), to_px(float(dims[1][0]), dims[1][1]))
    return None


def infer_window_size(html: str) -> tuple[int, int]:
    """Match Chrome viewport size to @page size (96 CSS px per inch); defaults to 16:9 widescreen."""
    parsed = parse_page_size(html)
    if parsed is not None:
        return parsed
    return (1280, 720)


def static_check_page_geometry(html: str, allow_portrait: bool) -> list[dict[str, Any]]:
    """Block missing @page size or portrait A4/Letter output unless --allow-portrait is explicitly requested."""
    if allow_portrait:
        return []
    violations: list[dict[str, Any]] = []
    parsed = parse_page_size(html)
    if parsed is None:
        violations.append(
            {
                "gate": "slide-geometry",
                "target": "@page",
                "message": "Missing explicit @page { size: 13.333in 7.5in; margin: 0; } declaration — Chrome would fall back to portrait A4/Letter.",
            }
        )
    else:
        w, h = parsed
        if w <= h:
            violations.append(
                {
                    "gate": "slide-geometry",
                    "target": "@page",
                    "message": f"Portrait @page size ({w}x{h}px) detected — use 16:9 landscape presentation deck (@page {{ size: 13.333in 7.5in; margin: 0; }}) unless --allow-portrait is explicitly requested.",
                }
            )
    return violations


def static_check_self_contained(html: str) -> list[dict[str, Any]]:
    """Verify zero external network dependencies and zero unfinished placeholders."""
    violations: list[dict[str, Any]] = []
    for regex, msg in EXTERNAL_ASSET_PATTERNS:
        m = regex.search(html)
        if m:
            snippet = m.group(0).strip().replace("\n", " ")[:90]
            violations.append(
                {
                    "gate": "self-contained",
                    "target": snippet,
                    "message": msg,
                }
            )

    # Strip <style>, <script>, and HTML comments before checking visible prose for placeholders.
    visible = re.sub(r"<(style|script)\b[^>]*>.*?</\1>", " ", html, flags=re.IGNORECASE | re.DOTALL)
    visible = re.sub(r"<!--.*?-->", " ", visible, flags=re.DOTALL)
    visible = re.sub(r"<[^>]+>", " ", visible)
    for regex, label in PLACEHOLDER_PATTERNS:
        m = regex.search(visible)
        if m:
            violations.append(
                {
                    "gate": "self-contained",
                    "target": f'"{m.group(0)}"',
                    "message": f"{label} found in document text — PDF artifacts must be sound, closed documents with no unresolved placeholders.",
                }
            )
    return violations


def static_check_html_in_svg(html: str) -> list[dict[str, Any]]:
    """Catch HTML tags placed inside <svg> before Chrome's HTML5 parser fosters them out."""
    violations: list[dict[str, Any]] = []
    for svg_idx, match in enumerate(SVG_BLOCK_RE.finditer(html), start=1):
        block = match.group(0)
        for tag_match in HTML_IN_SVG_RE.finditer(block):
            tag = tag_match.group(1)
            violations.append(
                {
                    "gate": "svg-html",
                    "target": f"svg#{svg_idx}",
                    "message": f"Disallowed HTML tag <{tag}> found inside <svg> — use <tspan> instead.",
                }
            )
    return violations


INJECTED_GATE_JS = r"""
<script id="__visual_pdf_gate__">
(function () {
  function runChecks() {
    var violations = [];
    var stats = { slides: 0, pages: 0, svgs: 0, svgTexts: 0, containersChecked: 0, slideFill: [] };

    function describeEl(el) {
      if (!el) return "(unknown)";
      var tag = el.tagName ? el.tagName.toLowerCase() : "node";
      var id = el.id ? "#" + el.id : "";
      var cls = "";
      if (typeof el.className === "string" && el.className.trim()) {
        cls = "." + el.className.trim().split(/\s+/).slice(0, 3).join(".");
      }
      var slide = el.closest ? el.closest(".slide, .page") : null;
      var prefix = "";
      if (slide) {
        var all = Array.prototype.slice.call(document.querySelectorAll(".slide, .page"));
        var idx = all.indexOf(slide) + 1;
        prefix = (slide.classList.contains("slide") ? "slide#" : "page#") + idx + " > ";
      }
      return prefix + tag + id + cls;
    }

    function isVisible(el) {
      var cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    }

    // (a) Zero HTML elements inside <svg> in live DOM
    var svgs = Array.prototype.slice.call(document.querySelectorAll("svg"));
    stats.svgs = svgs.length;
    svgs.forEach(function (svg, svgIdx) {
      var descendants = Array.prototype.slice.call(svg.querySelectorAll("*"));
      descendants.forEach(function (d) {
        if (d.namespaceURI !== "http://www.w3.org/2000/svg" || d.localName === "foreignObject") {
          violations.push({
            gate: "svg-html",
            target: describeEl(svg) + " (svg#" + (svgIdx + 1) + ")",
            message: "Non-SVG element <" + d.tagName.toLowerCase() + "> inside <svg>; use pure SVG + <tspan>."
          });
        }
      });
    });

    // (b) Every .slide body stays above its footer (and inside .slide) + measure canvas density
    var slides = Array.prototype.slice.call(document.querySelectorAll(".slide"));
    stats.slides = slides.length;

    function findSlideFooter(slide) {
      var explicit = slide.querySelector(".slide-foot, [data-slide-footer]");
      if (explicit) return explicit;
      var direct = Array.prototype.slice.call(slide.children);
      for (var i = direct.length - 1; i >= 0; i--) {
        if (direct[i].tagName && direct[i].tagName.toLowerCase() === "footer") {
          return direct[i];
        }
      }
      return null;
    }

    function hasVisibleChrome(el, slideBg) {
      var cs = getComputedStyle(el);
      var bg = cs.backgroundColor || "";
      var hasBg = bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent" && bg !== slideBg;
      var hasBorder =
        parseFloat(cs.borderTopWidth) > 0 ||
        parseFloat(cs.borderRightWidth) > 0 ||
        parseFloat(cs.borderBottomWidth) > 0 ||
        parseFloat(cs.borderLeftWidth) > 0;
      return hasBg || hasBorder;
    }

    slides.forEach(function (slide, idx) {
      var sr = slide.getBoundingClientRect();
      var scs = getComputedStyle(slide);
      var foot = findSlideFooter(slide);
      var limitBottom = sr.bottom;
      if (foot && isVisible(foot)) {
        var fr = foot.getBoundingClientRect();
        if (fr.bottom > sr.bottom + 1.5) {
          violations.push({
            gate: "slide-footer",
            target: "slide#" + (idx + 1) + " > " + describeEl(foot).replace(/^slide#\d+\s*>\s*/, ""),
            message: "Footer bottom (" + fr.bottom.toFixed(1) + ") exceeds slide bottom (" + sr.bottom.toFixed(1) + ")."
          });
        }
        limitBottom = fr.top;
      }

      var children = Array.prototype.slice.call(slide.children);
      children.forEach(function (ch) {
        if (ch === foot || !isVisible(ch)) return;
        var cr = ch.getBoundingClientRect();
        if (cr.bottom > limitBottom + 1.0) {
          violations.push({
            gate: "slide-footer",
            target: "slide#" + (idx + 1) + " > " + ch.tagName.toLowerCase() + (ch.className ? "." + String(ch.className).trim().split(/\s+/)[0] : ""),
            message: "Slide body bottom (" + cr.bottom.toFixed(1) + ") overlaps footer/slide limit (" + limitBottom.toFixed(1) + ")."
          });
        }
        if (cr.right > sr.right + 1.5) {
          violations.push({
            gate: "overflow",
            target: "slide#" + (idx + 1) + " > " + ch.tagName.toLowerCase(),
            message: "Slide child right (" + cr.right.toFixed(1) + ") protrudes past slide right (" + sr.right.toFixed(1) + ")."
          });
        }
      });

      // Also check direct overflow on .slide itself
      if (slide.scrollHeight > slide.clientHeight + 1.5) {
        violations.push({
          gate: "overflow",
          target: "slide#" + (idx + 1),
          message: "Slide vertical scroll overflow: scrollHeight=" + slide.scrollHeight + " > clientHeight=" + slide.clientHeight + "."
        });
      }
      if (slide.scrollWidth > slide.clientWidth + 1.5) {
        violations.push({
          gate: "overflow",
          target: "slide#" + (idx + 1),
          message: "Slide horizontal scroll overflow: scrollWidth=" + slide.scrollWidth + " > clientWidth=" + slide.clientWidth + "."
        });
      }

      // Measure visual canvas occupancy inside the safe body area (advisory telemetry)
      var padL = parseFloat(scs.paddingLeft) || 0;
      var padR = parseFloat(scs.paddingRight) || 0;
      var padT = parseFloat(scs.paddingTop) || 0;
      var padB = parseFloat(scs.paddingBottom) || 0;
      var bodyLeft = sr.left + padL;
      var bodyRight = sr.right - padR;
      var bodyTop = sr.top + padT;
      var bodyBottom = Math.min(limitBottom, sr.bottom - (foot ? 0 : padB));
      var bodyW = Math.max(1, bodyRight - bodyLeft);
      var bodyH = Math.max(1, bodyBottom - bodyTop);
      var cols = 24, rows = 14;
      var grid = new Uint8Array(cols * rows);
      var maxBottom = bodyTop;

      function markRect(r) {
        var x1 = Math.max(bodyLeft, r.left);
        var x2 = Math.min(bodyRight, r.right);
        var y1 = Math.max(bodyTop, r.top);
        var y2 = Math.min(bodyBottom, r.bottom);
        if (x2 <= x1 || y2 <= y1) return;
        if (y2 > maxBottom) maxBottom = y2;
        var c1 = Math.max(0, Math.floor(((x1 - bodyLeft) / bodyW) * cols));
        var c2 = Math.min(cols - 1, Math.floor(((x2 - bodyLeft - 0.01) / bodyW) * cols));
        var r1 = Math.max(0, Math.floor(((y1 - bodyTop) / bodyH) * rows));
        var r2 = Math.min(rows - 1, Math.floor(((y2 - bodyTop - 0.01) / bodyH) * rows));
        for (var rr = r1; rr <= r2; rr++) {
          for (var cc = c1; cc <= c2; cc++) {
            grid[rr * cols + cc] = 1;
          }
        }
      }

      var slideBg = scs.backgroundColor || "";
      var visualNodes = Array.prototype.slice.call(slide.querySelectorAll("*"));
      visualNodes.forEach(function (el) {
        if (foot && (el === foot || foot.contains(el))) return;
        var tag = el.tagName ? el.tagName.toLowerCase() : "";
        if (tag === "script" || tag === "style" || !isVisible(el)) return;
        if (el.namespaceURI === "http://www.w3.org/2000/svg" && tag !== "svg") return;
        var er = el.getBoundingClientRect();
        if (tag === "svg" || tag === "img" || tag === "table" || tag === "hr" || tag === "canvas" || hasVisibleChrome(el, slideBg)) {
          // Ignore full-canvas decorative wrappers covering >= 96% of body area without direct content
          if (!(er.width >= bodyW * 0.96 && er.height >= bodyH * 0.96 && tag !== "svg" && tag !== "table")) {
            markRect(er);
          }
        }
        // Capture direct non-whitespace text node rects
        if (tag !== "svg") {
          for (var n = el.firstChild; n; n = n.nextSibling) {
            if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) {
              try {
                var range = document.createRange();
                range.selectNodeContents(n);
                var rects = range.getClientRects();
                for (var ri = 0; ri < rects.length; ri++) {
                  markRect(rects[ri]);
                }
              } catch (e) {}
            }
          }
        }
      });

      var filled = 0;
      for (var gi = 0; gi < grid.length; gi++) filled += grid[gi];
      var verticalReachPct = Math.round(Math.max(0, Math.min(1, (maxBottom - bodyTop) / bodyH)) * 100);
      var canvasFillPct = Math.round((filled / (cols * rows)) * 100);
      var intentionalSparse = slide.hasAttribute("data-intentionally-sparse");
      stats.slideFill.push({
        slide: idx + 1,
        verticalReachPct: verticalReachPct,
        canvasFillPct: canvasFillPct,
        intentionallySparse: intentionalSparse,
        sparse: idx > 0 && !intentionalSparse && (verticalReachPct < 60 || canvasFillPct < 28)
      });
    });

    // (c) Zero horizontal or vertical scroll overflow on pages, panels, cards, tables, bubbles
    var pages = Array.prototype.slice.call(document.querySelectorAll(".page"));
    stats.pages = pages.length;
    var containerSel = [
      ".page", ".panel", ".card", ".bubble", ".decision", ".decision-card",
      ".callout", ".solution", ".table-wrap", "table", "[data-check-overflow]"
    ].join(",");
    var containers = Array.prototype.slice.call(document.querySelectorAll(containerSel));
    var checkedSet = new Set();
    containers.forEach(function (el) {
      if (checkedSet.has(el) || !isVisible(el)) return;
      checkedSet.add(el);
      stats.containersChecked++;
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1.5) {
        violations.push({
          gate: "overflow",
          target: describeEl(el),
          message: "Horizontal overflow: scrollWidth=" + el.scrollWidth + " > clientWidth=" + el.clientWidth + "."
        });
      }
      if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1.5) {
        violations.push({
          gate: "overflow",
          target: describeEl(el),
          message: "Vertical overflow: scrollHeight=" + el.scrollHeight + " > clientHeight=" + el.clientHeight + "."
        });
      }
      // Check if a panel/card/table visually spills past its parent .slide/.page/.panel
      var parentBox = el.parentElement ? el.parentElement.closest(".slide, .page, .panel, .card") : null;
      if (parentBox && parentBox !== el && isVisible(parentBox)) {
        var er = el.getBoundingClientRect();
        var pr = parentBox.getBoundingClientRect();
        if (er.right > pr.right + 1.5) {
          violations.push({
            gate: "overflow",
            target: describeEl(el),
            message: "Element right (" + er.right.toFixed(1) + ") spills past container right (" + pr.right.toFixed(1) + ")."
          });
        }
        if (er.bottom > pr.bottom + 1.5) {
          violations.push({
            gate: "overflow",
            target: describeEl(el),
            message: "Element bottom (" + er.bottom.toFixed(1) + ") spills past container bottom (" + pr.bottom.toFixed(1) + ")."
          });
        }
      }
    });

    // (d) Every SVG <text> getBBox() stays within its containing <rect> and viewBox
    function toSvgCoords(svg, el, bbox) {
      var svgCtm = svg.getScreenCTM();
      var elCtm = el.getScreenCTM();
      if (!svgCtm || !elCtm) {
        return { x: bbox.x, y: bbox.y, right: bbox.x + bbox.width, bottom: bbox.y + bbox.height, width: bbox.width, height: bbox.height };
      }
      var m = svgCtm.inverse().multiply(elCtm);
      var pts = [
        [bbox.x, bbox.y],
        [bbox.x + bbox.width, bbox.y],
        [bbox.x, bbox.y + bbox.height],
        [bbox.x + bbox.width, bbox.y + bbox.height]
      ];
      var xs = [], ys = [];
      pts.forEach(function (p) {
        var tx = m.a * p[0] + m.c * p[1] + m.e;
        var ty = m.b * p[0] + m.d * p[1] + m.f;
        xs.push(tx);
        ys.push(ty);
      });
      var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
      var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
      return { x: minX, y: minY, right: maxX, bottom: maxY, width: maxX - minX, height: maxY - minY };
    }

    svgs.forEach(function (svg, svgIdx) {
      var vbAttr = svg.getAttribute("viewBox");
      if (!vbAttr) {
        violations.push({
          gate: "svg-bbox",
          target: describeEl(svg) + " (svg#" + (svgIdx + 1) + ")",
          message: "<svg> is missing a viewBox attribute."
        });
        return;
      }
      var parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length !== 4 || parts.some(isNaN)) {
        violations.push({
          gate: "svg-bbox",
          target: describeEl(svg) + " (svg#" + (svgIdx + 1) + ")",
          message: "Invalid viewBox attribute: " + vbAttr
        });
        return;
      }
      var vx = parts[0], vy = parts[1], vw = parts[2], vh = parts[3];

      // Collect <rect> elements in paint order
      var allEls = Array.prototype.slice.call(svg.querySelectorAll("rect, text"));
      var rects = [];
      var textBoxes = [];
      allEls.forEach(function (el, paintOrder) {
        if (!isVisible(el)) return;
        if (el.localName === "rect") {
          try {
            var rb = el.getBBox();
            if (rb.width > 1 && rb.height > 1) {
              var tr = toSvgCoords(svg, el, rb);
              rects.push({ el: el, box: tr, area: tr.width * tr.height, order: paintOrder, parent: el.parentElement });
            }
          } catch (e) {}
        } else if (el.localName === "text") {
          var content = (el.textContent || "").trim();
          if (!content) return;
          stats.svgTexts++;
          try {
            var tb = el.getBBox();
            if (tb.width <= 0 && tb.height <= 0) return;
            var tt = toSvgCoords(svg, el, tb);
            var snippet = content.slice(0, 42);
            var tol = 1.5;

            // Check against viewBox
            if (tt.x < vx - tol || tt.right > vx + vw + tol || tt.y < vy - tol || tt.bottom > vy + vh + tol) {
              violations.push({
                gate: "svg-bbox",
                target: describeEl(svg) + ' > text "' + snippet + '"',
                message: "SVG <text> bbox [" + tt.x.toFixed(1) + "," + tt.y.toFixed(1) + ".." + tt.right.toFixed(1) + "," + tt.bottom.toFixed(1) + "] exceeds viewBox [" + vx + "," + vy + ".." + (vx + vw) + "," + (vy + vh) + "]."
              });
            }

            // Find containing <rect>: prefer smallest earlier <rect> whose bounds contain the text center
            // (preferring same-parent <g> rect if one exists).
            var cx = tt.x + tt.width / 2;
            var cy = tt.y + tt.height / 2;
            var sameGroupRect = null;
            var bestRect = null;
            rects.forEach(function (r) {
              if (r.order >= paintOrder) return;
              var rb = r.box;
              var containsCenter = cx >= rb.x - 2 && cx <= rb.right + 2 && cy >= rb.y - 2 && cy <= rb.bottom + 2;
              if (!containsCenter) return;
              if (r.parent === el.parentElement && rb.width >= 20 && rb.height >= 12) {
                if (!sameGroupRect || r.area < sameGroupRect.area) sameGroupRect = r;
              }
              // Skip hairline bars (height <= 8) or full-canvas background rects (> 90% of viewBox)
              if (rb.height <= 8 || rb.width <= 8) return;
              if (rb.width >= vw * 0.95 && rb.height >= vh * 0.95) return;
              if (!bestRect || r.area < bestRect.area) bestRect = r;
            });

            var container = sameGroupRect || bestRect;
            if (container) {
              var cb = container.box;
              if (tt.x < cb.x - tol || tt.right > cb.right + tol || tt.y < cb.y - tol || tt.bottom > cb.bottom + tol) {
                violations.push({
                  gate: "svg-bbox",
                  target: describeEl(svg) + ' > text "' + snippet + '"',
                  message: "SVG <text> bbox [" + tt.x.toFixed(1) + "," + tt.y.toFixed(1) + ".." + tt.right.toFixed(1) + "," + tt.bottom.toFixed(1) + "] overflows containing <rect> [" + cb.x.toFixed(1) + "," + cb.y.toFixed(1) + ".." + cb.right.toFixed(1) + "," + cb.bottom.toFixed(1) + "]."
                });
              }
            }

            textBoxes.push({ el: el, text: snippet, box: tt, containerRect: container ? container.el : null, parent: el.parentElement });
          } catch (e) {}
        }
      });

      // Check sibling <text> collisions inside the same <svg>
      for (var i = 0; i < textBoxes.length; i++) {
        for (var j = i + 1; j < textBoxes.length; j++) {
          var a = textBoxes[i].box, b = textBoxes[j].box;
          var ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
          var oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
          if (ox > 4 && oy > 4) {
            violations.push({
              gate: "svg-overlap",
              target: describeEl(svg),
              message: 'Overlapping SVG <text> elements: "' + textBoxes[i].text + '" and "' + textBoxes[j].text + '" (overlap ' + ox.toFixed(1) + "x" + oy.toFixed(1) + ")."
            });
          }
        }
      }

      // Check SVG connector strokes (<line>, <polyline>, stroke-only <path>) piercing <text> labels
      var connectors = Array.prototype.slice.call(svg.querySelectorAll("line, polyline, path"));
      var svgScreenCtm = svg.getScreenCTM();
      connectors.forEach(function (conn, connIdx) {
        if (!isVisible(conn) || !svgScreenCtm) return;
        if (conn.closest && conn.closest("defs, marker, clipPath, symbol, mask, pattern")) return;
        var ccs = getComputedStyle(conn);
        var stroke = ccs.stroke || "";
        var sw = parseFloat(ccs.strokeWidth) || 0;
        if (!stroke || stroke === "none" || stroke === "transparent" || stroke === "rgba(0, 0, 0, 0)" || sw <= 0) return;
        if (conn.localName === "path") {
          var fill = ccs.fill || "";
          var hasFill = fill && fill !== "none" && fill !== "transparent" && fill !== "rgba(0, 0, 0, 0)";
          if (hasFill) return;
        }
        if (typeof conn.getTotalLength !== "function" || typeof conn.getPointAtLength !== "function") return;
        var totalLen = 0;
        try { totalLen = conn.getTotalLength(); } catch (e) { return; }
        var trim = Math.min(10, totalLen * 0.14);
        if (totalLen <= trim * 2 + 4) return;
        var connCtm = conn.getScreenCTM();
        if (!connCtm) return;
        var m = svgScreenCtm.inverse().multiply(connCtm);
        var step = Math.max(2, Math.min(5, (totalLen - 2 * trim) / 36));
        var hitLabels = new Set();
        for (var d = trim; d <= totalLen - trim; d += step) {
          var pt;
          try { pt = conn.getPointAtLength(d); } catch (e) { break; }
          var tx = m.a * pt.x + m.c * pt.y + m.e;
          var ty = m.b * pt.x + m.d * pt.y + m.f;
          for (var ti = 0; ti < textBoxes.length; ti++) {
            var tb = textBoxes[ti];
            if (hitLabels.has(ti)) continue;
            if (tb.parent !== svg && conn.parentElement === tb.parent && totalLen <= tb.box.width * 1.25) continue;
            if (tx > tb.box.x + 2.0 && tx < tb.box.right - 2.0 && ty > tb.box.y + 1.5 && ty < tb.box.bottom - 1.5) {
              hitLabels.add(ti);
              violations.push({
                gate: "svg-connector-collision",
                target: describeEl(svg) + " > " + conn.localName + "#" + (connIdx + 1),
                message: 'SVG <' + conn.localName + '> connector cuts across <text> "' + tb.text + '"; route connectors cleanly around labels.'
              });
            }
          }
        }
      });
    });

    // (f) WCAG luminance contrast gate on visible HTML text & SVG <text>
    function parseRgba(str) {
      if (!str || str === "none" || str === "transparent" || str.indexOf("url(") === 0) return null;
      var m = str.match(/rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:[,/\s]+([0-9.]+))?\s*\)/i);
      if (!m) return null;
      return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), m[4] !== undefined ? parseFloat(m[4]) : 1.0];
    }

    function blendOver(fg, bg) {
      var a = Math.max(0, Math.min(1, fg[3]));
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a)
      ];
    }

    function relLum(rgb) {
      function chan(v) {
        var s = v / 255.0;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      }
      return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
    }

    function contrastRatio(rgb1, rgb2) {
      var l1 = relLum(rgb1), l2 = relLum(rgb2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    function resolveHtmlBg(el) {
      var chain = [];
      var cur = el;
      while (cur && cur.nodeType === 1) {
        var cs = getComputedStyle(cur);
        if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
        var bg = parseRgba(cs.backgroundColor);
        var op = parseFloat(cs.opacity);
        if (!isNaN(op) && op < 1 && bg) bg[3] *= op;
        if (bg && bg[3] > 0) chain.push(bg);
        cur = cur.parentElement;
      }
      var acc = [255, 255, 255];
      for (var i = chain.length - 1; i >= 0; i--) {
        acc = blendOver(chain[i], acc);
      }
      return acc;
    }

    function effectiveOpacity(el) {
      var op = 1.0, cur = el;
      while (cur && cur.nodeType === 1) {
        var v = parseFloat(getComputedStyle(cur).opacity);
        if (!isNaN(v)) op *= v;
        cur = cur.parentElement;
      }
      return op;
    }

    var allDomEls = Array.prototype.slice.call(document.body.querySelectorAll("*"));
    allDomEls.forEach(function (el) {
      if (!isVisible(el)) return;
      if (el.closest && el.closest("[data-decorative], [aria-hidden='true']")) return;
      if (el.namespaceURI === "http://www.w3.org/2000/svg") return;
      var directText = "";
      for (var n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue) directText += n.nodeValue;
      }
      directText = directText.trim();
      if (!directText) return;
      var bg = resolveHtmlBg(el);
      if (!bg) return;
      var cs = getComputedStyle(el);
      var fg = parseRgba(cs.color);
      if (!fg) return;
      fg[3] *= effectiveOpacity(el);
      var fgRgb = blendOver(fg, bg);
      var fs = parseFloat(cs.fontSize) || 14;
      var fw = parseInt(cs.fontWeight, 10) || 400;
      var isLarge = fs >= 24 || (fs >= 18.5 && fw >= 600);
      var minRatio = isLarge ? 3.0 : 4.5;
      var ratio = contrastRatio(fgRgb, bg);
      if (ratio + 0.05 < minRatio) {
        violations.push({
          gate: "contrast",
          target: describeEl(el),
          message: 'Low text contrast ' + ratio.toFixed(2) + ':1 (< ' + minRatio.toFixed(1) + ':1) on "' + directText.slice(0, 36) + '".'
        });
      }
    });

    svgs.forEach(function (svg) {
      if (!isVisible(svg)) return;
      var svgBaseBg = resolveHtmlBg(svg);
      if (!svgBaseBg) return;
      var svgTexts = Array.prototype.slice.call(svg.querySelectorAll("text"));
      var svgRects = Array.prototype.slice.call(svg.querySelectorAll("rect"));
      svgTexts.forEach(function (tEl) {
        if (!isVisible(tEl)) return;
        if (tEl.closest && tEl.closest("[data-decorative], [aria-hidden='true']")) return;
        var txt = (tEl.textContent || "").trim();
        if (!txt) return;
        var tcs = getComputedStyle(tEl);
        var fg = parseRgba(tcs.fill);
        if (!fg) return;
        var fop = parseFloat(tcs.fillOpacity);
        if (!isNaN(fop)) fg[3] *= fop;
        fg[3] *= effectiveOpacity(tEl);
        var bg = svgBaseBg.slice();
        try {
          var tb = toSvgCoords(svg, tEl, tEl.getBBox());
          var cx = tb.x + tb.width / 2, cy = tb.y + tb.height / 2;
          var bestArea = Infinity, bestFill = null;
          svgRects.forEach(function (rEl) {
            if (!isVisible(rEl)) return;
            var rb = toSvgCoords(svg, rEl, rEl.getBBox());
            if (cx >= rb.x - 2 && cx <= rb.right + 2 && cy >= rb.y - 2 && cy <= rb.bottom + 2) {
              var rcs = getComputedStyle(rEl);
              var rf = parseRgba(rcs.fill);
              if (rf && rf[3] > 0) {
                var rop = parseFloat(rcs.fillOpacity);
                if (!isNaN(rop)) rf[3] *= rop;
                rf[3] *= effectiveOpacity(rEl);
                var area = rb.width * rb.height;
                if (area < bestArea) { bestArea = area; bestFill = rf; }
              }
            }
          });
          if (bestFill) bg = blendOver(bestFill, bg);
        } catch (e) {}
        var fgRgb = blendOver(fg, bg);
        var fs = parseFloat(tcs.fontSize) || 13;
        var fw = parseInt(tcs.fontWeight, 10) || 400;
        var isLarge = fs >= 24 || (fs >= 18.5 && fw >= 600);
        var minRatio = isLarge ? 3.0 : 4.5;
        var ratio = contrastRatio(fgRgb, bg);
        if (ratio + 0.05 < minRatio) {
          violations.push({
            gate: "contrast",
            target: describeEl(svg) + ' > text "' + txt.slice(0, 36) + '"',
            message: "Low SVG text contrast " + ratio.toFixed(2) + ":1 (< " + minRatio.toFixed(1) + ":1)."
          });
        }
      });
    });

    // (e) Live DOM presentation geometry & broken-image checks
    var allowPortrait = !!window.__VISUAL_PDF_ALLOW_PORTRAIT__;
    if (!allowPortrait) {
      if (slides.length === 0) {
        violations.push({
          gate: "slide-geometry",
          target: "document",
          message: "No .slide elements found — author as a 16:9 presentation deck with <section class=\"slide\"> frames (pass --allow-portrait only for explicitly requested portrait handouts)."
        });
      }
      slides.forEach(function (slide, idx) {
        var sr = slide.getBoundingClientRect();
        if (sr.width > 0 && sr.height > 0 && sr.width <= sr.height) {
          violations.push({
            gate: "slide-geometry",
            target: "slide#" + (idx + 1),
            message: "Slide rendered in portrait orientation (" + sr.width.toFixed(0) + "x" + sr.height.toFixed(0) + "px); expected 16:9 landscape."
          });
        }
      });
    }

    var imgs = Array.prototype.slice.call(document.querySelectorAll("img"));
    imgs.forEach(function (img, idx) {
      if (!img.complete || img.naturalWidth === 0) {
        violations.push({
          gate: "self-contained",
          target: "img#" + (idx + 1) + " (" + (img.getAttribute("src") || "").slice(0, 60) + ")",
          message: "Image failed to load cleanly (naturalWidth=0); inline vector <svg> or data URI so the PDF is self-contained."
        });
      }
    });

    var reportEl = document.createElement("script");
    reportEl.id = "__visual_pdf_report__";
    reportEl.type = "application/json";
    reportEl.textContent = JSON.stringify({ stats: stats, violations: violations });
    document.body.appendChild(reportEl);
  }

  function start() {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(runChecks, runChecks);
    } else {
      runChecks();
    }
  }

  if (document.readyState === "complete") {
    start();
  } else {
    window.addEventListener("load", start);
  }
})();
</script>
"""


def verify_html(html_path: Path, allow_portrait: bool = False) -> dict[str, Any]:
    html_text = html_path.read_text(encoding="utf-8")
    static_violations = (
        static_check_html_in_svg(html_text)
        + static_check_page_geometry(html_text, allow_portrait=allow_portrait)
        + static_check_self_contained(html_text)
    )
    win_w, win_h = infer_window_size(html_text)

    flags_script = f"<script>window.__VISUAL_PDF_ALLOW_PORTRAIT__ = {'true' if allow_portrait else 'false'};</script>"
    injected = flags_script + INJECTED_GATE_JS
    if "</body>" in html_text.lower():
        idx = html_text.lower().rfind("</body>")
        instrumented = html_text[:idx] + injected + html_text[idx:]
    else:
        instrumented = html_text + injected

    chrome = find_chrome()
    tmp_path = html_path.parent / f".verify-layout-{os.getpid()}.html"
    tmp_path.write_text(instrumented, encoding="utf-8")

    try:
        cmd = [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--virtual-time-budget=3000",
            f"--window-size={win_w},{win_h}",
            "--dump-dom",
            tmp_path.resolve().as_uri(),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"Chrome --dump-dom failed (exit {proc.returncode}): {proc.stderr.strip()}")
    finally:
        if tmp_path.exists():
            tmp_path.unlink()

    m = re.search(
        r'<script[^>]*id="__visual_pdf_report__"[^>]*>(.*?)</script>',
        proc.stdout,
        re.DOTALL | re.IGNORECASE,
    )
    if not m:
        raise RuntimeError("Layout gate script did not emit __visual_pdf_report__ in dumped DOM.")

    data = json.loads(m.group(1))
    all_violations = static_violations + data.get("violations", [])
    return {
        "file": str(html_path),
        "viewport": [win_w, win_h],
        "stats": data.get("stats", {}),
        "passed": len(all_violations) == 0,
        "violations": all_violations,
    }


def run_selftest() -> int:
    """Verify clean 16:9 deck (PASS + density telemetry), all layout gates (FAIL), A4 portrait rejection (FAIL), and self-contained gate (FAIL)."""
    good_html = """<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #F7F8FA; }
.slide { width: 13.333in; height: 7.5in; padding: 36px 48px 52px; position: relative; display: flex; flex-direction: column; gap: 16px; }
.panel { background: #FFF; border: 1px solid #D8DEE9; border-radius: 6px; padding: 16px; flex: 1; }
.tiny { background: #FFF; border: 1px solid #D8DEE9; padding: 10px; width: 220px; }
footer { position: absolute; left: 48px; right: 48px; bottom: 16px; height: 24px; font-size: 11px; }
</style></head><body>
<section class="slide">
  <div class="panel">
    <svg viewBox="0 0 400 100" width="400" height="100">
      <rect x="10" y="10" width="180" height="60" rx="8" fill="#EFF6FF" stroke="#93C5FD"/>
      <text x="100" y="45" text-anchor="middle" font-size="14" fill="#161614"><tspan>Clean SVG</tspan></text>
    </svg>
  </div>
  <footer>Selftest 1 / 2</footer>
</section>
<section class="slide">
  <div class="tiny">Sparse slide</div>
  <footer>Selftest 2 / 3</footer>
</section>
<section class="slide" data-intentionally-sparse>
  <div class="tiny">Intentional section divider</div>
  <footer>Selftest 3 / 3</footer>
</section>
</body></html>
"""

    bad_html = """<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #FFFFFF; }
.slide { width: 13.333in; height: 7.5in; padding: 24px; position: relative; background: #FFFFFF; }
.panel { width: 120px; height: 30px; overflow: hidden; border: 1px solid #ccc; background: #FFFFFF; }
.low-contrast { color: #CBD5E1; background: #FFFFFF; font-size: 13px; }
.tall { height: 700px; background: #eee; color: #111; }
.slide-foot { position: absolute; left: 24px; right: 24px; bottom: 12px; height: 24px; color: #111; }
</style></head><body>
<section class="slide">
  <div class="panel">This text is intentionally far too long to fit inside a 120x30 panel without overflowing.</div>
  <p class="low-contrast">Unreadable pale caption text</p>
  <svg viewBox="0 0 260 100" width="260" height="100">
    <rect x="10" y="10" width="60" height="30" fill="#FFF" stroke="#333"/>
    <text x="15" y="30" font-size="16" fill="#111">Overflowing SVG label text past rect and viewBox</text>
    <text x="120" y="75" font-size="14" fill="#111">Pierced target label</text>
    <line x1="90" y1="71" x2="245" y2="71" stroke="#111" stroke-width="2"/>
    <code>bad-html-inside-svg</code>
  </svg>
  <div class="tall">Hits footer</div>
  <footer class="slide-foot">Bad 1 / 1</footer>
</section>
</body></html>
"""

    portrait_a4_html = """<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 0.55in; }
body { margin: 0; font-family: system-ui, sans-serif; background: #FAF9F5; }
</style></head><body>
<main><h1>Accidental A4 Document</h1><p>Not a 16:9 presentation.</p></main>
</body></html>
"""

    unclosed_html = """<!doctype html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
<style>
@page { size: 13.333in 7.5in; margin: 0; }
.slide { width: 13.333in; height: 7.5in; padding: 36px; position: relative; }
</style></head><body>
<section class="slide"><p>Metrics are TBD pending follow-up.</p></section>
</body></html>
"""

    with tempfile.TemporaryDirectory() as tmpdir:
        good_path = Path(tmpdir) / "good.html"
        bad_path = Path(tmpdir) / "bad.html"
        a4_path = Path(tmpdir) / "a4.html"
        unclosed_path = Path(tmpdir) / "unclosed.html"
        good_path.write_text(good_html, encoding="utf-8")
        bad_path.write_text(bad_html, encoding="utf-8")
        a4_path.write_text(portrait_a4_html, encoding="utf-8")
        unclosed_path.write_text(unclosed_html, encoding="utf-8")

        good_res = verify_html(good_path)
        assert good_res["passed"], f"Expected clean doc to PASS, got: {good_res}"
        fills = good_res["stats"].get("slideFill", [])
        assert len(fills) == 3, f"Expected 3 slideFill entries, got: {fills}"
        assert not fills[0]["sparse"], f"Expected slide#1 not sparse, got: {fills[0]}"
        assert fills[1]["sparse"], f"Expected sparse slide#2 to be flagged, got: {fills[1]}"
        assert not fills[2]["sparse"] and fills[2]["intentionallySparse"], f"Expected data-intentionally-sparse slide#3 not flagged, got: {fills[2]}"

        bad_res = verify_html(bad_path)
        assert not bad_res["passed"], "Expected broken doc to FAIL"
        gates_hit = {v["gate"] for v in bad_res["violations"]}
        for expected_gate in ("svg-html", "slide-footer", "overflow", "svg-bbox", "svg-connector-collision", "contrast"):
            assert expected_gate in gates_hit, f"Missing expected gate {expected_gate!r}; hit={gates_hit}; all={bad_res['violations']}"

        a4_res = verify_html(a4_path)
        assert not a4_res["passed"], "Expected portrait A4 doc to FAIL by default"
        assert any(v["gate"] == "slide-geometry" for v in a4_res["violations"]), f"Expected slide-geometry violation; got {a4_res['violations']}"
        a4_optin = verify_html(a4_path, allow_portrait=True)
        assert a4_optin["passed"], f"Expected portrait A4 doc to PASS with allow_portrait=True; got {a4_optin}"

        unclosed_res = verify_html(unclosed_path)
        assert not unclosed_res["passed"], "Expected external-dep + TBD doc to FAIL"
        sc_msgs = [v["message"] for v in unclosed_res["violations"] if v["gate"] == "self-contained"]
        assert len(sc_msgs) >= 2, f"Expected >=2 self-contained violations (external link + TBD); got {unclosed_res['violations']}"

    print("verify-layout selftest PASS (clean 16:9 + density/intentional-sparse passed; broken doc hit svg-html/slide-footer/overflow/svg-bbox/svg-connector-collision/contrast; portrait A4 + external deps + TBD blocked)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify DOM overflow, slide footer clearance, 16:9 geometry, canvas density, self-containment, and SVG bounding boxes.")
    parser.add_argument("html", nargs="?", help="Path to HTML source file")
    parser.add_argument("--json", action="store_true", help="Print full JSON report")
    parser.add_argument("--allow-portrait", action="store_true", help="Allow portrait/non-slide page geometry (only when user explicitly requested a portrait handout)")
    parser.add_argument("--selftest", action="store_true", help="Run built-in positive and negative gate tests")
    args = parser.parse_args()

    if args.selftest:
        return run_selftest()
    if not args.html:
        parser.error("provide an HTML file path or --selftest")

    html_path = Path(args.html).expanduser().resolve()
    if not html_path.is_file():
        print(f"error: file not found: {html_path}", file=sys.stderr)
        return 1

    result = verify_html(html_path, allow_portrait=args.allow_portrait)
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        st = result["stats"]
        if result["passed"]:
            print(
                f"PASS: {html_path.name} "
                f"(slides={st.get('slides', 0)}, pages={st.get('pages', 0)}, "
                f"svgs={st.get('svgs', 0)}, svgTexts={st.get('svgTexts', 0)}, "
                f"containers={st.get('containersChecked', 0)}, violations=0)"
            )
        else:
            print(f"FAIL: {html_path.name} ({len(result['violations'])} violation(s))")
            for v in result["violations"]:
                print(f"  [{v['gate']}] {v['target']}: {v['message']}")
        sparse_slides = [sf for sf in st.get("slideFill", []) if sf.get("sparse")]
        for sf in sparse_slides:
            print(
                f"  [density-note] slide#{sf['slide']}: verticalReach={sf['verticalReachPct']}%, "
                f"canvasFill={sf['canvasFillPct']}% — inspect PNG for wasted negative space."
            )
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
