---
name: visual-pdf-artifacts
description: >
  Use whenever producing a human-facing technical document for review, sign-off,
  or learning — specs, RFCs, architecture reviews, HLDs, implementation plans,
  work summaries, codebase comprehension maps, or Feynman/teacher explanations —
  or when the user says they added comments to a PDF in Acrobat. Authors a
  paired editable HTML source + vector-SVG PDF, enforces automated DOM/SVG
  overflow verification and Ghostscript visual self-inspection before handoff,
  and runs an Acrobat CTM-aware comment-reading iteration loop.
user-invocable: true
---

# Visual PDF Artifacts & Acrobat Comment Loop

Deliver human-facing specs, architecture reviews, plans, work summaries, and
learning explanations as visually crafted, annotation-ready PDFs paired with an
editable HTML source — never as raw Markdown walls of text or pandoc dumps.

When a skill also requires a machine-checked Markdown artifact (e.g. a REQ spec
for `spec-quality-gate`, an HLD for `hld-reviewer`, or a plan for
`plan-reviewer`), keep that `.md` artifact intact and pair it with `<name>.html`
+ `<name>.pdf` for the human review step.

---

## 1. Choose Document Mode (Never One-Size-Fits-All)

Pick the format that matches how the human will read and review the document:

| Mode | Use for | `@page` contract | Layout rhythm |
|---|---|---|---|
| **Presentation Deck (16:9)** | Architecture reviews, HLDs, implementation plans, pitches, work summaries | `@page { size: 13.333in 7.5in; margin: 0; }` | One focused idea per slide; ~60% visual diagram/table + concise points; bottom `.slide-foot` breadcrumb nav + `N / M` slide count |
| **Editorial Document (Letter / A4)** | Specs, RFCs, Feynman/teacher explanations, codebase comprehension guides | `@page { size: Letter; margin: 0.55in; }` (or `A4` if requested) | Clean flowing sections (`break-inside: avoid-page`), inline vector diagrams, annotated examples, "Why this way" tables, generous whitespace |

### Storytelling Order

Lead the reader through understanding before asking for decisions (skip beats
that do not apply rather than padding):

1. **Technical mental model / intro** — ground shared concepts and terminology first when needed
2. **Current state ("Today")** — how the system works now, with real workflows and constraints
3. **Problem model** — numbered engineering constraints, each paired with a `↓ Possible Solution` cue pointing to the concrete mechanism
4. **Proposed architecture / design** — vector diagram of the target flow and component boundaries
5. **Safety, failure modes & trade-offs** — invariants, fallback paths, and why alternatives lost
6. **Staged rollout + inline Decision bubbles** — reversible phases plus numbered decision cards, each containing an explicit **"Our Recommendation"** box
7. **Appendix** — supporting data, raw tables, benchmarks, and file inventories pushed out of the main narrative

---

## 2. Authoring & Visual Craft (`impeccable` Anti-Workslop Standards)

Read `references/design-system.md` (this directory) before writing HTML. Every
artifact MUST satisfy:

- **Self-contained HTML + inline `<svg viewBox="...">`:** One `.html` file with
  embedded CSS and crisp vector SVG diagrams. Never use pandoc, wkhtmltopdf, or
  Markdown-to-HTML converters.
- **Zero HTML inside `<svg>`:** Never place `<code>`, `<strong>`, `<span>`,
  `<br>`, or `<foreignObject>` inside SVG `<text>` or `<svg>`. Always compose
  styled or multi-line SVG text with `<tspan>`.
- **Grounded editorial palette:**
  - Warm archival paper ground (`#FAF9F5`)
  - Pure white (`#FFFFFF`) elevated panels with a single `1px solid #E2E0D8` full border
  - High-contrast ink (`#161614`, ≥ 7:1 contrast)
  - One restrained brand accent (`#EB1000` top hairline) + soft semantic green, blue, amber, and red tints for status/flow roles
- **Typography:**
  - Editorial sans: `Adobe Clean` (if locally installed) or fetched Google Fonts via `impeccable font-fetch` (`Inter`, `IBM Plex Sans`), never default serif
  - Monospace (`Source Code Pro` / `Fira Code`) strictly for code, flags, paths, and identifiers with `white-space: nowrap` and `font-variant-numeric: tabular-nums`
  - Circular letter/number badges MUST use `line-height: 1; display: inline-flex; align-items: center; justify-content: center;`
- **Hard bans (fail self-review if any appear):**
  - No dark gradient hero banners or dark-mode slides
  - No eyebrow / kicker uppercase labels floating above headings
  - No one-sided accent bars (`border-left`) on rounded cards
  - No generic KPI-card strips
  - No Unicode emoji standing in for icons (use crisp CSS dots or inline SVG)
  - No nested cards (never put a bordered card inside another bordered card)

### Paired File Paths

Always keep the editable `.html` right next to the rendered `.pdf` using the
same basename (for example, `.ai/<id>/hld/hld-<slug>.html` and
`.ai/<id>/hld/hld-<slug>.pdf`, or the user-specified path). On revisions,
overwrite the `.pdf` **in-place** so open Acrobat review sessions stay anchored
to the exact file path.

---

## 3. Deterministic Render + Verification Pipeline (Mandatory)

Never hand a PDF to the user until all three gates pass. Run the bundled
pipeline script (located at `scripts/render-pdf.sh` inside this skill directory):

```bash
bash <skill-dir>/scripts/render-pdf.sh "<in.html>" "<out.pdf>" --rasterize "/tmp/pdf-inspect-$$"
```

What this enforces in order:

1. **Automated DOM + SVG Bounding-Box Gate (`scripts/verify-layout.py`):**
   Runs headless Chrome `--dump-dom` with an injected verification script that
   blocks rendering on any violation of:
   - **(a) Zero HTML inside `<svg>`** (both static source scan and live DOM namespace check)
   - **(b) Slide footer clearance** — every `.slide` body stays strictly above `.slide-foot` and inside slide bounds
   - **(c) Zero scroll overflow** — zero horizontal or vertical overflow on slides, pages, panels, cards, tables, and decision bubbles
   - **(d) SVG `<text>` bounding boxes** — every SVG `<text>` `getBBox()` stays inside its containing `<rect>` and parent `<svg>` `viewBox`, with no overlapping sibling labels

2. **Deterministic Headless Chrome PDF Render:**
   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
     --headless=new --disable-gpu --no-sandbox \
     --no-pdf-header-footer --print-to-pdf="<out.pdf>" "file://<in.html>"
   ```

3. **Visual Self-Inspection Gate (Ghostscript PNG inspection):**
   `render-pdf.sh --rasterize <dir>` runs:
   ```bash
   gs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r135 -sOutputFile=<dir>/page-%d.png "<out.pdf>"
   ```
   - Inspect **every** generated PNG (via image `view`) for orphan word wraps,
     awkward line breaks, cramped boxes, wasted negative space, or subtle misalignment.
   - If anything looks off, refine `<in.html>`, re-run `render-pdf.sh --rasterize`,
     and re-inspect until every page looks publication-grade.
   - **Delete the temporary PNG directory** (`rm -rf "/tmp/pdf-inspect-$$"`) before
     replying to the user.

---

## 4. Acrobat Comment-Driven Iteration Loop

When the user says **"I added comments to the PDF"** (or points to an
Acrobat-annotated PDF):

1. **Extract every comment with exact CTM-transformed (`tm × cm`) highlighted text:**
   ```bash
   python3 <skill-dir>/scripts/extract-pdf-comments.py "<annotated.pdf>"
   ```
   (Pass `--json` for structured output.) The helper reads all `/Annots`
   (highlights, underlines, strikethroughs, sticky notes, free text, threaded
   `/IRT` replies) and transforms every PDF text run through `M = tm × cm` so
   Headless Chrome's flipped-Y Skia coordinate system maps every `/QuadPoints`
   and `/Rect` to the exact highlighted phrase without guesswork.

2. **Respond in chat first (concise, step-by-step, mapped to exact phrases):**
   - Quote each comment's page and exact highlighted phrase.
   - Answer every technical question directly and honestly.
   - Propose concrete simplifications wherever a comment exposes unnecessary
     complexity or a cleaner alternative.
   - List the exact edits you plan to make and ask the user to confirm (or,
     when the comment is an unambiguous direct edit request, confirm scope).

3. **Regenerate in-place & sync paired artifacts once confirmed:**
   - Apply the confirmed edits to the paired `.html` source.
   - Re-run the full render + DOM/SVG gate + Ghostscript visual self-inspection
     pipeline, writing the updated PDF to the **exact same file path** so
     Acrobat picks up the revision cleanly.
   - Sync any paired Markdown spec/HLD/plan (`.ai/.../*.md`) or linked Jira
     ticket so no sibling artifact drifts from the reviewed PDF.

---

## 5. Companion Skills (Advice, Not Forced Gates)

- For visual critique or font fetching on complex layouts, `impeccable` skills
  (`critique`, `polish`, `harden`) complement this skill well.
- When invoked alongside `brainstorming`, `high-level-design`, `writing-plans`,
  `teacher`, or `codebase-comprehension`, preserve each skill's own invariants
  (for example, keep `teacher`'s Iron Law — **no solutions** in Socratic
  dossiers — and keep machine-parsed `.md` specs/plans intact alongside the PDF).
