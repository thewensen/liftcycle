import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import backupV4 from './fixtures/backup-v4.json?raw';
import backupV6 from './fixtures/backup-v6.json?raw';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots, parseBackup, replayLiftStates } from './backup';
import {
  applyRebuild, completeSession, deleteLog, getActiveMeso, getLogs, getProfile, liftStatesFor, nextPlannedSession, onboard, prescribeCycle,
  prescribeExercise, prescribeSession, prescribeSwap, previewRebuild, restoreLog, setStartingWeight,
} from './app';
import { DEFAULT_EQUIPMENT, getExercise, loadJumpCap, plateBreakdown, swapPlanned } from '../engine';
import type { EquipmentProfile, LiftState, Mesocycle, PlannedExercise, Prescription } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`smart-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();
const BAR15: EquipmentProfile = { ...DEFAULT_EQUIPMENT, barWeight: 15 };

/** A lifter who knows bench, squat, deadlift and OHP but has never done a barbell row (the reported case). */
async function lifter(eq: EquipmentProfile = BAR15, baselines: Record<string, { load: number; reps: number; rir?: number } | null> = {
  bench: { load: 57.5, reps: 5, rir: 0 }, squat: { load: 80, reps: 5, rir: 1 }, deadlift: { load: 100, reps: 5, rir: 1 }, ohp: { load: 37.5, reps: 5, rir: 0 }, row: null,
}) {
  const db = freshDb();
  await onboard(db, { experienceMonths: 24, goals: { hyp: 0.6, str: 0.4 }, daysPerWeek: 4, baselines, now: day(0), mesoId: 'm1', equipment: eq });
  return db;
}
const plannedOf = (meso: Mesocycle, id: string): PlannedExercise => meso.sessions.flatMap((s) => s.exercises).find((e) => e.exerciseId === id)!;
const asDone = (rx: Prescription[], rir = (p: Prescription) => p.targetRir) =>
  rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: rir(p) })));

async function train(db: LiftCycleDB, from: number, count: number, rir?: (p: Prescription) => number) {
  for (let k = 0; k < count; k++) {
    const meso = (await getActiveMeso(db))!;
    const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    const rx = await prescribeSession(db, s, { now: day(from + 2 * k) });
    await completeSession(db, { id: `log-${from + 2 * k}`, meso, session: s, prescriptions: rx, sets: asDone(rx, rir), now: day(from + 2 * k) });
  }
}
const sort = (xs: LiftState[]) => [...xs].sort((a, b) => (a.exerciseId < b.exerciseId ? -1 : 1));

describe('estimate from related lifts (app)', () => {
  it('cause of the reported 15 kg: no history means the empty bar, which is the profile\'s 15 kg bar', async () => {
    const db = await lifter(BAR15, {});
    const meso = (await getActiveMeso(db))!;
    const row = Object.values(await prescribeCycle(db, meso, day(1))).flat().find((p) => p.exerciseId === 'row')!;
    expect(row.load).toBe(15); // no related lift data: today's behaviour, floored at the user's own bar weight
    expect(row.reasons.some((r) => r.startsWith('Estimated from'))).toBe(false);
  });

  it('an unseen barbell row is estimated from the user\'s other lifts in Today, the Cycle tab and swaps', async () => {
    const db = await lifter();
    const meso = (await getActiveMeso(db))!;
    const all = Object.values(await prescribeCycle(db, meso, day(1))).flat();
    const rows = all.filter((p) => p.exerciseId === 'row');
    expect(rows.length).toBeGreaterThan(0);
    for (const p of rows) {
      expect(p.load).toBeGreaterThan(15 + 5);
      expect(plateBreakdown(BAR15, p.load, 15).exact).toBe(true);
      expect(p.reasons.find((r) => r.startsWith('Estimated from related lifts'))).toMatch(/Deadlift e1RM [\d.]+ kg; Bench Press e1RM [\d.]+ kg/);
    }
    const s1 = meso.sessions.find((s) => s.exercises.some((e) => e.exerciseId === 'row'))!;
    const today = (await prescribeSession(db, s1, { now: day(1) })).find((p) => p.exerciseId === 'row')!;
    expect(today.load).toBe(rows.find((p) => p.repMin === today.repMin && p.sets === today.sets)?.load ?? today.load);
    // A swap uses the new exercise's own (estimated) state, never the row's load.
    const pe = plannedOf(meso, 'row');
    const db1 = await prescribeSwap(db, pe, 'db_row', { now: day(1) });
    expect(db1.reasons.some((r) => r.startsWith('Estimated from related lifts'))).toBe(true);
    expect(db1.load).toBeLessThan(today.load);
    expect(db1.load).toBe((await prescribeExercise(db, swapPlanned(pe, 'db_row'), { now: day(1) })).load);
  });

  it('replay equals live, and merge equals training on one device, with estimated lifts', async () => {
    const db = await lifter();
    const base = await readSnapshot(db);
    await train(db, 1, 6, (p) => (p.reasons.some((r) => r.startsWith('Estimated')) ? p.targetRir + 3 : p.targetRir));
    const snap = await readSnapshot(db);
    const seededRow = snap.lifts.find((l) => l.exerciseId === 'row')!;
    expect(seededRow.origin!.seed).toBeTruthy();
    expect(sort(replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile))).toEqual(sort(snap.lifts));
    // Delete and restore a log: the same states come back.
    const last = snap.logs.at(-1)!;
    await deleteLog(db, last.id, day(30));
    await restoreLog(db, last, day(31));
    const back = await readSnapshot(db);
    expect(sort(back.lifts).map(({ updatedAt: _u, ...l }) => l)).toEqual(sort(snap.lifts).map(({ updatedAt: _u, ...l }) => l));
    // Two devices from the same start, one session each, merge like one device doing both.
    const [a, b, seq] = [freshDb(), freshDb(), freshDb()];
    for (const x of [a, b, seq]) await writeSnapshot(x, base);
    const meso = (await getActiveMeso(a))!;
    const [s1, s2] = meso.sessions;
    const log = async (x: LiftCycleDB, s: typeof s1, id: string, d: number) => {
      const rx = await prescribeSession(x, s, { now: day(d) });
      await completeSession(x, { id, meso, session: s, prescriptions: rx, sets: asDone(rx, (p) => p.targetRir + 2), now: day(d) });
    };
    await log(a, s1, 'x1', 1); await log(b, s2, 'x2', 3);
    await log(seq, s1, 'x1', 1); await log(seq, s2, 'x2', 3);
    const { result } = mergeSnapshots(await readSnapshot(a), await readSnapshot(b));
    expect(sort(result.lifts)).toEqual(sort((await readSnapshot(seq)).lifts));
  });

  it('an estimated main lift catches up quickly when the sets feel easy, within the calibration limit', async () => {
    const db = await lifter();
    const loads: number[] = [];
    for (let k = 0; k < 12 && loads.length < 4; k++) {
      const meso = (await getActiveMeso(db))!;
      const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
      const rx = await prescribeSession(db, s, { now: day(1 + 2 * k) });
      const row = rx.find((p) => p.exerciseId === 'row');
      if (row) loads.push(row.load);
      // The row felt easy every time: the top of the range with a rep more in reserve than asked.
      const sets = asDone(rx).map((x) => (x.exerciseId === 'row' ? { ...x, reps: row!.repMax, rir: row!.targetRir + 1 } : x));
      await completeSession(db, { id: `c-${k}`, meso, session: s, prescriptions: rx, sets, now: day(1 + 2 * k) });
    }
    expect(loads.length).toBeGreaterThan(2);
    for (let i = 1; i < loads.length; i++) expect(loads[i]).toBeLessThanOrEqual(loads[i - 1] * 1.5 + 1e-9);
    expect(loads[1]).toBeGreaterThan(loads[0] * (1 + loadJumpCap(false))); // faster than the strict per-session cap
  });

  it('"Set my starting weight": seeds the lift from the user\'s set, flagged, strictly capped, only before any history', async () => {
    const db = await lifter();
    const meso = (await getActiveMeso(db))!;
    const pe = plannedOf(meso, 'row');
    const estimated = await prescribeExercise(db, pe, { now: day(1) });
    expect((await setStartingWeight(db, 'row', { load: 60, reps: 8 }, day(1))).ok).toBe(true);
    const row = (await db.lifts.get('row'))!;
    expect(row.origin).toMatchObject({ baseline: { load: 60, reps: 8 }, userSet: true });
    expect(row.e1rm).toBeCloseTo(60 * (1 + 8 / 30), 6);
    const mine = await prescribeExercise(db, pe, { now: day(1) });
    expect(mine.load).toBeGreaterThan(estimated.load);
    expect(mine.load).toBeLessThanOrEqual(60 * (1 + loadJumpCap(false)) + 1e-9);
    expect(mine.reasons).toContain('Starting weight you set: 60 kg x 8');
    expect(mine.reasons.some((r) => r.startsWith('Estimated from'))).toBe(false);
    // Bad input and bodyweight exercises are refused.
    expect((await setStartingWeight(db, 'row', { load: 60, reps: 20 }, day(1))).ok).toBe(false);
    expect((await setStartingWeight(db, 'push_up', { load: 10, reps: 8 }, day(1))).ok).toBe(false);
    // Once the exercise has logged sets, its history decides.
    await train(db, 1, 4);
    const logged = (await db.logs.toArray()).some((l) => l.sets.some((s) => s.exerciseId === 'row'));
    expect(logged).toBe(true);
    const res = await setStartingWeight(db, 'row', { load: 100, reps: 8 }, day(20));
    expect(res.ok).toBe(false);
    // The user-set start replays like any baseline.
    const snap = await readSnapshot(db);
    expect(sort(replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile))).toEqual(sort(snap.lifts));
  });

  it('"Set my starting weight" sanity bounds: 1000 kg refused, 1.6x the estimate needs confirming, a confirmed high value is strictly capped', async () => {
    const db = await lifter();
    const meso = (await getActiveMeso(db))!;
    const pe = plannedOf(meso, 'row');
    const seedE1rm = (await liftStatesFor(db, ['row'], day(1))).get('row')!.origin!.seed!.e1rm;
    // Typo: refused outright, nothing saved (the reviewer's case was bench 1000 x 5).
    for (const id of ['bench', 'row']) {
      const r = await setStartingWeight(db, id, { load: 1000, reps: 5 }, day(1));
      expect(r.ok).toBe(false);
      expect(r.ok === false && r.confirm).toBeFalsy();
    }
    expect((await db.lifts.get('bench'))!.origin!.userSet).toBeUndefined();
    expect((await db.lifts.get('row'))!.origin!.baseline).toBeNull();
    // 1.6x the estimate: asks first, saves nothing until confirmed.
    const high = Math.round(seedE1rm * 1.6 / (1 + 8 / 30) / 2.5) * 2.5;
    const ask = await setStartingWeight(db, 'row', { load: high, reps: 8 }, day(1));
    expect(ask).toMatchObject({ ok: false, confirm: true });
    expect((await db.lifts.get('row'))!.origin!.baseline).toBeNull();
    // A normal value is accepted straight away (another lift).
    expect((await setStartingWeight(db, 'db_row', { load: 20, reps: 10 }, day(1))).ok).toBe(true);
    // Confirmed: saved as a baseline, and the strict cap applies from there.
    expect((await setStartingWeight(db, 'row', { load: high, reps: 8 }, day(1), { confirmed: true })).ok).toBe(true);
    const rx = await prescribeExercise(db, pe, { now: day(1) });
    expect(rx.load).toBeLessThanOrEqual(high * (1 + loadJumpCap(false)) + 1e-9);
    // After a session the next jump is still within the strict cap (it has a baseline now).
    await train(db, 1, 4, (p) => (p.exerciseId === 'row' ? p.targetRir + 2 : p.targetRir));
    const row = (await db.lifts.get('row'))!;
    const next = await prescribeExercise(db, pe, { now: day(20) });
    expect(next.load).toBeLessThanOrEqual(row.workingLoad * (1 + loadJumpCap(false)) + 1e-9);
  });

  it('Rebuild plan uses the same estimates for the same exercises', async () => {
    const db = await lifter();
    await train(db, 1, 2);
    const before = await prescribeCycle(db, (await getActiveMeso(db))!, day(5));
    const r = await previewRebuild(db, day(5), 'tok');
    if (!r.ok) throw new Error(r.reason);
    await applyRebuild(db, r.preview);
    const after = await prescribeCycle(db, (await getActiveMeso(db))!, day(5));
    const key = (p: Prescription) => [p.exerciseId, p.scheme, p.sets, p.repMin, p.repMax, p.targetRir].join('|');
    const old = new Map(Object.values(before).flat().map((p) => [key(p), p.load]));
    let compared = 0;
    for (const p of Object.values(after).flat()) {
      if (!old.has(key(p)) || (await db.lifts.get(p.exerciseId))?.lastSets) continue;
      compared++;
      expect(p.load, p.exerciseId).toBe(old.get(key(p)));
    }
    expect(compared).toBeGreaterThan(0);
  });

  it('old backups load and replay unchanged: no estimate is added to lifts saved before estimates existed', async () => {
    for (const raw of [backupV4, backupV6]) {
      const file = parseBackup(raw);
      const replayed = replayLiftStates(file.lifts, file.logs, file.mesocycles, file.profile);
      for (const l of replayed) expect(l.origin && 'seed' in l.origin, l.exerciseId).toBeFalsy();
      const db = freshDb();
      await writeSnapshot(db, file);
      const meso = await getActiveMeso(db);
      if (meso) {
        const all = Object.values(await prescribeCycle(db, meso, '2026-12-12T08:00:00.000Z')).flat();
        const eq = (await getProfile(db))!.equipment!;
        for (const p of all) {
          expect(Number.isFinite(p.load), p.exerciseId).toBe(true);
          if (getExercise(p.exerciseId).loadType === 'barbell') expect(p.load).toBeGreaterThanOrEqual(eq.barWeight > 0 ? Math.min(eq.barWeight, eq.bars.ez, eq.bars.smith, eq.bars.trap) : 0);
        }
      }
    }
  });
});
