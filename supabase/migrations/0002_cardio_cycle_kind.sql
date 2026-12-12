-- LiftCycle cloud sync: allow cardio cycles (backup schema v6, table `cardioCycles`) as records.
-- 0001 predates cardio cycles, so its `records.kind` check refuses 'cardio_cycle', and Postgres would abort
-- the whole push_records batch on the first one. The sync engine (src/sync) sends kind 'cardio_cycle'.
--
-- Safe to re-run. Only widens the check; no row changes.
-- `records_kind_check` is the name Postgres gives the inline column check on `kind` in 0001.

alter table public.records drop constraint if exists records_kind_check;
alter table public.records add constraint records_kind_check
  check (kind in ('profile','settings','mesocycle','log','lift','review','run','cardio_cycle'));
