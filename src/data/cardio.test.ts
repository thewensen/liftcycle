import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import backupV1 from './fixtures/backup-v1.json?raw';
import backupV2 from './fixtures/backup-v2.json?raw';
import backupV3 from './fixtures/backup-v3.json?raw';
import backupV4 from './fixtures/backup-v4.json?raw';
import backupV5 from './fixtures/backup-v5.json?raw';
import backupV6 from './fixtures/backup-v6.json?raw';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots, parseBackup, replayLiftStates, SCHEMA_VERSION, toBackup } from './backup';
import type { Snapshot } from './backup';
import {
  completeSession, draftReview, getActiveMeso, getAllLogs, getC25kCycle, getLogs, getProfile, getRunPlan, listRuns, nextPlannedSession, nextRun, onboard, prescribeSession,
  repeatRunWeek, saveRun, saveRunPlan, skipRun, weeklySetsByMuscle,
} from './app';
import { buildC25kCycle, continuousStructure, nextProgramRun, normaliseRunPlan, USER_WEEK1 } from '../engine';
import type { CardioCycle, RunLog } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`cardio-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();
const prog = (week: number, r: number) => ({ program: 'c25k' as const, week, run: r });
const run = (id: string, date: string, extra: Partial<RunLog> = {}): RunLog => ({
  id, date, structure: USER_WEEK1, durationSecs: 38 * 60, source: 'manual', updatedAt: date, ...extra,
});
const V5_STORES = { kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId', runs: 'id, date' };
const V1_STORES = { kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' };

/** A v5 user (from the v5 fixture) partway through Couch-to-5K: weeks 1-2 done, week 3 run 1 logged, then "Skip" to week 3 run 3. */
function partlyDoneV5() {
  const v5 = JSON.parse(backupV5);
  const runs: RunLog[] = [
    ...[[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3], [3, 1]].map(([w, r], i) => run(`c25k-${w}-${r}`, new Date(Date.UTC(2026, 10, 2 + i * 2, 6)).toISOString(), { planned: prog(w, r), rpe: 6, distanceKm: 3 + i / 10 })),
    run('free-1', '2026-11-05T07:00:00.000Z', { durationSecs: 900, structure: { warmup: 0, blocks: [{ run: 900, walk: 0, reps: 1 }], cooldown: 0 }, source: 'timer' }),
    run('il-run:runs/x', '2026-11-08T12:00:00.000Z', { source: 'import', sourceUpdatedAt: '2026-11-08T13:00:00.000Z', mixed: true }),
  ];
  const cursor = { ref: prog(3, 3), at: '2026-11-16T00:00:00.000Z' };
  const profile = { ...v5.profile, runPlan: { runsPerWeek: 3, runDays: [2, 4, 6], liftDays: [1, 3, 5], cursor } };
  return { ...v5, profile, runs };
}

async function seedV5(name: string, v5: ReturnType<typeof partlyDoneV5>) {
  const old = new Dexie(name);
  old.version(1).stores(V1_STORES);
  for (let v = 2; v <= 4; v++) old.version(v).stores(V1_STORES);
  old.version(5).stores(V5_STORES);
  await old.table('kv').put({ key: 'profile', value: v5.profile });
  await old.table('mesocycles').bulkPut(v5.mesocycles);
  await old.table('logs').bulkPut(v5.logs);
  await old.table('lifts').bulkPut(v5.lifts);
  await old.table('reviews').bulkPut(v5.reviews);
  await old.table('runs').bulkPut(v5.runs);
  old.close();
}

describe('Dexie v5 -> v6: Couch-to-5K moves into the fixed-id cardio cycle', () => {
  it('a partly done program keeps its position, every run and all lifting data', async () => {
    const v5 = partlyDoneV5();
    // Where the v5 app had the user: week 3 run 3 (the skip cursor is newer than every program run).
    const before = nextProgramRun(v5.runs, v5.profile.runPlan.cursor);
    expect(before).toEqual(prog(3, 3));
    const name = `cardio-upgrade-${++n}`;
    await seedV5(name, v5);

    const db = new LiftCycleDB(name);
    const snap = await readSnapshot(db);
    expect(db.verno).toBe(SCHEMA_VERSION);
    // Nothing resets: same next run, same schedule.
    expect(await nextRun(db)).toEqual(before);
    expect(await getRunPlan(db)).toEqual(normaliseRunPlan(v5.profile.runPlan));
    // One active cycle with the fixed id, holding the cursor; stamped from the data, not the clock.
    expect(snap.cardioCycles).toHaveLength(1);
    const cycle = snap.cardioCycles![0];
    expect(cycle).toMatchObject({ id: 'c25k-legacy', status: 'active', program: 'c25k', cursor: v5.profile.runPlan.cursor, createdAt: v5.runs[0].date, updatedAt: v5.profile.runPlan.cursor.at });
    // Program runs point at their sessions; everything else about every run is unchanged (updatedAt included).
    const byId = new Map(snap.runs!.map((r) => [r.id, r]));
    for (const r of v5.runs) {
      const got = byId.get(r.id)!;
      const { cycleId, plannedSessionId, ...rest } = got;
      expect(rest).toEqual(r);
      if (r.planned) expect([cycleId, plannedSessionId]).toEqual(['c25k-legacy', `c25k-legacy-w${r.planned.week}r${r.planned.run}`]);
      else expect(cycleId ?? plannedSessionId).toBeUndefined();
    }
    // Lifting data and the profile are untouched.
    expect(snap.profile).toEqual(v5.profile);
    expect(snap.mesocycles).toEqual(v5.mesocycles);
    expect(snap.logs).toEqual(v5.logs);
    expect(snap.lifts).toEqual(v5.lifts);
    expect(snap.reviews).toEqual(v5.reviews);
    expect(replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile)).toEqual(replayLiftStates(v5.lifts, v5.logs, v5.mesocycles, v5.profile));

    // The program carries on from there.
    await saveRun(db, run('c25k-3-3', '2026-11-18T06:00:00.000Z', { planned: prog(3, 3) }), '2026-11-18T07:00:00.000Z');
    expect(await nextRun(db)).toEqual(prog(4, 1));
    expect((await listRuns(db)).find((r) => r.id === 'c25k-3-3')!.plannedSessionId).toBe('c25k-legacy-w3r3');
  });

  it('is idempotent and matches the backup upgrade, so two devices that migrate apart merge with no changes', async () => {
    const v5 = partlyDoneV5();
    const name = `cardio-upgrade-${++n}`;
    await seedV5(name, v5);
    const device = await readSnapshot(new LiftCycleDB(name));
    // Opening again does not migrate again.
    const reopened = await readSnapshot(new LiftCycleDB(name));
    expect(reopened).toEqual(device);
    // The same data exported as a v5 file and parsed migrates to the same records.
    const file = parseBackup(JSON.stringify({ ...v5, schemaVersion: 5 }));
    expect(file.cardioCycles).toEqual(device.cardioCycles);
    expect(new Set(file.runs)).toEqual(new Set(device.runs));
    // Merge both ways: nothing added or updated, no cycle archived.
    for (const [a, b] of [[device, file], [file, device]] as const) {
      const { result, summary } = mergeSnapshots(a, b);
      expect(summary).toMatchObject({ added: 0, updated: 0, archivedPlans: 0 });
      expect(result.cardioCycles).toEqual(device.cardioCycles);
    }
  });

  it('a v5 database without any Couch-to-5K state gets no cycle', async () => {
    const v5 = JSON.parse(backupV5);
    const name = `cardio-upgrade-${++n}`;
    await seedV5(name, { ...v5, runs: [v5.runs[1]] }); // only the free run, no run plan
    const db = new LiftCycleDB(name);
    const snap = await readSnapshot(db);
    expect(snap.cardioCycles).toEqual([]);
    expect(snap.runs).toEqual([v5.runs[1]]);
    expect(await nextRun(db)).toEqual(prog(1, 1));
  });
});

describe('older backups import into v6', () => {
  const fixtures: [number, string][] = [[1, backupV1], [2, backupV2], [3, backupV3], [4, backupV4], [5, backupV5], [6, backupV6]];

  it.each(fixtures)('backup v%i parses, imports and round-trips', async (v, text) => {
    expect(JSON.parse(text).schemaVersion).toBe(v);
    const file = parseBackup(text);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    // Only files with Couch-to-5K state (v5 and v6 fixtures) have a cycle.
    expect(snap.cardioCycles!.map((c) => c.id)).toEqual(v >= 5 ? ['c25k-legacy'] : []);
    const back = parseBackup(JSON.stringify(toBackup(snap, file.exportedAt)));
    expect({ ...back, runs: undefined }).toEqual({ ...file, runs: undefined });
    expect(new Set(back.runs)).toEqual(new Set(file.runs));
  });

  it('the v6 fixture parses unchanged: walks, rides, the cycle and its cursor', async () => {
    const file = parseBackup(backupV6);
    expect(file).toEqual({ ...JSON.parse(backupV6), schemaVersion: SCHEMA_VERSION, customExercises: [], locations: [] }); // v6 -> v7 only adds empty lists
    const db = freshDb();
    await writeSnapshot(db, file);
    expect(await nextRun(db)).toEqual(prog(1, 3)); // the cursor on the cycle
    const runs = await listRuns(db);
    expect(runs.map((r) => [r.id, r.modality ?? 'run'])).toEqual([['ride-fri', 'cycle'], ['walk-thu', 'incline-walk'], ['run-wed', 'run'], ['run-free', 'run']]);
    expect(runs.find((r) => r.id === 'walk-thu')!.inclinePct).toBe(12);
  });

  it('rejects damaged cardio records', () => {
    const f = JSON.parse(backupV6);
    expect(() => parseBackup(JSON.stringify({ ...f, cardioCycles: {} }))).toThrow(/damaged/);
    expect(() => parseBackup(JSON.stringify({ ...f, cardioCycles: [{ id: 'x' }] }))).toThrow(/damaged/);
    expect(() => parseBackup(JSON.stringify({ ...f, runs: [{ ...f.runs[2], modality: 'swim' }] }))).toThrow(/damaged/);
  });
});

describe('cardio in backups and merges', () => {
  const empty: Snapshot = { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [] };

  it('round-trips walks, rides and the cycle through export, parse and replace-import', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
    await saveRun(db, run('r1', '2026-12-02T06:00:00.000Z', { planned: prog(1, 1) }), '2026-12-02T07:00:00.000Z');
    await saveRun(db, run('w1', '2026-12-03T06:00:00.000Z', { modality: 'incline-walk', inclinePct: 12, durationSecs: 1800, rpe: 5 }), '2026-12-03T07:00:00.000Z');
    await saveRun(db, run('c1', '2026-12-04T06:00:00.000Z', { modality: 'cycle', durationSecs: 3600, distanceKm: 21.5 }), '2026-12-04T07:00:00.000Z');
    await skipRun(db, '2026-12-05T00:00:00.000Z');
    const snap = await readSnapshot(db);
    expect(snap.cardioCycles).toHaveLength(1);
    const file = parseBackup(JSON.stringify(toBackup(snap, '2026-12-06T00:00:00.000Z')));
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    const db2 = freshDb();
    await writeSnapshot(db2, file);
    const back = await readSnapshot(db2);
    expect(back.cardioCycles).toEqual(snap.cardioCycles);
    expect(new Set(back.runs)).toEqual(new Set(snap.runs));
    expect(await nextRun(db2)).toEqual(prog(1, 3));
    // A replace-import of a file without cardio cycles leaves none.
    await writeSnapshot(db2, { ...file, cardioCycles: undefined });
    expect(await getC25kCycle(db2)).toBeNull();
  });

  it('merges cycles like lifting cycles: newest wins, retired sessions are unioned, one stays active; idempotent', () => {
    const base = buildC25kCycle({ at: day(0) });
    const local: CardioCycle = { ...base, cursor: { ref: prog(2, 1), at: day(3) }, updatedAt: day(3) };
    const incoming: CardioCycle = { ...base, updatedAt: day(2), retired: [{ ...base.sessions[0], id: 'c25k-legacy-old' }] };
    const other: CardioCycle = { ...buildC25kCycle({ id: 'base-1', at: day(5) }), program: 'base', goal: 'base' };
    const { result, summary } = mergeSnapshots({ ...empty, cardioCycles: [local] }, { ...empty, cardioCycles: [incoming, other] });
    const byId = new Map(result.cardioCycles!.map((c) => [c.id, c]));
    expect(byId.get('c25k-legacy')!.cursor).toEqual(local.cursor); // local is newer
    expect(byId.get('c25k-legacy')!.retired!.map((s) => s.id)).toEqual(['c25k-legacy-old']);
    expect(byId.get('c25k-legacy')!.status).toBe('archived'); // the newer cycle stays active
    expect(byId.get('base-1')!.status).toBe('active');
    expect(summary.archivedPlans).toBe(1);
    expect(mergeSnapshots(result, { ...empty, cardioCycles: [incoming, other] }).result.cardioCycles).toEqual(result.cardioCycles);
    // A file without cardio cycles leaves the local ones alone.
    expect(mergeSnapshots({ ...empty, cardioCycles: [local] }, empty).result.cardioCycles).toEqual([local]);
  });

  it('merges cardio logs of every modality by id, newest edit wins', () => {
    const w = run('w', day(1), { modality: 'incline-walk', inclinePct: 8 });
    const { result } = mergeSnapshots({ ...empty, runs: [w] }, { ...empty, runs: [{ ...w, inclinePct: 15, updatedAt: day(2) }, run('c', day(1), { modality: 'cycle' })] });
    expect(result.runs!.find((r) => r.id === 'w')!.inclinePct).toBe(15);
    expect(result.runs).toHaveLength(2);
  });
});

describe('logging cardio of every modality', () => {
  it('saves incline walks and rides as one continuous block, never as program runs', async () => {
    const db = freshDb();
    const w = await saveRun(db, run('w', day(1), { modality: 'incline-walk', planned: prog(1, 1), inclinePct: 12.5, durationSecs: 2400, mixed: true }), day(1));
    expect(w.ok && w.run).toMatchObject({ modality: 'incline-walk', inclinePct: 12.5, structure: continuousStructure(2400) });
    expect(w.ok && (w.run.planned ?? w.run.cycleId ?? w.run.mixed)).toBeUndefined();
    const c = await saveRun(db, run('c', day(2), { modality: 'cycle', inclinePct: 5, durationSecs: 4 * 3600 }), day(2)); // longer than a run interval may be
    expect(c.ok && c.run.inclinePct).toBeUndefined();
    expect(await nextRun(db)).toEqual(prog(1, 1));
    expect(await getC25kCycle(db)).toBeNull(); // no Couch-to-5K state yet
    expect(await saveRun(db, run('x', day(3), { modality: 'incline-walk', inclinePct: 60 }), day(3))).toMatchObject({ ok: false, message: /Incline/ });
    expect(await saveRun(db, run('x', day(3), { modality: 'rowing' as never }), day(3))).toMatchObject({ ok: false });
  });

  it('links program runs to the cycle (created on first use) and unlinks a run taken off the program', async () => {
    const db = freshDb();
    const r = await saveRun(db, run('a', day(1), { planned: prog(1, 1) }), day(1));
    expect(r.ok && [r.run.cycleId, r.run.plannedSessionId]).toEqual(['c25k-legacy', 'c25k-legacy-w1r1']);
    expect(await getC25kCycle(db)).toMatchObject({ id: 'c25k-legacy', createdAt: day(1) });
    const off = await saveRun(db, { ...(r.ok ? r.run : run('a', day(1))), planned: undefined }, day(2));
    expect(off.ok && ('cycleId' in off.run || 'plannedSessionId' in off.run)).toBe(false);
  });

  it('skip and repeat move the cursor on the cycle; the schedule stays on the profile', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
    await saveRunPlan(db, { runsPerWeek: 2, runDays: [2, 6], liftDays: [] }, '2026-12-02T00:00:00.000Z');
    expect(await getC25kCycle(db)).toBeNull(); // a schedule alone creates no cycle
    await skipRun(db, '2026-12-03T00:00:00.000Z');
    expect((await getC25kCycle(db))!.cursor).toEqual({ ref: prog(1, 2), at: '2026-12-03T00:00:00.000Z' });
    expect((await getProfile(db))!.runPlan).toEqual({ runsPerWeek: 2, runDays: [2, 6], liftDays: [] });
    // Editing the schedule does not bump the cycle.
    await saveRunPlan(db, { ...(await getRunPlan(db)), runsPerWeek: 3 }, '2026-12-04T00:00:00.000Z');
    expect((await getC25kCycle(db))!.updatedAt).toBe('2026-12-03T00:00:00.000Z');
    expect(await repeatRunWeek(db, '2026-12-05T00:00:00.000Z')).toEqual(prog(1, 1));
    // Undo (as the Cardio tab does): restore the plan as it was.
    await saveRunPlan(db, { runsPerWeek: 3, runDays: [2, 6], liftDays: [] }, '2026-12-06T00:00:00.000Z');
    expect((await getC25kCycle(db))!.cursor).toBeUndefined();
    expect(await nextRun(db)).toEqual(prog(1, 1));
  });
});

describe('cardio never touches lifting', () => {
  it('walks, rides, program runs and the cycle leave lift state, volume, review and prescriptions unchanged', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: day(0), mesoId: 'm1' });
    for (let d = 1; d <= 3; d += 2) {
      const meso = (await getActiveMeso(db))!;
      const session = nextPlannedSession(meso, await getLogs(db, meso.id))!;
      const rx = await prescribeSession(db, session, { now: day(d) });
      await completeSession(db, { id: `log-${d}`, meso, session, prescriptions: rx, sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir }))), now: day(d) });
    }
    const before = await readSnapshot(db);
    const reviewBefore = (await draftReview(db, { now: day(5), nextId: 'm2' }))!;
    const next = nextPlannedSession((await getActiveMeso(db))!, await getLogs(db, 'm1'))!;
    const rxBefore = await prescribeSession(db, next, { now: day(5) });

    await saveRun(db, run('r', day(1), { planned: prog(1, 1), rpe: 9 }), day(1));
    await saveRun(db, run('w', day(2), { modality: 'incline-walk', inclinePct: 15, durationSecs: 3600, rpe: 8 }), day(2));
    await saveRun(db, run('c', day(2), { modality: 'cycle', durationSecs: 7200, rpe: 9 }), day(2));
    await skipRun(db, day(3));

    const after = await readSnapshot(db);
    expect(after.cardioCycles).toHaveLength(1);
    expect({ ...after, runs: undefined, cardioCycles: undefined, profile: null }).toEqual({ ...before, runs: undefined, cardioCycles: undefined, profile: null });
    expect(weeklySetsByMuscle(await getAllLogs(db), day(0), day(7))).toEqual(weeklySetsByMuscle(before.logs, day(0), day(7)));
    const reviewAfter = (await draftReview(db, { now: day(5), nextId: 'm2' }))!;
    expect([reviewAfter.weaknesses, reviewAfter.changes]).toEqual([reviewBefore.weaknesses, reviewBefore.changes]);
    expect(await prescribeSession(db, next, { now: day(5) })).toEqual(rxBefore);
    const merged = mergeSnapshots(before, after).result;
    expect(merged.lifts).toEqual(mergeSnapshots(before, { ...after, runs: [], cardioCycles: [] }).result.lifts);
  });

  it('no lifting engine file imports cardio code', () => {
    const files = import.meta.glob('../engine/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const cardio = /runs|runSchedule|runStats|cardio/;
    for (const [path, src] of Object.entries(files)) {
      if (cardio.test(path) || path.endsWith('index.ts') || path.endsWith('.test.ts')) continue;
      expect(src, path).not.toMatch(/from '\.\/(runs|runStats|runSchedule|cardio[^']*)'/);
    }
  });
});
