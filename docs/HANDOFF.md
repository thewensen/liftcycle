# LiftCycle handoff (read this first in a new session)

Live at https://thewensen.github.io/liftcycle/ (GitHub Pages, deploys on every merge to `main`). Conventions and the data/migration notes are in `CLAUDE.md`. Plans live in the aios repo (`plans/`): `training-app-plan.md`, `supabase-accounts-plan.md`, `cardio-scope.md`.

## What is built and live
Periodised lifting engine (goals, double progression with rep ranges, strict caps, accessory step rule, deloads, weakness-first plans, priority muscles, Rebuild plan), equipment and plate inventory, 123 exercises with how-to guides, warm-ups, day picker, backfill from imported history, FitRPG/Iron Ledger importer (lifting, runs, cardio), Cardio tab (Couch-to-5K, base/5K/10K plans, incline walk, cycling, link-to-program-run, shared calendar, time-budget trims), Cadence theme and logo (option A), Add-to-Home-Screen sheet, health questions removed (injury notice kept).

## Since the first handoff (Dec 2026)
Accounts and cloud sync (Supabase, migrations 0001–0002 run; 0003 needed for custom exercises and locations), 4-tab IA (Today, Plan, Progress, Settings), self-checking plan generator (`src/engine/audit.ts`, session construction rules in aios `plans/session-construction-rules.md`), hybrid overload display (aim reps + range), smart starting loads, cardio engine and calendar. In review at handoff: PR #44 (custom plan, Quick workout, custom exercises, schema v7).

## Open items
- Supabase accounts: plan written, paused by the user. Open decisions: new Sydney project vs reuse FitRPG's; sign-in methods; free vs Pro; what to sync; analytics (the plan's JSON `records` table needs a flattened analytics layer).
- Cardio follow-ups: drag-to-move, apply recovery-week alignment, Endurance share in the goal mix, couch-to-5K weeks 5–8 unverified.
- Known edge cases: older backup resets run schedule; no test for a hard session moved onto a heavy-legs day; trims count already-logged sessions.

## Working agreement
See the Workflow section in `CLAUDE.md`. The user wants short replies and token-efficient delegation.
