import { describe, expect, it } from 'vitest';
import { DEFAULT_EQUIPMENT, dumbbellLoads, HOME_DEFAULT, loadableLoads, plateStock } from './equipment';
import { EXERCISES } from './exercises';
import { sessionE1RM } from './e1rm';
import { updateLiftState } from './progression';
import { generalWarmup, MOBILITY, rampSets, sessionWarmupMinutes } from './warmup';
import type { EquipmentProfile } from './types';

const GYM = DEFAULT_EQUIPMENT;
const HOME: EquipmentProfile = { ...HOME_DEFAULT, gymType: 'custom', available: ['barbell', 'rack', 'flat_bench', 'dumbbell', 'bodyweight'], plates: plateStock([20, 10, 5, 2.5, 1.25]) };

describe('rampSets', () => {
  it('ramps 50% x 8, 70% x 5, 85% x 3 for a heavy barbell lift, snapped to loadable weights', () => {
    const sets = rampSets('squat', GYM, 100);
    expect(sets.map((s) => s.reps)).toEqual([8, 5, 3]);
    const loads = sets.map((s) => s.load);
    expect(loads).toEqual([50, 70, 85]);
    for (const l of loads) expect(loadableLoads('squat', GYM)).toContain(l);
  });

  it('never prescribes a load the equipment cannot make, and never reaches the working load', () => {
    for (const eq of [GYM, HOME]) for (const e of EXERCISES) for (const w of [20, 32.5, 47.5, 61, 87.5, 142.5]) {
      for (const s of rampSets(e, eq, w)) {
        const list = loadableLoads(e, eq);
        if (list.length) expect(list.some((x) => Math.abs(x - s.load) < 1e-6), `${e.id} ${w}: ${s.load}`).toBe(true);
        expect(s.load).toBeLessThan(w);
        expect(s.load).toBeGreaterThan(0);
      }
    }
  });

  it('is strictly increasing', () => {
    for (const w of [25, 40, 55, 72.5, 100, 160]) {
      const loads = rampSets('bench', GYM, w).map((s) => s.load);
      expect(loads).toEqual([...loads].sort((a, b) => a - b));
      expect(new Set(loads).size).toBe(loads.length);
    }
  });

  it('starts with the empty bar when 50% would be at or under the bar', () => {
    const sets = rampSets('squat', GYM, 40);
    expect(sets[0]).toEqual({ load: 20, reps: 10, kind: 'bar' });
    expect(sets.filter((s) => s.load === 20)).toHaveLength(1);
  });

  it('light loads get fewer ramp sets, and nothing when the work set is the bar', () => {
    expect(rampSets('squat', GYM, 30).length).toBeLessThan(rampSets('squat', GYM, 100).length);
    expect(rampSets('squat', GYM, 20)).toEqual([]);
    expect(rampSets('bench', GYM, 20)).toEqual([]);
  });

  it('snaps dumbbell ramps to the dumbbells the user has', () => {
    const sets = rampSets('db_bench', GYM, 30);
    const have = dumbbellLoads(GYM);
    expect(sets.length).toBeGreaterThan(0);
    for (const s of sets) expect(have).toContain(s.load);
  });

  it('gives isolation and machine lifts one light feel set at about 50%', () => {
    expect(rampSets('curl', GYM, 16)).toEqual([{ load: 8, reps: 10, kind: 'feel' }]);
    const leg = rampSets('leg_press', GYM, 140);
    expect(leg).toHaveLength(1);
    expect(leg[0].kind).toBe('feel');
    expect(leg[0].load).toBeLessThanOrEqual(70);
    expect(leg[0].load).toBeGreaterThan(50);
  });

  it('gives bodyweight and band lifts none', () => {
    expect(rampSets('push_up', GYM, 0)).toEqual([]);
    expect(rampSets('band_row', GYM, 0)).toEqual([]);
  });
});

describe('warm-up sets are not work', () => {
  const warm = [{ exerciseId: 'squat', load: 20, reps: 10, warmup: true }, { exerciseId: 'squat', load: 60, reps: 5, warmup: true }];
  const work = [1, 2, 3].map(() => ({ exerciseId: 'squat', load: 100, reps: 5, rir: 2 }));

  it('e1RM ignores warm-up sets', () => {
    expect(sessionE1RM([...warm, ...work], 24)).toBe(sessionE1RM(work, 24));
    expect(sessionE1RM(work, 24)).not.toBeNull();
    expect(sessionE1RM(warm, 24)).toBeNull();
  });

  it('progression is identical with or without warm-up sets', () => {
    const state = {
      exerciseId: 'squat', workingLoad: 100, e1rm: 130, e1rmHistory: [], track: 'dup', outcomes: [], missStreak: 0, resets: 0,
      painFlag: false, updatedAt: '2026-01-01T00:00:00.000Z',
    } as unknown as Parameters<typeof updateLiftState>[0];
    const plan = { exerciseId: 'squat', sets: 3, reps: 5, repMin: 5, repMax: 5, load: 100, scheme: 'dup', targetRir: 2, reasons: [] } as unknown as Parameters<typeof updateLiftState>[1];
    const ctx = { date: '2026-02-01T00:00:00.000Z', experienceMonths: 24 };
    const a = updateLiftState(state, plan, [...warm, ...work], ctx, GYM);
    const b = updateLiftState(state, plan, work, ctx, GYM);
    expect(a).toEqual(b);
    // A session of only warm-ups changes nothing.
    expect(updateLiftState(state, plan, warm, ctx, GYM)).toEqual({ ...state, updatedAt: ctx.date });
  });
});

describe('general warm-up', () => {
  it('has a 15-20 move library tagged by region', () => {
    expect(MOBILITY.length).toBeGreaterThanOrEqual(15);
    expect(MOBILITY.length).toBeLessThanOrEqual(20);
    expect(new Set(MOBILITY.map((m) => m.id)).size).toBe(MOBILITY.length);
    for (const m of MOBILITY) { expect(m.regions.length).toBeGreaterThan(0); expect(m.cue.length).toBeGreaterThan(10); expect(m.dose.length).toBeGreaterThan(0); }
  });

  it('picks 3-5 min of cardio and 4-6 moves for the session muscles', () => {
    const legs = generalWarmup(['squat', 'rdl', 'leg_curl', 'calf_raise']);
    expect(legs.cardioMinutes).toBeGreaterThanOrEqual(3);
    expect(legs.cardioMinutes).toBeLessThanOrEqual(5);
    expect(legs.moves.length).toBeGreaterThanOrEqual(4);
    expect(legs.moves.length).toBeLessThanOrEqual(6);
    const names = legs.moves.map((m) => m.id);
    expect(names).toEqual(expect.arrayContaining(['leg_swings', 'bw_squats']));
    expect(names).not.toContain('arm_circles');
  });

  it('push days get shoulder moves, pull days get pull moves', () => {
    const push = generalWarmup(['bench', 'ohp', 'pushdown']).moves.map((m) => m.id);
    expect(push).toEqual(expect.arrayContaining(['arm_circles', 'band_pull_aparts', 'scap_push_ups']));
    const pull = generalWarmup(['row', 'pulldown', 'curl']).moves.map((m) => m.id);
    expect(pull).toEqual(expect.arrayContaining(['cat_cow', 'band_pull_aparts', 'dead_hang']));
  });

  it('is deterministic', () => {
    expect(generalWarmup(['squat', 'bench'])).toEqual(generalWarmup(['squat', 'bench']));
  });

  it('adds warm-up time to the session estimate', () => {
    const lifts = [{ exerciseId: 'squat', load: 100 }, { exerciseId: 'leg_curl', load: 40 }];
    const withGeneral = sessionWarmupMinutes(lifts, GYM, true);
    const rampOnly = sessionWarmupMinutes(lifts, GYM, false);
    expect(rampOnly).toBe(4);
    expect(withGeneral).toBeGreaterThan(rampOnly + 3);
  });
});
