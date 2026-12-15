---
name: visual-pdf-artifacts
description: >
  Use whenever producing a human-facing technical document for review, sign-off,
  or learning — specs, RFCs, architecture reviews, HLDs, implementation plans,
  work summaries, codebase comprehension maps, or Feynman/teacher explanations —
  or when the user says they added comments to a PDF in Acrobat. Authors a
  self-contained, closed-loop 16:9 presentation PDF paired with an editable HTML
  source, lets the agent choose a fresh, non-slop visual identity per deck
  (drawing on impeccable, taste-skill, and emil-design-eng), enforces intentional
  2D canvas density, logical rigor (explicit rationale, assumptions, and open
  decision points), automated DOM/SVG/geometry/closure verification, Ghostscript
  PNG self-inspection, and a CTM-aware Acrobat comment-reading iteration loop.
user-invocable: true
---

# Visual PDF Artifacts & Acrobat Comment Loop

Deliver human-facing specs, architecture reviews, plans, work summaries,
comprehension maps, and learning explanations as **self-contained, logically
closed 16:9 widescreen presentation PDFs** paired with an editable HTML source —
never as A4/Letter portrait walls of text, raw Markdown dumps, or pandoc exports.

**Content and reasoning come first; design exists to make the logic effortless to
inspect and challenge.** Every deck must feel intentionally designed for *its*
topic and day — never stamped from one recurring template — while holding an
uncompromising bar for analytical completeness, visual clarity, and reviewability.

When another skill also requires a machine-checked Markdown artifact (e.g., a
REQ spec for `spec-quality-gate`, an HLD for `hld-reviewer`, or a plan for
`plan-reviewer`), keep that `.md` artifact intact and pair it with `<name>.html`
+ `<name>.pdf` for human review.

---

## 1. Content & Epistemic Standard (Closed-Loop Rigor)

Before picking colors or drawing boxes, get the argument airtight. Every PDF MUST
be **sound, logical, and closed in itself** — a reader opening *only* the PDF
with zero chat history, zero open IDE, and no companion file must be able to
understand the full picture, audit the reasoning, challenge any assumption, and
make every required decision.

1. **Show your work — rationale, assumptions, and alternatives on every key claim:**
   - Never present a design choice, architecture box, number, or recommendation as
     a naked assertion. State **why** (the causal mechanism, constraint, or
     trade-off that forces it).
   - State **every material assumption** explicitly (inputs, scale bounds,
     environment guarantees, ownership boundaries) and what changes or breaks if
     that assumption does not hold.
   - Where a plausible alternative exists, name **what was rejected and why** —
     briefly and concretely, right beside the decision.
2. **Self-contained grounding:**
   - Define domain acronyms, internal tools, flags, metrics, and non-obvious
     terminology in plain language on first use, right where the reader hits them.
   - Cite concrete evidence inline: exact file paths, measured baselines,
     complexity bounds, benchmark figures, constraints, or ticket IDs.
   - Never leak chat context ("as discussed above", "from earlier", "see the
     other doc") and never leave unresolved placeholders (`TBD`, `TODO`,
     `Lorem ipsum`, `[insert ...]`).
3. **Earned narrative structure (never a canned slide script):**
   - Derive the slide sequence from the **logic of the subject**, not a fixed
     beat list. An RFC/HLD might flow from Context & Stakes → Mental Model →
     Constraints & Evidence → Proposed Design & Trade-offs → Failure Modes &
     Verification → Rollout & Open Decisions; a comprehension map or Feynman
     explanation will follow a completely different arc.
   - Give every slide a **claim-bearing title** — a concrete assertion, mechanism,
     or question answered on that slide (e.g., *"Lock contention shifts from the
     queue to the index once concurrency passes 8"*), never a generic label like
     *"Architecture"* or *"Overview"*.
   - Keep main slides focused on the decision-critical arc; move bulky raw
     inventories, full matrices, or supporting derivations to an **Appendix**
     inside the same PDF so nothing is lost and nothing clutters the story.
4. **Explicitly open to comments and change:**
   - Treat every PDF as a **collaborative review surface**, not a final decree.
   - Clearly surface open decisions, unresolved trade-offs, and fragile
     assumptions: state your concrete recommendation, the evidence behind it, and
     the specific condition that would flip it so the reviewer can annotate
     directly in Acrobat and push back with zero friction.
5. **Visual-first communication:**
   - Do not write prose paragraphs and wrap them in boxes. Pick the visual
     encoding that exposes the logic directly: custom inline `<svg>` diagrams for
     flows/states/boundaries/sequences, proportional charts or deltas for
     quantitative trade-offs, tight comparison matrices for alternatives, ordered
     tables for invariants/gates.
   - Vary visual structure across adjacent slides so consecutive pages never
     collapse into repetitive card grids.

---

## 2. Dynamic Art Direction & Spatial Discipline

Read `references/design-system.md` (this directory) before writing HTML. It
provides the 16:9 print mechanics, art-direction playbook, 2D spatial
composition principles, inline SVG engineering rules, and anti-slop bans —
**without locking you into a single visual theme**.

### Choose a Fresh, Intentional Visual Identity Per Deck

Do **not** default to one recycled palette, accent bar, or component style from a
past deck. Before writing CSS, commit to a coherent visual direction tailored to
the topic, audience, and tone of the day, drawing on the installed frontend
design skills (`pbakaus/impeccable`: `frontend-design`, `quieter`, `distill`,
`polish`, `critique`, `colorize`, `clarify`, `harden`; `Leonxlnx/taste-skill`:
`design-taste-frontend`, `high-end-visual-design`; and `emil-design-eng`):

- **Own the full token set for this deck:** define your own CSS custom properties
  for canvas ground, elevated surfaces, tonal shifts, ink hierarchy (≥ 7:1
  contrast on primary body text), 1 deliberate primary accent, functional
  semantic tones (positive / caution / risk / neutral), typography pairing,
  hairline weight, and corner geometry.
- **Vary aesthetic register across decks** — e.g., Swiss technical grid, warm
  editorial monograph, architectural blueprint/drafting sheet, minimalist
  industrial, archival field notes, or high-contrast studio — and ensure inline
  `<svg>` diagrams speak the *exact same* palette and typographic voice as the
  HTML around them.
- **Keep Acrobat annotations legible:** reviewers highlight and comment on these
  PDFs in Adobe Acrobat. Light or softly-tinted surfaces keep yellow highlights
  and red/blue annotation markers effortlessly readable; if you intentionally use
  a dark cover or dark emphasis slide, keep contrast crisp and ensure body slides
  remain comfortable to mark up.
- **Invoke installed design skills directly** when a layout is complex, feels
  generic, or needs sharper visual hierarchy (`impeccable`, `emil-design-eng`,
  `taste-skill`).

### 16:9 Canvas & Anti-Dead-Space Discipline

- **Always 16:9 widescreen by default** (`@page { size: 13.333in 7.5in; margin: 0; }`
  → `1280 × 720` CSS px / `960 × 540` pt, one `<section class="slide">` per
  page). Never emit portrait A4 or Letter unless the user explicitly requests a
  printable portrait handout (`--allow-portrait`).
- **Compose in 2D; eliminate wasted negative space:**
  - Active whitespace frames hierarchy and separates distinct ideas; **dead
    space** is an empty lower third or barren margin left behind because content
    was stacked vertically and ran out halfway down the slide.
  - Design each content slide to inhabit its full 16:9 frame intentionally — pair
    dominant visuals with analytical columns, anchor full-width diagrams over
    compact reasoning/assumption bands, or scale diagrams so labels read cleanly
    instead of shrinking them into one corner.
  - If a slide still leaves a large blank void during visual inspection, either
    give the diagram the room it deserves, surface the missing rationale /
    assumptions / failure case that makes the slide closed-loop, or combine two
    thin slides into one well-proportioned composition.
- **Unobtrusive orientation chrome:** include a compact footer (`<footer class="slide-foot">`
  or `[data-slide-footer]`) styled to fit *your chosen aesthetic* with the
  document title, section position, and `N / M` page counter.

### Craft Standards & Hard Anti-Slop Bans

- **Typography & optical precision (`polish`, `clarify`, `emil-design-eng`):**
  offline-safe local font stacks (no CDN links), clear size/weight hierarchy,
  `font-variant-numeric: tabular-nums` on numbers and code, `white-space: nowrap`
  on inline identifiers, zero orphan single-word line wraps, and optically
  centered badges (`display: inline-flex; align-items: center; justify-content: center; line-height: 1`).
- **Pure inline `<svg>`:** explicit `viewBox`, responsive sizing, zero HTML tags
  inside `<svg>` (use `<tspan>` for styled/multi-line text), crisp `<defs><marker>`
  arrowheads, generous box padding so text never crowds strokes.
- **Hard bans (fail self-review if any appear):**
  - Portrait A4/Letter output when a presentation deck is expected
  - Generic "AI slop" styling: neon/purple-cyan gradients, decorative glowing
    cards, 4-up vanity KPI strips with giant meaningless numbers
  - Floating uppercase kicker/eyebrow buzzwords above every slide title
  - Thick one-sided accent stripes (`border-left: 4px solid ...`) on rounded cards
  - Nested bordered cards (cards inside cards) — separate sub-regions with
    spacing, subtle hairlines, or borderless tonal shifts
  - Unicode emoji (`🚀`, `✅`, `⚠️`, `📌`) standing in for icons (use crisp CSS
    indicators or inline SVG geometry)
  - External `http(s)://` CSS/JS/font/image URLs or unresolved placeholders (`TBD`)

### Paired File Paths

Always keep the editable `.html` next to the rendered `.pdf` using the same
basename (for example, `.ai/<id>/hld/hld-<slug>.html` and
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

1. **Automated DOM + SVG + Geometry + Density + Closure Gate (`scripts/verify-layout.py`):**
   Runs headless Chrome `--dump-dom` with an injected verification script that
   enforces:
   - **(a) Zero HTML inside `<svg>`** (static raw-HTML scan + live DOM namespace check)
   - **(b) Slide footer clearance** — every `.slide` body stays strictly above its footer (`.slide-foot`, `[data-slide-footer]`, or direct `<footer>`) and inside slide bounds
   - **(c) Zero scroll overflow** — zero horizontal or vertical overflow on slides, panels, cards, tables, and callouts
   - **(d) SVG `<text>` bounding boxes** — every SVG `<text>` `getBBox()` stays inside its containing `<rect>` and parent `<svg>` `viewBox`, with no overlapping sibling labels
   - **(e) 16:9 landscape presentation geometry** — explicit landscape `@page` size and `.slide` frames present (blocks accidental A4/Letter portrait dumps unless `--allow-portrait` was explicitly requested)
   - **(f) Self-contained, closed document** — zero external `http(s)://` CSS/JS/img/`@import` dependencies, zero broken images, and zero unresolved `TBD`/`Lorem ipsum`/`[insert ...]` placeholders
   - **(g) Per-slide canvas density telemetry** — measures each slide's vertical reach (`verticalReachPct`) and visual canvas occupancy (`canvasFillPct`) and flags sparse body slides with a `DENSITY NOTE` so wasted negative space is caught objectively before visual sign-off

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
   - Inspect **every** generated PNG (via image `view`) with a real designer's
     eye (`critique` / `distill` / `polish` / `emil-design-eng`):
     - **Aesthetic & non-slop:** Does this deck look intentionally art-directed
       for its topic, with crisp hierarchy and zero template monotony?
     - **Canvas balance & negative space:** Does each content slide fill its
       16:9 frame purposefully with clean margins and no awkward empty void?
     - **Optical & diagram craft:** Are SVG labels legible, arrows cleanly
       routed, badges optically centered, and line breaks free of orphans?
     - **Closed-loop clarity:** Could an informed engineer read only this slide
       and verify the reasoning, assumptions, and open decisions?
   - Refine `<in.html>`, re-run `render-pdf.sh --rasterize`, and re-inspect
     until every slide passes both the automated gate and visual critique.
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
   - Answer every technical question directly and honestly; if a comment
     invalidates an assumption, trace its downstream impact across the deck.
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
  (`frontend-design`, `critique`, `quieter`, `distill`, `polish`, `clarify`,
  `colorize`, `harden`), `taste-skill` (`design-taste-frontend`,
  `high-end-visual-design`), and `emil-design-eng` pair directly with this skill
  when selecting a deck's art direction or critiquing rasterized slides.
- **Engineering skills:** when invoked alongside `brainstorming`,
  `high-level-design`, `writing-plans`, `teacher`, or `codebase-comprehension`,
  preserve each skill's own invariants (for example, keep `teacher`'s Iron Law —
  **no solutions** in Socratic dossiers — and keep machine-parsed `.md`
  specs/plans intact alongside the 16:9 presentation PDF).
