# Visual PDF Craft, Layout Mechanics & SVG Reference

Engineering mechanics and design-direction playbook for `visual-pdf-artifacts`.
This file defines the **fixed print physics** (16:9 pagination, offline
self-containment, SVG geometry, anti-slop bans) while deliberately leaving **art
direction, palette, typography voice, and slide composition** to the agent of
the day.

Never clone one previous deck's color hexes, top accent stripe, or slide script.
Every deck should earn its own cohesive visual identity and layout structure.

---

## 1. Fixed Print Physics (16:9 Pagination Shell)

Headless Chrome renders 16:9 slides deterministically at `96 CSS px / in`
(`13.333in × 7.5in` = `1280 × 720` CSS px = `960 × 540` pt). Keep all styles
inline inside `<style>` — zero external `http(s)://` links or `@import`s.

```css
@page {
  size: 13.333in 7.5in;
  margin: 0;
}

* { box-sizing: border-box; }

html, body {
  margin: 0;
  padding: 0;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.slide {
  width: 13.333in;
  height: 7.5in;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  page-break-after: always;
  break-after: page;
}
.slide:last-child { page-break-after: auto; break-after: auto; }
```

**Structural invariants `verify-layout.py` checks:**
- Each slide is a `<section class="slide">` with explicit landscape `@page` size.
- Reserve clear space above the footer (`<footer class="slide-foot">` or
  `data-slide-footer`) so body content never collides with it.
- Give the primary body area `flex: 1; min-height: 0;` so CSS Grid / Flex
  compositions can distribute across the full available slide height rather than
  collapsing into the top half of the page.

---

## 2. Dynamic Art Direction Playbook

Before writing HTML, commit to **one intentional visual identity** tailored to
the subject matter and tone. Define your own CSS custom properties in `:root`
covering:

- **Surface hierarchy (3–4 stops):** canvas ground (`--bg-canvas`), elevated
  panel/table surface (`--bg-surface`), subtle tonal band (`--bg-subtle`), and
  code/tag wash (`--bg-code`).
- **Ink hierarchy (3 stops):** primary text (`--ink-primary`, ≥ 7:1 contrast on
  canvas & surface), secondary text (`--ink-secondary`), muted metadata/axes
  (`--ink-muted`).
- **Restrained color system:** 1 primary accent (`--accent`) used sparingly for
  focal emphasis and active hierarchy, plus muted semantic pairs (positive /
  caution / risk / info — subtle tint + crisp dark ink + hairline stroke) that
  harmonize with the deck's temperature.
- **Shape & rule language:** choose consistent corner radii (sharp `0–4px` for
  Swiss/blueprint, medium `8–12px` for editorial/studio), hairline weights, and
  spacing rhythm — and apply the same vocabulary inside every `<svg>`.

### Illustrative Aesthetic Registers (Choose, Blend, or Invent Fresh)

Use these as starting mental models — not fixed skins — and draw on installed
skills (`impeccable`, `taste-skill`, `emil-design-eng`) to refine the craft:

| Register | Best fit | Visual language |
|---|---|---|
| **Swiss Technical Grid** | Architecture specs, systems RFCs, benchmarks | Crisp cool-white or pale-stone ground, tight modular columns, hairline dividers, bold neo-grotesk headings, sharp radii (`2–4px`), one high-signal accent |
| **Warm Editorial Monograph** | Strategy docs, postmortems, Feynman explainers | Warm ivory/sand ground, editorial serif headings paired with clean humanist sans body, generous typographic contrast, muted earth/terracotta/ink accents |
| **Drafting / Blueprint Sheet** | Low-level internals, pipelines, hardware/build flows | Pale slate or architectural-paper ground, precision monospace callouts and coordinates, thin structural rules, cobalt/teal technical diagram linework |
| **Minimalist Industrial (Rams)** | Plans, operational readiness, engineering reviews | Matte light-grey canvas, pure white functional surfaces, charcoal typography, single functional amber/orange or slate-blue signal color, zero ornament |
| **Botanical / Archival Ink** | Design rationales, learning dossiers, research spikes | Soft linen/sage-tinted ground, deep forest/charcoal ink, understated muted semantic washes, quiet editorial tables |
| **High-Contrast Studio** | Executive showcases or bold concept decks | Rich dark cover/divider slides paired with crisp high-contrast content slides (keep body slides comfortably readable under Acrobat yellow/red annotations) |

### Offline-Safe Local Font Stacks

Never load Google Fonts or remote web fonts (`verify-layout.py` blocks external
URLs). Pick a voice from locally installed stacks (or embed a local font as a
base64 `@font-face` data URI if required):

- **Neo-Grotesk / Technical:** `"SF Pro Display", "Helvetica Neue", "Inter", -apple-system, BlinkMacSystemFont, sans-serif`
- **Humanist / Editorial Sans:** `"Plus Jakarta Sans", "Avenir Next", "Segoe UI", system-ui, sans-serif`
- **Editorial Display Serif (pair with clean sans body):** `"Iowan Old Style", "New York", "Georgia", "Charter", serif`
- **Technical Monospace (identifiers, flags, paths, metrics):** `"JetBrains Mono", "SF Mono", "Fira Code", "Menlo", ui-monospace, monospace`

Always apply `font-variant-numeric: tabular-nums;` on numeric columns, metrics,
and slide counters, and `white-space: nowrap;` on short inline `<code>` tokens.

---

## 3. 2D Spatial Composition & Density Discipline

A 16:9 slide (`1280 × 720` px) is a **two-dimensional composition**, not a
narrow document pasted onto a wide canvas. The most common failure mode is
stacking 2–3 short blocks vertically and leaving 35–50% of the bottom canvas
blank.

### Active Whitespace vs. Dead Space

- **Active whitespace** separates logical groups, frames focal diagrams, and
  gives headlines and labels room to breathe.
- **Dead space** is unallocated emptiness — usually an empty bottom band or
  abandoned right column caused by under-scaled diagrams or thin slide content.
- Use `verify-layout.py`'s per-slide telemetry (`verticalReachPct` and
  `canvasFillPct`) plus Ghostscript PNG inspection to catch dead space (mark
  deliberate section-divider or single-statement focal slides with
  `data-intentionally-sparse` so telemetry focuses on body slides):
  - If a diagram looks small above a big blank area, **scale the SVG up** and
    give its nodes larger, more readable typography and annotations.
  - If a slide only states *what* and leaves empty room, **close the epistemic
    loop** on the same slide: add the *why*, the *assumptions*, the *rejected
    alternative*, or the *failure mode* right beside the visual.
  - If two consecutive slides are both half-empty, **merge them** into one
    stronger two-column or split-band composition.

### Flexible Composition Patterns (Mix & Adapt — Never Repeat Mechanically)

Choose the layout that matches the **logical relationship** on each slide, and
vary rhythm across adjacent slides:

1. **Opening Thesis + Evidence Split:** Left column establishes the core thesis,
   stakes, and context metadata; right column anchors immediately with the single
   strongest visual proof (before/after impact visual, system scope diagram, or
   key metric comparison) so the reader grasps the entire premise in seconds.
2. **Hero Diagram + Analytical Band:** A full-width custom inline `<svg>`
   occupying the upper ~60–65% of the body, paired below with a structured
   2–3 column band explaining *how it works*, *key assumptions*, and *where it
   fails*.
3. **Asymmetric Visual + Reasoning Split (`~1.3fr / 0.9fr`):** Dominant diagram,
   timeline, or data chart on one side; tightly structured rationale, numbered
   invariants, or edge-case commentary on the other — filling the full vertical
   frame cleanly.
4. **Side-by-Side Contrast / Trade-off Matrix:** Direct structural comparison
   (Today vs. Proposed, Option A vs. Option B vs. Option C) showing mechanisms,
   costs, assumptions, and why alternatives were rejected.
5. **Ordered Rigor + Layered Safeguards:** Compact numbered gate/verification
   table paired with a visual fallback hierarchy, failure-mode map, or
   observability checklist.
6. **Decision & Review Surface:** Surfaces every open call, phased commitment,
   or fragile assumption in one structured view — stating the author's concrete
   recommendation, the reasoning behind it, and the exact flip-condition so the
   reviewer knows precisely what to challenge in Acrobat.
7. **Appendix (Evidence Vault):** Keeps raw inventories, full benchmark tables,
   or mathematical derivations inside the closed PDF without bloating narrative
   slides.

---

## 4. Closed-Loop Clarity & Reviewability Patterns

To guarantee every slide is logically sound and open to challenge:

- **Inline definitions:** whenever a domain term, flag, or internal component
  appears for the first time, ground it in one crisp phrase or compact glossary
  strip on that same slide.
- **Explicit assumptions:** call out assumptions visually (e.g., an *Assumptions
  & Boundaries* band or tag) rather than hiding them in prose, and state what
  breaks if an assumption fails.
- **Decision transparency:** every open question or architectural choice carries
  three elements: *(1) options considered, (2) recommended call + rationale, (3)
  what evidence or preference would change the call*.
- **Optical badge & pill craft:** circular number/letter badges MUST use
  `display: inline-flex; align-items: center; justify-content: center; line-height: 1;`
  so numerals never sit high or clip in Chrome's PDF renderer.

---

## 5. Inline Vector SVG Engineering Rules

Custom inline `<svg>` diagrams are the core strength of visual technical decks.
Follow these strict mechanics so every diagram passes `verify-layout.py` and
prints razor-sharp:

1. **Explicit `viewBox="0 0 W H"`** with `width="100%"` (or exact container fit)
   and `style="display:block;"`. Match the `viewBox` aspect ratio to the slot it
   occupies so SVG scaling never wastes vertical space or shrinks text unreadably.
2. **Zero HTML inside `<svg>`** — `<code>`, `<strong>`, `<span>`, `<br>`, and
   `<foreignObject>` are forbidden (blocked by `verify-layout.py`). Compose
   styled and multi-line labels strictly with `<tspan>`:
   ```xml
   <text x="24" y="38" font-family="SF Pro Display, Helvetica Neue, sans-serif" font-size="13" fill="currentColor">
     <tspan x="24" dy="0" font-weight="700">Stage Label (</tspan>
     <tspan font-family="SF Mono, Menlo, monospace" font-size="11.5">worker.ts</tspan>
     <tspan font-weight="700">)</tspan>
     <tspan x="24" dy="18" opacity="0.78">Concise mechanism explanation</tspan>
     <tspan x="24" dy="16" opacity="0.78">wrapped cleanly inside the box.</tspan>
   </text>
   ```
3. **Generous inner box padding:** leave comfortable breathing room around every
   `<tspan>` inside its enclosing `<rect>` (budget ~`0.58 × font-size` per
   proportional char, ~`0.64 × font-size` per bold/mono char, plus ≥ 12px
   horizontal and ≥ 10px vertical padding) before running `verify-layout.py`.
4. **Vector arrows via `<defs><marker>`:** draw all flow connections with vector
   `<line>` / `<path>` + `<marker>` arrowheads — never Unicode arrows (`→`, `↓`)
   masquerading as connectors. Route paths cleanly around boxes and labels so
   strokes never cut through `<text>` (`verify-layout.py` enforces
   `svg-connector-collision`).
5. **Group `<rect>` + `<text>` in a `<g>`** so `verify-layout.py` reliably pairs
   each text label with its containing shape and verifies zero overflow or
   sibling overlap.
6. **Palette harmony:** pull SVG fills, strokes, and text colors directly from
   the deck's chosen CSS variables (`var(--...)`) or matching hex values — never
   paste mismatched colors from an unrelated deck.

---

## 6. Hard Anti-Slop & Quality Bans (Reject Before Rendering)

- Portrait A4 or Letter page layout (always 16:9 presentation deck unless
  `--allow-portrait` was explicitly requested)
- External `http(s)://` `<link>`, `<script>`, `@import`, or remote `<img>`
- Unresolved placeholders (`TBD`, `TODO`, `Lorem ipsum`, `[insert ...]`) or
  chat-dependent references ("as discussed above", "see previous message")
- Generic AI slop: purple/cyan neon gradients, glowing card shadows, 4-up vanity
  KPI strips with giant decorative numbers
- Floating uppercase eyebrow/kicker labels stacked above every slide heading
- Thick one-sided accent bars (`border-left: 4px solid ...`) on rounded cards
- Nested bordered cards (cards inside cards) — use spacing, subtle hairlines, or
  borderless tonal washes for sub-regions
- Unicode emoji (`🚀`, `✅`, `⚠️`, `🔥`, `📌`) standing in for vector icons or
  status indicators (use crisp CSS dots or inline `<svg>` shapes)
- Half-empty body slides with unallocated dead bottom space or shrunken,
  unreadable diagrams
- Nested cards (`.panel` inside `.panel`)
- Pandoc / `wkhtmltopdf` / raw Markdown-to-PDF dumps
