---
name: visual-pdf-artifacts
description: >
  Use whenever producing a human-facing technical presentation or review deck —
  architecture/design deep dives, RFCs, subsystem maps, work summaries, or
  Feynman explanations — or when the user adds comments to a PDF in Acrobat.
  Delegates visual art direction to the invoking LLM and installed frontend
  design skills (impeccable, taste-skill, emil-design-eng) while enforcing an
  in-depth, self-contained 16:9 presentation PDF paired with editable HTML +
  inline vector SVG, verified by DOM/SVG/contrast/pagination gates, Ghostscript
  visual inspection, and CTM-aware Acrobat comment extraction.
user-invocable: true
---

# Visual PDF Artifacts & Acrobat Comment Loop

Deliver human-facing technical deep dives, architecture designs, subsystem maps,
and explanations as **in-depth, self-contained 16:9 widescreen presentation
PDFs** paired with an editable HTML source — never as portrait A4/Letter walls
of text, shallow bullet slides, or raw Markdown/pandoc dumps.

**Two rules govern every deck:**
1. **Complete, closed-loop depth comes first:** a reader opening *only* the PDF
   with zero chat history, zero open IDE, and no companion document must grasp
   the full problem, real mechanism, causal *why*, material assumptions, failure
   modes, rejected alternatives, and open decisions.
2. **Art direction belongs to you + your frontend design skills:** draw on the
   installed frontend skills (`pbakaus/impeccable`: `frontend-design`,
   `critique`, `quieter`, `distill`, `polish`, `clarify`, `colorize`, `harden`;
   `Leonxlnx/taste-skill`: `design-taste-frontend`, `high-end-visual-design`;
   and `emil-design-eng`) to craft a fresh, cohesive visual identity tailored to
   the topic — never stamp decks from a fixed template.

When a Markdown doc (e.g., an ADR or RFC) already exists alongside the deck,
keep it in sync and pair `<name>.html` + `<name>.pdf` in the same directory
(overwriting `<name>.pdf` **in-place** on revisions so open Acrobat sessions stay
anchored).

---

## 1. Epistemic Depth & Closed-Loop Completeness

Before choosing colors or layout grids, make the technical explanation airtight:

1. **Explain the full mechanism, rationale, assumptions & trade-offs:**
   - Never drop naked assertions or shallow summary bullets. Show **how it
     actually works** end-to-end, **why** this shape wins (causal constraint or
     measured trade-off), **every load-bearing assumption + what breaks it
     first**, and **which viable alternatives were rejected and why**.
2. **100% self-contained grounding:**
   - Define domain terms, flags, internal components, and metrics inline on
     first appearance, right beside the diagram or table that uses them.
   - Cite concrete `file:line` paths, complexity bounds, benchmarks, or
     invariants directly on the slide. Never leak chat references (*"as
     discussed earlier"*, *"see above"*) or leave `TBD`/`TODO` placeholders.
3. **Assertion-evidence narrative & Appendix depth:**
   - Derive the slide arc from the logic of the topic, not a canned template.
   - Give every slide a **claim-bearing headline** stating the concrete
     mechanism, trade-off, or conclusion proven on that slide — never a vague
     topic label (*"Overview"*, *"Architecture"*).
   - Keep main slides focused and legible while putting exhaustive matrices,
     edge-case tables, or derivations in an **Appendix** inside the same PDF so
     zero depth is lost.
4. **Built for human pushback in Acrobat:**
   - Surface open decisions and fragile assumptions explicitly with *(1) options,
     (2) your concrete recommendation + evidence, and (3) what condition flips
     the call* so the human can highlight and challenge directly in Acrobat.

---

## 2. Frontend-Skill Art Direction & 16:9 Print Craft

Read `references/design-system.md` (this directory) before writing HTML. It
holds the fixed 16:9 `@page` print shell (`13.333in × 7.5in` = `1280 × 720` px),
illustrative aesthetic registers, 2D spatial composition patterns, pure inline
`<svg>` engineering rules (`<tspan>`, `<marker>` arrows, box padding), and the
anti-slop ban list.

- **Commit to a fresh visual identity per deck:** define custom `:root` tokens
  for surface hierarchy, high-contrast ink (`>= 4.5:1` minimum enforced by gate,
  aim `>= 7:1` on primary body), one deliberate accent, semantic tones, and
  offline-safe local font stacks (`tabular-nums` on numbers, `nowrap` on short
  inline `<code>` tokens). Keep body surfaces comfortable for Acrobat yellow
  highlights and red/blue markup.
- **Inhabit the full 2D 16:9 canvas:** avoid stacking 2 short blocks at the top
  above a dead empty lower third. Pair hero `<svg>` diagrams with analytical
  assumption/failure bands, use asymmetric visual + reasoning splits, or merge
  thin slides. Add `data-intentionally-sparse` only on deliberate section-divider
  or focal cover slides.

---

## 3. Mandatory Render + 3-Gate Verification Pipeline

Never hand a PDF to the user until all three checks pass:

```bash
bash <skill-dir>/scripts/render-pdf.sh "<in.html>" "<out.pdf>" --rasterize "/tmp/pdf-inspect-$$"
```

1. **DOM, SVG, Contrast, Density & Closure Gate (`scripts/verify-layout.py`):**
   Blocks HTML inside `<svg>`, footer collisions, scroll/container overflow, SVG
   `<text>` box/viewBox overflow or label overlap, **SVG connector lines/paths
   cutting across `<text>` labels** (`svg-connector-collision`), **unreadable
   text contrast** (`contrast` WCAG luminance check), accidental portrait A4
   geometry (unless `--allow-portrait` was requested), external `http(s)://`
   assets, and `TBD` placeholders — plus reports `density-note` telemetry on
   under-filled slides.
2. **Print-to-PDF + Exact Pagination Gate (`scripts/render-pdf.sh`):**
   Renders via Headless Chrome `--print-to-pdf` and enforces **`rendered PDF page
   count == HTML .slide count`** so `@media print` or subpixel rounding never
   slips in blank spillover pages.
3. **Ghostscript PNG Visual Critique (`--rasterize`):**
   Inspect **every** rendered `page-*.png` (via `view`) through your frontend
   design lens (`critique` / `distill` / `polish` / `emil-design-eng`) for
   hierarchy, 2D balance, SVG arrow routing, optical alignment, and closed-loop
   completeness. Refine `<in.html>` and re-run until clean, then `rm -rf
   "/tmp/pdf-inspect-$$"`.

---

## 4. Acrobat Comment-Driven Iteration Loop

When the user adds comments in Acrobat (or points to an annotated PDF):

1. **Extract comments + exact CTM (`M = tm × cm`) highlighted text:**
   ```bash
   python3 <skill-dir>/scripts/extract-pdf-comments.py "<annotated.pdf>"
   ```
   Extracts highlights, underlines, strikethroughs, sticky notes, FreeText,
   `/IRT` reply threads, and `/Contents` -> `/RC` -> `/Popup` note fallbacks
   (warning explicitly if a page has `0` extractable text glyphs).
2. **Discuss in chat first:** quote each page + highlighted phrase, answer
   technical questions honestly, trace how any invalidated assumption reshapes
   the design, and confirm the planned revisions before regenerating.
3. **Regenerate in-place:** update `<in.html>`, re-run the full `render-pdf.sh
   --rasterize` verification + visual inspection loop writing to the **exact
   same PDF path**, and sync any paired Markdown doc or ticket.
