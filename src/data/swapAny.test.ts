import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots } from './backup';
import {
  addMissingEquipment, applyRebuild, finishDraft, getActiveMeso, getEquipment, getProfile, impossibleInActive, onboard, prescribeSession, prescribeSwap, previewRebuild,
  swapForCycle, swapVolumeChanges, updateEquipment,
} from './app';
import { canDo, EXERCISES, HOME_DEFAULT, missingFor, normaliseEquipment } from '../engine';
import type { EquipmentProfile } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`swap-any-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();
const BARE: EquipmentProfile = normaliseEquipment({ ...HOME_DEFAULT, available: ['bodyweight'] });
const sort = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
const asPrescribed = (rx: { exerciseId: string; sets: number; load: number; reps: number; repMax: number; scheme: string; targetRir: number }[]) =>
  rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: p.targetRir })));

async function setup(equipment?: EquipmentProfile) {
  const db = freshDb();
  await onboard(db, {
    experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 3, equipment,
    baselines: { squat: { load: 100, reps: 5 }, bench: { load: 80, reps: 5 } }, now: day(0), mesoId: 'm1',
  });
  return db;
}
const benchSession = (m: { sessions: import('../engine').PlannedSession[] }) => m.sessions.find((s) => s.exercises.some((e) => e.exerciseId === 'bench'))!;
const cableChest = () => EXERCISES.find((e) => e.requires.every((g) => g.includes('cable')) && e.muscles[0].group === 'chest')!.id;

describe('swap to any library exercise (data)', () => {
  it('every library exercise can be swapped in, on a full gym and on bodyweight only, without crashing', async () => {
    for (const equipment of [undefined, BARE]) {
      const db = await setup(equipment);
      const meso = (await getActiveMeso(db))!;
      const from = meso.sessions[0].exercises[0];
      for (const ex of EXERCISES) {
        const rx = await prescribeSwap(db, from, ex.id, { now: day(1) });
        expect(rx.exerciseId, ex.id).toBe(ex.id);
        expect(Number.isFinite(rx.load) && rx.load >= 0 && rx.sets > 0, ex.id).toBe(true);
      }
    }
  });

  it('never carries the load of the exercise being replaced', async () => {
    const db = await setup();
    const meso = (await getActiveMeso(db))!;
    const from = benchSession(meso).exercises.find((e) => e.exerciseId === 'bench')!;
    const bench = await prescribeSwap(db, from, 'bench', { now: day(1) });
    for (const id of ['leg_press', 'lateral_raise', 'db_fly']) {
      const rx = await prescribeSwap(db, from, id, { now: day(1) });
      expect(rx.load, id).not.toBe(bench.load);
    }
  });

  describe('equipment the user has not added', () => {
    it('"Use anyway" keeps the swap through Rebuild plan and equipment edits; "I have this" adds the equipment', async () => {
      const db = await setup(HOME_DEFAULT);
      const to = cableChest();
      expect(canDo(to, HOME_DEFAULT)).toBe(false);
      const now = day(1);
      await swapForCycle(db, 'bench', to, now, 'bench', { anyway: true });
      let meso = (await getActiveMeso(db))!;
      expect(meso.adjustments.keep).toEqual([to]);
      expect(meso.sessions.flatMap((s) => s.exercises).some((e) => e.exerciseId === to)).toBe(true);
      expect(await impossibleInActive(db, HOME_DEFAULT)).not.toContain(to);
      // Equipment profile untouched by "Use anyway".
      expect(getEquipment(await getProfile(db)).available).not.toContain('cable');
      const r = await previewRebuild(db, day(2));
      if (!r.ok) throw new Error(r.reason);
      await applyRebuild(db, r.preview);
      meso = (await getActiveMeso(db))!;
      expect(meso.sessions.flatMap((s) => s.exercises).some((e) => e.exerciseId === to)).toBe(true);
      expect(meso.sessions.flatMap((s) => s.exercises).some((e) => e.exerciseId === 'bench')).toBe(false);
      // "I have this".
      const eq = await addMissingEquipment(db, to, day(3));
      expect(eq.available).toContain('cable');
      expect(canDo(to, eq)).toBe(true);
      expect(getEquipment(await getProfile(db)).available).toContain('cable');
      expect(missingFor(to, eq)).toEqual([]);
    });

    it('without "Use anyway" a swap to an impossible exercise is replaced by the rebuild, and adjustments carry no keep list', async () => {
      const db = await setup(HOME_DEFAULT);
      await swapForCycle(db, 'bench', cableChest(), day(1));
      expect((await getActiveMeso(db))!.adjustments.keep).toBeUndefined();
      const r = await previewRebuild(db, day(2));
      if (!r.ok) throw new Error(r.reason);
      await applyRebuild(db, r.preview);
      expect((await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises).some((e) => e.exerciseId === cableChest())).toBe(false);
    });

    it('the keep list drops a target once a later swap replaces it', async () => {
      const db = await setup(HOME_DEFAULT);
      await swapForCycle(db, 'bench', cableChest(), day(1), 'bench', { anyway: true });
      await swapForCycle(db, cableChest(), 'db_bench', day(1), 'bench');
      expect((await getActiveMeso(db))!.adjustments.keep).toBeUndefined();
    });
  });

  it('a swap leaves old data alone: logged sessions and untouched adjustments are unchanged', async () => {
    const db = await setup();
    const before = (await getActiveMeso(db))!;
    await swapForCycle(db, 'bench', 'leg_press', day(1));
    const after = (await getActiveMeso(db))!;
    expect(after.adjustments).toEqual({ ...before.adjustments, swaps: { bench: 'leg_press' } });
    expect(await db.logs.count()).toBe(0);
  });

  it('volume note: a swap counts by its own muscles and reports material changes only', async () => {
    const db = await setup();
    const meso = (await getActiveMeso(db))!;
    const session = benchSession(meso);
    const benchSets = session.exercises.find((e) => e.exerciseId === 'bench')!.sets;
    const ch = await swapVolumeChanges(db, session, 'bench', 'leg_press', 'today');
    const chest = ch.find((c) => c.group === 'chest');
    expect(chest).toBeDefined();
    expect(chest!.before - chest!.after).toBeGreaterThanOrEqual(Math.min(benchSets, 2));
    expect(ch.find((c) => c.group === 'quads')!.after).toBeGreaterThan(ch.find((c) => c.group === 'quads')!.before);
    expect(await swapVolumeChanges(db, session, 'bench', 'bench', 'today')).toEqual([]);
    // For the rest of the cycle changes at least as much of this week as today only.
    const cycle = await swapVolumeChanges(db, session, 'bench', 'leg_press', 'cycle');
    expect(Math.abs(cycle.find((c) => c.group === 'chest')!.after - chest!.before)).toBeGreaterThanOrEqual(Math.abs(chest!.after - chest!.before));
  });

  describe('replay equals live', () => {
    async function liveAndReplay(equipment: EquipmentProfile | undefined, to: string, scope: 'swapsToday' | 'swapsCycle') {
      const a = await setup(equipment);
      const b = freshDb();
      await writeSnapshot(b, await readSnapshot(a));
      const meso = (await getActiveMeso(a))!;
      const s1 = benchSession(meso);
      const from = s1.exercises.find((e) => e.exerciseId === 'bench')!;
      if (scope === 'swapsCycle') await swapForCycle(a, 'bench', to, day(1), 'bench', { anyway: !canDo(to, getEquipment(await getProfile(a))) });
      const swapped = { ...s1, exercises: s1.exercises.map((e) => (e === from ? { ...e, exerciseId: to } : e)) };
      const rx = await prescribeSession(a, s1, { now: day(1) });
      rx[s1.exercises.indexOf(from)] = await prescribeSwap(a, from, to, { now: day(1), session: s1 });
      const draft = { mesoId: meso.id, session: swapped, prescriptions: rx, readiness: 3, [scope]: { bench: to } };
      expect((await finishDraft(a, draft, { id: 'x1', sets: asPrescribed(rx), now: day(1) })).ok).toBe(true);
      expect((await a.logs.get('x1'))!.swaps).toEqual({ bench: to });
      const merged = sort(mergeSnapshots(await readSnapshot(b), await readSnapshot(a)).result.lifts);
      expect(merged).toEqual(sort((await readSnapshot(a)).lifts));
      expect((await a.lifts.get(to))!.outcomes.length + (await a.lifts.get(to))!.e1rmHistory.length).toBeGreaterThan(0);
    }
    it('a cross-muscle swap for today only', () => liveAndReplay(undefined, 'leg_press', 'swapsToday'));
    it('a cross-muscle swap for the rest of the cycle', () => liveAndReplay(undefined, 'leg_press', 'swapsCycle'));
    it('an exercise the equipment does not cover, used anyway', () => liveAndReplay(HOME_DEFAULT, cableChest(), 'swapsCycle'));
  });

  it('an equipment change after "Use anyway" does not swap the kept exercise away', async () => {
    const db = await setup(HOME_DEFAULT);
    const to = cableChest();
    await swapForCycle(db, 'bench', to, day(1), 'bench', { anyway: true });
    const swapped = await updateEquipment(db, BARE, { now: day(2), swapActive: true });
    expect(swapped[to]).toBeUndefined();
    expect((await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises).some((e) => e.exerciseId === to)).toBe(true);
  });
});
