# LiftCycle UX/UI Redesign Spec

Status: draft for engineering · Date: 2026-12-10 · Scope: whole app UI plus the equipment and increments engine/data change.

Mockups (open in a browser at 390 px wide; tap targets work): `design/mockups/index.html`
- `onboarding-equipment.html`: equipment and increments step
- `active-session.html`: set logging dock, RIR picker, plate maths, rest timer (tap "Log set"), swap sheet (tap "Swap"), light-day banner
- `cycle-overview.html`: week strip, deload, per-target "why"
- `progress.html`: e1RM chart, weekly sets vs target, balance radar
- `tokens.css` and `icons.js` are the reference implementation of the tokens and icon sprite.

---

## 0. Who and what, and what is wrong today

**User:** everyday gym-goer, 0 months to about 5 years of training, often a beginner. Phone in one hand, between sets, sweaty, maybe gloves, bright or dim gym. They want to be told what to lift, trust why, and log in seconds.

**Jobs:** (1) set up once, honestly, in under 3 minutes; (2) open the app at the gym and start today's session in one tap; (3) log each set in one tap if it went as planned; (4) see that they are getting stronger and balanced; (5) accept a better next cycle without needing to understand periodisation.

**Current state (screenshots at 390x844, taken from `npm run dev`):**
- Session rows overflow at 390 px: the "Done" button is clipped off-screen. Each set has two text inputs, a select, a checkbox and a button on one line; targets are 30-40 px.
- Logging uses `alert()` and `confirm()` for overrides, discards and errors.
- No rest timer, no plate maths, no swap UI, no visible light-day state (`prescribe()` supports `lightDay` but the UI does not show it).
- Progress is two tables; no charts, no volume, no balance.
- Tabs are text only (Today, Progress, Data); there is no cycle view and no settings.
- Onboarding never asks about equipment; the engine assumes a full commercial gym and fixed increments (`Exercise.increment`), so it can prescribe Leg Press to someone with a barbell at home, or 2 kg dumbbell jumps to someone whose rack goes up by 2.5 kg.
- Look: default system form styling; it reads as a form, not a fitness app.

---

## 1. Visual system

Principles: **big numbers, few words, one obvious action per screen**. Numbers are the hero (tabular figures, heavy weight). Colour carries state, never decoration. Cards on a soft background, generous radius, minimal borders.

### 1.1 Colour tokens

Defined on `:root`, overridden for dark under `@media (prefers-color-scheme: dark)` (guarded by `:root:not([data-theme="light"])`) and under `:root[data-theme="dark"]`, so a Settings theme override works. All text pairs meet AA (4.5:1 body, 3:1 large/UI); values checked against their surface.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | #F5F6F8 | #0D0F14 | page |
| `--surface` | #FFFFFF | #171A21 | cards, dock, tab bar |
| `--surface-2` | #EEF0F4 | #21252E | steppers, segmented controls, set rows |
| `--line` | #DCE0E7 | #2C313C | borders, grid lines |
| `--text` | #12151C | #F2F4F8 | primary text |
| `--text-2` | #535B6B | #A3ABBA | secondary text (7:1 / 7.6:1 on bg) |
| `--accent` / `--accent-ink` | #2F5BEA / #FFF | #7C9BFF / #0D0F14 | primary actions, current item, chart line |
| `--accent-soft` | #E4EBFF | #1F2A4D | selected chip/option fill |
| `--go` / `--go-soft` | #0E8A55 / #DDF3E8 | #3DD68C / #123224 | done sets, PRs, on-target, increases |
| `--warn` / `--warn-soft` | #9A5B00 / #FFF1D6 | #F5B94A / #3A2B10 | below target, override confirm |
| `--danger` / `--danger-soft` | #C2283A / #FCE3E6 | #FF6B7D / #3D1820 | pain flag, erase, errors |
| `--light` / `--light-soft` | #6B4FD8 / #ECE7FF | #B3A1FF / #2A2350 | light day and deload (recovery, a calm purple) |

Status colour is always paired with an icon or a word (never colour alone). Plate colours in plate maths follow the IWF/Australian convention (25 red, 20 blue, 15 yellow, 10 green, 5 white, 2.5 red-small, 1.25 grey) with the kg number printed in text beside them.

### 1.2 Type

Font: Inter (self-hosted woff2, subset Latin, `font-display: swap`; fall back to `system-ui`). Numbers always `font-variant-numeric: tabular-nums` (class `.num`).

| Style | Size / line / weight | Use |
|---|---|---|
| Display | 36/40/800, -0.02em | hero stats (e1RM) |
| Title 1 | 28/32/750 | screen titles |
| Title 2 | 20/25/700 | card titles, exercise name |
| Title 3 | 17/22/650 | section heads |
| Body | 16/23/400 | default (never smaller for input text: stops iOS zoom) |
| Secondary | 15/21/400 | descriptions |
| Caption / eyebrow | 13/18/600, uppercase eyebrow +0.04em | metadata |
| Stepper value | 26/28/750 | weight and reps in the dock |
| Timer | 44/48/800 | rest timer |
Support Dynamic Type / browser zoom to 200% without horizontal scroll (rem units, wrap, no fixed heights on text containers).

### 1.3 Spacing, radius, elevation
- 4 px base: 4, 8, 12, 16, 20, 24, 32, 40. Page gutter 16 px; card padding 16 px; gap between cards 12 px; section gap 20-24 px.
- Radius: 10 (small controls), 14 (buttons, set rows), 16 (cards), 24 (hero, sheets), pill for chips/badges.
- Elevation: light mode one soft shadow on cards (`--shadow`); dark mode no shadows, borders only. Docked bars get an upward shadow.
- Max content width 430 px, centred; on tablets/desktop the same column (this is a phone app).

### 1.4 Components (build in `src/ui/components/`)

| Component | Spec |
|---|---|
| **Button** | Heights: 52 (default), 64 (session primary "Log set"). Variants: primary (accent), secondary (surface-2), ghost (accent text), danger. Full-width in footers. Loading: spinner replaces icon, label stays, disabled. Focus: 3 px accent ring, 2 px offset. |
| **Card** | surface, 1 px line, radius 16, padding 16. Variants: `hero` (accent fill), `notice-light`, `notice-warn`, `notice-danger` (soft fill, icon left, bold first line). |
| **Chip / Toggle chip** | 44 px tall pill, `aria-pressed`. Selected = accent-soft fill + accent border. |
| **Option card (radio)** | 72 px min, icon tile 44 px, title + one-line description, `role="radio"` in a `radiogroup`, arrow keys move. |
| **Segmented control** | 52 px track, 44 px segments, `aria-pressed`; for 2-5 short options (units, dumbbell step, lift picker). |
| **Stepper (weight/reps)** | 64 px tall, minus and plus buttons 56x64, value centred (26 px). Weight step = the exercise's real next achievable load from the equipment profile (not a fixed 2.5). Long-press repeats after 400 ms at 8/s. Tap the value to type (numeric keypad, `inputMode="decimal"`). `aria-live="polite"` on value; button labels "Increase weight to 75 kg". Haptic tick (`navigator.vibrate(10)` where supported) on change. |
| **RIR picker** | Labelled "Reps left": 5 equal buttons 0, 1, 2, 3, 4+ (48 px, fills width). Pre-selected to the target. Selected = inverted (text on surface). First-run coach mark: "How many more good reps could you have done?" |
| **Set row** | 56 px; number dot (grey, accent outline when current, green tick when done), "72.5 kg × 6", reps-left meta. Tap a done row to edit (opens dock in edit mode); swipe left to delete with undo toast. |
| **Session dock** | Fixed bottom sheet with steppers, RIR picker and "Log set n" (64 px). Lives in the thumb zone. Replaced by the rest timer bar after logging. |
| **Rest timer bar** | Full-width bar on `--surface` with a top rule, countdown 44 px in `--accent` (no dark slab in light mode), buttons -30s, +30s, Skip (52 px). Default from the prescription (compounds 2-3 min, accessories 60-90 s). Vibrates and plays a short tone at 0 (respect a Settings toggle). Runs from a stored end timestamp so it survives backgrounding and tab kill. |
| **Plate maths** | Visual bar with plates drawn to scale per side, plus the text "20 + 5 + 1.25 per side" and bar weight. For dumbbells: "Two 30 kg dumbbells". For stacks: "Pin at 45 kg". If the target is not loadable, show the nearest loadable and say so. |
| **Bottom sheet** | Radius 24 top, drag handle, focus trapped, Esc/back closes, Cancel button at bottom. Replaces all `alert`/`confirm`. |
| **Toast** | Bottom, above dock, 4 s, with Undo where relevant. `role="status"`. |
| **Badge** | Pill 13 px/650: Light day, Deload, PR, Beginner, Below target. |
| **Progress bar / week strip** | 6 px bar; week strip = equal tiles with state (done tick, now, peak, deload dashed). |
| **Charts** | See 1.6. |
| **Empty state** | Icon (48 px, text-2), one-line title, one-line help, one action. |
| **Skeleton** | Surface-2 blocks matching layout; shown only if load > 150 ms (IndexedDB is usually instant). |

### 1.5 Icons
Lucide (ISC licence) via `lucide-react`, tree-shaken, 24 px, 2 px stroke, `currentColor`. Mockups use an inline sprite of the same shapes (`mockups/icons.js`). Tab icons: calendar (Today), refresh-cw (Cycle), line-chart (Progress), settings (Settings). Others: check, plus, minus, repeat (swap), info, timer, feather (light/deload), building/home/list (gym types), alert-triangle. Icons are decorative (`aria-hidden`) unless they are the only label, in which case the button gets `aria-label`.

### 1.6 Charts
- Library: hand-rolled SVG components (no dependency). The charts are simple (one line, horizontal bars, one radar), the bundle matters for a PWA, and we need full control of a11y and tokens. If more chart types arrive later, adopt `uPlot` (about 45 kB) for time series only.
- e1RM line: 3 px accent line, last point dotted, light-purple bands behind deload weeks, 3 horizontal gridlines, kg labels left, month labels bottom. Tap/drag shows a tooltip "12 Nov · 112.5 kg (from 95 × 6, 2 left)". Novice/calibrating data is drawn dashed and labelled "rough".
- Volume bars: one row per muscle, green band = target range for current goals, fill = sets this week; below range uses warn colour plus a "Below target" text.
- Balance radar: 9 muscle axes, dashed green polygon = 100% of target, filled accent polygon = actual. Always paired with the volume list (the radar is a summary; the list is the accessible source).
- Every chart has `role="img"` with a sentence `aria-label` and a "Show as table" toggle.

---

## 2. Information architecture and navigation

Principle: one calendar, two tracks (lifting and cardio), one place to see the cycle, one place to change the plan.

Bottom tab bar (64 px, icons + labels, safe-area aware), 4 tabs: **Today · Plan · Progress · Settings**.

| Tab | Contains |
|---|---|
| **Today** | What to do today as ordered session cards (lifting and cardio, equal weight, each with its own Start), a "Done for today / Next up" state, a "Review ready" card when the cycle ends, a 7-day strip linking to Plan, backup nudge |
| **Plan** | Cycle header and ring (with the cardio program position), review card when ready, the one shared week calendar (lifting and cardio, tap to move, warnings, weekly load once), a Lifting section (weeks, sessions, volume per muscle) and a Cardio section (this week's next session, program position, link suggestion, log a cardio session, history link), past cycles. Entry to **Plan settings** |
| **Progress** | A Strength \| Cardio switch. Strength: e1RM per lift, weekly sets vs target, balance radar, PRs, session history (10, then Show all). Cardio: weekly time and distance, longest run, Couch-to-5K progress, cardio history |
| **Settings** | Preferences (rest timers, warm-up, sound, cardio timer cues), Equipment and weights, Units, Appearance, Backup and data, Account, Add to Home Screen, Help, about and legal (tabs guide, disclaimer, privacy, glossary) |

**Plan settings** (`#/plan/settings`, a sub-screen of Plan) is the only home of plan inputs: goals, priority muscles, training days (count and lifting weekdays), session length, weekly time budget and the accessory-trim switch, the cardio program (change, rebuild) and cardio schedule (days, skip, repeat), a link to Equipment and weights, Rebuild plan and the cycle review entry (End cycle early and review). The "Your settings changed. Rebuild your plan?" notice on Today and Plan points here.

Full-screen flows (no tab bar): Onboarding, Active session, Session summary, End-of-cycle review, Import preview, the cardio timer. Active session is resumable: if a draft exists, Today shows a "Resume session" hero and a small pill appears above the tab bar on other tabs ("Session in progress · Resume"). Routing: a state machine in `App.tsx` plus a hash `#/<tab>[/<sub>]` (`parseRoute` in `src/ui/routes.ts`) so the back button and reload behave. The old routes still work and are rewritten in place: `#/cycle` is `#/plan`, `#/cycle/settings` is `#/plan/settings` and `#/runs` is `#/plan/cardio` (Plan scrolled to the Cardio section). `#/progress/cardio` opens Progress on Cardio.

---

## 3. Screen specs

Global states: **Loading** = skeleton after 150 ms. **Error** = inline notice card with a retry button and "Your data is safe on this device" (storage errors), never a raw message. **Offline** is the normal state; never show an offline warning. **Update available** = toast "New version ready · Refresh", never shown during a session.

### 3.1 Onboarding (7 steps, progress bar + "Step n of 7", Back top-left, primary button pinned at bottom)

1. **Welcome**: logo, one line ("A training plan that adjusts to you, week by week"), "Get started". Below: "Your data stays on this phone."
2. **Before you start** (safety, required by CLAUDE.md before any plan): disclaimer card (current text, tidied), one short notice ("Training carries a risk of injury. Stop if something hurts. Talk to a doctor first if you have a health condition."), acceptance checkbox (44 px row). There are no health questions. Continue is enabled once acceptance is ticked.
3. **Goals**: 5 preset option cards with icon (Build muscle, Get strong, Get fit, Lean out, Balanced). "Mix my own" expands 4 sliders with live % and a stacked bar showing the blend. Default: none selected, Continue disabled until one is picked. Helper: "Pick what matters most. You can change this at each review."
4. **Equipment** (new; mockup `onboarding-equipment.html`):
   - Gym type radio cards: Commercial gym (preset all equipment), Home gym (opens checklist with barbell, rack, flat bench, dumbbells, bodyweight pre-ticked), Custom list (empty checklist).
   - Checklist toggle chips (2 columns, 56 px): Barbell + plates, Squat rack / stands, Flat bench, Adjustable bench, Dumbbells (fixed or adjustable), Cable / pulley, Machines (leg press, leg curl/extension, chest press), Pull-up bar, Resistance bands, Bodyweight (always on, not removable).
   - Weight steps card (pre-filled with sensible AU defaults; "Typical for AU gyms" badge):
     - Smallest plate pair: 0.5 / 1 / 1.25 / 2.5 / 5 kg, live text "Smallest barbell jump: 2.5 kg". Bar weight: 20 kg default, editable (15 kg, 10 kg, custom).
     - Dumbbell step: 1 / 2 / 2.5 / 5 kg, plus heaviest pair (number stepper). Defaults: commercial = a realistic uneven rack, 1 kg steps to 10 kg then 2.5 kg steps to a 50 kg heaviest pair (stored as the explicit list); home = 2 kg steps to 20 kg. Advanced: "My dumbbells aren't evenly spaced" opens a list editor (e.g. 2, 4, 6, 8, 10, 12.5, 15...). `snapLoad` only ever returns a dumbbell in the list.
     - Machine/cable stack step: 2.5 / 5 / 7 / Other (stepper), plus optional max stack. Defaults: commercial 2.5 kg, home 5 kg.
     - Microplates toggle: adds 0.25 and 0.5 kg pairs.
     - Only show the controls for equipment that is ticked.
   - States: commercial (checklist hidden, defaults); home/custom (checklist shown); **too little kit** (no barbell, no dumbbells, no machines): warn notice "With bodyweight and bands only, we'll build a bodyweight plan. Strength tracking is limited." and Continue still allowed; **validation**: heaviest dumbbell must be ≥ step; inline error under field.
   - Copy: "We only plan exercises and weights you can actually do with your kit."
5. **About you**: experience (option cards: Just starting, Under 6 months, 6-12 months, 1-3 years, 3+ years), days per week (segmented 2-6), session length (segmented 45 / 60 / 75 / 90 min), bodyweight (optional stepper). Novice note card when applicable.
6. **Starting point (baseline)**: three option cards: "I know a recent set" (per main lift: weight stepper and reps stepper, 1-12 reps, implausible input warning e.g. > 2.5x bodyweight squat: "That's a big number. Double-check it's kg and a set you did recently."), "Test it in my first sessions" (guided rep-max test to about 2 reps left, never a true 1RM for novices; explained), "Start light and learn" (calibration; default for novices). Only lifts the equipment allows are listed (e.g. Goblet Squat instead of Back Squat with no rack).
7. **Your plan**: loading state "Building your plan…" (min 600 ms, with three animated ticks: goals, equipment, weights). Success: cycle preview card (model name in plain words, weeks, days, first session exercises), then backup/install card (iOS: "Share, then Add to Home Screen"; others: install button; persistent storage request). "Start training" goes to Today. Error: "Couldn't save your plan. Nothing was lost; try again." with retry.

### 3.2 Today
- **Sessions as cards**: the day's work is a list of equal cards in order, each with an icon, eyebrow, title, meta and its own Start: the lifting session and the next cardio session. A run-only day leads with the run; otherwise lifting leads (on a shared day, lift first). A card whose work is logged today becomes a "Done" card.
- **Done for today / Next up**: when everything planned today is logged, a "Done for today" card says what is next ("Next up: Sat: Run · Week 1 · Run 3"), and anything not done sits under "Next up" with "Start early".
- **Review ready**: when the cycle ends, a "Review ready" hero with "See your review" (the review covers cardio too).
- Day names come from one place (`src/ui/dayName.ts`: Lower body, Upper body, Full body); calendar chips and titles agree.
- **Ready (lifting card)**: eyebrow "Lifting · Week 4 · Day 2", title "Lower body", meta "4 exercises · about 45 min". Exercise preview list (name, sets × reps, weight, small "+2.5" in green when up). Readiness check: "How are you feeling?" 5 emoji-free faces as a 1-5 segmented control (Rough, Low, OK, Good, Great). Choosing 1-2 shows the light-day notice ("We'll drop a set and leave an extra rep in the tank"). Primary "Start session" (64 px, pinned above the tab bar).
- **Resume**: hero "Session in progress · 6 of 15 sets" with Resume, plus Discard (sheet confirm).
- **Deload week**: purple notice and Deload badge on the hero.
- **Rest day / no sessions scheduled today**: this app is sequence-based, so Today always shows the next session; add "Last trained 2 days ago" line. Missed sessions: no guilt; "Pick up where you left off."
- **Test day**: badge "Test day", copy explaining the rep-max test and safety (spotter/safety bars).
- **Cycle complete**: hero "Cycle 2 done. Nice work." with "See your review" primary.
- **Empty (no cycle)**: only reachable after import errors; "No active plan" + "Start a new cycle".
- Backup nudge card if last backup > 14 days or never (dismissable for 7 days). Hidden once the training is stored in the user's account; its copy says "stored only on this phone" only when that is true.

### 3.3 Active session (mockup `active-session.html`)
Layout top to bottom: header (back = pause, week/day, elapsed time, Light day badge), horizontal exercise pills (done = green tick, current outlined; tap to jump), light-day banner when on, exercise card (name, set n of N, rest guidance, Target / Reps / Effort as three big stats, Swap button, "Why 72.5 kg?" disclosure), plate maths card, set list, pain link. Fixed **dock** at the bottom with weight stepper, reps stepper, RIR picker and "Log set n".

- **One-tap logging**: the dock is pre-filled with the prescription, so "Log set" alone records "as prescribed". Adjusting is 1-2 taps on +/-.
- **After logging**: set row turns green, dock is replaced by the rest timer bar; when the timer ends or is skipped, the dock returns with the next set. After the last set of an exercise, auto-advance to the next exercise pill with a 1 s slide.
- **Autoregulation**: if `autoregulate` returns `down`, a warn-soft inline note under the exercise card: "That was harder than planned. Next sets drop to 70 kg." with Undo. `offer_up`: go-soft note "Felt easy. Use 75 kg for the rest?" [Use 75 kg] [Keep 72.5].
- **Override** (replace alert/confirm): within ±10% just log; above: bottom sheet "That's 15% over today's target. Log it anyway?" [Log it] [Use 72.5 kg]; hard-capped (`blocked`): sheet with the message and only "Use 72.5 kg".
- **Pain flag**: "Flag pain" link opens sheet: "Something hurt?" options: "Log this set and flag it" / "Stop this exercise for today". Copy: "This lift won't get heavier until it feels fine. If pain persists, see a health professional." Danger-coloured flag icon on that set row.
- **Swap**: sheet lists alternatives from `alternativesFor(exerciseId, equipment)` (same primary muscle, sorted by similarity), each with equipment and starting load; incompatible ones listed as hidden with the reason. Choose "Today only" or "For the rest of this cycle" (second sheet step, default today only). Empty state: "No alternatives with your equipment. Edit equipment in Settings."
- **Light day**: purple badge in header, banner at top, set count reduced, target RIR +1 (matches `prescribe(..., { lightDay })`: -1 set, +1 RIR).
- **Deload**: same treatment with "Deload" badge and "half the sets, lighter weight".
- **Warm-ups**: collapsible "Warm-up sets" row above working sets for main lifts (bar × 10, 50% × 5, 70% × 3, 85% × 1), each with its own plate maths, not logged by default.
- **Finish**: "Finish" in header overflow and a "Finish session" button after the last exercise. Skipped sets: sheet "3 sets not logged. Finish anyway?" Saving state on the button; error: toast "Couldn't save. Your sets are kept; try again." (draft untouched).
- **Resume after tab kill**: draft restored, timer recomputed from stored end time.
- **Session summary** (full screen): "Session done" title, duration, total sets, PR cards (go badge "New best: Squat e1RM 117.5 kg"), "below target" list in neutral tone, "Saved on this phone" tick, Done.

### 3.4 Plan tab (replaces Cycle overview; mockup `cycle-overview.html`)
Order: header and ring, review card (when ready), notices, the one week calendar, Lifting section, Cardio section, past cycles.
- Hero: cycle number, goals blend, "Week 4 of 6", phase name in plain words (e.g. Building / Heavier / Peak / Deload), sessions done, week strip (tap a week to view it).
- Deload notice explains when and why.
- Day cards (accordion): done/next/upcoming. Expanded: each exercise with sets × reps, weight, change vs last week (+2.5 green, "same", or -5 with reason), and a one-line **why** generated from `PlannedExercise.reasons` and the prescription (rewrite engine reasons into plain sentences; see Copy). Tap an exercise for detail sheet: last 3 sessions, e1RM, equipment variant, Swap for cycle.
- Future weeks: weights shown as "about 87.5 kg" (estimates until earlier weeks are done).
- States: calibration week ("Weights firm up after your first sessions"); novice LP ("Add 2.5 kg each session while reps are hit"); block phase label; peak/test week badge; cycle complete (link to review); loading skeleton; error card.
- Review: a "Review ready" card under the header when the cycle is complete. Ending a cycle early is in Plan settings (confirm sheet).
- Per-exercise rationale ("why this weight") is in the exercise detail sheet, not printed in every row.
- Cardio section: next session hero (ring, phases, target effort, reasons) with Start, the program position, an "imported run" link suggestion (imported runs never move the program on by themselves; one tap links one), "Log a cardio session", this week's totals and a "Cardio history" link to Progress.

### 3.5 End-of-cycle review
Full-screen, 4 steps:
1. **Report card**: e1RM change per lift (mini sparklines), adherence ("16 of 18 sessions"), sets per muscle vs target (same volume bars), retention for lean-out goal.
2. **What we found**: weaknesses ranked by goal priority (from `Weakness`), each card: plain title ("Hamstrings got less work than your goals need"), evidence line ("6 sets a week vs 10-16 target"), confidence shown as "Likely / Possible" text, not a number. Empty state: "No weak spots this time. We'll keep building."
3. **Next cycle changes**: diff list from `CycleChange[]`, each row: change ("Add 1 set of Leg Curl"), reason ("Hamstrings were below target"), and a toggle (on by default) plus "Edit" (e.g. pick a different exercise, equipment-filtered). Graduation notice ("Squat and bench move to the full model: weights now follow your estimated max"). Goal check-in: "Still want to Build muscle 60 / Get strong 40?" [Keep] [Change].
   - States: change cannot fit (day full): "Couldn't fit Calf Raise; replace something?"; equipment change since last cycle: changes re-filtered and noted.
4. **Confirm**: summary + "Start cycle 3"; then backup nudge card ("Good time to back up").
Loading: "Reviewing your cycle…" Error: retry; nothing is applied until confirm.

### 3.6 Progress (mockup `progress.html`)
- A Strength | Cardio switch under the title. A cardio-only user lands on Cardio. Cardio shows weekly time and distance, the longest continuous run, Couch-to-5K progress and the cardio history (tap to edit or link to a program run).
- Lift picker (segmented, only lifts trained). e1RM card: display number, change badge over the period, line chart, "Estimated from your sets. It's not a tested max."
- Weekly sets per muscle with target bands, week picker (this week / last 4 weeks avg).
- Balance radar + "Show as list".
- PR list and session history (tap to see sets, edit or delete with undo).
- States: **empty** (no sessions): "Log your first session to see progress here" + Go to Today; **insufficient data** (< 3 data points): show points, no line, "A trend needs about 3 sessions"; **novice/rough**: dashed line with "rough" label; **stall**: notice "Bench hasn't moved in 3 weeks. Your review will suggest a fix."; **lean out**: "Strength kept: 98%" retention card.

### 3.7 Settings and data
Grouped list (56 px rows, chevrons):
- **Preferences**: Rest timer defaults, general warm-up, Sounds and vibration, cardio timer cues. (Goals, Training days and Session length moved to Plan settings; see section 2.)
- **Equipment and weights**: same editor as onboarding step 4. On save, if the active cycle contains now-impossible exercises: sheet "2 exercises need your old equipment. Swap them for the rest of this cycle?" [Swap] [Keep for now]. Loads re-snap to new increments from the next session.
- **Units**: kg (default) / lb segmented; storage stays kg (convert at display; lb plate sets need their own increments preset).
- **Appearance**: System / Light / Dark.
- **Backup and data**: last backup date (warn colour if > 30 days), Export backup (JSON; uses Web Share on mobile), Export sets (CSV), Import backup (file picker, then **import preview**: counts, date range, "Merge (newer wins)" vs "Replace", conflicts count; errors: corrupt file, newer schema "Update the app first", wrong app), Protected storage status + Turn on, Erase all data (danger; type ERASE to confirm).
- **Help, about and legal**: a one-line guide to each tab, disclaimer, privacy (plain providers line), glossary (RIR, e1RM, deload, set, rep, light day, cycle, cycle review, plan, cardio program, weekly load), version.

---

## 4. Copy guidelines (plain Australian English)

- Second person, short sentences, active voice, Australian spelling (program, colour, personalise, kilo). Sentence case everywhere. No exclamation marks except PRs ("New best!").
- Say the thing: "Weight goes up 2.5 kg" not "Progressive overload applied". Translate engine terms: RIR → "reps left" (glossary links "RIR"), e1RM → "estimated max", mesocycle → "cycle", deload → "deload (easy week)" on first use, DUP/block → "Heavy, medium and light days" / "Building", "Heavier", "Peak".
- Rewrite engine reason strings to sentences: "Deload: half the sets, lighter load" → "Easy week: half the sets and a bit lighter so you recover." Keep the mapping in `src/ui/copy.ts`, not the engine.
- Errors: what happened + that data is safe + what to do. Never blame.
- Numbers: "72.5 kg", "3 × 8", "8-12 reps" (en dash in UI), en-AU locale formatting.
- No medical, injury-prevention, treatment or weight-loss claims (ACL, TGA). Say "train", "stronger", "feel"; never "prevent injury", "rehab", "burn fat", "cure".
- **Safety and disclaimer placement**: onboarding step 2 (full disclaimer + acknowledgement, blocking); Settings, About and legal (full text); pain-flag sheet (see a health professional line); test day and heavy singles (spotter / safety bars line); override sheet above 10%; red-flag notice persists as a small warn row on Today until cleared. Never hide the disclaimer behind more than one tap.

---

## 5. Accessibility (WCAG 2.2 AA)

- Contrast: tokens above meet AA in both themes; verify with axe in CI (`@axe-core/playwright` smoke test on each screen).
- Targets ≥ 44x44 px everywhere; session controls 48-64 px with ≥ 8 px gaps (sweaty hands, gloves). Primary session action in the bottom 40% of the screen.
- Mid-set usability: no small text inputs required to log; no swipes required (swipe actions also exist as buttons); no time-limited prompts; undo for every destructive or logging action; screen stays awake during a session (Wake Lock API, released on finish/background); accidental double-tap protection on "Log set" (ignore repeat within 600 ms).
- Keyboard: all controls reachable, visible 3 px focus ring, sheets trap focus and return it, Esc closes. Radio groups use arrow keys.
- Screen readers: semantic headings per screen; stepper values `aria-live="polite"`; rest timer announces only at 10 s and 0 (not every second); charts have text alternatives and a table view; status never by colour alone.
- Motion: respect `prefers-reduced-motion` (no slide/auto-advance animation).
- Zoom to 200% and text spacing overrides without loss; landscape supported.
- Language `lang="en-AU"`.

---

## 6. Engine and data changes: equipment and increments

### 6.1 Types (`src/engine/types.ts`)
```ts
export type Equipment = 'barbell' | 'rack' | 'flat_bench' | 'adj_bench' | 'dumbbell'
  | 'cable' | 'machine' | 'pullup_bar' | 'band' | 'bodyweight';
export type GymType = 'commercial' | 'home' | 'custom';

export interface EquipmentProfile {
  gymType: GymType;
  available: Equipment[];            // 'bodyweight' always present
  barWeight: number;                 // kg, default 20
  plates: number[];                  // single-plate sizes available (kg), e.g. [25,20,15,10,5,2.5,1.25]
  microplates: boolean;              // adds 0.5 and 0.25
  dumbbells: { step: number; max: number; custom?: number[] }; // explicit list wins
  stackStep: number;                 // machine/cable increment, kg
  stackMax?: number;
}

// Exercise gains:
requires: Equipment[][];             // any-of groups, e.g. [['barbell','rack']]
loadType: 'barbell' | 'dumbbell' | 'stack' | 'bodyweight' | 'band';
pattern: 'squat' | 'hinge' | 'h_push' | 'v_push' | 'h_pull' | 'v_pull' | 'lunge' | 'isolation';
// `increment` stays as a fallback only.
Profile.equipment?: EquipmentProfile;  // optional; absent = commercial defaults
```
### 6.2 New pure module `src/engine/equipment.ts`
- `DEFAULT_EQUIPMENT` (commercial) and `HOME_DEFAULT`.
- `canDo(ex, eq): boolean` (any `requires` group fully in `available`).
- `loadableLoads(ex, eq): number[] | (x) => number` and `snapLoad(ex, eq, target, mode: 'round'|'floor'): number`: barbell = bar + 2 × achievable plate sums (smallest jump = 2 × smallest plate); dumbbell = nearest value in the dumbbell list, capped at max; stack = multiples of `stackStep` capped at `stackMax`; bodyweight/band = 0 (progress via reps).
- `nextLoad(ex, eq, load, dir)`: next achievable up/down (used by UI steppers).
- `plateBreakdown(eq, total): { perSide: number[]; achieved: number }` (greedy over sorted plates with microplates; return achieved if not exact).
- `alternativesFor(exId, eq, exclude?)`: same `pattern` and same primary muscle, `canDo`, ranked by muscle overlap.
- `substitute(exId, eq)`: first alternative, used by the generator.

### 6.3 Engine call sites
- `exercises.ts`: add `requires`, `loadType`, `pattern` to all exercises; expand the library with equipment-coverage alternatives: DB bench press, goblet squat, DB RDL, DB OHP (exists), push-up, inverted row, pull-up/chin-up, band pull-apart, band row, bodyweight split squat, single-leg hip thrust, machine chest press, cable row, Smith squat (optional). Target about 40 now, about 80 per plan later.
- `cycle.ts` `buildDays`/`generateMesocycle`: take `equipment`; map each template id through `canDo ? id : substitute(id)`; drop with a `CycleChange`-style note if no substitute; bump `ENGINE_VERSION` to 1.1.0.
- `progression.ts`: replace `roundLoad/floorLoad(x, ex.increment)` and `atLeastMin` with `snapLoad(ex, eq, x, mode)`; minimum load = bar weight (barbell) or lightest dumbbell. Safety caps are **strict** (user decision, Dec 2026): no engine-prescribed jump may exceed +5% (upper) / +7.5% (lower) per session, including the scheme's nominal step (so a 40 kg press does not go to 42.5 kg). When the smallest achievable jump exceeds the cap (e.g. 5 kg on a 40 kg squat = 12.5%), **do not jump**: hold the load and add reps up to the extra-rep limit with the reason "Your smallest jump is 5 kg; adding reps first." Once reps are maxed, keep holding and show the hint "You've outgrown this weight. Smaller dumbbells or plates (e.g. microplates) let you keep progressing." with a link to Settings → Equipment (on Today and in the session). **Exception for small accessories** (user decision): single-joint (`isolation`) non-main exercises on dumbbells or a cable/machine stack (curls, raises, flyes, extensions, pushdowns, face pulls, leg curls/extensions, calf raises) take the smallest available step once the extra reps are maxed, even past the cap (e.g. 5 → 6 kg curl, 12.5 → 15 kg lateral raise), and restart at the bottom of the rep range. The step is limited to max(25% of the current load, 2.5 kg): a bigger one (e.g. a 10 kg curl with only a 20 kg dumbbell next, or a light calf raise on a 10 kg stack step) holds the load and shows the outgrown hint suggesting smaller dumbbells or plates. Barbell, main and compound lifts stay strict (a 40 kg squat with 45 kg next stays held). Pain flags and deloads block the jump; the outgrown hint is shown for strictly capped lifts and for accessories held by the step limit.
- `autoregulate`, `checkOverride`: snap via equipment.
- `nextCycle.ts` / `weakness.ts`: `ACCESSORY_FOR` becomes a ranked list per muscle filtered by `canDo`.
- All functions take `eq` as an argument (engine stays pure); `app.ts` loads it from the profile and passes it.
- Tests: `equipment.test.ts` (canDo, snapLoad per load type, plate breakdown incl. microplates, unreachable target), plus cases in `cycle.test.ts` (home gym never gets leg press/pulldown) and `progression.test.ts` (big-jump falls back to reps; caps still hold).

### 6.4 Data model and migration
- Profile is a kv record, so `equipment` is a new optional field; absent → `DEFAULT_EQUIPMENT` at read time (`getEquipment(profile)` in `app.ts`). Per CLAUDE.md, optional fields need no Dexie version, **but** we bump the backup schema because import of a v2 file into an old app must be rejected and we add new exercise ids.
- `backup.ts`: `SCHEMA_VERSION = 2`; `parseBackup` upgrades v1 by setting `profile.equipment = DEFAULT_EQUIPMENT` (so v1 users keep identical behaviour) and leaving mesocycles untouched.
- `db.ts`: `this.version(2).stores({...same...}).upgrade(tx => set profile.equipment default if missing)`; also add `kv` key `settings` (`units`, `theme`, `restDefaults`, `sound`) with defaults.
- Add fixture `src/data/fixtures/backup-v2.json` and tests: v1 parses → equipment defaulted; v2 round-trips; v3 rejected.
- `Mesocycle` gains optional `equipmentSnapshot?: EquipmentProfile` (hash of the profile used) so the review can tell if equipment changed.
- Session draft gains `restEndsAt?: string`, `swapsToday?` and `swapsCycle?: Record<string,string>`. `LoggedSession` gains optional `deload`, `swaps` (both scopes, planned id -> done id) and an `equipment` snapshot so merge replay reproduces the session (older logs fall back to the planned session and current equipment).

---

## 7. Prioritised implementation breakdown

| # | Task | Files | Notes |
|---|---|---|---|
| P0-1 | Equipment engine module + tests | `src/engine/equipment.ts` (new), `equipment.test.ts`, `types.ts`, `exercises.ts`, `index.ts` | Pure; snapLoad, plateBreakdown, canDo, alternativesFor; library tags |
| P0-2 | Wire equipment into generation and progression | `cycle.ts`, `progression.ts`, `nextCycle.ts`, `weakness.ts`, tests | Substitution, snapping, big-jump → reps rule; ENGINE_VERSION 1.1.0 |
| P0-3 | Schema v2 migration | `db.ts`, `backup.ts`, `app.ts`, `fixtures/backup-v2.json`, `data.test.ts` | Default equipment for v1; settings kv |
| P0-4 | Design tokens, base styles, Inter, components | `src/styles.css` → `src/ui/tokens.css` + component CSS, `src/ui/components/*` (Button, Card, Chip, Segmented, OptionCard, Stepper, RirPicker, Sheet, Toast, Badge, Skeleton, EmptyState) | Copy from `design/mockups/tokens.css`; add `lucide-react` |
| P0-5 | Active session rebuild | `src/ui/Session.tsx` → `src/ui/session/{Session,Dock,RestTimer,PlateMath,SwapSheet,SetRow}.tsx` | Removes alert/confirm; wake lock; timer from timestamp |
| P0-6 | Onboarding rebuild incl. equipment step | `src/ui/Onboarding.tsx` → `src/ui/onboarding/*`, `src/data/app.ts` (`onboard` takes equipment) | 7 steps; baseline lifts filtered by equipment |
| P1-7 | Navigation: 4 tabs, hash routing, resume pill | `src/App.tsx`, `src/ui/TabBar.tsx` | |
| P1-8 | Today redesign + readiness/light day | `src/ui/Today.tsx` | Pass `lightDay` to `prescribeSession` |
| P1-9 | Cycle overview (new) | `src/ui/Cycle.tsx`, `src/ui/copy.ts` (reason → sentence) | |
| P1-10 | Charts + Progress | `src/ui/charts/{LineChart,VolumeBars,Radar}.tsx`, `src/ui/Progress.tsx`, `src/data/app.ts` (weekly sets per muscle, targets from `goals.ts`) | Hand-rolled SVG, table fallback |
| P1-11 | Settings and data (equipment editor, units, theme, backup, import preview) | `src/ui/Settings.tsx`, `src/ui/DataScreen.tsx` (fold in), `src/data/app.ts` (`updateEquipment` + re-swap active cycle) | |
| P2-12 | End-of-cycle review redesign | `src/ui/Review.tsx` | Stepper flow, per-change toggles and edit |
| P2-13 | Session summary + PR detection | `src/ui/session/Summary.tsx`, `src/data/app.ts` | |
| P2-14 | Units (lb) display layer | `src/ui/util.ts` | Storage stays kg |
| P2-15 | a11y and visual QA | `e2e/` Playwright + `@axe-core/playwright` (dev deps) | 390x844 screenshots per screen, light/dark |

Libraries: `lucide-react` (icons), Inter via `@fontsource-variable/inter` (self-hosted, offline), no chart library (SVG components), dev-only `@playwright/test` + `@axe-core/playwright`. No state or UI framework added.

Definition of done per screen: all states in section 3 implemented, matches tokens, axe clean, 390 px screenshots light and dark reviewed against this spec.

## Addendum: exercises added after the first FitRPG import (Dec 2026)

Incline Bench Press (barbell, `h_push`, compound: strictly capped), Cable Crossover Fly, Low-to-High Cable Fly, Cable Rope Hammer Curl and Cable Crunch (cable `isolation`: small-accessory step rule), plus a bodyweight Crunch as Cable Crunch's no-cable alternative. All are `main: false`, mapped by the Iron Ledger importer and offered as swap alternatives by primary muscle. Cable Crunch and Crunch train `core`, which is not volume-tracked. Re-importing an export adds sets the library could not match before to the same log ids (no duplicates).

## Addendum: plan fixes after live feedback (Dec 2026)

- **Equipment step.** Every preset (Commercial, Home, Custom) opens the full checklist, pre-filled and editable. "Not included: …" lists every unticked item, each with an "I have …" button. Home pre-ticks barbell, rack, flat bench and dumbbells and asks about machines and cables. Custom starts from the current ticks; it no longer resets to bodyweight only. Labels: "Machines (leg press, leg curl, pec deck)", "Cable / pulley station".
- **Equipment variants.** Exercises carry a `movement` key (lateral raise, curl, leg curl, leg extension, calf raise, incline press, triceps extension, fly, …) with DB / cable / machine / barbell / band variants. Substitution tries the same movement on available kit first (Lateral Raise → Cable Lateral Raise) and only then a different movement.
- **Usual variants.** The generator prefers the variants in the user's history (imported FitRPG exercises at onboarding; lifts with history at each new cycle). Reason: "Your usual variant of …". The importer maps variants exactly (e.g. "Cable lateral raise" → Cable Lateral Raise).
- **Swap notes (Plan tab).** Each equipment swap shows "X swapped for Y", "Needs: <item>", and an "I have this: restore" button. The button adds the item to the profile and restores every substitution the new kit allows in the remaining sessions. Equipment itself is edited in Settings, linked from Plan settings.
- **Weekly volume per muscle (Plan tab, onboarding).** Week-1 hard sets per tracked muscle (primary 1, secondary 0.5) as VolumeBars against the goal band, with a one-line why for each emphasised muscle (extra sets from the last review, added exercises, above or below the band, and the volume-ramp week).
- **Onboarding step 8, "Your plan explained".** Goals → split (day focus), weekly volume vs band, how progression works (strict cap, reps first when the step is too big), and when the deload falls.
- **Reps while held.** When extra reps are added, the target shows as one number ("3 × 16") with the note "+3 reps while the weight holds", not a widened range.

## Addendum: weakness-first plans (Dec 2026)

- **First cycle uses history.** With imported history, weakness detection (volume per muscle, imbalance, strength ratios, stalls) runs before the first cycle. Muscle-level evidence ranks above ratios, and ratios above stalls. The top three muscles pre-select the priority picker.
- **Priority muscles.** Onboarding (starting-point step) and Settings → Training ask "What do you want to bring up?" (up to 3; history suggestions are marked with a dot). Priorities feed both the first cycle and every next cycle.
- **Volume balancer.** In week 1 no muscle the user wants to grow sits below the band floor, and each priority starts at or above floor + 2 and at least level with every other muscle (up to the band top). The volume ramp builds up from there. Sets come from accessories of muscles that are ahead, and the weekly total stays within 1.15x of the template plan (hard cap 1.3x). Very short plans (2 days) can hit the hard cap before every floor is met.
- **Explained.** The weekly-volume card marks priority muscles ("Priority" badge; "Priority: +N sets vs maintenance (floor)"), notes "½ set = muscle worked secondarily", and toggles between week 1 and the peak week.

## Addendum: Rebuild plan (Dec 2026)

- **Entry points:** Plan settings ("Rebuild plan"), and after changing goals, days, equipment or priority muscles a notice "Your settings changed. Rebuild your plan?" on Today and Plan (opening Plan settings) until the plan is rebuilt.
- **What it does:** it regenerates the active cycle with the current goals, days, equipment and priority muscles. With no priorities set, it uses weaknesses detected from all logs, imported history included. Logged sessions, estimated maxes and working weights are kept; only sessions not yet done are replaced.
- **Position (decision):** the user keeps their place. The rebuild starts in the current week, so progression stays continuous and the deload still falls at the end of the cycle. A "fresh cycle from week 1" would repeat the easiest weeks and push the deload out; anyone who wants a fresh start can end the cycle and run the review.
- **Preview:** weekly sets per muscle before → after for a whole week (the current one, or the next if this week is part done), plus exercises added and removed. Then confirm.
- **Blocked** while a session is in progress (its sets would otherwise be saved against a plan that changed under them). The check repeats on confirm.
- **Sync:** replaced sessions are kept on the cycle as `retired`, so a session logged on another device before the rebuild still replays after a merge.


## Addendum: Information architecture restructure (Dec 2026)

From the UX review: Cardio had been added as a parallel mini-app (its own calendar, load meter, schedule editor and history, mirrored onto Today and Cycle), and plan inputs were spread over five places. The app is now four tabs, **Today · Plan · Progress · Settings** (section 2).

- **Plan replaces Cycle and Cardio.** One week calendar for both tracks, the weekly load shown once, a Lifting section and a Cardio section. No engine or schema changes: only composition, routes and copy.
- **Plan settings** is the only place that defines the plan (section 2). Settings keeps preferences, equipment, backup and data, account, about and help.
- **Cardio schedule** (not "Run schedule") edits sessions a week and cardio days only. Lifting weekdays are set in Plan settings, next to training days.
- **Review** covers cardio (sessions, time, longest run, distance) and is surfaced as a card on Today and Plan when ready.
- **Not done** (in the review, deliberately): the program is not advanced from imported runs (a one-tap link suggestion instead); no "I'm already on week N" shortcut; the session summary has no "Next up" line (Today carries it); the review at 0 sessions still shows a zero report.
