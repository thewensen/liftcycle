# LiftCycle handoff (read this first in a new session)

Live at https://thewensen.github.io/liftcycle/ (GitHub Pages, deploys on every merge to `main`). Conventions and the data/migration notes are in `CLAUDE.md`. Plans live in the aios repo (`plans/`): `training-app-plan.md`, `supabase-accounts-plan.md`, `cardio-scope.md`.

## What is built and live
Periodised lifting engine (goals, double progression with rep ranges, strict caps, accessory step rule, deloads, weakness-first plans, priority muscles, Rebuild plan), equipment and plate inventory, 123 exercises with how-to guides, warm-ups, day picker, backfill from imported history, FitRPG/Iron Ledger importer (lifting, runs, cardio), Cardio tab (Couch-to-5K, base/5K/10K plans, incline walk, cycling, link-to-program-run, shared calendar, time-budget trims), Cadence theme and logo (option A), Add-to-Home-Screen sheet, health questions removed (injury notice kept).

## Open items
- Supabase accounts: plan written, paused by the user. Open decisions: new Sydney project vs reuse FitRPG's; sign-in methods; free vs Pro; what to sync; analytics (the plan's JSON `records` table needs a flattened analytics layer).
- Cardio follow-ups: drag-to-move, apply recovery-week alignment, Endurance share in the goal mix, couch-to-5K weeks 5–8 unverified.
- Known edge cases: older backup resets run schedule; no test for a hard session moved onto a heavy-legs day; trims count already-logged sessions.

## Working agreement
See the Workflow section in `CLAUDE.md`. The user wants short replies and token-efficient delegation.
