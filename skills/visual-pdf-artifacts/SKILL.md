---
name: visual-pdf-artifacts
description: >
  Use whenever producing a human-facing technical document for review, sign-off,
  or learning — specs, RFCs, architecture reviews, HLDs, implementation plans,
  work summaries, codebase comprehension maps, or Feynman/teacher explanations —
  or when the user says they added comments to a PDF in Acrobat. Authors a
  self-contained, closed 16:9 soft-aesthetic presentation PDF paired with an
  editable HTML source, draws on installed frontend design skills (impeccable,
  taste-skill, emil-design-eng), enforces automated DOM/SVG/geometry/closure
  verification and Ghostscript visual self-inspection before handoff, and runs
  an Acrobat CTM-aware comment-reading iteration loop.
user-invocable: true
---

# Visual PDF Artifacts & Acrobat Comment Loop

Deliver human-facing specs, architecture reviews, plans, work summaries,
comprehension maps, and learning explanations as **soft-aesthetic, 16:9
widescreen presentation PDFs** paired with an editable HTML source — never as
full A4/Letter portrait walls of text, raw Markdown dumps, or pandoc exports.

When a skill also requires a machine-checked Markdown artifact (e.g. a REQ spec
for `spec-quality-gate`, an HLD for `hld-reviewer`, or a plan for
`plan-reviewer`), keep that `.md` artifact intact and pair it with `<name>.html`
+ `<name>.pdf` for the human review step.

---

## 1. Presentation Format Contract (Always 16:9 Deck by Default)

**Every PDF artifact is a 16:9 widescreen presentation deck** (`@page { size: 13.333in 7.5in; margin: 0; }` → `960 × 540 pt`, one `<section class="slide">` per page):

- **Applies to every document type** — architecture reviews, HLDs, REQ specs,
  RFCs, implementation plans, work summaries, codebase comprehension maps, and
  Feynman/teacher explanations.
- **Never emit portrait A4 or Letter documents** unless the user explicitly asks
  for a printable portrait handout (in which case pass `--allow-portrait` to
  `render-pdf.sh` / `verify-layout.py`; the gate blocks portrait output by
  default).
- **One focused idea per slide:** aim for ~50–60% visual structure (inline
  vector SVG diagrams, comparison bars, numbered problem/solution grids,
  tiered ladders, matrices, or staged roadmaps) paired with crisp, scannable
  copy and generous negative space.
- **Persistent `.slide-foot` navigation bar on every slide:** document title/ID
  on the left, horizontal breadcrumb trail of every slide's short label in the
  center (current slide bolded), and `N / M` slide counter on the right.

### Closed, Sound Standalone Document Standard

Every generated PDF MUST be **sound and closed in itself** — a reader opening
*only* the PDF, with zero chat history, zero open IDE, and no companion file,
must understand the full picture, verify every claim, and make every required
decision:

1. **Title + Executive Evidence upfront (Slide 1):** bold headline with an
   accent emphasis phrase, concise lede, 2×2 metadata strip (ticket/goal/owner/
   scope), and ONE visual evidence/impact panel (e.g. before/after comparison
   bars or key architecture takeaway) so the reader gets the "why" in 30 seconds.
2. **Inline grounding & plain-English definitions:** define every domain
   acronym, tool, flag, and syntax rule on first use. Add compact `"What X Does"`,
   `"Why A vs. B?"`, or `[1] Plain English:` callouts right where a reader might
   otherwise need to leave the PDF.
3. **Closed narrative arc** (skip beats that truly do not apply rather than
   padding):
   - **Overview** — problem, scope, and measured impact / executive takeaway
   - **How It Works (Mental Model)** — pipeline/concepts/syntax grounded first
   - **Current State ("Today")** — real workflow, bottlenecks, and numbered invariants
   - **Problem Model** — numbered engineering constraints paired with `↓ POSSIBLE SOLUTION` cues pointing to concrete mechanisms
   - **Proposed Design / Architecture** — crisp inline `<svg>` target flow + inline explainer cards
   - **Safety, Failure Modes & Verification** — reading-order trail, ordered gates (`WHAT` + `WHY`), and tiered fallback ladder
   - **Required Changes** — component-by-component changes + impact matrix
   - **Staged Delivery Plan & Decisions** — phased chevron rollout + numbered inline Decision cards, each with a pinned **"Our rec:"** box
   - **Appendix** — supporting data, empirical thresholds, matrices, and raw inventories kept inside the PDF without cluttering main slides
4. **Zero leaks or loose ends:**
   - Never write chat-dependent phrases ("as discussed above", "see previous message", "in the other doc").
   - Never leave `TBD`, `TODO`, `Lorem ipsum`, `[insert ...]`, or unanswered open questions without an explicit recommendation.
   - Cite concrete numbers, baselines, file paths, or ticket IDs directly inside the deck.
5. **Technical self-containment:** single `.html` file with inline `<style>` and
   inline `<svg viewBox="...">`; zero external `http(s)://` stylesheets,
   scripts, `@import`s, or remote images (enforced by `verify-layout.py`).

---

## 2. Soft Aesthetic Craft & Installed Frontend Design Skills

Read `references/design-system.md` (this directory) before writing HTML. It
provides the complete soft-aesthetic token palette and all slide archetypes.

### Drawing on Installed Frontend Design Skills

The harness install scripts (`scripts/install/claude.sh`, `scripts/install/copilot.sh`)
install dedicated frontend design skill packs alongside this repo:
`pbakaus/impeccable` (`impeccable`, `frontend-design`, `quieter`, `distill`,
`polish`, `critique`, `colorize`, `clarify`, `harden`), `Leonxlnx/taste-skill`
(`design-taste-frontend`, `high-end-visual-design`), plus built-in
`emil-design-eng`. Apply their craft discipline (or invoke a matching skill
directly when a layout is complex or the first pass feels stiff):

- **Design direction (`frontend-design`, `design-taste-frontend`, `high-end-visual-design`):**
  Commit to a calm, editorial, soft-aesthetic visual world with intentional
  hierarchy, equal edges, generous whitespace, and zero "AI slop" templates.
- **Restraint & calm surfaces (`quieter`, `colorize`, `distill`):**
  Warm archival paper ground (`#FAF9F5`), pure white (`#FFFFFF`) elevated
  rounded panels (`1px solid #E2E0D8`, `border-radius: 12px`), high-contrast
  warm ink (`#161614`, ≥ 7:1 contrast), one restrained 4px top hairline accent
  (default `#EB1000`, or adapted to the project's brand), and soft pastel
  semantic fills (blue, green, amber, rose) with crisp readable ink. Strip any
  slide that feels loud or crowded down to its essential visual story.
- **Typography & optical precision (`polish`, `clarify`, `emil-design-eng`):**
  - Clean offline-safe sans stack (`Adobe Clean`, `SF Pro Display`, `Plus Jakarta Sans`,
    `Inter`, `-apple-system`, `sans-serif`) and monospace (`Menlo`, `Source Code Pro`,
    `Fira Code`, `ui-monospace`) strictly for code, flags, paths, and identifiers
    with `white-space: nowrap` and `font-variant-numeric: tabular-nums`.
  - Circular letter/number badges MUST use `line-height: 1; display: inline-flex; align-items: center; justify-content: center;`.
  - Optical alignment, consistent gutters, zero orphan single-word line wraps,
    and crystal-clear labels.
- **Zero HTML inside `<svg>`:** Never place `<code>`, `<strong>`, `<span>`,
  `<br>`, or `<foreignObject>` inside SVG `<text>` or `<svg>`. Always compose
  styled or multi-line SVG text with `<tspan>`.
- **Hard bans (fail self-review if any appear):**
  - Portrait A4/Letter output when a presentation deck is expected
  - Dark gradient hero banners or dark-mode slides
  - Eyebrow / kicker uppercase labels floating above slide headings
  - One-sided accent bars (`border-left`) on rounded cards
  - Generic 4-up KPI-card strips with giant decorative numbers
  - Unicode emoji standing in for icons (use crisp CSS dots or inline SVG)
  - Nested cards (never put a bordered card inside another bordered card)
  - External network CSS/JS/font/image URLs or unresolved placeholders (`TBD`)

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

1. **Automated DOM + SVG + Geometry + Closure Gate (`scripts/verify-layout.py`):**
   Runs headless Chrome `--dump-dom` with an injected verification script that
   blocks rendering on any violation of:
   - **(a) Zero HTML inside `<svg>`** (static raw-HTML scan + live DOM namespace check)
   - **(b) Slide footer clearance** — every `.slide` body stays strictly above `.slide-foot` and inside slide bounds
   - **(c) Zero scroll overflow** — zero horizontal or vertical overflow on slides, panels, cards, tables, and decision bubbles
   - **(d) SVG `<text>` bounding boxes** — every SVG `<text>` `getBBox()` stays inside its containing `<rect>` and parent `<svg>` `viewBox`, with no overlapping sibling labels
   - **(e) 16:9 landscape presentation geometry** — explicit landscape `@page` size and `.slide` frames present (rejects accidental A4/Letter portrait dumps unless `--allow-portrait` was explicitly requested)
   - **(f) Self-contained, closed document** — zero external `http(s)://` CSS/JS/img/`@import` dependencies, zero broken images, and zero unresolved `TBD`/`Lorem ipsum`/`[insert ...]` placeholders

2. **Deterministic Headless Chrome PDF Render:**
   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
     --headless=new --disable-gpu --no-sandbox \
     --no-pdf-header-footer --print-to-pdf="<out.pdf>" "file://<in.html>"
   ```

3. **Visual Self-Inspection & Design-Critique Gate (Ghostscript PNG inspection):**
   `render-pdf.sh --rasterize <dir>` renders every slide to PNG:
   ```bash
   gs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r135 -sOutputFile=<dir>/page-%d.png "<out.pdf>"
   ```
   - Inspect **every** generated PNG (via image `view`) using the `critique` /
     `quieter` / `distill` / `polish` / `emil-design-eng` visual checklist:
     check visual breathing room, soft pastel harmony, orphan word wraps,
     cramped boxes, alignment, footer clearance, and standalone readability.
   - If any slide feels dense, harsh, or slightly misaligned, refine `<in.html>`,
     re-run `render-pdf.sh --rasterize`, and re-inspect until every slide looks
     publication-grade.
   - **Delete the temporary PNG directory** (`rm -rf "/tmp/pdf-inspect-$$"`)
     before replying to the user.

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
   - Re-run the full render + verification gate + Ghostscript visual
     self-inspection pipeline, writing the updated PDF to the **exact same file
     path** so Acrobat picks up the revision cleanly.
   - Sync any paired Markdown spec/HLD/plan (`.ai/.../*.md`) or linked Jira
     ticket so no sibling artifact drifts from the reviewed PDF.

---

## 5. Companion Skills (Advice, Not Forced Gates)

- **Frontend design craft (installed via `scripts/install/`):** `impeccable`
  (`critique`, `quieter`, `distill`, `polish`, `clarify`, `colorize`, `harden`,
  `frontend-design`), `taste-skill` (`design-taste-frontend`,
  `high-end-visual-design`), and `emil-design-eng` pair directly with this skill
  when establishing a soft visual hierarchy or critiquing rasterized slides.
- **Engineering skills:** when invoked alongside `brainstorming`,
  `high-level-design`, `writing-plans`, `teacher`, or `codebase-comprehension`,
  preserve each skill's own invariants (for example, keep `teacher`'s Iron Law —
  **no solutions** in Socratic dossiers — and keep machine-parsed `.md`
  specs/plans intact alongside the 16:9 presentation PDF).
