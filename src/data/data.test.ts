import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { BackupError, logsToCsv, mergeSnapshots, parseBackup, toBackup } from './backup';
import type { Snapshot } from './backup';
import { acceptReview, completeSession, draftReview, getActiveMeso, getLogs, nextPlannedSession, onboard, prescribeSession } from './app';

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
