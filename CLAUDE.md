# CLAUDE.md

LiftCycle: offline-first PWA (Vite + React 19 + TypeScript, Dexie/IndexedDB), hosted as a static site on GitHub Pages under `/liftcycle/`. There is no backend.

## Commands
- `npm test`: Vitest unit tests (engine and data layer; IndexedDB via `fake-indexeddb`).
- `npm run typecheck`: `tsc --noEmit`.
- `npm run build`: typecheck + Vite build (also generates the service worker).
- `npm run dev` / `npm run preview`.
Run `npm test` and `npm run build` before every commit.

## Architecture rules
- `src/engine/` is pure and deterministic: no DOM, `Date.now()`, randomness, storage or network. Pass time and ids in as arguments. Every rule change needs a unit test.
- `src/data/` owns persistence. Dexie schema changes need a new `this.version(n)` with a migration; bump `SCHEMA_VERSION` in `backup.ts` and keep `parseBackup` accepting older files.
- Migrations: every released backup schema keeps a fixture in `src/data/fixtures/backup-v<n>.json` and a test in `data.test.ts` that parses and imports it. On a schema bump, add `this.version(n).stores(...).upgrade(...)` in `db.ts`, upgrade older files in `parseBackup`, and add the new fixture; never edit old fixtures. New optional record fields (e.g. `LiftState.origin`) need no Dexie version but must tolerate their absence.
- Import/merge: merge recomputes lift state by replaying logs from each lift's `origin`; replace-import discards a session draft whose cycle is not active in the imported data.
- `src/ui/` holds React components only; call `src/data/app.ts` services rather than reaching into the engine and DB separately.
- Volume balancing (`src/engine/volume.ts`): when a cycle is generated with `priorities` (always from onboarding and reviews), every muscle the user wants to grow starts week 1 at the band floor and each priority muscle at floor + 2, and never with less than the other muscles (up to the band top). It is funded by trimming accessories of muscles that are ahead. The weekly total stays within 1.15x of the template (1.3x hard cap). Priorities come from the user (onboarding / Settings), pre-filled from weaknesses detected in imported history (`weaknessesFromImport`).
- Rebuild plan (`previewRebuild` / `applyRebuild` in `app.ts`): regenerates the active cycle from the current week with the current profile (and detected weaknesses when no priorities are set). It keeps logged sessions and lift states, replaces only sessions not yet done (new ids `<meso>-r<n>-w<w>d<d>`), and keeps replaced sessions in `meso.retired` so merge replay still finds them. Blocked while a session draft exists. Settings changes set `planStale`, which shows the "Rebuild your plan?" prompt.
- Equipment and library (`equipment.ts`, `exercises.ts`): machines are specific equipment ids (`m_leg_press`, `m_calf`, ...; `EQUIPMENT_GROUPS` drives the grouped checklist). The legacy single `machine` item is migrated by `migrateLegacyEquipment` (Dexie v3 upgrade, `parseBackup` for schema < 3, `sanitiseEquipment`): "machines" becomes every machine, a commercial gym gets everything. Exercise ids are stable (history refers to them); never rename or reuse one. Every variant of a movement shares a `movement` key and `substitute` tries that group first (own history, then loadable before bands/bodyweight, then the same load type, then library order). Smith, EZ-bar and hex-bar lifts use loadType `barbell`, so they stay strictly capped. `library.test.ts` checks reachability and per-setup muscle coverage.
- Exercise how-to (`howtoData.ts`, `howto.ts`): every exercise id needs cues (setup 2-3, execution 3-4, mistakes 1-2; tested), so adding an exercise means adding its cues. "Watch how" is a YouTube search link built from the name (no hard-coded video ids) and is hidden offline; the cues are bundled and work offline. The "New exercise. See how" prompt shows only when the exercise has no logged history.
- Warm-ups (`src/engine/warmup.ts`): the general warm-up (3-5 min cardio + 4-6 moves from the `MOBILITY` library, chosen by session muscles; `Settings.generalWarmup`, default on) is only ticked state on the draft (`Draft.warm`). Ramp-up sets (`rampSets`: 50% x 8, 70% x 5, 85% x 3 for compound barbell/dumbbell lifts, bar first when 50% is at or under the bar, fewer for light loads; one ~50% feel set for isolation and machine lifts) are logged only when ticked, as `LoggedSet` with `warmup: true`. Anything that counts work (e1RM, progression, volume, weakness, PRs, last loads, replay) must keep skipping `warmup` sets; a new consumer of `LoggedSession.sets` must filter them.
- Muscle group `core` (abs) exists for exercises like Cable Crunch but is not volume-tracked: it is not in `ALL_GROUPS`, so it has no weekly target, radar axis or review weakness.
- Layout: the app uses `viewport-fit=cover`; `.app` pads by `env(safe-area-inset-top)` and an opaque strip covers the status bar so content never scrolls under it.
- Loads are stored in kg. Display in kg (en-AU locale).
- Records use string ids (UUID) and an ISO `updatedAt` so imports can merge (newer wins).

## Safety rules (do not weaken without explicit sign-off)
- Hard caps in `progression.ts`: max engine load jump (+5% upper / +7.5% lower), applied STRICTLY: no prescribed jump may exceed it, not even the scheme's nominal step. When the smallest jump the equipment offers is bigger than the cap, hold the load and add reps (up to the extra-rep limit), then keep holding and show the "outgrown this weight" hint (Settings → Equipment), The cap also applies while a lift is calibrating whenever it has a baseline (entered or confirmed at onboarding, or from imported history). Only exception: a lift with no baseline at all, whose first estimates come from the user's own logged sets; it uses the looser calibration limit (`CALIBRATION_LOAD_CAP`, 1.5x the working load) until 3 estimates exist, e1RM trend cap per session, no progression on a pain-flagged exercise, novice +10% override block for the first 8 weeks, minimum load = empty bar.
- Small-accessory exception (user decision): non-main `isolation` exercises on dumbbells or a cable/machine stack (`takesSmallestStep` in `progression.ts`: curls, raises, flyes, extensions, pushdowns, face pulls, leg curls/extensions, calf raises) may take the smallest available load step past the % cap, but no more than max(25% of the current load, 2.5 kg) (`accessoryStep`), and only after the hold-and-add-reps path has maxed out; reps then reset to the bottom of the range. Barbell lifts, main lifts and every compound pattern (squat, hinge, presses, rows, pulls, lunges) stay strictly capped. Pain flags and deloads still block any jump. A bigger step than that holds the load. The "outgrown" hint shows for every lift that holds: strictly capped lifts, and accessories whose smallest step is over the limit.
- Onboarding must show the injury disclaimer and health check before any plan is created.
- User-facing copy stays in the fitness/wellness space: no diagnosis, treatment, injury-prevention or weight-loss claims (Australian Consumer Law and TGA).

## Conventions
- TypeScript strict; no unused locals. Small functions, named exports.
- Tests live next to code as `*.test.ts`.
- Branches: `claude/<topic>`; PRs into `main`; never push directly to `main` after the initial scaffold.
