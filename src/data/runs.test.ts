import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import backupV4 from './fixtures/backup-v4.json?raw';
import backupV5 from './fixtures/backup-v5.json?raw';
import { LiftCycleDB, readSnapshot, RUN_DRAFT_KEY, setMeta, getMeta, writeSnapshot } from './db';
import { BackupError, mergeSnapshots, parseBackup, replayLiftStates, runsToCsv, SCHEMA_VERSION, toBackup } from './backup';
import type { Snapshot } from './backup';
import {
  clearRunDraft, completeSession, deleteRun, draftReview, getActiveMeso, getAllLogs, getLogs, getRunDraft, listRuns, nextPlannedSession, nextRun, onboard,
  prescribeSession, restoreRun, saveRun, saveRunPlan, setRunDraft, weeklySetsByMuscle,
} from './app';
import { USER_WEEK1 } from '../engine';
import type { RunLog } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`runs-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();

const run = (id: string, date: string, extra: Partial<RunLog> = {}): RunLog => ({
  id, date, planned: { program: 'c25k', week: 1, run: 1 }, structure: USER_WEEK1, durationSecs: 38 * 60, distanceKm: 4.1, rpe: 6,
  source: 'timer', updatedAt: date, ...extra,
});

async function lifter() {
  const db = freshDb();
  await onboard(db, {
    experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3,
    baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: day(0), mesoId: 'm1',
  });
  // Two lifting sessions done as prescribed.
  for (let d = 1; d <= 3; d += 2) {
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    const rx = await prescribeSession(db, session, { now: day(d) });
    const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));
    await completeSession(db, { id: `log-${d}`, meso, session, prescriptions: rx, sets, now: day(d) });
  }
  return db;
}

describe('run logs (data layer)', () => {
  it('saves, lists newest first, suggests the next program run, edits and deletes with undo', async () => {
    const db = freshDb();
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 1 });
    // Wednesday's run, logged afterwards.
    const wed = await saveRun(db, { ...run('wed', '2026-12-09T06:30:00.000Z', { source: 'manual', notes: '  felt good ' }) }, '2026-12-11T09:00:00.000Z');
    expect(wed.ok).toBe(true);
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 2 });
    await saveRun(db, run('free', '2026-12-10T06:30:00.000Z', { planned: undefined, notes: '   ' }), '2026-12-10T07:30:00.000Z');
    const list = await listRuns(db);
    expect(list.map((r) => r.id)).toEqual(['free', 'wed']);
    expect(list[1].notes).toBe('felt good');
    expect('notes' in list[0]).toBe(false);
    expect(list[1].updatedAt).toBe('2026-12-11T09:00:00.000Z');
    const gone = (await deleteRun(db, 'wed'))!;
    expect(await listRuns(db)).toHaveLength(1);
    await restoreRun(db, gone);
    expect(await listRuns(db)).toHaveLength(2);
  });

  it('rejects invalid runs', async () => {
    const db = freshDb();
    expect(await saveRun(db, run('a', day(1), { rpe: 11 }), day(1))).toMatchObject({ ok: false, message: /RPE/ });
    expect(await saveRun(db, run('a', day(1), { distanceKm: 0 }), day(1))).toMatchObject({ ok: false, message: /Distance/ });
    expect(await saveRun(db, run('a', day(1), { durationSecs: 0 }), day(1))).toMatchObject({ ok: false, message: /how long/ });
    expect(await saveRun(db, run('a', 'not a date'), day(1))).toMatchObject({ ok: false, message: /date/ });
    expect(await saveRun(db, run('a', day(1), { structure: { warmup: 0, blocks: [], cooldown: 0 } }), day(1))).toMatchObject({ ok: false });
    expect(await listRuns(db)).toEqual([]);
  });

  it('keeps an in-progress run across reloads, apart from the lifting draft', async () => {
    const db = freshDb();
    await setRunDraft(db, { id: 'r1', structure: USER_WEEK1, planned: { program: 'c25k', week: 1, run: 2 }, clock: { startedAt: 1, pausedMs: 0, pausedAt: null } });
    const again = new LiftCycleDB(db.name);
    expect((await getRunDraft(again))!.planned!.run).toBe(2);
    // A replace-import of lifting data keeps the in-progress run (it belongs to no cycle).
    await writeSnapshot(again, { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [], runs: [] });
    expect(await getMeta(again, RUN_DRAFT_KEY)).toBeTruthy();
    await clearRunDraft(again);
    expect(await getRunDraft(again)).toBeNull();
    await setMeta(again, RUN_DRAFT_KEY, { broken: true });
    expect(await getRunDraft(again)).toBeNull();
  });
});

describe('runs never touch lifting', () => {
  it('lift state, volume, weaknesses and replay are identical with or without runs', async () => {
    const db = await lifter();
    const before = await readSnapshot(db);
    const logsBefore = await getAllLogs(db);
    const volBefore = weeklySetsByMuscle(logsBefore, day(0), day(7));
    const reviewBefore = (await draftReview(db, { now: day(5), nextId: 'm2' }))!;

    for (let i = 0; i < 12; i++) await saveRun(db, run(`r${i}`, day(1 + i / 4), { durationSecs: 1800 + i * 60, rpe: 9 }), day(2));

    const after = await readSnapshot(db);
    expect(after.runs).toHaveLength(12);
    expect(after.lifts).toEqual(before.lifts);
    expect(after.logs).toEqual(before.logs);
    expect(after.mesocycles).toEqual(before.mesocycles);
    expect(await getAllLogs(db)).toEqual(logsBefore);
    expect(weeklySetsByMuscle(await getAllLogs(db), day(0), day(7))).toEqual(volBefore);
    const reviewAfter = (await draftReview(db, { now: day(5), nextId: 'm2' }))!;
    expect(reviewAfter.weaknesses).toEqual(reviewBefore.weaknesses);
    expect(reviewAfter.changes).toEqual(reviewBefore.changes);
    // Replay and merge: the same lifts whether or not either side has runs.
    expect(replayLiftStates(after.lifts, after.logs, after.mesocycles, after.profile)).toEqual(replayLiftStates(before.lifts, before.logs, before.mesocycles, before.profile));
    const withRuns = mergeSnapshots(before, after).result;
    const without = mergeSnapshots(before, { ...after, runs: [] }).result;
    expect(withRuns.lifts).toEqual(without.lifts);
    expect(withRuns.logs).toEqual(without.logs);
    expect(withRuns.runs).toHaveLength(12);
    // Next lifting prescription is unchanged.
    const meso = (await getActiveMeso(db))!;
    const next = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    const fresh = freshDb();
    await writeSnapshot(fresh, before);
    expect(await prescribeSession(db, next, { now: day(5) })).toEqual(await prescribeSession(fresh, next, { now: day(5) }));
  });
});

describe('runs in backups', () => {
  it('round-trips through export and import (replace)', async () => {
    const db = await lifter();
    await saveRun(db, run('wed', '2026-12-09T06:30:00.000Z', { source: 'manual', notes: 'Hot, "windy", ok' }), day(4));
    await saveRun(db, run('sat', '2026-12-12T06:30:00.000Z', { planned: { program: 'c25k', week: 1, run: 2 }, distanceKm: undefined }), day(5));
    const snap = await readSnapshot(db);
    const parsed = parseBackup(JSON.stringify(toBackup(snap, day(6))));
    expect(parsed.schemaVersion).toBe(SCHEMA_VERSION);
    const other = freshDb();
    await writeSnapshot(other, parsed);
    expect(await readSnapshot(other)).toEqual(snap);
  });

  it('merges by id with the newest edit winning, and is idempotent', () => {
    const empty: Snapshot = { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [] };
    const local: Snapshot = { ...empty, runs: [run('a', day(1)), run('b', day(2), { rpe: 5, updatedAt: day(3) })] };
    const incoming: Snapshot = { ...empty, runs: [run('b', day(2), { rpe: 8, updatedAt: day(4) }), run('c', day(5)), run('a', day(1), { rpe: 2, updatedAt: day(0) })] };
    const { result, summary } = mergeSnapshots(local, incoming);
    const byId = new Map(result.runs!.map((r) => [r.id, r]));
    expect([...byId.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(byId.get('a')!.rpe).toBe(6); // local is newer
    expect(byId.get('b')!.rpe).toBe(8); // incoming is newer
    expect(summary).toMatchObject({ added: 1, updated: 1, unchanged: 1 });
    expect(mergeSnapshots(result, incoming).result.runs).toEqual(result.runs);
    expect(mergeSnapshots(result, incoming).summary.added).toBe(0);
    // A file or caller without runs leaves the local runs alone.
    expect(mergeSnapshots(local, empty).result.runs).toEqual(local.runs);
  });

  it('merging an older backup with a newer profile keeps the run schedule', async () => {
    for (const raw of [backupV4, backupV5]) {
      const db = await lifter();
      const plan = { runsPerWeek: 2, runDays: [2, 4], liftDays: [1, 3, 5], pins: [{ slot: 1, weekday: 2 }] };
      await saveRunPlan(db, plan, day(1));
      const local = await readSnapshot(db);
      const file = parseBackup(raw);
      // The fixture's profile is newer, so it wins the merge, but it predates the run schedule.
      expect(file.profile!.updatedAt > local.profile!.updatedAt).toBe(true);
      expect(file.profile!.runPlan).toBeUndefined();
      const { result } = mergeSnapshots(local, file);
      expect(result.profile!.disclaimerAcceptedAt).toBe(file.profile!.disclaimerAcceptedAt);
      expect(result.profile!.runPlan).toEqual(plan);
      await writeSnapshot(db, result);
      expect((await readSnapshot(db)).profile!.runPlan).toEqual(plan);
      // Either side can be the older one (a sync from an older device): same result, and merging again changes nothing.
      expect(mergeSnapshots({ ...file, runs: [] }, local).result.profile!.runPlan).toEqual(plan);
      expect(mergeSnapshots(result, file).result.profile).toEqual(result.profile);
    }
  });

  it('a newer profile that has its own run schedule still wins it', () => {
    const empty: Snapshot = { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [] };
    const base = JSON.parse(backupV5).profile;
    const older = { ...base, updatedAt: day(1), runPlan: { runsPerWeek: 2, runDays: [2, 4], liftDays: [1, 3, 5] } };
    const newer = { ...base, updatedAt: day(2), runPlan: { runsPerWeek: 3, runDays: [], liftDays: [] } };
    expect(mergeSnapshots({ ...empty, profile: older }, { ...empty, profile: newer }).result.profile!.runPlan).toEqual(newer.runPlan);
    expect(mergeSnapshots({ ...empty, profile: newer }, { ...empty, profile: older }).result.profile!.runPlan).toEqual(newer.runPlan);
  });

  it('rejects damaged run records', () => {
    const f = JSON.parse(backupV5);
    expect(() => parseBackup(JSON.stringify({ ...f, runs: {} }))).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ ...f, runs: [{ id: 'x' }] }))).toThrow(/damaged/);
    expect(() => parseBackup(JSON.stringify({ ...f, runs: [{ ...f.runs[0], source: 'garmin' }] }))).toThrow(/damaged/);
  });

  it('exports runs as CSV', () => {
    const csv = runsToCsv([
      run('b', '2026-12-12T06:30:00.000Z', { notes: 'Hot, "windy"', cycleId: 'c25k-legacy', plannedSessionId: 'c25k-legacy-w1r1' }),
      run('a', '2026-12-09T06:30:00.000Z', { planned: undefined, rpe: undefined, distanceKm: undefined }),
      run('w', '2026-12-13T06:30:00.000Z', { planned: undefined, modality: 'incline-walk', inclinePct: 12.5, structure: { warmup: 0, blocks: [{ run: 1800, walk: 0, reps: 1 }], cooldown: 0 }, durationSecs: 1800, rpe: 5, distanceKm: 2.4 }),
      run('c', '2026-12-14T06:30:00.000Z', { planned: undefined, modality: 'cycle', structure: { warmup: 0, blocks: [{ run: 3600, walk: 0, reps: 1 }], cooldown: 0 }, durationSecs: 3600, distanceKm: 20, stoppedEarly: false, pain: true, avgHr: 128 }),
    ]);
    // The v5 columns come first, unchanged; the v6 columns are appended.
    expect(csv.split('\n')).toEqual([
      'date,program_week,program_run,warmup_s,intervals,cooldown_s,duration_s,distance_km,rpe,source,notes,modality,incline_pct,session_type,cycle_id,planned_session_id,stopped_early,pain,avg_hr',
      '2026-12-09T06:30:00.000Z,,,300,4x(300s run+120s walk),300,2280,,,timer,,run,,,,,,,',
      '2026-12-12T06:30:00.000Z,1,1,300,4x(300s run+120s walk),300,2280,4.1,6,timer,"Hot, ""windy""",run,,,c25k-legacy,c25k-legacy-w1r1,,,',
      '2026-12-13T06:30:00.000Z,,,,,,1800,2.4,5,timer,,incline-walk,12.5,,,,,,',
      '2026-12-14T06:30:00.000Z,,,,,,3600,20,6,timer,,cycle,,,,,0,1,128',
    ]);
  });
});

describe('migration to schema v5 (runs)', () => {
  it('a v4 backup parses with no runs and imports without touching existing runs on merge', async () => {
    const file = parseBackup(backupV4);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.runs).toEqual([]);
    const db = freshDb();
    await saveRun(db, run('mine', day(1)), day(1));
    await writeSnapshot(db, mergeSnapshots(await readSnapshot(db), file).result);
    expect((await listRuns(db)).map((r) => r.id)).toEqual(['mine']);
    expect((await readSnapshot(db)).mesocycles.length).toBe(file.mesocycles.length);
  });

  it('the v5 fixture parses, imports and round-trips', async () => {
    expect(JSON.parse(backupV5).schemaVersion).toBe(5);
    const file = parseBackup(backupV5);
    // v5 -> v6 only adds the Couch-to-5K cycle and links the program run to it (details in cardio.test.ts).
    const unlinked = file.runs!.map(({ cycleId: _c, plannedSessionId: _p, ...r }) => r);
    expect({ ...file, schemaVersion: 5, cardioCycles: undefined, runs: unlinked, customExercises: undefined, locations: undefined }).toEqual({ ...JSON.parse(backupV5), cardioCycles: undefined });
    expect(file.cardioCycles!.map((c) => c.id)).toEqual(['c25k-legacy']);
    const db = freshDb();
    await writeSnapshot(db, file);
    expect((await listRuns(db)).map((r) => r.id)).toEqual(['run-wed', 'run-free']);
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 2 });
    const back = parseBackup(JSON.stringify(toBackup(await readSnapshot(db), file.exportedAt)));
    expect({ ...back, runs: undefined }).toEqual({ ...file, runs: undefined });
    expect(new Set(back.runs)).toEqual(new Set(file.runs)); // the table returns them by id
  });

  it('Dexie v4 -> v5 adds an empty runs table and keeps everything else', async () => {
    const name = `runs-upgrade-${++n}`;
    const old = new Dexie(name);
    const stores = { kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' };
    for (let v = 1; v <= 4; v++) old.version(v).stores(stores);
    const v4 = JSON.parse(backupV4);
    await old.table('kv').put({ key: 'profile', value: v4.profile });
    await old.table('mesocycles').bulkPut(v4.mesocycles);
    await old.table('logs').bulkPut(v4.logs);
    await old.table('lifts').bulkPut(v4.lifts);
    old.close();
    const db = new LiftCycleDB(name);
    const snap = await readSnapshot(db);
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(snap.runs).toEqual([]);
    expect(snap.profile).toEqual(v4.profile);
    expect(snap.logs).toHaveLength(v4.logs.length);
    expect(snap.lifts).toEqual(v4.lifts);
    await saveRun(db, run('first', day(1)), day(1));
    expect(await listRuns(db)).toHaveLength(1);
  });
});
