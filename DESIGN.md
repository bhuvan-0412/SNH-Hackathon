---
name: Waypoint
description: A flood-relief planner where every amount is a water level read against a painted gauge.
colors:
  level: "light-dark(#1d6491, #6fb6e3)"
  level-bright: "#4aa3d8"
  on-level: "light-dark(#ffffff, #04141f)"
  danger: "light-dark(#bd261c, #ff8b7e)"
  caution: "light-dark(#965800, #f2b35c)"
  safe: "light-dark(#1d6a45, #7bd3a4)"
  silt: "light-dark(#0f2533, #0a1a24)"
  silt-2: "light-dark(#173446, #12293a)"
  silt-ink: "#eaf2f5"
  silt-soft: "#a9bfcb"
  ground: "light-dark(#eff2ef, #0d1419)"
  board: "light-dark(#ffffff, #152029)"
  sunk: "light-dark(#e6ebe9, #1c2a34)"
  ink: "light-dark(#14212a, #e4edf1)"
  soft: "light-dark(#4e5f69, #9eb1bc)"
  line: "light-dark(#cdd6d9, #2b3a45)"
typography:
  display:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "clamp(2.2rem, 5vw, 3.6rem)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "1.85rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "0.005em"
  title:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "1.3rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.005em"
  body:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "0.95rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.02em"
rounded:
  hair: "1px"
  stamp: "2px"
  r: "4px"
  dialog: "6px"
  sheet: "10px"
  pill: "999px"
spacing:
  hair: "0.25rem"
  stack: "0.6rem"
  cell: "0.75rem"
  panel: "1.1rem"
  gutter: "1.25rem"
  column: "1.5rem"
  section: "3rem"
components:
  button-primary:
    backgroundColor: "{colors.level}"
    textColor: "{colors.on-level}"
    rounded: "{rounded.r}"
    padding: "0.45rem 1rem"
    height: "44px"
  button-primary-disabled:
    backgroundColor: "{colors.sunk}"
    textColor: "{colors.soft}"
  button-secondary:
    backgroundColor: "{colors.board}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "0.45rem 1rem"
    height: "44px"
  input:
    backgroundColor: "{colors.board}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "0.45rem 0.65rem"
    height: "44px"
  panel:
    backgroundColor: "{colors.board}"
    rounded: "{rounded.r}"
    padding: "{spacing.panel}"
  top-band:
    backgroundColor: "{colors.silt}"
    textColor: "{colors.silt-ink}"
    padding: "0.55rem 1.25rem"
  sync-pill:
    backgroundColor: "{colors.silt-2}"
    textColor: "{colors.silt-ink}"
    rounded: "{rounded.pill}"
    padding: "0.2rem 0.65rem"
  gauge:
    backgroundColor: "{colors.sunk}"
    rounded: "{rounded.hair}"
    height: "10px"
  verdict-tag:
    textColor: "{colors.safe}"
    typography: "{typography.label}"
    rounded: "{rounded.stamp}"
    padding: "0.1rem 0.45rem"
---

# Design System: Waypoint

## Overview

**Creative North Star: "The River Gauge Post"**

Waypoint reads like the painted staff that stands in a flooded river. A silt-navy band runs across the top; below it, white boards sit on a stone-white ground. Every amount is a level of water against a mark: blue fills rise toward a red need line, the shortfall between them is tinted gauge red, and unsaved work is hatched water that turns solid when saved. Shortage and unsaved state are seen before they are read.

The density is operational: tables, side panels and gauges for coordinators working in glare on whatever device has battery. Light comes first; dark is a full counterpart through `light-dark()` on every surface token. Controls are square-shouldered like painted signs, rules are hairlines, and the display face is a condensed signage grotesk with tabular figures throughout.

**Key Characteristics:**
- Silt band shell, stone-white ground, white boards with 1px hairline frames.
- Gauges everywhere an amount lives: fill, ticks at quarters of the need, red need mark, red-tinted shortfall.
- Hatched fill and dashed borders mean unsaved; solid means saved.
- Barlow for UI, Barlow Condensed for headings, labels and numerals; tabular figures globally.
- 4px corners on controls and boards; motion is a single rising ease.

## Colors

A cool river palette: navy silt, white boards, one water blue, and three signal colors that each mean exactly one thing.

### Primary
- **Level Blue** (`level`): water fills on gauges and supply bars, primary actions, links, focus rings, the current stage, accent and caret color.
- **Crest Blue** (`level-bright`): water on the silt band and the front-page staff; the primary button on the front page; the busy sync dot.

### Signal
- **Gauge Red** (`danger`): the need mark, the shortfall tint (16% mix), supply past stock (hatched), error notices, Withheld verdicts.
- **Caution Amber** (`caution`): gap notices, the conflict chooser, waiting trucks, Needs you and Unfinished verdicts.
- **Safe Green** (`safe`): a met or exceeded gauge fill, Exact verdicts, dispatched trucks, completed tour steps.

### Neutral
- **Silt** (`silt`) and **Silt Shallows** (`silt-2`): the top band, the front-page hero, the receipt header band; the sync pill sits on silt-2.
- **Silt Ink** / **Silt Soft** (`silt-ink`, `silt-soft`): primary and secondary text on silt.
- **Stone Ground** (`ground`): the page.
- **Board White** (`board`): tables, panels, notices, dialogs, inputs.
- **Sunk Stone** (`sunk`): gauge troughs, table header rows, read-only fields, the disabled primary.
- **Ink** / **Soft** (`ink`, `soft`): text and secondary text; soft is also the input stroke.
- **Hairline** (`line`): every 1px rule, frame and gauge tick.

### Named Rules
**The One Meaning Rule.** Red is need and shortage, amber is caution or a choice owed, green is met or done, blue is water and action. A color never borrows another's meaning.

**The Silt Signal Rule.** The silt band is dark in both modes, so signals placed on it (sync pill, receipt strip, offline pill) use the dark-mode signal values (#f2b35c amber, #ff8b7e red) regardless of scheme.

**The Tinted Frame Rule.** Notices, choosers and states are a full 1px signal-colored frame over a 7-9% tint of that color mixed into board. Never a side stripe.

## Typography

**Display Font:** Barlow Condensed (with Barlow, system-ui)
**Body Font:** Barlow (with system-ui, sans-serif)

**Character:** A signage grotesk pair, the kind painted on gauge posts and road signs: condensed and upright for headings and numerals, plain and open for reading.

### Hierarchy
- **Display** (600, clamp(2.2rem, 5vw, 3.6rem), 1.02): the front-page headline only.
- **Headline** (600, 1.85rem, 1.1): screen titles; dialog titles at 1.55rem; front-page section heads at 1.9rem.
- **Title** (600, 1.3rem, 1.2): panel and section heads; stage ruler items at 1.08rem.
- **Body** (400, 16px, 1.5, tabular figures): all running text; notices cap at 75ch, ledes at 62ch. Secondary text is soft at .875rem.
- **Label** (600, .9-.95rem, .02-.05em, uppercase): table column heads, verdict tags, device captions. Condensed face only.

### Named Rules
**The Tabular Rule.** Figures are tabular everywhere (`font-variant-numeric: tabular-nums` on root) so levels and counts align in columns.

**The Condensed-For-Signs Rule.** Uppercase appears only in the condensed face, on labels that act as signs (column heads, verdict stamps). Body text is never uppercase.

## Layout

Work areas cap at 1320px with a 1.25rem gutter; the planner is a two-column grid of table plus a 380px sticky panel (1.5rem gap). Below the side breakpoint the panel becomes a bottom sheet (max 62vh, 10px top corners, grab handle) and the work area pads its bottom by 64vh. Front-page sections cap at 1120px with 3rem between them. Stacks use .6-1.1rem gaps; table cells pad .65rem .75rem. All controls and checkbox rows hold a 44px minimum height. Breakpoints: 1100px (tour stacks), 899px (carry share stacks), 720px (hero single column, devices stack), 520px (band wraps, wordmark text hides, cells tighten).

## Elevation & Depth

Flat by default: boards are separated from the ground by a 1px hairline and a tonal step (ground to board to sunk), not by shadow. Shadows appear only on things that float above the page.

### Shadow Vocabulary
- **Sheet** (`box-shadow: 0 -10px 30px rgb(8 22 32 / .2)`): the bottom sheet on narrow screens.
- **Dialog** (`box-shadow: 0 24px 60px rgb(6 18 28 / .35)`): the Resume Receipt and other dialogs, over a `rgb(6 18 28 / .55)` backdrop.
- **Device** (`box-shadow: 0 14px 34px rgb(6 18 28 / .22)`): device frames in the guided tour.

### Named Rules
**The Boards-On-Stone Rule.** Anything in the flow is a board with a hairline. If it casts a shadow, it must be floating.

## Shapes

Square-shouldered. Controls, boards, tables and notices use 4px; gauges and supply bars 1px (near-square troughs); verdict tags 2px stamps with a 1.5px currentColor border; dialogs 6px; the bottom sheet 10px top corners. Round shapes are reserved for status: the sync pill (999px) and its dot, and tour step counters. The stage ruler carries a repeating 2px-in-12px tick pattern along its base, and passed stages fill a 4px water line beneath them (6px for the current stage).

## Components

### Buttons
Painted signs: flat, square, bold.
- **Shape:** 4px, 1px border, 44px minimum height, 600 weight.
- **Primary:** level fill, on-level text. Hover darkens to 86% level mixed with black. Active presses down 1px.
- **Primary disabled:** stays opaque and goes quiet: sunk fill, hairline border, soft text.
- **Secondary:** board fill with a hairline border; hover turns the border to ink.
- **Plain:** underlined text with no frame; hover turns level.
- **On silt:** transparent with a silt-soft border; the primary uses crest blue with near-black text.

### Inputs / Fields
- **Style:** board fill, 1px soft stroke, 4px, 44px.
- **Focus:** 3px level outline at 2px offset (global focus ring).
- **Unsaved:** dashed level border, paired with the hatched gauge beneath it.
- **Read-only:** sunk fill.

### Navigation
- **Top band:** silt, wordmark (gauge-staff mark plus condensed 1.4rem name), sync pill (green dot synced, pulsing crest dot busy, amber pill with a square dot offline), person in silt-soft, plain-link actions.
- **Stage ruler:** condensed 1.08rem items with numbers; passed and current stages are ink with a level water line beneath; future stages are soft.

### Cards / Containers
- **Boards:** board fill, 1px hairline, 4px, 1.1rem padding. Tables are boards with a sunk uppercase header row; hovered rows tint 4% level, the picked row 11%.
- **Notices:** see The Tinted Frame Rule.

### Gauge (signature)
A 10px sunk trough. The fill (level) is what is planned; a 2px gauge-red mark overshooting 3px above and below is the need, placed at 80% of the scale (the scale tops out at 1.25 x need, or at the value if larger). Hairline ticks fall at quarters of the need, so the last tick sits under the mark. Below need, the span from fill to mark is a 16% red tint. Met or over turns the fill safe green. Unsaved fills hatch at -45deg (level over a 38% translucent level, 3px bands). Width animates .2s on the rising ease.

### Supply Bar
An 18px trough for what-if totals: level fill up to stock, then a hatched red overrun past it, with a 2px ink stock mark labelled above.

### Resume Receipt
A dialog that rises open like water: clip-path inset from the bottom, .42s `cubic-bezier(.16, 1, .3, 1)`. A silt header band, then an 8px strip of one segment per restored piece colored by verdict, filling upward in a .05s stagger. Each row is a verdict stamp, the piece, and its action.

### Verdict Tag
Condensed uppercase stamp, 1.5px currentColor border, 2px corners. Exact green, Adapted and Recomputed level, Needs you and Unfinished amber, Withheld red.

## Do's and Don'ts

### Do:
- **Do** put a gauge under every amount a coordinator plans against: fill for planned, red mark for need.
- **Do** show unsaved state as hatched fill plus a dashed field border, and make it solid on save.
- **Do** keep controls 44px tall with 4px corners and a 1px frame.
- **Do** use the dark-mode signal values for anything sitting on the silt band (The Silt Signal Rule).
- **Do** keep figures tabular and headings in Barlow Condensed 600.
- **Do** honor reduced motion: every animation and transition is removed under `prefers-reduced-motion`.

### Don't:
- **Don't** mark a notice or state with a side stripe; use a full tinted frame.
- **Don't** use red, amber or green for anything but shortage, caution and met.
- **Don't** shadow a board that sits in the page flow.
- **Don't** round controls past 4px or make buttons pills; round shapes are for status only.
- **Don't** fade out a disabled primary; turn it to sunk stone with soft text.
