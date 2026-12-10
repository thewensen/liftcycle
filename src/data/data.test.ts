import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import backupV1 from './fixtures/backup-v1.json?raw';
import { DRAFT_KEY, getMeta, LiftCycleDB, readSnapshot, setMeta, writeSnapshot } from './db';
import { BackupError, logsToCsv, mergeSnapshots, parseBackup, toBackup } from './backup';
import type { Snapshot } from './backup';
import {
  acceptReview, completeSession, draftReview, finishDraft, getActiveMeso, getLogs, getProfile, nextPlannedSession, onboard, prescribeSession,
} from './app';
import type { LoggedSet } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`test-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();

async function setup(months = 2) {
  const db = freshDb();
  await onboard(db, {
    experienceMonths: months, goals: { hyp: 1 }, daysPerWeek: 3, healthFlag: false,
    baselines: { squat: { load: 60, reps: 5 }, bench: { load: 40, reps: 5 } }, now: day(0), mesoId: 'm1',
  });
  return db;
}

/** Run every remaining session of the active cycle, doing exactly what was prescribed. */
async function runCycle(db: LiftCycleDB, start: number) {
  let d = start;
  for (;;) {
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, await getLogs(db, meso.id));
    if (!session) return d;
    const rx = await prescribeSession(db, session, { now: day(d) });
    const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: p.targetRir })));
    await completeSession(db, { id: `log-${session.id}`, meso, session, prescriptions: rx, sets, now: day(d) });
    d += 2;
  }
}

describe('app flow', () => {
  it('onboards a novice onto linear progression and progresses loads', async () => {
    const db = await setup();
    const meso = (await getActiveMeso(db))!;
    expect(meso.model).toBe('lp');
    const s1 = nextPlannedSession(meso, [])!;
    const rx1 = await prescribeSession(db, s1, { now: day(0) });
    expect(rx1.find((p) => p.exerciseId === 'squat')!.load).toBe(47.5); // 80% of 60, floored
    await runCycle(db, 1);
    const sq = await db.lifts.get('squat');
    expect(sq!.workingLoad).toBeGreaterThan(47.5);
  });

  it('completes a full cycle, drafts a review and starts the next cycle', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    expect(meso.model).toBe('dup');
    await runCycle(db, 1);
    const draft = (await draftReview(db, { now: day(60), nextId: 'm2' }))!;
    expect(draft.next.index).toBe(2);
    expect(draft.weaknesses.length).toBeGreaterThan(0); // e.g. calves untrained in the 3-day template
    await acceptReview(db, draft, { now: day(60), reviewId: 'r1' });
    const active = (await getActiveMeso(db))!;
    expect(active.id).toBe('m2');
    expect((await db.mesocycles.get('m1'))!.status).toBe('complete');
    expect(await db.reviews.count()).toBe(1);
  });

  it('deload sessions prescribe fewer sets', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const deload = meso.sessions.find((s) => s.deload)!;
    const normal = meso.sessions[0];
    const a = await prescribeSession(db, deload, { now: day(1) });
    const b = await prescribeSession(db, normal, { now: day(1) });
    expect(a[0].sets).toBeLessThan(b[0].sets);
  });
});

describe('backup', () => {
  it('round-trips through export and import', async () => {
    const db = await setup();
    await runCycle(db, 1);
    const snap = await readSnapshot(db);
    const file = JSON.stringify(toBackup(snap, day(30)));
    const parsed = parseBackup(file);
    const other = freshDb();
    await writeSnapshot(other, mergeSnapshots(await readSnapshot(other), parsed).result);
    const copy = await readSnapshot(other);
    expect(copy.logs).toHaveLength(snap.logs.length);
    expect(copy.lifts).toHaveLength(snap.lifts.length);
    expect(copy.profile).toEqual(snap.profile);
  });

  it('rejects bad files with friendly messages', () => {
    expect(() => parseBackup('nope')).toThrow(BackupError);
    expect(() => parseBackup('{"app":"other"}')).toThrow(/not a LiftCycle/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 99 }))).toThrow(/newer version/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 1, mesocycles: [] }))).toThrow(/incomplete/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 1, mesocycles: [{}], logs: [], lifts: [], reviews: [] }))).toThrow(/damaged/);
  });

  it('merge: newer wins, merge is idempotent, and only one plan stays active', () => {
    const meso = (id: string, createdAt: string) => ({ id, createdAt, updatedAt: createdAt, status: 'active' }) as Snapshot['mesocycles'][number];
    const log = (id: string, updatedAt: string, reps: number) => ({ id, mesoId: 'a', plannedSessionId: id, date: updatedAt, updatedAt, sets: [{ exerciseId: 'squat', load: 50, reps }] });
    const local: Snapshot = { profile: null, mesocycles: [meso('a', day(1))], logs: [log('l1', day(1), 5)], lifts: [], reviews: [] };
    const incoming: Snapshot = { profile: null, mesocycles: [meso('b', day(5))], logs: [log('l1', day(2), 6), log('l2', day(2), 5)], lifts: [], reviews: [] };
    const { result, summary } = mergeSnapshots(local, incoming);
    expect(result.logs.find((l) => l.id === 'l1')!.sets[0].reps).toBe(6);
    expect(result.logs).toHaveLength(2);
    expect(result.mesocycles.filter((m) => m.status === 'active').map((m) => m.id)).toEqual(['b']);
    expect(summary.archivedPlans).toBe(1);
    const again = mergeSnapshots(result, incoming);
    expect(again.summary.added + again.summary.updated).toBe(0);
    expect(again.result).toEqual(result);
  });

  it('exports CSV', () => {
    const csv = logsToCsv([{ id: 'x', mesoId: 'm', plannedSessionId: 'p', date: '2027-01-01', updatedAt: '', sets: [{ exerciseId: 'squat', load: 60, reps: 5, rir: 2 }] }]);
    expect(csv.split('\n')).toEqual(['date,session,exercise,load_kg,reps,rir,warmup,pain', '2027-01-01,p,squat,60,5,2,0,0']);
  });
});

const fixedSets = (ids: string[], load: number, reps: number): LoggedSet[] =>
  ids.flatMap((exerciseId) => [0, 1, 2].map(() => ({ exerciseId, load, reps, rir: 2 })));

describe('session completion and review (data layer)', () => {
  it('completeSession stores the log and updated lift states together', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const before = (await db.lifts.get('squat'))!;
    await completeSession(db, { id: 'c1', meso, session, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 7), now: day(1) });
    expect((await db.logs.get('c1'))!.mesoId).toBe('m1');
    const after = (await db.lifts.get('squat'))!;
    expect(after.updatedAt).toBe(day(1));
    expect(after.e1rmHistory.length).toBe(before.e1rmHistory.length + 1);
  });

  it('acceptReview completes the old cycle, activates the new one and saves new goals', async () => {
    const db = await setup(24);
    const draft = (await draftReview(db, { now: day(30), nextId: 'm2' }))!;
    await acceptReview(db, draft, { now: day(30), reviewId: 'r1', goals: { str: 1 } as never });
    expect((await getActiveMeso(db))!.id).toBe('m2');
    expect((await db.mesocycles.get('m1'))!.status).toBe('complete');
    expect((await db.reviews.get('r1'))!.nextMesoId).toBe('m2');
    expect((await getProfile(db))!.updatedAt).toBe(day(30));
  });

  it('finishDraft saves to the draft cycle and deletes the draft', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const draft = { mesoId: meso.id, session, prescriptions: rx, readiness: 3, entries: [] };
    await setMeta(db, DRAFT_KEY, draft);
    const res = await finishDraft(db, draft, { id: 'f1', sets: fixedSets([rx[0].exerciseId], 60, 7), now: day(1) });
    expect(res.ok).toBe(true);
    expect((await db.logs.get('f1'))!.mesoId).toBe(meso.id);
    expect(await getMeta(db, DRAFT_KEY)).toBeUndefined();
  });

  it('finishDraft keeps the draft and saves nothing when its cycle is no longer active', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const draft = { mesoId: meso.id, session, prescriptions: rx, readiness: 3, entries: [] };
    await setMeta(db, DRAFT_KEY, draft);
    const review = (await draftReview(db, { now: day(2), nextId: 'm2' }))!;
    await acceptReview(db, review, { now: day(2), reviewId: 'r1' });
    const res = await finishDraft(db, draft, { id: 'f1', sets: fixedSets([rx[0].exerciseId], 60, 7), now: day(3) });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/no longer active/);
    expect(await db.logs.count()).toBe(0);
    expect(await getMeta(db, DRAFT_KEY)).toEqual(draft);
  });
});

describe('import', () => {
  it('replace-import discards a draft whose cycle is not in the imported data', async () => {
    const db = await setup(24);
    await setMeta(db, DRAFT_KEY, { mesoId: 'm1', entries: [] });
    const snap = await readSnapshot(db);
    await writeSnapshot(db, { ...snap, mesocycles: snap.mesocycles.map((m) => ({ ...m, id: 'other' })) });
    expect(await getMeta(db, DRAFT_KEY)).toBeUndefined();
    expect((await readSnapshot(db)).mesocycles.map((m) => m.id)).toEqual(['other']);
  });

  it('replace-import keeps a draft whose cycle is still active in the imported data', async () => {
    const db = await setup(24);
    await setMeta(db, DRAFT_KEY, { mesoId: 'm1', entries: [] });
    await writeSnapshot(db, await readSnapshot(db));
    expect(await getMeta(db, DRAFT_KEY)).toEqual({ mesoId: 'm1', entries: [] });
  });

  it('migration: a schema v1 backup still parses and imports', async () => {
    const file = parseBackup(backupV1);
    expect(file.schemaVersion).toBe(1);
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(snap.profile!.daysPerWeek).toBe(3);
    expect(snap.logs).toHaveLength(1);
    expect((await getActiveMeso(db))!.id).toBe('m1');
    expect((await db.lifts.get('bench'))!.e1rm).toBe(100); // v1 lifts have no origin and are kept as-is
  });
});

describe('multi-device merge', () => {
  it('recomputes lift state from merged logs to match training on one device', async () => {
    const a = await setup(24);
    const base = await readSnapshot(a);
    const b = freshDb();
    await writeSnapshot(b, base);
    const seq = freshDb();
    await writeSnapshot(seq, base);

    const meso = (await getActiveMeso(a))!;
    const [s1, s2] = meso.sessions;
    const log = async (db: LiftCycleDB, s: typeof s1, id: string, d: number, load: number) => {
      const rx = await prescribeSession(db, s, { now: day(d) });
      await completeSession(db, { id, meso, session: s, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), load, 6), now: day(d) });
    };
    await log(a, s1, 'x1', 1, 70);
    await log(b, s2, 'x2', 3, 75);
    await log(seq, s1, 'x1', 1, 70);
    await log(seq, s2, 'x2', 3, 75);

    const { result } = mergeSnapshots(await readSnapshot(a), await readSnapshot(b));
    const expected = await readSnapshot(seq);
    const byId = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
    expect(byId(result.lifts)).toEqual(byId(expected.lifts));
    // Naive newest-wins would have taken device B's squat, which never saw session 1.
    expect(result.lifts.find((l) => l.exerciseId === 'squat')!.e1rmHistory.length).toBe(
      (await b.lifts.get('squat'))!.e1rmHistory.length + (s1.exercises.some((e) => e.exerciseId === 'squat') ? 1 : 0),
    );
    // Merging again is a no-op.
    expect(mergeSnapshots(result, await readSnapshot(b)).result).toEqual(result);
  });
});
