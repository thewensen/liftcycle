import { describe, expect, it } from 'vitest';
import { auditPlan } from './audit';
import { generateMesocycle, TIME_FILL, weeklySets, type GenerateInput } from './cycle';
import { HOME_DEFAULT } from './equipment';
import { ALL_GROUPS } from './exercises';
import { blendParams, normaliseGoals } from './goals';
import { planNextCycle } from './nextCycle';
import { initLiftState } from './progression';
import { profileOf } from './quality';
import { sweepInput } from './quality.sweep';
import { weekVolume } from './volume';
import type { MuscleGroup } from './types';

const PUSH: MuscleGroup[] = ['chest', 'shoulders', 'triceps'];
const goals = { hyp: 0.6, str: 0.4 };
const input = (o: Partial<GenerateInput> = {}): GenerateInput =>
  ({ ...sweepInput({ days: 4, goals, priorities: PUSH, equipment: HOME_DEFAULT, minutes: 60, track: 'main', split: 'pplu' }), ...o });
const day = (m: ReturnType<typeof generateMesocycle>, w: number, d: number) => m.sessions.find((s) => s.week === w && s.day === d)!;

describe('spare session time', () => {
  const before = generateMesocycle(input({ fill: false }));
  const after = generateMesocycle(input());

  it('gives a short Pull day more back work, within the session length', () => {
    expect(day(after, 1, 3).minutes!).toBeGreaterThan(day(before, 1, 3).minutes!);
    expect(weekVolume(after).back).toBeGreaterThan(weekVolume(before).back);
    expect(day(after, 1, 3).exercises.some((e) => e.reasons.includes(TIME_FILL))).toBe(true);
    // Same exercises: only sets change, and never down.
    after.sessions.forEach((s, i) => s.exercises.forEach((e, k) => {
      const b = before.sessions[i].exercises[k];
      expect(e.exerciseId).toBe(b.exerciseId);
      expect(e.sets).toBeGreaterThanOrEqual(b.sets);
    }));
  });

  it('keeps priorities ahead, muscles it fills in the band, and leaves the deload alone', () => {
    const top = blendParams(normaliseGoals(goals)).setsBand[1];
    for (const w of [1, 2, 3, 4]) {
      const b = weekVolume(before, w);
      const a = weekVolume(after, w);
      const lowest = Math.min(...PUSH.map((g) => a[g]));
      for (const g of ALL_GROUPS.filter((x) => !PUSH.includes(x) && a[x] > b[x])) {
        expect(a[g]).toBeLessThanOrEqual(lowest);
        expect(a[g]).toBeLessThanOrEqual(top);
      }
      for (const s of after.sessions.filter((x) => x.week === w)) {
        const was = day(before, w, s.day);
        if (s.exercises.some((e, i) => e.sets > was.exercises[i].sets)) expect(s.minutes!).toBeLessThanOrEqual(60);
      }
    }
    expect(after.sessions.filter((s) => s.deload)).toEqual(before.sessions.filter((s) => s.deload));
    expect(auditPlan(after, profileOf(input())).hard).toEqual([]);
  });

  it('changes nothing without a session length or a muscle goal', () => {
    for (const o of [{ sessionMinutes: undefined }, { goals: normaliseGoals({ str: 1 }) }]) {
      expect(generateMesocycle(input(o)).sessions).toEqual(generateMesocycle(input({ ...o, fill: false })).sessions);
    }
  });

  it('never adds sets to a novice progression lift', () => {
    const o = { defaultTrack: 'novice' as const };
    const sets = (m: ReturnType<typeof generateMesocycle>) => m.sessions.flatMap((s) => s.exercises.filter((e) => e.scheme === 'lp').map((e) => e.sets));
    expect(sets(generateMesocycle(input(o)))).toEqual(sets(generateMesocycle(input({ ...o, fill: false }))));
  });

  it('the next cycle fills within +20% of the last one', () => {
    const { id: _i, index: _x, liftTracks: _t, adjustments: _a, ...rest } = input();
    const { meso } = planNextCycle({ ...rest, id: 'm2', prev: before, weaknesses: [], sessionMinutes: 60 });
    expect(weeklySets(meso)).toBeGreaterThan(weeklySets(before));
    expect(weeklySets(meso)).toBeLessThanOrEqual(weeklySets(before) * 1.2);
  });

  it('after missed sessions the next cycle adds no volume', () => {
    const { id: _i, index: _x, liftTracks: _t, adjustments: _a, ...rest } = input();
    const missed = { type: 'adherence' as const, target: 'sessions', severity: 1, confidence: 1, priority: 1, evidence: 'missed' };
    const { meso } = planNextCycle({ ...rest, id: 'm2', prev: before, weaknesses: [missed], sessionMinutes: 60 });
    expect(weeklySets(meso)).toBeLessThanOrEqual(weeklySets(before));
  });

  it('adds nothing for a sore lift or the muscles it trains', () => {
    const liftStates = [{ ...initLiftState('row', 'main', null, '2027-01-01', HOME_DEFAULT), painFlag: true }];
    const a = generateMesocycle(input({ liftStates }));
    const b = generateMesocycle(input({ liftStates, fill: false }));
    for (const w of [1, 2, 3, 4]) expect(weekVolume(a, w).back).toBe(weekVolume(b, w).back);
  });

  it('keeps the low sets of a peaking block', () => {
    const o = { periodisation: 'block' as const, blockPhase: 'realisation' as const, sessionMinutes: 90 };
    const sets = (m: ReturnType<typeof generateMesocycle>) => m.sessions.flatMap((s) => s.exercises.filter((e) => e.scheme === 'block').map((e) => e.sets));
    const plan = generateMesocycle(input(o));
    expect(plan.blockPhase).toBe('realisation');
    expect(sets(plan)).toEqual(sets(generateMesocycle(input({ ...o, fill: false }))));
  });

  it('never makes a muscle drop from one week to the next where it did not before', () => {
    for (const days of [3, 4, 5]) for (const minutes of [60, 75]) {
      const o = sweepInput({ days, goals, priorities: [], equipment: HOME_DEFAULT, minutes, track: 'main' });
      const a = generateMesocycle(o);
      const b = generateMesocycle({ ...o, fill: false });
      for (const w of [1, 2, 3]) for (const g of ALL_GROUPS) {
        const drop = (m: typeof a) => weekVolume(m, w)[g] - weekVolume(m, w + 1)[g];
        // Assisting (half) sets may still move a muscle by a set.
        expect(drop(a)).toBeLessThanOrEqual(Math.max(drop(b), 0) + 1);
      }
    }
  });
});
