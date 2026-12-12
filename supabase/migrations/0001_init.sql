-- LiftCycle cloud sync: one RLS-protected document table (`records`), a stale-write guard,
-- tombstones, per-row schema versions, a per-user quota and delete-account support.
-- Source: aios/plans/supabase-accounts-plan.md section 2.4. Deviations are marked "PLAN FIX".
--
-- Safe to re-run: every statement is idempotent (create if not exists / create or replace /
-- drop ... if exists). Safe in the Supabase SQL editor (runs as the `postgres` role) and with
-- `supabase db push`. It never drops the records table or its data.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create sequence if not exists public.records_seq;

-- One row per LiftCycle record. `data` is the record exactly as the client stores it
-- (including its own updatedAt). Tombstones have deleted = true and data = null.
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('profile','settings','mesocycle','log','lift','review','run')),
  id         text        not null check (length(id) between 1 and 200),
  data       jsonb       check (data is null or pg_column_size(data) < 262144),
  deleted    boolean     not null default false,
  updated_at timestamptz not null,           -- copy of data.updatedAt (or deletion time), for the LWW guard
  v          smallint    not null,           -- backup SCHEMA_VERSION the record was written under
  -- PLAN FIX: no `default nextval(...)`. A column default runs with the caller's privileges and
  -- clients have no rights on the sequence (the plan revokes them), so every insert would fail
  -- with "permission denied for sequence". The trigger below stamps seq instead.
  seq        bigint      not null,
  server_at  timestamptz not null default now(),
  primary key (user_id, kind, id),
  check (deleted or data is not null),
  -- PLAN FIX: the plan says tombstones carry data = null but did not enforce it.
  check (not deleted or data is null)
);

-- Incremental pull: where user_id = me and seq > cursor order by seq.
create index if not exists records_user_seq on public.records (user_id, seq);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.records enable row level security;

drop policy if exists "records: read own" on public.records;
create policy "records: read own" on public.records for select to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "records: insert own" on public.records;
create policy "records: insert own" on public.records for insert to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "records: update own" on public.records;
create policy "records: update own" on public.records for update to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );
-- No delete policy: deletes are tombstones; account deletion cascades from auth.users.

-- Privileges. Supabase grants new public objects to anon/authenticated by default, so revoke
-- first and grant back only what is needed. anon gets nothing at all.
revoke all on public.records from public, anon, authenticated;
grant select, insert, update on public.records to authenticated;
revoke all on sequence public.records_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Write guard and stamp (runs on every direct write AND on push_records)
-- ---------------------------------------------------------------------------
-- PLAN FIX: SECURITY DEFINER. The plan's invoker trigger calls nextval() on a sequence the
-- caller was denied, so it could never run for `authenticated`. The function does nothing but
-- stamp its own NEW row, so definer is safe.
-- PLAN FIX: the stale-write guard also lives here (not only in push_records), otherwise a
-- stale client could skip push_records and overwrite newer data with a plain table update.
create or replace function public.records_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.updated_at > now() + interval '10 minutes' then
    raise exception 'record % has an updated_at too far in the future (check the device clock)', new.id
      using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' then
    -- Not strictly newer: ignore the write silently (zero rows affected).
    if new.updated_at <= old.updated_at then
      return null;
    end if;
    if new.v < old.v then
      raise exception 'record % written by an older app version', new.id using errcode = 'P0001';
    end if;
  end if;

  new.seq := nextval('public.records_seq');  -- clients cannot forge cursors
  new.server_at := now();
  return new;
end $$;

drop trigger if exists records_stamp on public.records;
create trigger records_stamp before insert or update on public.records
  for each row execute function public.records_stamp();

revoke all on function public.records_stamp() from public, anon, authenticated;

-- Per-user quota (abuse cap, and the hook for paid tiers). The row limit comes from the
-- custom setting app.max_rows_per_user (default 50000) so tests can lower it. The 256 KB
-- per-row check on `data` bounds total size. Plan also suggested a 50 MB cap: not implemented
-- (a size sum on every insert is costly); 50000 rows x 256 KB is a hard ceiling anyway.
create or replace function public.records_quota() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  max_rows bigint := coalesce(nullif(current_setting('app.max_rows_per_user', true), '')::bigint, 50000);
begin
  -- The BEFORE INSERT trigger also fires for the ON CONFLICT DO UPDATE path of an upsert.
  -- An existing row is an update, not growth, so it never counts against the quota.
  if exists (select 1 from public.records
             where user_id = new.user_id and kind = new.kind and id = new.id) then
    return new;
  end if;
  if (select count(*) from public.records where user_id = new.user_id) >= max_rows then
    raise exception 'record limit reached (% rows)', max_rows using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists records_quota on public.records;
create trigger records_quota before insert on public.records
  for each row execute function public.records_quota();

revoke all on function public.records_quota() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- push_records(rows): batch upsert with the server-side last-write-wins guard
-- ---------------------------------------------------------------------------
-- rows = [{kind, id, data, deleted, updated_at, v}, ...], at most 500.
-- Returns one row per record NOT written: (kind, id, reason) with reason one of
--   'stale'         incoming updated_at is not strictly newer than the stored one
--   'older_version' incoming v is lower than the stored v
--   'future'        updated_at is more than 10 minutes ahead of the server clock
--   'invalid'       updated_at is missing
--   'quota'         a NEW record would exceed the per-user row limit (updates still succeed;
--                   when only some new rows fit, the oldest by updated_at are kept)
-- The client pulls those ids. SECURITY INVOKER, so RLS still applies to every row.
-- PLAN FIX: the v check is in the upsert WHERE, so one old-version row is skipped and
-- reported instead of aborting the whole batch through the trigger's exception.
-- Duplicates of the same (kind, id) inside one batch keep only the newest.
create or replace function public.push_records(rows jsonb)
returns table (kind text, id text, reason text)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  uid uuid := (select auth.uid());
  max_rows bigint := coalesce(nullif(current_setting('app.max_rows_per_user', true), '')::bigint, 50000);
  room bigint;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  room := max_rows - (select count(*) from public.records where user_id = uid);
  if jsonb_typeof(rows) is distinct from 'array' then
    raise exception 'rows must be a json array' using errcode = '22023';
  end if;
  if jsonb_array_length(rows) > 500 then
    raise exception 'at most 500 rows per call' using errcode = '54000';
  end if;

  return query
  with raw as (
    select r.kind, r.id,
           case when coalesce(r.deleted, false) then null else r.data end as data,
           coalesce(r.deleted, false) as deleted,
           r.updated_at, r.v
    from jsonb_to_recordset(rows)
         as r(kind text, id text, data jsonb, deleted boolean, updated_at timestamptz, v smallint)
  ),
  incoming as (
    select distinct on (kind, id) * from raw where updated_at is not null
    order by kind, id, updated_at desc nulls last
  ),
  future as (
    select * from incoming where updated_at > now() + interval '10 minutes'
  ),
  ok_time as (
    select i.*, exists (select 1 from public.records e
                        where e.user_id = uid and e.kind = i.kind and e.id = i.id) as existing
    from incoming i where i.updated_at <= now() + interval '10 minutes'
  ),
  ranked as (
    select o.*, row_number() over (partition by o.existing order by o.updated_at, o.kind, o.id) as rn
    from ok_time o
  ),
  candidates as (
    select * from ranked where existing or rn <= greatest(room, 0)
  ),
  over_quota as (
    select * from ranked where not existing and rn > greatest(room, 0)
  ),
  written as (
    insert into public.records as t (user_id, kind, id, data, deleted, updated_at, v)
    select uid, c.kind, c.id, c.data, c.deleted, c.updated_at, c.v from candidates c
    on conflict (user_id, kind, id) do update
      set data = excluded.data, deleted = excluded.deleted,
          updated_at = excluded.updated_at, v = excluded.v
      where excluded.updated_at > t.updated_at and excluded.v >= t.v
    returning t.kind, t.id
  )
  select c.kind, c.id,
         case when e.v > c.v then 'older_version' else 'stale' end
  from candidates c
  left join public.records e on e.user_id = uid and e.kind = c.kind and e.id = c.id
  where not exists (select 1 from written w where w.kind = c.kind and w.id = c.id)
  union all select f.kind, f.id, 'future' from future f
  union all select q.kind, q.id, 'quota' from over_quota q
  union all select r.kind, r.id, 'invalid' from raw r where r.updated_at is null;
end $$;

revoke all on function public.push_records(jsonb) from public, anon;
grant execute on function public.push_records(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_me(): delete-account support
-- ---------------------------------------------------------------------------
-- Deletes the caller's auth user; records, sessions and identities cascade. SECURITY DEFINER
-- because clients cannot touch auth.users. VERIFY on staging that a definer function owned by
-- `postgres` may delete from auth.users (the plan marks this unverified). If it fails, use an
-- Edge Function that calls auth.admin.deleteUser() with the secret key held server-side.
-- The caller's JWT stays valid until it expires, so the app must also sign out locally.
create or replace function public.delete_me() returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  delete from public.records where user_id = uid;
  delete from auth.users where id = uid;
end $$;

revoke all on function public.delete_me() from public, anon;
grant execute on function public.delete_me() to authenticated;
