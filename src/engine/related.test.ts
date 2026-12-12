import { describe, expect, it } from 'vitest';
import {
  ANCHOR_LINKS, checkStartingWeight, estimateFromRelated, hasOwnData, maxPlausibleE1rm, knownLifts, RELATIONS, relationFor, SEED_DISCOUNT, seedLiftState, seedLoad,
} from './related';
import {
  CALIBRATION_LOAD_CAP, hasBaseline, initLiftState, loadJumpCap, prescribe, seededStart, updateLiftState,
} from './progression';
import {
  barWeightFor, DEFAULT_EQUIPMENT, HOME_DEFAULT, isLoadable, lightestLoad, loadableLoads, plateBreakdown, plateStock, snapLoad,
} from './equipment';
import { EXERCISES, getExercise } from './exercises';
import { pctOf1RM } from './e1rm';
import type { EquipmentProfile, KnownLift, LiftState, PlannedExercise } from './types';

const NOW = '2027-01-01T00:00:00.000Z';
const plan = (exerciseId: string, scheme: PlannedExercise['scheme'] = getExercise(exerciseId).main ? 'dup' : 'dp', repMin = 8, repMax = 10, targetRir = 2): PlannedExercise =>
  ({ exerciseId, scheme, sets: 3, repMin, repMax, targetRir, reasons: [] });
const seeded = (id: string, known: KnownLift[], eq: EquipmentProfile = DEFAULT_EQUIPMENT) =>
  initLiftState(id, 'main', null, NOW, eq, { seed: estimateFromRelated(id, known) });
const BENCH: KnownLift[] = [{ exerciseId: 'bench', e1rm: 65.8 }];

/** Home gym with a 15 kg bar and a small plate inventory (pairs counted). */
const SMALL_HOME: EquipmentProfile = {
  ...HOME_DEFAULT, barWeight: 15, plates: [{ kg: 10, pairs: 2 }, { kg: 5, pairs: 2 }, { kg: 2.5, pairs: 1 }],
};

describe('relationship table', () => {
  it('covers every exercise in the library (explicitly, null where no lift predicts it)', () => {
    for (const ex of EXERCISES) expect(ex.id in RELATIONS, ex.id).toBe(true);
    for (const id of Object.keys(RELATIONS)) expect(EXERCISES.some((e) => e.id === id), id).toBe(true);
  });
  it('every loadable exercise has an estimate except core work; no bodyweight or band target is ever seeded', () => {
    for (const ex of EXERCISES) {
      const rel = relationFor(ex.id);
      if (isLoadable(ex)) expect(rel !== null || ex.muscles[0].group === 'core', ex.id).toBe(true);
      else expect(estimateFromRelated(ex.id, [{ exerciseId: 'squat', e1rm: 100 }, { exerciseId: 'bench', e1rm: 80 }, { exerciseId: 'deadlift', e1rm: 120 }]), ex.id).toBeNull();
    }
  });
  it('variants of one movement share an anchor, ratios are positive and only rough ones are "medium" for close variants', () => {
    for (const ex of EXERCISES) {
      const rel = relationFor(ex.id);
      if (!rel) continue;
      expect(rel.ratio, ex.id).toBeGreaterThan(0);
      if (ex.movement) {
        for (const other of EXERCISES.filter((o) => o.movement === ex.movement)) {
          const ro = relationFor(other.id);
          if (ro) expect(ro.anchor, `${ex.id} ~ ${other.id}`).toBe(rel.anchor);
        }
      }
      // Machines, dumbbells and isolation work are never more than a rough estimate.
      if (rel.confidence === 'medium') expect(ex.loadType === 'barbell' || ex.id === 'pulldown', ex.id).toBe(true);
    }
    for (const l of ANCHOR_LINKS) expect(l.ratio).toBeGreaterThan(0);
  });
});

describe('estimateFromRelated', () => {
  it('barbell row from a known bench: a sensible estimate, flagged low confidence', () => {
    const seed = estimateFromRelated('row', BENCH)!;
    expect(seed.from).toEqual([{ exerciseId: 'bench', e1rm: 65.8 }]);
    expect(seed.e1rm).toBeCloseTo(65.8 * 0.75, 1);
    expect(seed.confidence).toBe('low');
    expect(seed.discount).toBe(SEED_DISCOUNT.otherFamily);
  });
  it('averages the related lifts of the most reliable tier', () => {
    const seed = estimateFromRelated('row', [...BENCH, { exerciseId: 'deadlift', e1rm: 120 }])!;
    expect(seed.e1rm).toBeCloseTo((65.8 * 0.75 + 120 * 0.5) / 2, 1);
    expect(seed.from.map((f) => f.exerciseId)).toEqual(['deadlift', 'bench']);
    // A close variant in the same family wins over other families, at a higher start.
    const rdl = estimateFromRelated('rdl', [{ exerciseId: 'deadlift', e1rm: 120 }, { exerciseId: 'squat', e1rm: 100 }])!;
    expect(rdl.from.map((f) => f.exerciseId)).toEqual(['deadlift']);
    expect(rdl).toMatchObject({ confidence: 'medium', discount: SEED_DISCOUNT.sameFamilyMedium });
    expect(rdl.e1rm).toBeCloseTo(90, 6);
  });
  it('per-dumbbell ratios: DB bench ~ 0.38 x barbell bench per hand', () => {
    expect(estimateFromRelated('db_bench', [{ exerciseId: 'bench', e1rm: 100 }])!.e1rm).toBeCloseTo(38, 6);
  });
  it('small isolation lifts never predict big compound lifts', () => {
    expect(estimateFromRelated('deadlift', [{ exerciseId: 'leg_curl', e1rm: 90 }])).toBeNull();
    expect(estimateFromRelated('squat', [{ exerciseId: 'leg_ext', e1rm: 90 }, { exerciseId: 'calf_raise', e1rm: 200 }])).toBeNull();
    // ...but they do predict their own movement on other kit.
    expect(estimateFromRelated('cable_leg_curl', [{ exerciseId: 'leg_curl', e1rm: 60 }])).not.toBeNull();
  });
  it('upper body does not predict lower body (and vice versa, except the deadlift for back work)', () => {
    expect(estimateFromRelated('squat', BENCH)).toBeNull();
    expect(estimateFromRelated('leg_press', BENCH)).toBeNull();
    expect(estimateFromRelated('ohp', [{ exerciseId: 'squat', e1rm: 140 }])).toBeNull();
    expect(estimateFromRelated('row', [{ exerciseId: 'deadlift', e1rm: 140 }])).not.toBeNull();
  });
  it('no related data or no relation: null (today\'s start-light behaviour)', () => {
    expect(estimateFromRelated('row', [])).toBeNull();
    expect(estimateFromRelated('cable_crunch', [{ exerciseId: 'squat', e1rm: 150 }, ...BENCH])).toBeNull();
    expect(estimateFromRelated('push_up', BENCH)).toBeNull();
    expect(estimateFromRelated('row', [{ exerciseId: 'row', e1rm: 80 }])).toBeNull(); // never from itself
  });
});

describe('knownLifts', () => {
  const st = (id: string, e1rm: number | null, extra: Partial<LiftState> = {}): LiftState => ({ ...initLiftState(id, 'main', null, NOW), e1rm, ...extra });
  it('uses real e1RMs only: estimates never feed estimates, pain-flagged lifts are skipped', () => {
    const states = [st('bench', 80), seeded('row', BENCH), st('squat', 120, { painFlag: true }), st('curl', null)];
    expect(knownLifts(states)).toEqual([{ exerciseId: 'bench', e1rm: 80 }]);
  });
  it('pull-ups count through bodyweight and reps, when the bodyweight is known', () => {
    const pu = st('pull_up', null, { lastSets: { load: 0, reps: [8, 7, 6] } });
    expect(knownLifts([pu])).toEqual([]);
    const k = knownLifts([pu], { bodyweight: 80 });
    expect(k[0].exerciseId).toBe('pull_up');
    expect(k[0].e1rm).toBeCloseTo(80 * (1 + 8 / 30), 1); // 6 reps + 2 in reserve
    const seed = estimateFromRelated('pulldown', k)!;
    expect(seed.e1rm).toBeCloseTo(k[0].e1rm * 0.85, 1);
  });
});

describe('seeded starting load', () => {
  it('unseen barbell row with a known bench: not the empty bar, snapped to the plates the user owns', () => {
    for (const eq of [DEFAULT_EQUIPMENT, SMALL_HOME, { ...DEFAULT_EQUIPMENT, barWeight: 15 }]) {
      const s = seeded('row', BENCH, eq);
      const rx = prescribe(plan('row'), s, {}, eq);
      const predicted = 65.8 * 0.75 * pctOf1RM(8, 2);
      expect(rx.load, `bar ${eq.barWeight}`).toBeGreaterThan(eq.barWeight);
      expect(rx.load).toBeLessThanOrEqual(predicted * 0.8 + 1e-9);
      expect(rx.load).toBeGreaterThanOrEqual(Math.min(predicted * 0.6, loadableLoads('row', eq).at(-1)!));
      expect(plateBreakdown(eq, rx.load, eq.barWeight).exact).toBe(true);
      expect(rx.reasons).toContain('Estimated from related lifts: Bench Press e1RM 65.8 kg');
      expect(rx.reasons).toContain('Estimate confidence: low');
    }
    // The user's example: bench e1RM 65.8 with a 15 kg bar and full plates: 27.5 kg, no longer 15 kg.
    expect(prescribe(plan('row'), seeded('row', BENCH, { ...DEFAULT_EQUIPMENT, barWeight: 15 }), {}, { ...DEFAULT_EQUIPMENT, barWeight: 15 }).load).toBe(25);
  });
  it('without related lift data the prescription is exactly the old one', () => {
    for (const id of ['row', 'curl', 'leg_press', 'cable_crunch', 'db_bench']) {
      for (const eq of [DEFAULT_EQUIPMENT, SMALL_HOME]) {
        const old = initLiftState(id, 'main', null, NOW, eq);
        const now = initLiftState(id, 'main', null, NOW, eq, { seed: estimateFromRelated(id, []) });
        expect(now.workingLoad).toBe(old.workingLoad);
        expect(prescribe(plan(id), now, {}, eq)).toEqual(prescribe(plan(id), old, {}, eq));
      }
    }
  });
  it('the start is a 70-80% share of the predicted working load for the plan\'s range', () => {
    const seed = estimateFromRelated('rdl', [{ exerciseId: 'deadlift', e1rm: 150 }])!;
    const s = initLiftState('rdl', 'main', null, NOW, DEFAULT_EQUIPMENT, { seed });
    for (const [lo, rir] of [[5, 1], [8, 2], [12, 3]]) {
      const load = prescribe(plan('rdl', 'dp', lo, lo + 2, rir), s).load;
      const working = 150 * 0.75 * pctOf1RM(lo, rir);
      expect(load).toBe(snapLoad('rdl', DEFAULT_EQUIPMENT, seedLoad(seed, lo, rir), 'floor'));
      expect(load).toBeLessThanOrEqual(working * 0.8 + 1e-9);
      expect(load).toBeGreaterThan(working * 0.7);
    }
  });
  it('a seed is not a baseline: no e1RM, calibration still applies, and it stops once the user logs a set', () => {
    const s = seeded('row', BENCH);
    expect(s.e1rm).toBeNull();
    expect(hasBaseline(s)).toBe(false);
    expect(hasOwnData(s)).toBe(false);
    expect(seededStart(s)).not.toBeNull();
    const rx = prescribe(plan('row'), s);
    const next = updateLiftState(s, rx, Array.from({ length: 3 }, () => ({ exerciseId: 'row', load: rx.load, reps: 8, rir: 2 })), { date: NOW, experienceMonths: 24 });
    expect(seededStart(next)).toBeNull();
    expect(next.origin!.seed).toEqual(s.origin!.seed); // kept for replay
    expect(next.e1rm).toBeCloseTo(rx.load * (1 + 10 / 30), 6); // from the user's own sets only
  });
  it('sets that feel easy catch up fast, within the calibration cap (no baseline)', () => {
    const s = seeded('row', BENCH);
    const rx = prescribe(plan('row'), s);
    const easy = updateLiftState(s, rx, Array.from({ length: 3 }, () => ({ exerciseId: 'row', load: rx.load, reps: 10, rir: 2 })), { date: NOW, experienceMonths: 24 });
    const rx2 = prescribe(plan('row'), easy);
    expect(rx2.load).toBeGreaterThan(rx.load * (1 + loadJumpCap(false))); // faster than the strict per-session cap
    expect(rx2.load).toBeLessThanOrEqual(rx.load * CALIBRATION_LOAD_CAP + 1e-9);
    const hard = updateLiftState(s, rx, Array.from({ length: 3 }, () => ({ exerciseId: 'row', load: rx.load, reps: 10, rir: 6 })), { date: NOW, experienceMonths: 24 });
    expect(prescribe(plan('row'), hard).load).toBeLessThanOrEqual(rx.load * CALIBRATION_LOAD_CAP + 1e-9);
  });
  it('deload, light day and pain rules still apply on top of the estimate', () => {
    const s = seeded('row', [{ exerciseId: 'bench', e1rm: 120 }]);
    const normal = prescribe(plan('row'), s).load;
    const deload = prescribe(plan('row'), s, { deload: true });
    expect(deload.load).toBeLessThan(normal);
    expect(deload.sets).toBe(2);
    expect(prescribe(plan('row'), s, { lightDay: true }).targetRir).toBe(3);
    const pained = { ...s, painFlag: true, workingLoad: 40 };
    expect(prescribe(plan('row'), pained).load).toBeLessThanOrEqual(40);
  });
});

describe('caps and floors across a sweep of exercises, equipment and strengths', () => {
  const EQS: [string, EquipmentProfile][] = [
    ['commercial', DEFAULT_EQUIPMENT], ['home', HOME_DEFAULT], ['small home, 15 kg bar', SMALL_HOME],
    ['15 kg bar', { ...DEFAULT_EQUIPMENT, barWeight: 15, bars: { ez: 7, smith: 15, trap: 20 } }],
    ['custom dumbbells', { ...DEFAULT_EQUIPMENT, dumbbells: { step: 2.5, max: 30, custom: [5, 7.5, 10, 12.5, 15, 20, 25, 30] }, stackStep: 5, stackMax: 100 }],
    ['microplates', { ...DEFAULT_EQUIPMENT, microplates: true, plates: plateStock([20, 10, 5, 2.5]) }],
  ];
  // Very weak to very strong: e1RMs of the anchor lifts.
  const STRENGTHS: [string, number][] = [['very weak', 0.15], ['novice', 0.5], ['intermediate', 1], ['very strong', 2.6]];
  const knownAt = (f: number): KnownLift[] => [
    { exerciseId: 'squat', e1rm: 100 * f }, { exerciseId: 'deadlift', e1rm: 120 * f }, { exerciseId: 'bench', e1rm: 80 * f },
    { exerciseId: 'ohp', e1rm: 52 * f }, { exerciseId: 'row', e1rm: 70 * f },
  ];
  it('the first load is loadable, never under the empty bar or lightest weight, never over the discounted prediction', () => {
    for (const [eqName, eq] of EQS) {
      for (const [who, f] of STRENGTHS) {
        for (const ex of EXERCISES.filter((e) => isLoadable(e))) {
          const seed = estimateFromRelated(ex.id, knownAt(f).filter((k) => k.exerciseId !== ex.id));
          if (!seed) continue;
          const s = initLiftState(ex.id, 'main', null, NOW, eq, { seed });
          const p = plan(ex.id);
          const rx = prescribe(p, s, {}, eq);
          const tag = `${ex.id} / ${eqName} / ${who}`;
          const floor = lightestLoad(ex, eq);
          expect(rx.load, tag).toBeGreaterThanOrEqual(floor);
          if (ex.loadType === 'barbell') expect(rx.load, tag).toBeGreaterThanOrEqual(barWeightFor(ex, eq));
          expect(snapLoad(ex, eq, rx.load), tag).toBe(rx.load);
          expect(Number.isFinite(rx.load) && rx.load > 0, tag).toBe(true);
          const ceiling = Math.max(floor, seed.e1rm * pctOf1RM(p.repMin, p.targetRir) * SEED_DISCOUNT.sameFamilyMedium);
          expect(rx.load, tag).toBeLessThanOrEqual(ceiling + 1e-9);
          // The empty bar / lightest weight is the floor even when it is above a very weak lifter's estimate.
          expect(rx.load, tag).toBeLessThanOrEqual(Math.max(floor, seed.e1rm));
        }
      }
    }
  });
  it('after the first session the usual caps hold: calibration limit without a baseline, strict cap with one', () => {
    for (const [eqName, eq] of EQS) {
      for (const [who, f] of STRENGTHS) {
        for (const id of ['row', 'rdl', 'front_squat', 'incline_bench', 'db_bench', 'pulldown', 'leg_press', 'curl', 'smith_row', 'hex_deadlift']) {
          const s = initLiftState(id, 'main', null, NOW, eq, { seed: estimateFromRelated(id, knownAt(f)) });
          const p = plan(id);
          const rx = prescribe(p, s, {}, eq);
          // Sandbagged sets (far more reps in reserve than asked): the next load still respects the cap.
          const after = updateLiftState(s, rx, Array.from({ length: 3 }, () => ({ exerciseId: id, load: rx.load, reps: p.repMax, rir: 2 })), { date: NOW, experienceMonths: 24 }, eq);
          const next = prescribe(p, after, {}, eq);
          const tag = `${id} / ${eqName} / ${who}`;
          const working = snapLoad(id, eq, after.workingLoad, 'floor');
          if (p.scheme === 'dup') expect(next.load, tag).toBeLessThanOrEqual(Math.max(working * CALIBRATION_LOAD_CAP, lightestLoad(id, eq)) + 1e-9);
          else expect(next.load, tag).toBeLessThanOrEqual(Math.max(working * (1 + loadJumpCap(getExercise(id).lower)), lightestLoad(id, eq)) + 1e-9);
          if (getExercise(id).loadType === 'barbell') expect(next.load, tag).toBeGreaterThanOrEqual(barWeightFor(id, eq));
        }
      }
    }
  });
  it('very strong and very weak lifters both get sane values', () => {
    const strong = prescribe(plan('row'), seeded('row', [{ exerciseId: 'bench', e1rm: 220 }, { exerciseId: 'deadlift', e1rm: 330 }]));
    expect(strong.load).toBeGreaterThan(80);
    expect(strong.load).toBeLessThan(160);
    const weak = prescribe(plan('row'), seeded('row', [{ exerciseId: 'bench', e1rm: 22 }], SMALL_HOME), {}, SMALL_HOME);
    expect(weak.load).toBe(SMALL_HOME.barWeight); // the empty bar, the profile's own weight
    const tinyCurl = prescribe(plan('curl'), seeded('curl', [{ exerciseId: 'row', e1rm: 15 }]));
    expect(tinyCurl.load).toBeLessThanOrEqual(2);
    expect(tinyCurl.load).toBeGreaterThanOrEqual(lightestLoad('curl', DEFAULT_EQUIPMENT));
    const bigCurl = prescribe(plan('curl'), seeded('curl', [{ exerciseId: 'row', e1rm: 400 }]));
    expect(bigCurl.load).toBeLessThanOrEqual(loadableLoads('curl', DEFAULT_EQUIPMENT).at(-1)!);
  });
});

describe('seedLiftState', () => {
  it('seeds or refreshes only states with no data of their own and an origin', () => {
    const fresh = initLiftState('row', 'main', null, NOW);
    const seed = estimateFromRelated('row', BENCH)!;
    expect(seedLiftState(fresh, seed, DEFAULT_EQUIPMENT).origin!.seed).toEqual(seed);
    // null: looked, none possible; the start-light default.
    const none = seedLiftState(seedLiftState(fresh, seed, DEFAULT_EQUIPMENT), null, DEFAULT_EQUIPMENT);
    expect(none.origin!.seed).toBeNull();
    expect(none.workingLoad).toBe(fresh.workingLoad);
    const withBaseline = initLiftState('row', 'main', { load: 60, reps: 8 }, NOW);
    expect(seedLiftState(withBaseline, seed, DEFAULT_EQUIPMENT)).toBe(withBaseline);
    const logged = { ...fresh, outcomes: ['repeat' as const] };
    expect(seedLiftState(logged, seed, DEFAULT_EQUIPMENT)).toBe(logged);
    const legacy = { ...fresh, origin: undefined };
    expect(seedLiftState(legacy, seed, DEFAULT_EQUIPMENT)).toBe(legacy);
  });
  it('a starting weight the user set is a baseline: strict cap, flagged, and explained', () => {
    const s = initLiftState('row', 'main', { load: 60, reps: 8 }, NOW, DEFAULT_EQUIPMENT, { userSet: true });
    expect(s.origin).toMatchObject({ userSet: true, baseline: { load: 60, reps: 8 } });
    expect(s.origin!.seed).toBeUndefined();
    expect(hasBaseline(s)).toBe(true);
    const rx = prescribe(plan('row'), s);
    expect(rx.load).toBeLessThanOrEqual(60 * (1 + loadJumpCap(false)) + 1e-9);
    expect(rx.reasons).toContain('Starting weight you set: 60 kg x 8');
  });
});

describe('checkStartingWeight (sanity bounds for "Set my starting weight")', () => {
  const seed = estimateFromRelated('row', BENCH)!; // ~49 kg e1RM
  const loadFor = (e1rm: number, reps: number) => e1rm / (1 + reps / 30);
  it('refuses non-finite, zero, negative and absurd values, and reps outside 1-12', () => {
    for (const load of [NaN, Infinity, -Infinity, 0, -5, 1000, 501]) {
      expect(checkStartingWeight('row', { load, reps: 5 }, { seed }).status, String(load)).toBe('reject');
      expect(checkStartingWeight('row', { load, reps: 5 }, { seed: null }).status, String(load)).toBe('reject');
    }
    for (const reps of [0, -1, 13, 2.5, NaN]) expect(checkStartingWeight('row', { load: 40, reps }, { seed }).status, String(reps)).toBe('reject');
    expect(checkStartingWeight('push_up', { load: 10, reps: 5 }, { seed: null }).status).toBe('reject');
    expect(checkStartingWeight('row', { load: 200, reps: 5 }, { seed: null, maxLoad: 150 }).status).toBe('reject');
  });
  it('with an estimate: ok up to 1.5x, confirm above, refuse above 2.5x', () => {
    expect(checkStartingWeight('row', { load: loadFor(seed.e1rm * 1.2, 8), reps: 8 }, { seed })).toEqual({ status: 'ok' });
    expect(checkStartingWeight('row', { load: loadFor(seed.e1rm * 1.6, 8), reps: 8 }, { seed }).status).toBe('confirm');
    expect(checkStartingWeight('row', { load: loadFor(seed.e1rm * 2.6, 8), reps: 8 }, { seed }).status).toBe('reject');
  });
  it('without an estimate: a plausible ceiling per exercise, from its anchor or its movement pattern', () => {
    expect(checkStartingWeight('bench', { load: 100, reps: 5 }, { seed: null })).toEqual({ status: 'ok' });
    expect(checkStartingWeight('bench', { load: 200, reps: 3 }, { seed: null }).status).toBe('confirm');
    expect(checkStartingWeight('bench', { load: 400, reps: 3 }, { seed: null }).status).toBe('reject');
    expect(checkStartingWeight('curl', { load: 15, reps: 10 }, { seed: null }).status).toBe('ok');
    expect(checkStartingWeight('curl', { load: 80, reps: 10 }, { seed: null }).status).toBe('reject');
    expect(maxPlausibleE1rm('cable_crunch')).toBe(150); // no relation: pattern ceiling
    expect(maxPlausibleE1rm('db_side_bend')).toBeCloseTo(60, 6); // per dumbbell
    for (const ex of EXERCISES.filter((e) => isLoadable(e))) expect(maxPlausibleE1rm(ex.id), ex.id).toBeGreaterThan(0);
  });
});
