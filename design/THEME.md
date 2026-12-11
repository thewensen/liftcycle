# LiftCycle theme: "Cadence"

Status: proposal for engineering. Date: 2026-12-11. App code is untouched. Everything lives in `design/theme/`.

- Mockups (open at 390 px wide; Light/dark button top right): `theme/index.html` -> `today.html`, `session.html` (`?state=rest`, `?state=sheet`), `cycle.html`, `progress.html`, `components.html` (kit). Screenshots at 390x844 @2x, light and dark: `theme/shots/`.
- Tokens: `theme/tokens.css` (source of truth). Contrast and colour-blind check: `python3 design/theme/contrast.py` (0 failures). Re-shoot: `CHROME_PATH=<chromium> node design/theme/shoot.mjs`.
- Brand SVGs: `theme/brand/` (`icon.svg`, `icon-maskable.svg`, `mark.svg`, `wordmark.svg`, outlined from Fraunces).

## 1. Concept

**Mood:** a well-kept training journal, not a gym poster. Warm paper (light) or warm ink (dark), one deep verdigris accent, a serif that makes numbers feel earned.

**Three adjectives:** calm, assured, crafted.

**What makes it LiftCycle's:**
1. **The Cadence Ring.** A cycle drawn as a ring of week segments that never quite closes (gap at 12 o'clock = the next cycle starts where this one ends). Done weeks solid, the current week brighter and thicker, peak week softer, deload week dotted in dusk lilac. It is the logo, the Today and Cycle hero, and the rest timer (a single arc). One shape, three jobs.
2. **Signature numbers.** Loads and hero stats are set in Fraunces (a soft, high-contrast serif) with a small sans `kg`: `72.5 kg`. Anything that must align or tick (steppers, set rows, timer, tables) uses Instrument Sans tabular numerals. Rule: serif numerals for one hero value per card, sans tabular for everything in columns or changing live.
3. **The tick ruler.** Steppers carry a fine ruler under the value with an accent centre tick: a quiet nod to dials and measured increments, and it shows "one step" visually.
4. Colour restraint: no gradients, no glow, no flame or lightning iconography. Status colours are muted and always paired with an icon or word.

## 2. Tokens

All defined in `tokens.css`: `:root` (light), `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])`, and `:root[data-theme="dark"]`. Same structure as today.

### 2.1 Colour

| Token | Light "Paper" | Dark "Ink" | Role |
|---|---|---|---|
| `--bg` | #F4F0E8 | #131311 | page |
| `--surface` | #FBF9F4 | #1C1C18 | cards, dock, tab bar, sheets |
| `--surface-2` | #ECE6DA | #26261F | steppers, set rows, segmented track |
| `--surface-3` | #E1D9C9 | #32312A | ring track, pressed, disabled fill |
| `--line` | #DDD5C5 | #35342C | hairlines, dividers (decorative) |
| `--line-strong` | #8C8269 | #7E7966 | control borders, ruler ticks (3:1+ UI) |
| `--text` / `--text-2` / `--text-3` | #1C1B17 / #5A564B / #7A7567 | #F1EDE3 / #B0AB9B / #8A8575 | primary / secondary / tertiary (`text-3` is for placeholders and disabled only, 4.4:1+) |
| `--accent` / `--accent-hi` / `--accent-ink` / `--accent-soft` | #0E6B63 / #0A5750 / #FFF / #D6E9E3 | #62C8B8 / #86D9CB / #0A1F1C / #163029 | verdigris: primary action, current item, e1RM line |
| `--go` / `--go-soft` | #37721F / #E0EBD0 | #9CCB6B / #25301A | done, PR, on target, increases (moss, yellow-green, deliberately apart from the teal accent) |
| `--warn` / `--warn-soft` | #955500 / #F6E5C3 | #E8B04E / #352A14 | below target, caution |
| `--danger` / `--danger-soft` | #B0263A / #F6DADD | #F2889A / #3A1D23 | pain flag, erase, errors |
| `--light` / `--light-soft` | #5C529E / #E5E1F3 | #B3A9EC / #2A2547 | light day and deload (dusk lilac) |
| chart series `--c1..c5` | #0E6B63 #B26A12 #5C529E #B0263A #4A6F9A | #62C8B8 #E3A150 #B3A9EC #F2889A #86A9D6 | ordered; e1RM uses c1; deload band `--chart-band`, grid `--chart-grid` |
| muscles `--m-*` | chest #B5472A, back #2B66B0, shoulders #9A6F00, biceps #7A4FB0, triceps #C23C7A, quads #2E7D4F, hamstrings #0F7F8A, glutes #8A5A2B, calves #5B6B7C | chest #E8896A, back #6FA3E6, shoulders #D9B24A, biceps #B793EA, triceps #EE7FB1, quads #6FCB92, hamstrings #4FC4CF, glutes #C79868, calves #9AABBD | volume bars, radar dots |

**Verified by `contrast.py`** (25 text pairs and 22 UI pairs per theme, 0 failures): body `text` on bg 15:1+; `text-2` on bg 6.4 (light) / 8.1 (dark); `accent-ink` on accent 6.4 / 8.5; every status colour on its own soft fill 4.7+ (text) and on surface 3:1+ (icons, fills); `line-strong` on bg 3.35 / 4.26; all chart series and muscle colours 3:1+ against surface.

**Known limit, stated honestly:** nine muscle hues cannot all stay apart for red-green colour-blind users (worst pairs, CIE76 dE: normal vision 22+; deuteranopia 3 to 4 for back/biceps and chest/glutes). So muscle colour is a secondary cue only: every bar row has a text label and number, every radar axis has a text label, and the warn state adds an arrow and text. Never use muscle colour alone.

Plate colours in the plate-maths bar stay physical (IWF) and sit outside the theme; the kg text is always printed beside them.

### 2.2a Numeral face (PENDING USER PICK; supersedes Fraunces for numbers if accepted)

The user finds Fraunces numerals editorial rather than strong under effort. Comparison: `design/theme/fonts.html` (live specimens plus 390x844 light/dark shots of Today, Session dock, Rest timer, Progress in `design/theme/shots/fonts/`; regenerate with `node design/theme/fonts-shoot.mjs`). All options are OFL, have `tnum` and `lnum`, and are only for numerals (loads, reps, timer, stepper, chart labels). Titles stay Fraunces.

| Option | Pros | Cons |
|---|---|---|
| **A. Barlow Semi Condensed 600** (recommended) | Most athletic, DIN-like; open 0/8 apertures, plain 1 and 7; narrowest, so 122.5 kg fits steppers with room; ~25 KB (2 static weights) | Slightly industrial; set ~14% larger to match optical size |
| B. Space Grotesk 600 | Distinctive, warm; smallest file (~11 KB) | Tabular 1 gets a slab foot, so "111.1" looks busy; quirky 7 and 5 |
| C. Archivo wdth 82 / wght 650 | Sturdy, calm, narrowest at 30 px (122.5 = 70 px vs 80 for Fraunces); variable width axis | 0 and 8 counters tighter at small sizes; ~26 KB |

Recommendation: A. Best legibility at arm's length (large open counters, no ambiguous 1/7), true tabular figures, and its narrow set leaves headroom in the kg/rep steppers (122.5 measures 78 px vs 80 px Fraunces at 30 px, 5 digits fit at 46 px in the timer). Condensed sans plus warm paper and verdigris reads as calm, not aggressive. Use weight 600 for loads/stepper, 700 for the timer and Load XL; always `font-variant-numeric: lining-nums tabular-nums`; unit stays Instrument Sans.

Offline loading: self-host latin-only, digit-range subsets (`design/theme/fonts/num-*.woff2`: Basic Latin plus x, middle dot, en/em dash, minus; `tnum,lnum,kern` kept). For the app, `npm i @fontsource/barlow-semi-condensed` and import only `@fontsource/barlow-semi-condensed/latin-600.css` and `latin-700.css` (do not import the package index, which pulls all subsets/weights), or copy the subset files above with `@font-face` and `font-display: swap`. Add `woff2` to `workbox.globPatterns` so the first offline launch renders; preload the 600 file.
Size budget: A is ~25 KB (2 files), replaces Fraunces (67 KB) if titles also move, otherwise net -42 KB when numerals no longer need Fraunces opsz at 144 but titles still do (Fraunces stays 67 KB). Total fonts if A is chosen: Fraunces 67 + Instrument Sans 30 + Barlow 25 = ~122 KB; cap for all fonts is 130 KB.

### 2.2 Typography

- **Display and numerals:** Fraunces Variable (axes opsz 9-144, wght 100-900), OFL. Used at weight 400-500, `font-variation-settings:"opsz"` set per size (title 72, card title 36, loads 144).
- **UI and data:** Instrument Sans Variable (wght 400-700), OFL, supports `tnum`.
- Fallbacks: display `Georgia, 'Iowan Old Style', serif`; UI `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`. Fraunces has no tabular figures, hence the numeral rule in section 1.

| Style | Font / size / line / weight | Use |
|---|---|---|
| Load XL | Fraunces 64/64/400, -0.02em | session target |
| Load L / M / S | Fraunces 40 / 26 / 20, 400 | stats, list loads |
| Title 1 | Fraunces 32/36/500, -0.015em | screen titles |
| Title 2 | Fraunces 22/28/500 | card titles |
| Title 3 | Sans 17/22/600 | section heads, row names |
| Body | Sans 16/24/400 (inputs never below 16) | default |
| Secondary | Sans 14/20/400 | descriptions |
| Eyebrow | Sans 12/16/600, +0.09em uppercase | metadata above titles |
| Data | Sans 600 tabular: stepper 30, timer 46, set rows 17 | live and columnar numbers |

Unit label `kg`: sans 600 at 0.34em of the number, `--text-2`, lowercase.

### 2.3 Shape, space, elevation, motion

- **Radius:** `--r-xs` 8, `--r-sm` 12 (set rows, RIR, notices inner), `--r-md` 20 (cards, steppers, notices), `--r-lg` 28 (hero cards, dock and sheet top corners), pill for buttons, chips, badges, segmented. Rounder than today: the soft pill and generous curves echo the ring.
- **Spacing:** unchanged 4 px scale (`--s-1..--s-10`), 16 px gutter, 12 px card gap, 430 px column.
- **Elevation:** light = warm, low shadow (`--shadow`, `--shadow-up` for docked bars); dark = no shadows, surface steps plus a 1 px top highlight. Cards keep a 1 px `--line` border in both.
- **Motion:** `--d-instant` 90, `--d-fast` 160 (press, toggles), `--d-base` 260 (sheet, dock swap), `--d-slow` 420, `--d-ring` 900 ms (ring draw-in on first view). Easing `--ease-settle` cubic-bezier(.16,1,.3,1) for entrances, `--ease-inout` for state changes. Press = scale .98. **Reduced motion:** `tokens.css` zeroes all durations; the ring draw, sheet slide and button scale are removed; the rest-timer arc still updates (once a second, no tween). No haptic or sound change.

### 2.4 Iconography

Stay with Lucide (`lucide-react`, already a dependency) for consistency and tree-shaking, but retune: **1.75 px stroke** (was 2) on a 24 px grid, round caps and joins, 20 px inline, 24 px in tab bar and buttons; active tab icon 2.1 px stroke in accent. Tab icons: calendar (Today), refresh-cw (Cycle), line-chart (Progress), settings. The Cadence Ring is a brand shape, not a UI icon. Avoid zap, flame, dumbbell-as-decoration.

## 3. Signature components (see mockups)

- **Set-logging dock:** `--surface`, 28 px top radius, upward shadow. Two steppers (76 px, 20 radius) with a Sans 30 tabular value, a `KG` / `REPS` caption and the tick ruler; RIR picker as five outlined 12-radius cells, selected = inverted (`--text` fill); primary pill "Log set n", 64 px, accent. After logging, the dock is replaced by the rest panel: a 176 px accent arc counting down around a 46 px timer, `-30s`, `+30s`, primary `Skip`.
- **Workout cards / list:** 20 radius, 1 px line, warm shadow. Hero card holds the Cadence Ring (108 px) and "9 of 15 sessions" in Fraunces. Exercise rows: name in Sans 600, sets x reps secondary, load in Fraunces M on the right.
- **Progress chart:** hero e1RM in Fraunces XL, 3 px `--c1` line with a 10% area fill, deload weeks as rounded lilac bands, last point haloed, three-line grid, no axis borders.
- **Volume bars:** 12 px rounded track, muscle-coloured fill, target range as a moss-outlined band, value right-aligned; below range = warn colour value plus arrow.
- **Radar:** 9 axes, hairline grid, dashed moss ring at 100% target, accent translucent polygon, per-muscle dots, labels in `--text` 12/600.
- **Tab bar:** blurred `--surface`, hairline top, active = accent icon (heavier stroke) + `--text` label + 5 px accent dot beneath.
- **Buttons:** pill, 52 px (64 px for session primary); primary accent, secondary `--surface-2`, outline `--line-strong`, ghost accent text, danger soft fill; 3 px accent focus ring with 2 px offset.
- **Bottom sheet:** 28 px top radius, grab handle, `--scrim`, 260 ms settle-in, Cancel as outline button.
- **Notices:** soft fill (lilac for light day/deload, amber for warn), icon + bold first line.
- **Logo and icon:** `brand/mark.svg` (ring), `brand/wordmark.svg` (lowercase "liftcycle", Fraunces 540, outlined), lockup in `components.html`. App icon: deep verdigris-black (#10302C) tile, paper-coloured ring with a mint "now" segment and lilac dotted deload, centre dot. `icon-maskable.svg` is full-bleed with the whole ring inside the 40% safe radius. Theme colour for the manifest: #F4F0E8 (light) / #131311 (dark). Export PNGs 192 and 512 from the SVGs (`rsvg-convert` or Playwright).

## 4. Implementation notes

**Token map (old -> new).** Names are kept so existing CSS keeps working; values change.

| Old | New | Note |
|---|---|---|
| `--bg --surface --surface-2 --line --text --text-2` | same names | new warm values |
| `--accent / --accent-ink / --accent-soft` | same | indigo -> verdigris |
| `--go --go-soft --go-ink` | same | `--go-ink` now equals `--go` (passes AA) |
| `--warn --warn-soft --danger --danger-soft --light --light-soft --shadow` | same | |
| `--r-sm 10 / --r-md 16 / --r-lg 24` | `--r-sm 12 / --r-md 20 / --r-lg 28` | plus `--r-xs`, `--r-pill` |
| `--font`, `--num` | `--font-ui` (alias `--font` and `--num` to it), new `--font-display` | |
| new | `--surface-3 --line-strong --text-3 --accent-hi --scrim --shadow-up --c1..c5 --chart-* --m-* --s-* --ease-* --d-*` | |
| `--footer-bar`, `--dock-h` | unchanged (layout only) | |

Hard-coded colours to replace: SVG `fill="#2F5BEA"` in `public/icon.svg`; `charts/Radar.tsx` uses `var(--go)` and `var(--accent)` (fine, but add per-muscle dots with `--m-*`); `VolumeBars.tsx` should fill with `--m-<group>`; `LineChart.tsx` stroke `--c1`, bands `--chart-band`.

**Files to change**
1. `src/ui/tokens.css`: replace with `design/theme/tokens.css` (drop the `@font-face` blocks; fonts come from fontsource, below). Keep the compatibility aliases.
2. `src/ui/app.css`: port the component rules from `design/theme/theme.css` (buttons pill, `.card`, `.seg`, `.chip`, `.badge`, `.tab`, dock, sheet, set rows, stepper ruler, `.load` number class).
3. `src/ui/components/`: Button (pill), Stepper (add ruler span, tabular value), Segmented, Chip, Sheet (28 radius, grab handle), RirPicker (12 radius, inverted selected). New `CadenceRing.tsx` (port `cadenceRing()` from `theme.js`; props: `states`, `size`, `stroke`, `center`; `role="img"` with an aria-label sentence).
4. `src/ui/session/Dock.tsx`, `RestTimer.tsx` (ring arc), `SetRow.tsx`, `PlateMath.tsx` (keep plate colours).
5. `src/ui/Today.tsx`, `Cycle.tsx` (ring hero, week row), `Progress.tsx`, `TabBar.tsx` (active dot).
6. `src/ui/charts/*`: colours as above; a `Load` component (`<Load value unit size/>`) for the Fraunces number + sans unit.
7. `index.html` / `vite.config.ts`: `theme-color` metas for both schemes and manifest `theme_color`/`background_color` to #F4F0E8; icons: regenerate `public/icon-192.png`, `icon-512.png`, `icon-maskable-192.png`, `icon-maskable-512.png`, `icon.svg`, `icon-maskable.svg` from `design/theme/brand/`.
8. Icons: set `strokeWidth={1.75}` globally (a small `Icon` wrapper or `lucide-react` default props).

**Fonts, offline in the PWA (self-hosted via @fontsource).**
```
npm i @fontsource-variable/fraunces @fontsource-variable/instrument-sans
npm rm @fontsource-variable/inter      # after migrating
```
In `src/main.tsx` replace the Inter import with:
```ts
import '@fontsource-variable/fraunces/opsz.css';          // axes: opsz + wght
import '@fontsource-variable/instrument-sans/index.css';
```
Family names these register: `'Fraunces Variable'` and `'Instrument Sans Variable'` (already used in tokens). Fontsource ships latin plus other subsets via `unicode-range`; browsers only download the subset used, but the build emits all of them. To keep the precache small and fully offline, either import the latin-only files (`@fontsource-variable/fraunces/opsz.css` is multi-subset, so prefer copying `files/fraunces-latin-opsz-normal.woff2` and `files/instrument-sans-latin-wght-normal.woff2` into `src/assets/fonts/` with the two `@font-face` rules from `design/theme/tokens.css`, ~97 KB total) or keep fontsource and let `vite-plugin-pwa` precache `woff2`. In `vite.config.ts`, make sure `workbox.globPatterns` includes `**/*.{js,css,html,svg,png,woff2}` so the fonts are in the precache and the first offline launch renders correctly. `font-display: swap` stays; add `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the Fraunces latin file to avoid a flash of fallback in the Today title.

**Accessibility checklist for the engineer:** keep all `aria-pressed` and focus rings (3 px `--accent`, 2 px offset, works on both themes); ring and charts need `role="img"` + sentence labels and a table alternative; do not remove the icon or word that accompanies each status colour; `--text-3` only for placeholders and disabled; re-run `contrast.py` whenever a token changes; test at 200% zoom (all sizes are px in the mockup, use rem in the port).
