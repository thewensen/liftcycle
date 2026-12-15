# supabase/

Database setup for optional LiftCycle accounts and sync. The app does not use any of this yet (Supabase is optional and behind a feature flag). To set up a real project, follow [SETUP.md](SETUP.md).

- `migrations/0001_init.sql`: the `records` table, row level security, stale-write guard, tombstone support, quota, `push_records()` and `delete_me()`. Idempotent, so it is safe to run twice.
- `migrations/0002_cardio_cycle_kind.sql`: adds `cardio_cycle` to the allowed `kind` values (schema v6 cardio cycles). Idempotent.
- `migrations/0003_custom_exercise_location_kinds.sql`: adds `custom_exercise` and `location` to the allowed `kind` values (schema v7). Idempotent; no RLS change.
- `tests/rls.test.sql`: pgTAP tests proving the security rules (own rows only, anon blocked, stale writes rejected, tombstones sync, delete account).

## Run the tests locally (optional)

You need Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started). No cloud project or login is needed.

```
supabase start        # first run downloads images; wait for it to finish
supabase test db      # applies supabase/migrations and runs supabase/tests/*.sql
supabase stop
```

Expected end of output: `Result: PASS` and `Files=1, Tests=72`. `supabase start` creates `supabase/config.toml` the first time (run `supabase init` first if it asks). Commit config changes only if you meant to make them.

The tests run inside a transaction that is rolled back, so they leave no data behind.

## Change the schema later

Add a new numbered file (`0002_...sql`) instead of editing `0001`. Apply to a test project first, then production (`supabase db push`).

## Design notes (differences from the plan)

See the `PLAN FIX` comments in `0001_init.sql`: no column default on `seq` (clients cannot use the sequence), the trigger is `security definer`, the stale-write guard also runs on direct table writes, `push_records` reports quota-refused new rows (updates at the cap still work), and skips an old-version row instead of failing the batch, and tombstones must have `data = null`.
