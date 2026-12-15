-- LiftCycle cloud sync: allow custom exercises and saved locations (backup schema v7, tables `customExercises`
-- and `locations`) as records. Before this, the `records.kind` check refuses 'custom_exercise' and 'location',
-- and Postgres would abort the whole push_records batch on the first one. Run after 0001 and 0002.
--
-- Safe to re-run. Only widens the check; no row changes and no change to row level security.
-- `records_kind_check` is the name Postgres gives the inline column check on `kind` in 0001 (0002 recreated it).

alter table public.records drop constraint if exists records_kind_check;
alter table public.records add constraint records_kind_check
  check (kind in ('profile','settings','mesocycle','log','lift','review','run','cardio_cycle','custom_exercise','location'));
