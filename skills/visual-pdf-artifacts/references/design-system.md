# Visual PDF Design System & HTML/SVG Reference

Authoritative CSS tokens, page templates, and SVG authoring patterns for `visual-pdf-artifacts`. Read this before writing any HTML artifact so spacing, palette, typography, and print pagination are right on the first pass.

---

## 1. Design Tokens (Grounded Editorial Palette)

```css
:root {
  /* Surfaces */
  --bg-paper: #FAF9F5;       /* Warm archival paper ground */
  --bg-surface: #FFFFFF;     /* Pure white elevated panels */
  --bg-code: #F1EFE8;        /* Inline code pills and table headers */
  --border-subtle: #E2E0D8;  /* Single 1px full border on elevated panels */
  --border-strong: #CECBC0;  /* Hairline dividers and axis rules */

  /* Typography ink (>= 7:1 contrast on paper/white) */
  --ink-primary: #161614;
  --ink-secondary: #4B4A45;
  --ink-muted: #6E6C64;

  /* Restrained brand accent */
  --accent-brand: #EB1000;   /* Top 4px hairline + single key highlight */

  /* Semantic tints (soft fill, restrained border, crisp ink) */
  --blue-bg: #EFF6FF;   --blue-border: #93C5FD;   --blue-ink: #1D4ED8;
  --green-bg: #ECFDF5;  --green-border: #86EFAC;  --green-ink: #15803D;
  --amber-bg: #FFFBEB;  --amber-border: #FCD34D;  --amber-ink: #B45309;
  --red-bg: #FEF2F2;    --red-border: #FCA5A5;    --red-ink: #B91C1C;

  /* Type stacks (prefer locally installed editorial fonts; fall back cleanly) */
  --font-sans: "Adobe Clean", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "Source Code Pro", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
}

* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg-paper);
  color: var(--ink-primary);
  font-family: var(--font-sans);
  font-variant-numeric: tabular-nums;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
```

> **Font fetching:** If neither `Adobe Clean` nor `Inter` is installed locally and you have network access, fetch a crisp editorial pair (e.g., `IBM Plex Sans` + `IBM Plex Mono` or `Source Sans 3` + `Source Code Pro`) via `impeccable font-fetch` and embed `@font-face` or local paths. Never rely on system serif defaults or Comic/decorative faces.

---

## 2. Mode A — 16:9 Widescreen Deck (`@page` + Slide Shell)

Use for architecture reviews, HLD/design reviews, implementation plans, pitches, and work summaries.

```css
@page {
  size: 13.333in 7.5in;
  margin: 0;
}

.slide {
  width: 13.333in;
  height: 7.5in;
  position: relative;
  background: var(--bg-paper);
  padding: 36px 48px 54px;     /* bottom reserves clearance above .slide-foot */
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow: hidden;
  page-break-after: always;
  break-after: page;
}
.slide:last-child { page-break-after: auto; break-after: auto; }

/* Full-bleed top hairline brand accent */
.slide::before {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 4px;
  background: var(--accent-brand);
}

.slide-head h1, .slide-head h2 {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.015em;
  color: var(--ink-primary);
}
.slide-head .subtitle {
  margin: 5px 0 0;
  font-size: 14.5px;
  line-height: 1.4;
  color: var(--ink-secondary);
}

/* Bottom breadcrumb navigation + slide count */
.slide-foot {
  position: absolute;
  left: 48px;
  right: 48px;
  bottom: 14px;
  height: 26px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--ink-muted);
}
.slide-foot .crumbs {
  display: flex;
  gap: 12px;
  align-items: center;
}
.slide-foot .crumbs .active {
  color: var(--ink-primary);
  font-weight: 700;
}
.slide-foot .page-num {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-secondary);
}
```

---

## 3. Mode B — Editorial Document (Letter / A4)

Use for specs, RFCs, Feynman/teacher learning explanations, and codebase comprehension guides.

```css
@page {
  size: Letter;           /* or A4 when requested */
  margin: 0.55in;
}

body {
  background: var(--bg-paper);
  padding: 0;
}

.doc-shell {
  max-width: 7.4in;       /* Letter 8.5in - 2 * 0.55in */
  margin: 0 auto;
  padding-top: 10px;
}

/* Top hairline accent inside the first page */
.doc-accent {
  height: 4px;
  background: var(--accent-brand);
  border-radius: 2px;
  margin-bottom: 18px;
}

.doc-header h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.18;
  letter-spacing: -0.015em;
}
.doc-header .lede {
  margin: 8px 0 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--ink-secondary);
}

.section {
  margin-top: 20px;
  break-inside: avoid-page;
}
.section h2 {
  margin: 0 0 8px;
  font-size: 16.5px;
  font-weight: 700;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border-subtle);
}
.section p, .section li {
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-primary);
}
```

---

## 4. Core Components (Anti-Workslop Primitives)

### Elevated Panel (Single Full Border, Never Nested Cards)

```css
.panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 16px 18px;
}
```

Do **not** place `.panel` inside `.panel` (no nested cards). Separate sub-regions inside a panel with whitespace or a subtle `1px solid var(--border-subtle)` horizontal hairline.

### Inline Code Pills & Tabular Numbers

```css
code {
  font-family: var(--font-mono);
  font-size: 0.88em;
  background: var(--bg-code);
  padding: 1px 5px;
  border-radius: 4px;
  white-space: nowrap;
  color: var(--ink-primary);
}
```

### Circular Number / Letter Badges

Always center vertically and horizontally with `line-height: 1` and inline-flex so numerals never sit high or clipped in print:

```css
.badge-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--bg-code);
  color: var(--ink-primary);
}
.badge-num.red   { background: var(--red-bg);   color: var(--red-ink);   border: 1px solid var(--red-border); }
.badge-num.dark  { background: var(--ink-primary); color: #FFFFFF; }
```

### Problem Card with `↓ Possible Solution` Link

```css
.problem-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.solution-cue {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--blue-ink);
  text-transform: uppercase;
}
.solution-box {
  background: var(--blue-bg);
  border: 1px solid var(--blue-border);
  border-radius: 8px;
  padding: 9px 12px;
  font-size: 12px;
  line-height: 1.42;
  color: var(--ink-primary);
}
```

### Inline Decision Bubble with "Our Recommendation"

Use red tint for earlier/blocking gates and amber tint for later-stage gates; pin the white `Our Recommendation` strip to the bottom via `margin-top: auto`:

```css
.decision-card {
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--red-border);
  background: var(--red-bg);
}
.decision-card.later {
  border-color: var(--amber-border);
  background: var(--amber-bg);
}
.decision-rec {
  margin-top: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 11px;
  line-height: 1.4;
}
.decision-rec strong { color: var(--blue-ink); }
```

### "Why This Way" Comparison Tables

```css
table.editorial {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  overflow: hidden;
}
table.editorial th {
  text-align: left;
  background: var(--bg-code);
  padding: 8px 10px;
  font-weight: 700;
  color: var(--ink-primary);
  border-bottom: 1px solid var(--border-strong);
}
table.editorial td {
  padding: 8px 10px;
  vertical-align: top;
  line-height: 1.42;
  border-bottom: 1px solid var(--border-subtle);
}
table.editorial tr:last-child td { border-bottom: none; }
```

---

## 5. Inline Vector SVG Authoring Rules

1. **Always set explicit `viewBox="0 0 W H"`** and responsive `width="100%"` (or exact pixel width) with `style="display:block;"`.
2. **Never place HTML tags inside `<svg>`** (`<code>`, `<strong>`, `<span>`, `<br>`, `<foreignObject>` are forbidden). Use `<tspan>` with `font-family`, `font-weight`, `fill`, `x`, and `dy`:
   ```xml
   <text x="24" y="42" font-family="Adobe Clean, Inter, sans-serif" font-size="12" fill="#161614">
     <tspan x="24" dy="0" font-weight="700">De-obfuscate (</tspan>
     <tspan font-family="Source Code Pro, monospace" font-size="11">mapping.txt</tspan>
     <tspan font-weight="700">)</tspan>
     <tspan x="24" dy="17" fill="#4B4A45">Translate minified names back to</tspan>
     <tspan x="24" dy="15" fill="#4B4A45">portable source signatures.</tspan>
   </text>
   ```
3. **Generous inner padding inside `<rect>` boxes:** Give every SVG box at least `12px` left/right and `10px` top/bottom padding beyond the widest `<tspan>` line. Budget ~`6.8px` per character at `font-size="11.5"` sans (`~7.2px` for bold or monospace) before verifying with `verify-layout.py`.
4. **Crisp arrowheads via `<defs><marker>`** — never draw arrows with Unicode characters (`→`, `↓`) when connecting boxes in a diagram; use vector `<line>`/`<path>` with `<marker>`.
5. **Group box + label in a `<g>`** when possible so the layout gate associates each `<text>` cleanly with its enclosing `<rect>`.
6. **Semantic SVG box palette:**
   - Neutral node: `fill="#FAF9F5" stroke="#CECBC0"`
   - Processing / automated node: `fill="#EFF6FF" stroke="#93C5FD"`
   - Verified / healthy / outcome node: `fill="#ECFDF5" stroke="#86EFAC"`
   - Caution / manual / waiting node: `fill="#FFFBEB" stroke="#FCD34D"`
   - Failure / risk node: `fill="#FEF2F2" stroke="#FCA5A5"`

---

## 6. Hard Bans Checklist (Reject Before Rendering)

- Dark gradient hero banners or full-bleed dark slides
- Eyebrow / kicker uppercase labels floating above `<h1>` / `<h2>` titles
- One-sided accent bars (`border-left: 4px solid ...`) on rounded cards
- Generic 4-up KPI-card strips with giant decorative numbers
- Unicode emoji (`🚀`, `✅`, `⚠️`, `🔥`, `📌`) standing in for vector icons or status dots (use small crisp CSS circles or inline `<svg>` shapes instead)
- Nested cards (`.panel` inside `.panel`)
- Pandoc / `wkhtmltopdf` / raw Markdown-to-PDF dumps
