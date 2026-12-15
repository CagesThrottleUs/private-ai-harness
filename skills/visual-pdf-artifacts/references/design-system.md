# Visual PDF Design System & 16:9 Presentation Reference

Authoritative CSS tokens, 16:9 slide shell, visual slide archetypes, and inline
SVG authoring patterns for `visual-pdf-artifacts`. Read this before writing any
HTML artifact so spacing, soft archival palette, typography, standalone
clarity, and print pagination are right on the first pass.

---

## 1. Design Tokens (Soft Editorial Presentation Palette)

Calm archival paper, pure white rounded surfaces, crisp warm ink, one thin top
hairline accent, and soft semantic pastel tints. Keep all styles inline inside
`<style>` — never reference external stylesheets or CDN fonts.

```css
:root {
  /* Surfaces */
  --bg-paper: #FAF9F5;       /* Warm archival paper ground */
  --bg-surface: #FFFFFF;     /* Pure white elevated panels */
  --bg-soft: #F6F5F0;        /* Subtle inner callout / footnote band */
  --bg-code: #F1EFE8;        /* Inline code pills and table headers */
  --border-subtle: #E2E0D8;  /* Single 1px full border on elevated panels */
  --border-strong: #CECBC0;  /* Hairline dividers and axis rules */

  /* Typography ink (>= 7:1 contrast on paper/white) */
  --ink-primary: #161614;
  --ink-secondary: #4B4A45;
  --ink-muted: #6E6C64;

  /* Restrained brand accent (adapt to project brand when appropriate) */
  --accent-brand: #EB1000;   /* 4px top hairline + single title highlight word */

  /* Soft semantic pastel tints (gentle fill, tinted border, crisp readable ink) */
  --blue-bg: #EFF6FF;   --blue-border: #93C5FD;   --blue-ink: #1D4ED8;
  --green-bg: #ECFDF5;  --green-border: #86EFAC;  --green-ink: #15803D;
  --amber-bg: #FFFBEB;  --amber-border: #FCD34D;  --amber-ink: #B45309;
  --red-bg: #FEF2F2;    --red-border: #FCA5A5;    --red-ink: #B91C1C;

  /* Offline-safe editorial type stacks */
  --font-sans: "Adobe Clean", "SF Pro Display", "Plus Jakarta Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "Menlo", "Source Code Pro", "Fira Code", ui-monospace, SFMono-Regular, monospace;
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

> **Offline self-containment:** Prefer locally installed editorial sans/mono
> fonts (or embed a local font via `@font-face` data URI if required). Never
> use `<link href="https://fonts.googleapis.com/...">` or `@import url(http...)`
> — `verify-layout.py` rejects external network dependencies so the artifact
> renders identically offline.

---

## 2. 16:9 Widescreen Slide Shell (`@page` + Persistent Breadcrumb Footer)

Use for **every** human-facing artifact (specs, RFCs, architecture reviews,
HLDs, implementation plans, work summaries, comprehension maps, and teacher
explanations). Never default to portrait A4 or Letter.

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
  padding: 36px 48px 58px;     /* bottom reserves safe clearance above .slide-foot */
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
  font-size: 14px;
  line-height: 1.4;
  color: var(--ink-secondary);
}

/* Bottom breadcrumb navigation + slide count (every slide) */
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

## 3. Proven Visual Slide Archetypes (Closed-Deck Storytelling)

Mix archetypes across slides so no two consecutive slides share the same
wall-of-text shape. Every archetype keeps supporting facts, definitions, and
recommendations **inside** the slide:

1. **Cover + Executive Impact (Slide 1):**
   - Two-column asymmetric split (`1.1fr 0.95fr`, vertically centered with generous air).
   - Left: large display headline (`40–44px`, highlighting 1–3 key words in `var(--accent-brand)`), 2–3 line executive lede, hairline divider, and compact 2×2 metadata grid (`TICKET / ID`, `GOAL`, `OWNER`, `SCOPE`).
   - Right: ONE white `.panel` showcasing measured impact or core executive evidence (e.g. horizontal before/after comparison bars with soft-green delta callouts and a 1-sentence takeaway at the bottom).
2. **Mental Model / How It Works:**
   - Top: horizontal 4-step rounded pipeline strip (`1 → 2 → 3 → 4`) using soft neutral → blue → green boxes connected by crisp vector arrows.
   - Bottom: 2-column visual breakdown (e.g. color-coded syntax/anatomy callout + plain-English cards on left; key milestones/boundaries on right), plus a subtle bottom `[1] Plain English:` glossary strip (kept cleanly above `.slide-foot`).
3. **Current State ("Today"):**
   - Top: horizontal workflow strip ending in a soft-rose failure/decay node.
   - Bottom: 2-column split — left explains existing systems with soft pill tags (`Automated`, `Manual`, `Gap`); right lists numbered invariants (`1`–`5` circular badges) with concrete numbers.
4. **Problem Model (2×2 Grid):**
   - Four equal `.problem-card` panels (`grid-template-columns: 1fr 1fr; gap: 16px`), each pairing a soft-rose numbered circular badge, concise constraint statement, `↓ POSSIBLE SOLUTION` cue, and a soft-blue `.solution-box`.
5. **Target Architecture / Proposed Flow:**
   - Primary focal visual: one large inline `<svg viewBox="0 0 1160 360">` grouping phases into soft-bordered containers with color-coded stage nodes, crisp `<marker>` arrows, and explicit error/fallback branches.
   - Bottom row: 3 compact explainer cards (`Why X vs. Y?`, `What Tool Z Does`, `Where Cutoff Lands`) so every architectural term is self-contained inside the PDF.
6. **Safety Guarantees & Verification:**
   - Top reading-order pill trail (`A Gate Check` → `B Tiered Fallback` → `C End-to-End Verification`).
   - Left (`1.45fr`): ordered table (`01`–`06`) with `ORD | STEP | WHAT IT CHECKS | WHY IT IS REQUIRED`.
   - Right (`0.95fr`): stacked soft-tinted Tier 1 (green) → Tier 2 (amber) → Tier 3 (neutral) fallback ladder + compact post-build verification block.
7. **Component Changes Matrix:**
   - Top soft-blue 1-line architecture takeaway banner.
   - Clean horizontal component rows (`COMPONENT + repo path | REQUIRED CHANGES | WHY NEEDED & IMPACT`), one row per affected module/service.
8. **Staged Delivery Plan + Inline Decision Bubbles:**
   - Top: 3 interlocking chevron phase arrows (`STAGE 1` green → `STAGE 2` blue → `STAGE 3` amber).
   - Middle: 3 stage columns listing independently revertible deliverables with colored status dots and top-right status pills (`0 Shipping Risk`, `After 2 Clean Runs`).
   - Bottom: horizontal row of numbered `.decision-card` bubbles (soft rose for blocking earlier gates, soft amber for later gates), each with a pinned white `"Our rec:"` strip.
9. **Appendix (Supporting Evidence):**
   - Keeps the deck 100% closed without crowding the narrative slides: proportional stacked horizontal bar chart (e.g. overlap/coverage breakdown), compact matrix table, and empirical/statistical threshold basis.

---

## 4. Core Components (Soft Anti-Workslop Primitives)

### Elevated Panel (Single Full Border, Never Nested Cards)

```css
.panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  padding: 16px 18px;
}
```

Do **not** place `.panel` inside `.panel` (no nested cards). Separate sub-regions inside a panel with whitespace, a subtle `1px solid var(--border-subtle)` horizontal hairline, or a soft borderless tint (`var(--bg-soft)`).

### Inline Code Pills, Status Pills & Tabular Numbers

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
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.2;
}
.pill.green { background: var(--green-bg); color: var(--green-ink); border: 1px solid var(--green-border); }
.pill.blue  { background: var(--blue-bg);  color: var(--blue-ink);  border: 1px solid var(--blue-border); }
.pill.amber { background: var(--amber-bg); color: var(--amber-ink); border: 1px solid var(--amber-border); }
.pill.red   { background: var(--red-bg);   color: var(--red-ink);   border: 1px solid var(--red-border); }
```

### Circular Number / Letter Badges

Always center vertically and horizontally with `line-height: 1` and `inline-flex` so numerals never sit high or clipped in print:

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
.badge-num.green { background: var(--green-ink); color: #FFFFFF; }
.badge-num.amber { background: var(--amber-ink); color: #FFFFFF; }
.badge-num.blue  { background: var(--blue-ink);  color: #FFFFFF; }
.badge-num.dark  { background: var(--ink-primary); color: #FFFFFF; }
```

### Problem Card with `↓ Possible Solution` Link

```css
.problem-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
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

### Inline Decision Bubble with "Our rec:"

Use soft rose tint for earlier/blocking gates and soft amber tint for later-stage gates; pin the white recommendation strip to the bottom via `margin-top: auto`:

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

### Clean Editorial Tables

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
   <text x="24" y="42" font-family="Adobe Clean, SF Pro Display, Inter, sans-serif" font-size="12" fill="#161614">
     <tspan x="24" dy="0" font-weight="700">De-obfuscate (</tspan>
     <tspan font-family="Menlo, Source Code Pro, monospace" font-size="11">mapping.txt</tspan>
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

- Portrait A4 or Letter page layout (always 16:9 presentation deck unless user explicitly requested a portrait handout)
- External `http(s)://` `<link>`, `<script>`, `@import`, or remote `<img>` dependencies
- Unresolved placeholders (`TBD`, `TODO`, `Lorem ipsum`, `[insert ...]`) or chat-dependent references ("as discussed above", "see chat")
- Dark gradient hero banners or full-bleed dark slides
- Eyebrow / kicker uppercase labels floating above `<h1>` / `<h2>` titles
- One-sided accent bars (`border-left: 4px solid ...`) on rounded cards
- Generic 4-up KPI-card strips with giant decorative numbers
- Unicode emoji (`🚀`, `✅`, `⚠️`, `🔥`, `📌`) standing in for vector icons or status dots (use small crisp CSS circles or inline `<svg>` shapes instead)
- Nested cards (`.panel` inside `.panel`)
- Pandoc / `wkhtmltopdf` / raw Markdown-to-PDF dumps
