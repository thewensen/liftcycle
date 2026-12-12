-- pgTAP tests for supabase/migrations/0001_init.sql.
-- Run: `supabase start` then `supabase test db` (see supabase/README.md). Everything runs in
-- one transaction that is rolled back, so no data is left behind.
begin;
create extension if not exists pgtap with schema extensions;
select plan(72);

-- Users A and B, and one row each, created as the table owner.
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'a@test.local'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'b@test.local');

insert into public.records (user_id, kind, id, data, updated_at, v) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'log', 'l1', '{"n":"a-log-1"}', '2026-01-01T00:00:00Z', 5),
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'log', 'l2', '{"n":"a-log-2"}', '2026-01-01T00:00:00Z', 5),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'log', 'l1', '{"n":"b-log-1"}', '2026-01-01T00:00:00Z', 5);


-- Rows affected by a statement (a data-modifying CTE cannot be used inside a subquery).
create function pg_temp.affected(stmt text) returns int language plpgsql as $$
declare n int;
begin execute stmt; get diagnostics n = row_count; return n; end $$;
grant execute on function pg_temp.affected(text) to authenticated;

-- ===========================================================================
-- Structure
-- ===========================================================================
select ok((select relrowsecurity from pg_class where oid = 'public.records'::regclass),
  'RLS is enabled on public.records');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'records' and cmd = 'DELETE'),
  0, 'there is no delete policy');

-- ===========================================================================
-- anon can do nothing
-- ===========================================================================
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from public.records$$, '42501', null, 'anon cannot select');
select throws_ok($$insert into public.records (user_id, kind, id, data, updated_at, v)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', 'log', 'x', '{}', now(), 5)$$, '42501', null, 'anon cannot insert');
select throws_ok($$update public.records set data = '{}'$$, '42501', null, 'anon cannot update');
select throws_ok($$delete from public.records$$, '42501', null, 'anon cannot delete');
select throws_ok($$select * from public.push_records('[]')$$, '42501', null, 'anon cannot call push_records');
select throws_ok($$select public.delete_me()$$, '42501', null, 'anon cannot call delete_me');
select throws_ok($$select nextval('public.records_seq')$$, '42501', null, 'anon cannot advance the sequence');
reset role;

-- ===========================================================================
-- User A: read and write only own rows
-- ===========================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"aaaaaaaa-0000-0000-0000-00000000000a"}', true);

select is((select count(*)::int from public.records), 2, 'A sees only A''s 2 rows');
select is((select count(*)::int from public.records where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'), 0,
  'A cannot read B''s rows by user_id');
select is((select data->>'n' from public.records where kind = 'log' and id = 'l1'), 'a-log-1',
  'A reading log l1 gets A''s copy, not B''s record with the same id');

select throws_ok($$insert into public.records (user_id, kind, id, data, updated_at, v)
  values ('bbbbbbbb-0000-0000-0000-00000000000b', 'log', 'planted', '{}', now(), 5)$$,
  '42501', null, 'A cannot insert a row for B');

select is(pg_temp.affected($q$update public.records set data = '{"n":"hacked"}', updated_at = now() where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'$q$),
  0, 'A updating B''s row affects 0 rows');
select is(pg_temp.affected($q$update public.records set deleted = true, data = null, updated_at = now() where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'$q$),
  0, 'A tombstoning B''s row affects 0 rows');

select throws_ok($$update public.records set user_id = 'bbbbbbbb-0000-0000-0000-00000000000b', updated_at = now() where id = 'l2'$$,
  '42501', null, 'A cannot hand a row to B by changing user_id');

select throws_ok($$delete from public.records$$, '42501', null, 'authenticated cannot delete');
select throws_ok($$truncate public.records$$, '42501', null, 'authenticated cannot truncate');
select throws_ok($$select nextval('public.records_seq')$$, '42501', null, 'authenticated cannot advance the sequence');

-- Same kind and id as B's record: A gets its own row, B's is untouched.
select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"l1","data":{"n":"a-overwrite-attempt"},"updated_at":"2026-06-01T00:00:00Z","v":5}]')),
  0, 'A pushing id l1 is accepted (as A''s own row, newer)');
select is((select data->>'n' from public.records where kind = 'log' and id = 'l1'), 'a-overwrite-attempt',
  'A''s push changed A''s l1');

-- A new row via direct insert gets user_id from auth.uid() by default.
select lives_ok($$insert into public.records (kind, id, data, updated_at, v)
  values ('review', 'r1', '{"x":1}', '2026-01-02T00:00:00Z', 5)$$, 'A can insert with the default user_id');
select is((select user_id::text from public.records where id = 'r1'), 'aaaaaaaa-0000-0000-0000-00000000000a',
  'default user_id is the caller');

-- ===========================================================================
-- Stale writes
-- ===========================================================================
select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":2},"updated_at":"2026-03-01T00:00:00Z","v":5}]')), 0, 'fresh insert accepted');

select results_eq($$select kind, id, reason from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":1},"updated_at":"2026-02-01T00:00:00Z","v":5}]')$$,
  $$values ('log'::text, 's1'::text, 'stale'::text)$$, 'older updated_at is rejected as stale');
select is((select data->>'rev' from public.records where id = 's1'), '2', 'stale push left the newer data in place');

select results_eq($$select reason from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":9},"updated_at":"2026-03-01T00:00:00Z","v":5}]')$$,
  $$values ('stale'::text)$$, 'equal updated_at is rejected (strictly newer wins)');

select results_eq($$select reason from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":3},"updated_at":"2026-04-01T00:00:00Z","v":4}]')$$,
  $$values ('older_version'::text)$$, 'a lower schema version is rejected even with a newer updated_at');
select is((select data->>'rev' from public.records where id = 's1'), '2', 'older-version push left data in place');

select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":4},"updated_at":"2026-05-01T00:00:00Z","v":6}]')), 0, 'newer and higher version accepted');
select is((select v::int from public.records where id = 's1'), 6, 'stored v is now 6');

-- A batch with one stale row still writes the good rows and reports only the stale one.
select results_eq($$select kind, id, reason from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":0},"updated_at":"2026-01-01T00:00:00Z","v":6},
    {"kind":"log","id":"s2","data":{"rev":1},"updated_at":"2026-01-01T00:00:00Z","v":6}]')$$,
  $$values ('log'::text, 's1'::text, 'stale'::text)$$, 'mixed batch: only the stale row is reported');
select is((select count(*)::int from public.records where id = 's2'), 1, 'mixed batch: the good row was written');

-- Direct table writes cannot bypass the guard.
select is(pg_temp.affected($q$update public.records set data = '{"rev":"direct-stale"}', updated_at = '2020-01-01T00:00:00Z' where id = 's1'$q$),
  0, 'direct update with an older updated_at changes nothing');
select throws_ok($$update public.records set v = 1, updated_at = '2026-09-01T00:00:00Z' where id = 's1'$$,
  'P0001', null, 'direct update with a lower v is refused');

-- Future timestamps (clock skew) and duplicates.
select results_eq($$select reason from public.push_records(
  format('[{"kind":"log","id":"f1","data":{},"updated_at":"%s","v":5}]', now() + interval '2 hours')::jsonb)$$,
  $$values ('future'::text)$$, 'updated_at more than 10 minutes ahead is rejected');
select is((select count(*)::int from public.records where id = 'f1'), 0, 'future row was not written');
select throws_ok(format($f$insert into public.records (kind, id, data, updated_at, v) values ('log','f2','{}','%s',5)$f$, now() + interval '2 hours'),
  'P0001', null, 'direct insert with a future updated_at is refused');

select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"d1","data":{"rev":1},"updated_at":"2026-01-01T00:00:00Z","v":5},
    {"kind":"log","id":"d1","data":{"rev":2},"updated_at":"2026-02-01T00:00:00Z","v":5}]')), 0, 'duplicate ids in one batch do not error');
select is((select data->>'rev' from public.records where id = 'd1'), '2', 'the newest duplicate wins');

-- ===========================================================================
-- Tombstones and pull-changes-only
-- ===========================================================================
select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"t1","data":{"rev":1},"updated_at":"2026-01-01T00:00:00Z","v":5}]')), 0, 'row to be deleted created');
create temp table cursor_a as select max(seq) as c from public.records;
grant select on cursor_a to authenticated;

select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"t1","data":{"junk":true},"deleted":true,"updated_at":"2026-02-01T00:00:00Z","v":5}]')), 0, 'tombstone accepted');
select results_eq($$select deleted, data is null from public.records where id = 't1'$$,
  $$values (true, true)$$, 'tombstone is stored with data = null');
select results_eq($$select kind, id, deleted from public.records where seq > (select c from cursor_a) order by seq$$,
  $$values ('log'::text, 't1'::text, true)$$, 'pulling with the old cursor returns only the tombstone');

select results_eq($$select reason from public.push_records(
  '[{"kind":"log","id":"t1","data":{"rev":1},"updated_at":"2026-01-15T00:00:00Z","v":5}]')$$,
  $$values ('stale'::text)$$, 'an older live copy cannot resurrect a tombstone');
select is((select deleted from public.records where id = 't1'), true, 'row is still a tombstone');

select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"t1","data":{"rev":2},"updated_at":"2026-03-01T00:00:00Z","v":5}]')), 0, 'a newer write after a tombstone is accepted');
select results_eq($$select deleted from public.records where id = 't1'$$, $$values (false)$$, 'row is live again');

-- Clients cannot choose their own seq.
select lives_ok($$insert into public.records (kind, id, data, updated_at, v, seq)
  values ('run', 'seq1', '{}', '2026-01-01T00:00:00Z', 5, 1)$$, 'insert with a forged seq does not error');
select ok((select seq > 1 from public.records where id = 'seq1'), 'the server overrode the forged seq');

-- Constraints.
select throws_ok($$insert into public.records (kind, id, data, deleted, updated_at, v)
  values ('log','c1','{}',true,'2026-01-01T00:00:00Z',5)$$, '23514', null, 'a tombstone must have null data');
select throws_ok($$insert into public.records (kind, id, data, updated_at, v)
  values ('log','c2',null,'2026-01-01T00:00:00Z',5)$$, '23514', null, 'a live row must have data');
select throws_ok($$insert into public.records (kind, id, data, updated_at, v)
  values ('bogus','c3','{}','2026-01-01T00:00:00Z',5)$$, '23514', null, 'unknown kind is refused');
select throws_ok($$select * from public.push_records((select jsonb_agg(jsonb_build_object('kind','log','id','b'||g,'data','{}'::jsonb,'updated_at','2026-01-01T00:00:00Z','v',5))
  from generate_series(1, 501) g))$$, '54000', null, 'more than 500 rows per call is refused');


-- Quota: updates at the cap still work; new rows over the cap are refused and reported.
select set_config('app.max_rows_per_user', (select count(*)::text from public.records), true);
select is((select count(*)::int from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":"cap-update"},"updated_at":"2026-07-01T00:00:00Z","v":6}]')),
  0, 'at the cap, updating an existing row still works');
select is((select data->>'rev' from public.records where id = 's1'), 'cap-update', 'the update at the cap was applied');
select lives_ok($$update public.records set data = '{"rev":"direct-cap"}', updated_at = '2026-07-02T00:00:00Z' where id = 's1'$$,
  'at the cap, a direct update works');
select results_eq($$select kind, id, reason from public.push_records(
  '[{"kind":"log","id":"s1","data":{"rev":"mix"},"updated_at":"2026-08-01T00:00:00Z","v":6},
    {"kind":"log","id":"new1","data":{},"updated_at":"2026-08-01T00:00:00Z","v":6},
    {"kind":"log","id":"new2","data":{},"updated_at":"2026-08-02T00:00:00Z","v":6}]') order by id$$,
  $$values ('log'::text, 'new1'::text, 'quota'::text), ('log', 'new2', 'quota')$$,
  'a mixed batch reports only the over-cap new rows');
select is((select data->>'rev' from public.records where id = 's1'), 'mix', 'the update in the mixed batch was applied');
select is((select count(*)::int from public.records where id in ('new1','new2')), 0, 'over-cap rows were not written');
select set_config('app.max_rows_per_user', (select (count(*) + 1)::text from public.records), true);
select results_eq($$select id, reason from public.push_records(
  '[{"kind":"log","id":"n1","data":{},"updated_at":"2026-08-01T00:00:00Z","v":6},
    {"kind":"log","id":"n2","data":{},"updated_at":"2026-08-02T00:00:00Z","v":6}]')$$,
  $$values ('n2'::text, 'quota'::text)$$, 'with room for one, the older new row is kept and the other reported');
select set_config('app.max_rows_per_user', '', true);

-- A row with no updated_at is reported and does not mask a valid duplicate.
select results_eq($$select id, reason from public.push_records(
  '[{"kind":"log","id":"nu1","data":{"rev":"null"},"v":6},
    {"kind":"log","id":"nu1","data":{"rev":"valid"},"updated_at":"2026-01-01T00:00:00Z","v":6}]')$$,
  $$values ('nu1'::text, 'invalid'::text)$$, 'a row with null updated_at is reported as invalid');
select is((select data->>'rev' from public.records where id = 'nu1'), 'valid', 'the valid duplicate was still written');

-- Quota: lower the limit to the current row count + 1.
select set_config('app.max_rows_per_user', (select (count(*) + 1)::text from public.records), true);
select lives_ok($$insert into public.records (kind, id, data, updated_at, v) values ('run','q1','{}','2026-01-01T00:00:00Z',5)$$,
  'a row up to the quota is accepted');
select throws_ok($$insert into public.records (kind, id, data, updated_at, v) values ('run','q2','{}','2026-01-01T00:00:00Z',5)$$,
  'P0001', null, 'a row over the quota is refused');
select set_config('app.max_rows_per_user', '', true);

reset role;

-- ===========================================================================
-- B's data was never touched, and sees only its own
-- ===========================================================================
select is((select data->>'n' from public.records where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and id = 'l1'),
  'b-log-1', 'B''s l1 is unchanged');
select is((select count(*)::int from public.records where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'), 1, 'B still has exactly 1 row');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"bbbbbbbb-0000-0000-0000-00000000000b"}', true);
select is((select count(*)::int from public.records), 1, 'B sees only B''s row');

-- ===========================================================================
-- delete_me removes only the caller
-- ===========================================================================
select lives_ok($$select public.delete_me()$$, 'B can delete their account');
reset role;
select is((select count(*)::int from auth.users where id = 'bbbbbbbb-0000-0000-0000-00000000000b'), 0, 'B''s login is gone');
select is((select count(*)::int from public.records where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'), 0, 'B''s rows are gone');
select ok((select count(*) from public.records where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') > 0
  and (select count(*) from auth.users where id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 1, 'A and A''s rows are untouched');

select * from finish();
rollback;
