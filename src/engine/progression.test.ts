import { describe, expect, it } from 'vitest';
import {
  autoregulate, CALIBRATION_LOAD_CAP, repRange, checkOverride, initLiftState, isCalibrating, isStalled, MAX_EXTRA_REPS, OUTGROWN_REASON, prescribe, progressedLoad, shouldGraduate, takesSmallestStep, accessoryStep, accessoryStepLimit,
  nextStep, shouldReactiveDeload, updateLiftState, canCatchUp, catchUpLimit, catchUpRir, CATCH_UP_REASON,
} from './progression';
import { barWeightFor, DEFAULT_EQUIPMENT, dumbbellLoads, HOME_DEFAULT, loadableLoads, plateBreakdown, plateInventory, plateStock, platesFor } from './equipment';
import { EXERCISES, getExercise } from './exercises';
import { estimateFromRelated } from './related';
import type { EquipmentProfile, LiftState, LoggedSet, PlannedExercise, Prescription } from './types';

const NOW = '2027-01-01';
const ctx = { date: NOW, experienceMonths: 24 };
const sets = (id: string, load: number, reps: number[], rir?: number, extra: Partial<LoggedSet> = {}): LoggedSet[] =>
  reps.map((r) => ({ exerciseId: id, load, reps: r, rir, ...extra }));

const lpPlan: PlannedExercise = { exerciseId: 'squat', scheme: 'lp', sets: 3, repMin: 5, repMax: 5, targetRir: 2, reasons: [] };
const dpPlan: PlannedExercise = { exerciseId: 'curl', scheme: 'dp', sets: 3, repMin: 10, repMax: 12, targetRir: 1, reasons: [] };
const dupPlan: PlannedExercise = { exerciseId: 'bench', scheme: 'dup', sets: 3, repMin: 6, repMax: 8, targetRir: 2, reasons: [] };

describe('initLiftState', () => {
  it('uses a conservative default without a baseline', () => {
    const s = initLiftState('squat', 'novice', null, NOW);
    expect(s.e1rm).toBeNull();
    expect(s.workingLoad).toBe(20); // empty barbell
  });
  it('never prescribes below the empty bar', () => {
    const s: LiftState = { ...initLiftState('bench', 'novice', null, NOW), workingLoad: 20 };
    expect(prescribe({ ...lpPlan, exerciseId: 'bench' }, s, { deload: true }).load).toBe(20);
  });
  it('starts novices at 80% of the tested load and seeds e1RM', () => {
    const s = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    expect(s.workingLoad).toBe(80);
    expect(s.e1rm).toBeCloseTo(116.67, 1);
  });
  it('accessories are always on the main track', () => {
    expect(initLiftState('curl', 'novice', null, NOW).track).toBe('main');
  });
});

describe('calibration safety', () => {
  const base = () => initLiftState('bench', 'main', { load: 100, reps: 5, rir: 0 }, NOW); // e1RM 116.67, calibrating
  it('caps calibration e1RM growth for an outlier set that was not flagged as override', () => {
    const s = updateLiftState(base(), prescribe(dupPlan, base()), sets('bench', 1000, [7, 7, 7], 2), ctx);
    expect(s.e1rm!).toBeLessThanOrEqual(base().e1rm! * 1.5 + 1e-9);
  });
  it('ignores a confirmed override set (fat-fingered 1000 kg) entirely', () => {
    const logged = [...sets('bench', 90, [7, 7], 2), { exerciseId: 'bench', load: 1000, reps: 7, rir: 2, override: true }];
    const a = updateLiftState(base(), prescribe(dupPlan, base()), logged, ctx);
    const b = updateLiftState(base(), prescribe(dupPlan, base()), sets('bench', 90, [7, 7], 2), ctx);
    expect(a.e1rm).toBeCloseTo(b.e1rm!, 6);
    expect(a.workingLoad).toBe(90);
  });
  it('skips the e1RM update when every set is an override', () => {
    const s0 = base();
    const s = updateLiftState(s0, prescribe(dupPlan, s0), sets('bench', 1000, [7, 7, 7], 2, { override: true }), ctx);
    expect(s.e1rm).toBe(s0.e1rm);
    expect(s.e1rmHistory).toEqual(s0.e1rmHistory);
    expect(s.workingLoad).toBe(s0.workingLoad);
  });
  it('applies a load sanity cap in prescribe while calibrating', () => {
    // No baseline: the looser calibration limit applies (with a baseline the strict cap does).
    const s: LiftState = { ...base(), origin: { track: 'main', baseline: null, at: NOW }, e1rm: 1300 };
    const p = prescribe(dupPlan, s);
    expect(p.load).toBe(150); // 100 * 1.5
    expect(p.reasons.join(' ')).toMatch(/calibration load sanity/);
  });
});

describe('prescribe', () => {
  it('LP and DP use the working load', () => {
    const s = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    expect(prescribe(lpPlan, s).load).toBe(80);
    // A legacy 5–5 plan reads as the range 3–5: the bottom is the minimum, the top the goal.
    expect(prescribe(lpPlan, s)).toMatchObject({ reps: 3, repMin: 3, repMax: 5 });
  });
  it('e1RM schemes derive load from e1RM at the bottom of the range and the target RIR', () => {
    const s = initLiftState('bench', 'main', { load: 100, reps: 5, rir: 0 }, NOW);
    const p = prescribe(dupPlan, s);
    expect(p).toMatchObject({ reps: 6, repMin: 6, repMax: 8 });
    // 116.67 / (1 + 8/30) = 92.1 -> 92.5
    expect(p.load).toBe(92.5);
  });
  it('caps the load jump relative to the last load once training has started', () => {
    const hist = [1, 2, 3].map((i) => ({ date: `d${i}`, value: 116 }));
    const s: LiftState = { ...initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW), workingLoad: 70, outcomes: ['progress'], e1rmHistory: hist };
    expect(prescribe(dupPlan, s).load).toBe(72.5); // 70 * 1.05 = 73.5 floored to 72.5
  });
  it('does not cap load jumps while calibrating (no baseline)', () => {
    const s: LiftState = { ...initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW), workingLoad: 70, outcomes: ['progress'] };
    expect(prescribe(dupPlan, { ...s, origin: { ...s.origin!, baseline: null } }).load).toBe(92.5);
    // With the baseline kept, calibration is strict: at most +5% on the working load.
    expect(prescribe(dupPlan, s).load).toBeLessThanOrEqual(70 * 1.05);
  });
  it('calibrates quickly from a light first session without a baseline', () => {
    const s0 = initLiftState('bench', 'main', null, NOW);
    const p0 = prescribe(dupPlan, s0);
    expect(p0.load).toBe(20);
    expect(p0.reasons.join(' ')).toMatch(/Calibration/);
    const s1 = updateLiftState(s0, p0, sets('bench', 60, [7, 7, 7], 2), ctx); // user loaded heavier: confirmed override
    expect(s1.e1rm!).toBeGreaterThan(70);
  });
  it('deload halves sets, lowers load and sets RIR >= 4', () => {
    const s = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    const p = prescribe(lpPlan, s, { deload: true });
    expect(p.sets).toBe(2);
    expect(p.load).toBe(70);
    expect(p.targetRir).toBe(4);
  });
  it('light day drops a set and adds RIR', () => {
    const s = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    const p = prescribe(lpPlan, s, { lightDay: true });
    expect(p.sets).toBe(2);
    expect(p.targetRir).toBe(3);
  });
  it('pain flag prevents progression above the working load', () => {
    const s: LiftState = { ...initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW), workingLoad: 60, painFlag: true, outcomes: ['repeat'] };
    expect(prescribe(dupPlan, s).load).toBe(60);
  });
});

describe('novice linear progression', () => {
  const start = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
  const plan: Prescription = prescribe(lpPlan, start);

  it('adds 5 kg to a lower-body lift when all reps are made', () => {
    const s = updateLiftState(start, plan, sets('squat', 80, [5, 5, 5], 2), ctx);
    expect(s.workingLoad).toBe(85);
    expect(s.outcomes).toEqual(['progress']);
  });
  it('adds 2.5 kg to an upper-body lift', () => {
    // 50 -> 52.5 is exactly the 5% upper-body cap.
    const b = { ...initLiftState('bench', 'novice', { load: 60, reps: 5 }, NOW), workingLoad: 50 };
    const p = prescribe({ ...lpPlan, exerciseId: 'bench' }, b);
    expect(updateLiftState(b, p, sets('bench', 50, [5, 5, 5], 2), ctx).workingLoad).toBe(52.5);
    // 40 -> 42.5 would be 6.25%: strict cap holds the load and adds a rep instead.
    const b40 = { ...b, workingLoad: 40 };
    const s40 = updateLiftState(b40, prescribe({ ...lpPlan, exerciseId: 'bench' }, b40), sets('bench', 40, [5, 5, 5], 2), ctx);
    expect(s40.workingLoad).toBe(40);
    expect(s40.extraReps).toBe(1);
  });
  it('does not progress when a set reaches failure (RIR 0)', () => {
    const s = updateLiftState(start, plan, sets('squat', 80, [5, 5, 5], 0), ctx);
    expect(s.workingLoad).toBe(80);
    expect(s.outcomes).toEqual(['repeat']);
  });
  it('repeats after one miss and resets 10% after two', () => {
    // Below the bottom of the range (3) on a set counts as a miss.
    const s1 = updateLiftState(start, plan, sets('squat', 80, [5, 3, 2], 0), ctx);
    expect(s1.workingLoad).toBe(80);
    expect(s1.missStreak).toBe(1);
    const s2 = updateLiftState(s1, prescribe(lpPlan, s1), sets('squat', 80, [4, 2, 2], 0), ctx);
    expect(s2.workingLoad).toBe(70); // 72 floored to the plate step
    expect(s2.resets).toBe(1);
    expect(s2.outcomes.at(-1)).toBe('reset');
  });
  it('uses 2.5 kg steps after the first reset', () => {
    const s = { ...start, resets: 1 };
    expect(updateLiftState(s, plan, sets('squat', 80, [5, 5, 5], 2), ctx).workingLoad).toBe(82.5);
  });
  it('requires all planned sets', () => {
    expect(updateLiftState(start, plan, sets('squat', 80, [5, 5], 2), ctx).outcomes).toEqual(['repeat']);
  });
  it('a skipped exercise changes nothing', () => {
    const s = updateLiftState(start, plan, [], ctx);
    expect(s.workingLoad).toBe(start.workingLoad);
    expect(s.outcomes).toEqual([]);
  });
});

describe('graduation', () => {
  const base = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
  it('graduates after 2 resets', () => {
    expect(shouldGraduate({ ...base, resets: 2 })).toBe(true);
  });
  it('graduates when 2 of the last 4 sessions did not progress', () => {
    expect(shouldGraduate({ ...base, outcomes: ['progress', 'repeat', 'progress', 'repeat'] })).toBe(true);
    expect(shouldGraduate({ ...base, outcomes: ['progress', 'progress', 'progress', 'repeat'] })).toBe(false);
    expect(shouldGraduate({ ...base, outcomes: ['repeat', 'repeat'] })).toBe(false); // too little data
  });
  it('updateLiftState moves the lift to the main track', () => {
    const s = { ...base, outcomes: ['progress', 'repeat', 'progress'] as LiftState['outcomes'], missStreak: 0 };
    const next = updateLiftState(s, prescribe(lpPlan, s), sets('squat', 80, [5, 5, 4], 1), ctx);
    expect(next.track).toBe('main');
    expect(next.graduatedAt).toBe(NOW);
  });
  it('main-track lifts never graduate again', () => {
    expect(shouldGraduate({ ...base, track: 'main', resets: 5 })).toBe(false);
  });
});

describe('double progression', () => {
  const start: LiftState = { ...initLiftState('curl', 'main', null, NOW), workingLoad: 8 };
  const plan = prescribe(dpPlan, start);
  it('adds one increment when all sets hit the top of the range at target RIR (within the cap)', () => {
    // 20 -> 21 kg is exactly 5%; needs a rack with 1 kg steps there.
    const fine = { ...DEFAULT_EQUIPMENT, dumbbells: { step: 1, max: 50 } };
    const s20 = { ...start, workingLoad: 20 };
    expect(updateLiftState(s20, prescribe(dpPlan, s20, {}, fine), sets('curl', 20, [12, 12, 12], 1), ctx, fine).workingLoad).toBe(21);
  });
  it('holds an 8 kg dumbbell (8 -> 9 is 12.5%) and adds a rep instead', () => {
    const s = updateLiftState(start, plan, sets('curl', 8, [12, 12, 12], 1), ctx);
    expect(s.workingLoad).toBe(8);
    expect(s.extraReps).toBe(1);
  });
  it('holds load inside the range', () => {
    const s = updateLiftState(start, plan, sets('curl', 8, [12, 11, 10], 1), ctx);
    expect(s.workingLoad).toBe(8);
    expect(s.missStreak).toBe(0);
  });
  it('holds when top reps are made below the target RIR', () => {
    expect(updateLiftState(start, plan, sets('curl', 8, [12, 12, 12], 0), ctx).workingLoad).toBe(8);
  });
  it('resets 5% after two sessions below the range', () => {
    const s1 = updateLiftState(start, plan, sets('curl', 8, [9, 8, 8], 0), ctx);
    const s2 = updateLiftState(s1, plan, sets('curl', 8, [9, 8, 8], 0), ctx);
    expect(s2.workingLoad).toBe(7);
    expect(s2.resets).toBe(1);
  });
});

describe('e1RM-driven (DUP/block) updates', () => {
  const start = initLiftState('bench', 'main', { load: 100, reps: 5, rir: 0 }, NOW);
  const plan = prescribe(dupPlan, start);
  it('raises e1RM when sets beat the estimate, within the cap', () => {
    const settled = { ...start, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: start.e1rm! })) };
    const s = updateLiftState(settled, plan, sets('bench', 95, [7, 7, 7], 2), ctx);
    expect(s.e1rm!).toBeGreaterThan(start.e1rm!);
    expect(s.e1rm!).toBeLessThanOrEqual(start.e1rm! * 1.025 + 1e-9);
    expect(s.outcomes).toEqual(['progress']);
  });
  it('excludes override sets from the e1RM update when other sets exist', () => {
    const logged = [...sets('bench', 90, [7, 7], 2), { exerciseId: 'bench', load: 120, reps: 7, rir: 2, override: true }];
    const a = updateLiftState(start, plan, logged, ctx);
    const b = updateLiftState(start, plan, sets('bench', 90, [7, 7], 2), ctx);
    expect(a.e1rm).toBeCloseTo(b.e1rm!, 6);
  });
  it('drops e1RM 7% after two sessions of missed reps', () => {
    const s1 = updateLiftState(start, plan, sets('bench', 90, [5, 4, 4], 0), ctx);
    const s2 = updateLiftState(s1, prescribe(dupPlan, s1), sets('bench', 90, [5, 4, 4], 0), ctx);
    expect(s2.outcomes.at(-1)).toBe('reset');
    expect(s2.resets).toBe(1);
  });
  it('pain flags the lift and does not progress', () => {
    const s = updateLiftState(start, plan, sets('bench', 90, [7, 7, 7], 2, { pain: true }), ctx);
    expect(s.painFlag).toBe(true);
    expect(s.outcomes).toEqual(['repeat']);
  });
  it('deload sessions do not count as progress or misses', () => {
    const s = updateLiftState(start, plan, sets('bench', 70, [3, 3], 5), { ...ctx, deload: true });
    expect(s.outcomes).toEqual([]);
    expect(s.missStreak).toBe(0);
  });
});

describe('autoregulate', () => {
  const t = { exerciseId: 'bench', load: 100, reps: 6, targetRir: 2 };
  it('drops ~5% when harder than planned', () => {
    expect(autoregulate(t, { reps: 6, rir: 0 })).toMatchObject({ load: 95, kind: 'down' });
    expect(autoregulate(t, { reps: 5, rir: 2 }).kind).toBe('down');
  });
  it('offers more when much easier than planned', () => {
    expect(autoregulate(t, { reps: 6, rir: 5 })).toMatchObject({ load: 102.5, kind: 'offer_up' });
  });
  it('keeps the load when on target', () => {
    expect(autoregulate(t, { reps: 6, rir: 2 })).toMatchObject({ load: 100, kind: 'none', message: null });
    expect(autoregulate(t, { reps: 6 }).kind).toBe('none');
  });
});

describe('checkOverride', () => {
  const c = { novice: false, weeksInApp: 20, painFlag: false };
  it('allows edits within 10%', () => {
    expect(checkOverride(100, 110, c).status).toBe('ok');
    expect(checkOverride(100, 90, c).status).toBe('ok');
  });
  it('asks for confirmation beyond 10%', () => {
    expect(checkOverride(100, 115, c).status).toBe('confirm');
    expect(checkOverride(100, 80, c).status).toBe('confirm');
  });
  it('blocks novices above +10% in their first 8 weeks', () => {
    expect(checkOverride(100, 115, { ...c, novice: true, weeksInApp: 3 }).status).toBe('blocked');
    expect(checkOverride(100, 115, { ...c, novice: true, weeksInApp: 9 }).status).toBe('confirm');
    expect(checkOverride(100, 80, { ...c, novice: true, weeksInApp: 3 }).status).toBe('confirm');
  });
  it('blocks any increase on a pain-flagged exercise', () => {
    expect(checkOverride(100, 102.5, { ...c, painFlag: true }).status).toBe('blocked');
    expect(checkOverride(100, 95, { ...c, painFlag: true }).status).toBe('ok');
  });
});

describe('stalls and reactive deloads', () => {
  const base = initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW);
  it('detects e1RM stalls (< 1% over 4 points)', () => {
    const flat = [100, 100.2, 100.4, 100.5].map((value, i) => ({ date: `d${i}`, value }));
    const rising = [100, 101, 102, 103].map((value, i) => ({ date: `d${i}`, value }));
    expect(isStalled({ ...base, e1rmHistory: flat }, 'dup')).toBe(true);
    expect(isStalled({ ...base, e1rmHistory: rising }, 'dup')).toBe(false);
    expect(isStalled({ ...base, e1rmHistory: flat.slice(0, 3) }, 'dup')).toBe(false);
  });
  it('detects LP/DP stalls from outcomes', () => {
    expect(isStalled({ ...base, outcomes: ['repeat', 'reset', 'repeat'] }, 'dp')).toBe(true);
    expect(isStalled({ ...base, outcomes: ['repeat', 'progress', 'repeat'] }, 'lp')).toBe(false);
  });
  it('triggers a reactive deload', () => {
    expect(shouldReactiveDeload({ stalledLifts: 2, recentReadiness: [], painFlaggedExercises: 0 }).deload).toBe(true);
    expect(shouldReactiveDeload({ stalledLifts: 0, recentReadiness: [4, 2, 1, 2], painFlaggedExercises: 0 }).deload).toBe(true);
    expect(shouldReactiveDeload({ stalledLifts: 0, recentReadiness: [], painFlaggedExercises: 2 }).deload).toBe(true);
    expect(shouldReactiveDeload({ stalledLifts: 1, recentReadiness: [2, 2, 3], painFlaggedExercises: 1 }).deload).toBe(false);
  });
});

describe('equipment-aware progression', () => {
  const BIG_PLATES = { ...DEFAULT_EQUIPMENT, plates: platesFor(2.5) }; // smallest barbell jump 5 kg
  const ohpLp: PlannedExercise = { ...lpPlan, exerciseId: 'ohp' };
  const ohp40: LiftState = { ...initLiftState('ohp', 'novice', null, NOW), workingLoad: 40 };
  const lpCtx = { date: NOW, experienceMonths: 2 };

  it('adds reps instead of a 5 kg jump that would break the cap', () => {
    const rx = prescribe(ohpLp, ohp40, {}, BIG_PLATES);
    const s = updateLiftState(ohp40, rx, sets('ohp', 40, [5, 5, 5], 2), lpCtx, BIG_PLATES);
    expect(s.workingLoad).toBe(40);
    expect(s.extraReps).toBe(1);
    expect(s.outcomes).toEqual(['progress']);
    const next = prescribe(ohpLp, s, {}, BIG_PLATES);
    expect(next.repMax).toBe(6); // the top of the range rises while the load holds
    expect(next.load).toBe(40);
    expect(next.reasons).toContain('Your smallest jump is 5 kg; adding reps first.');
  });

  it('never jumps past the cap, even with reps maxed', () => {
    let s: LiftState = { ...ohp40, extraReps: MAX_EXTRA_REPS };
    const rx = prescribe(ohpLp, s, {}, BIG_PLATES);
    expect(rx.repMax).toBe(5 + MAX_EXTRA_REPS);
    s = updateLiftState(s, rx, sets('ohp', 40, [10, 10, 10], 2), lpCtx, BIG_PLATES);
    expect(s.workingLoad).toBe(40);
    expect(s.extraReps).toBe(MAX_EXTRA_REPS);
    expect(s.outcomes).toEqual(['repeat']);
  });

  it('takes a bigger-than-nominal jump only when it is within the cap', () => {
    // 100 kg squat, smallest jump 5 kg (5%) <= 7.5% lower-body cap, novice step after a reset is 2.5.
    const sq: LiftState = { ...initLiftState('squat', 'novice', null, NOW), workingLoad: 100, resets: 1 };
    const rx = prescribe(lpPlan, sq, {}, BIG_PLATES);
    expect(updateLiftState(sq, rx, sets('squat', 100, [5, 5, 5], 2), lpCtx, BIG_PLATES).workingLoad).toBe(105);
    expect(progressedLoad(getExercise('ohp'), BIG_PLATES, 40, 2.5)).toBeNull();
    // Strict cap: the nominal 2.5 kg step (6.25% of 40) is no longer allowed past the 5% cap.
    expect(progressedLoad(getExercise('ohp'), DEFAULT_EQUIPMENT, 40, 2.5)).toBeNull();
    expect(progressedLoad(getExercise('ohp'), DEFAULT_EQUIPMENT, 50, 2.5)).toBe(52.5);
  });

  it('strict cap: squat 40 -> 45 stays at 40 and adds reps', () => {
    // 5 kg is 12.5% of 40 (> 7.5% lower-body cap), even though it is the novice step.
    const sq: LiftState = { ...initLiftState('squat', 'novice', null, NOW), workingLoad: 40 };
    const rx = prescribe(lpPlan, sq, {}, BIG_PLATES);
    const s = updateLiftState(sq, rx, sets('squat', 40, [5, 5, 5], 2), lpCtx, BIG_PLATES);
    expect(s.workingLoad).toBe(40);
    expect(s.extraReps).toBe(1);
    expect(prescribe(lpPlan, s, {}, BIG_PLATES)).toMatchObject({ load: 40, repMax: 6 });
  });

  it('strict cap: dumbbells and a 5 kg stack hold the load on lp/dp too', () => {
    const fiveStack = { ...DEFAULT_EQUIPMENT, stackStep: 5 };
    expect(progressedLoad(getExercise('leg_press'), fiveStack, 60, 5)).toBeNull(); // 8.3% > 7.5%
    expect(progressedLoad(getExercise('leg_press'), fiveStack, 80, 5)).toBe(85); // 6.25%
    expect(progressedLoad(getExercise('curl'), HOME_DEFAULT, 14, 2)).toBeNull(); // 14.3%
    const lp: LiftState = { ...initLiftState('leg_press', 'main', null, NOW), workingLoad: 60 };
    const plan = { ...dpPlan, exerciseId: 'leg_press' };
    const s = updateLiftState(lp, prescribe(plan, lp, {}, fiveStack), sets('leg_press', 60, [12, 12, 12], 1), ctx, fiveStack);
    expect(s.workingLoad).toBe(60);
  });

  it('shows the outgrown hint once a held lift reaches max reps, and keeps holding', () => {
    let s: LiftState = { ...initLiftState('squat', 'novice', null, NOW), workingLoad: 40 };
    for (let i = 0; i < MAX_EXTRA_REPS; i++) {
      expect(prescribe(lpPlan, s, {}, BIG_PLATES).reasons).not.toContain(OUTGROWN_REASON);
      const rx = prescribe(lpPlan, s, {}, BIG_PLATES);
      s = updateLiftState(s, rx, sets('squat', 40, Array(3).fill(rx.repMax), 2), lpCtx, BIG_PLATES);
    }
    const rx = prescribe(lpPlan, s, {}, BIG_PLATES);
    expect(rx.reasons).toContain(OUTGROWN_REASON);
    expect(rx.load).toBe(40);
    s = updateLiftState(s, rx, sets('squat', 40, Array(3).fill(rx.repMax), 2), lpCtx, BIG_PLATES);
    expect(s.workingLoad).toBe(40);
    // e1RM lifts: held at the cap with reps at the top of the range.
    const db: LiftState = {
      ...initLiftState('db_bench', 'main', null, NOW), workingLoad: 14, e1rm: 30, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: 30 })),
    };
    expect(prescribe({ ...dupPlan, exerciseId: 'db_bench' }, db, {}, HOME_DEFAULT).reasons).toContain(OUTGROWN_REASON);
  });

  it('a reset drops the added reps before the load', () => {
    const s0: LiftState = { ...ohp40, extraReps: 2, missStreak: 1 };
    const rx = prescribe(ohpLp, s0, {}, BIG_PLATES);
    const s = updateLiftState(s0, rx, sets('ohp', 40, [3, 2, 2], 2), lpCtx, BIG_PLATES);
    expect(s.extraReps).toBe(0);
    expect(s.workingLoad).toBe(40);
    const s2 = updateLiftState({ ...s, missStreak: 1 }, prescribe(ohpLp, s, {}, BIG_PLATES), sets('ohp', 40, [2, 2, 2], 2), lpCtx, BIG_PLATES);
    expect(s2.workingLoad).toBe(35); // 90% of 40 = 36, floored to what the plates allow
  });

  it('bodyweight exercises progress by reps only', () => {
    const plan: PlannedExercise = { exerciseId: 'push_up', scheme: 'dp', sets: 3, repMin: 10, repMax: 15, targetRir: 1, reasons: [] };
    const s0 = initLiftState('push_up', 'main', null, NOW);
    expect(s0.workingLoad).toBe(0);
    const rx = prescribe(plan, s0);
    const s = updateLiftState(s0, rx, sets('push_up', 0, [15, 15, 15], 1), ctx);
    expect(s.extraReps).toBe(1);
    const rx2 = prescribe(plan, s);
    expect(rx2.load).toBe(0);
    expect(rx2.repMax).toBe(16);
    expect(rx2.reasons).toContain('No added weight on this exercise: progress by adding reps.');
  });

  it('stops at the heaviest dumbbell and adds reps', () => {
    const home = { ...DEFAULT_EQUIPMENT, dumbbells: { step: 2, max: 20 } };
    const s0: LiftState = { ...initLiftState('curl', 'main', null, NOW), workingLoad: 20 };
    const rx = prescribe(dpPlan, s0, {}, home);
    const s = updateLiftState(s0, rx, sets('curl', 20, [12, 12, 12], 1), ctx, home);
    expect(s.workingLoad).toBe(20);
    expect(prescribe(dpPlan, s, {}, home).reasons).toContain('This is the heaviest weight your equipment allows: adding reps.');
  });

  it('e1RM lifts hold the load and add reps when the cap allows no jump', () => {
    const b: LiftState = {
      ...initLiftState('bench', 'main', null, NOW), workingLoad: 40, e1rm: 60,
      e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: 60 })),
    };
    const rx = prescribe(dupPlan, b, {}, BIG_PLATES);
    expect(rx.load).toBe(40);
    expect(rx.reps).toBe(8); // capped at the top of the range
    expect(rx.reasons).toContain('Your smallest jump is 5 kg; adding reps first.');
    // With microplates the normal 5% cap is loadable: 40 * 1.05 = 42.
    expect(prescribe(dupPlan, b, {}, { ...DEFAULT_EQUIPMENT, microplates: true }).load).toBe(42);
  });

  it('e1RM hold-and-add-reps path also covers dumbbells and a 5 kg stack (cap <= working)', () => {
    const settled = (id: string, workingLoad: number, e1rm: number): LiftState => ({
      ...initLiftState(id, 'main', null, NOW), workingLoad, e1rm, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: e1rm })),
    });
    // Dumbbells in 2 kg steps: 14 kg x 1.05 = 14.7 floors back to 14, so the load holds.
    const db = prescribe({ ...dupPlan, exerciseId: 'db_bench' }, settled('db_bench', 14, 30), {}, HOME_DEFAULT);
    expect(db.load).toBe(14);
    expect(db.reps).toBe(8);
    expect(db.reasons).toContain('Your smallest jump is 2 kg; adding reps first.');
    // 5 kg stack: 60 kg x 1.075 = 64.5 floors back to 60.
    const stack = { ...DEFAULT_EQUIPMENT, stackStep: 5 };
    const lp = prescribe({ ...dupPlan, exerciseId: 'leg_press', repMin: 8, repMax: 12 }, settled('leg_press', 60, 120), {}, stack);
    expect(lp.load).toBe(60);
    expect(lp.reps).toBe(12);
    expect(lp.reasons).toContain('Your smallest jump is 5 kg; adding reps first.');
  });

  it('calibration with a baseline: baseline 60 kg plus a strong first session stays within the cap', () => {
    const plan = { ...dupPlan, exerciseId: 'squat' };
    let s = initLiftState('squat', 'main', { load: 60, reps: 5, rir: 2 }, NOW);
    expect(isCalibrating(s)).toBe(true);
    let prev = s.workingLoad;
    for (let i = 0; i < 3; i++) {
      const rx = prescribe(plan, s);
      expect(rx.load).toBeLessThanOrEqual(prev * 1.075 + 1e-9);
      // A very strong session: every set with 5 reps in the tank.
      s = updateLiftState(s, rx, sets('squat', rx.load, [rx.reps + 4, rx.reps + 4, rx.reps + 4], 5), ctx);
      prev = s.workingLoad;
    }
    const upper = initLiftState('bench', 'main', { load: 60, reps: 5, rir: 2 }, NOW);
    const s1 = updateLiftState(upper, prescribe(dupPlan, upper), sets('bench', 60, [12, 12, 12], 5), ctx);
    expect(prescribe(dupPlan, s1).load).toBeLessThanOrEqual(60 * 1.05 + 1e-9);
  });

  it('calibration without any baseline keeps the looser limit (estimates come from logged sets)', () => {
    // First logged session estimated a much higher max than the light working load.
    const s1: LiftState = { ...initLiftState('bench', 'main', null, NOW), workingLoad: 40, e1rm: 80, e1rmHistory: [{ date: NOW, value: 80 }] };
    expect(isCalibrating(s1)).toBe(true);
    const rx = prescribe(dupPlan, s1);
    expect(rx.load).toBeGreaterThan(40 * 1.05);
    expect(rx.load).toBeLessThanOrEqual(40 * CALIBRATION_LOAD_CAP + 1e-9);
  });

  describe('small accessories may take the smallest step once reps are maxed', () => {
    const maxed = (id: string, workingLoad: number): LiftState => ({ ...initLiftState(id, 'main', null, NOW), workingLoad, extraReps: MAX_EXTRA_REPS });
    const topSets = (id: string, rx: Prescription, extra: Partial<LoggedSet> = {}) => sets(id, rx.load, Array(rx.sets).fill(rx.repMax), rx.targetRir, extra);

    it('classifies by metadata: isolation on dumbbells or a stack only', () => {
      for (const id of ['curl', 'lateral_raise', 'pushdown', 'face_pull', 'leg_curl', 'leg_ext', 'calf_raise', 'db_triceps_ext', 'cable_crunch', 'cable_fly', 'low_high_fly', 'rope_hammer_curl']) expect(takesSmallestStep(getExercise(id)), id).toBe(true);
      for (const id of ['squat', 'bench', 'deadlift', 'ohp', 'row', 'db_bench', 'db_ohp', 'db_row', 'incline_db', 'leg_press', 'pulldown', 'cable_row', 'split_squat', 'goblet_squat', 'db_rdl', 'push_up', 'band_curl', 'incline_bench', 'crunch']) expect(takesSmallestStep(getExercise(id)), id).toBe(false);
    });

    it('a 5 kg curl at max reps goes to 6 kg with reps reset to the bottom of the range', () => {
      const s0 = maxed('curl', 5);
      const rx = prescribe(dpPlan, s0);
      expect(rx.reasons).not.toContain(OUTGROWN_REASON); // hint only for strictly capped lifts
      const s1 = updateLiftState(s0, rx, topSets('curl', rx), ctx);
      expect(s1.workingLoad).toBe(6); // 20% jump, allowed for small accessories
      expect(s1.extraReps).toBe(0);
      const next = prescribe(dpPlan, s1);
      expect(next).toMatchObject({ load: 6, reps: dpPlan.repMin, repMax: dpPlan.repMax });
    });

    it('new library exercises: incline bench stays strictly capped, cable isolation steps', () => {
      const ib: LiftState = { ...initLiftState('incline_bench', 'main', null, NOW), workingLoad: 40, extraReps: MAX_EXTRA_REPS };
      const plan = { ...dpPlan, exerciseId: 'incline_bench' };
      const rx = prescribe(plan, ib, {}, BIG_PLATES);
      expect(rx.reasons).toContain(OUTGROWN_REASON);
      expect(updateLiftState(ib, rx, topSets('incline_bench', rx), ctx, BIG_PLATES).workingLoad).toBe(40); // 45 would be +12.5%
      const cc = maxed('cable_crunch', 20);
      const crx = prescribe({ ...dpPlan, exerciseId: 'cable_crunch' }, cc);
      expect(updateLiftState(cc, crx, topSets('cable_crunch', crx), ctx).workingLoad).toBe(22.5); // accessory step
    });

    it('a 12.5 kg lateral raise goes to 15 kg', () => {
      const plan = { ...dpPlan, exerciseId: 'lateral_raise' };
      const s0 = maxed('lateral_raise', 12.5);
      const s1 = updateLiftState(s0, prescribe(plan, s0), topSets('lateral_raise', prescribe(plan, s0)), ctx);
      expect(s1.workingLoad).toBe(15);
    });

    it('a 40 kg squat whose next load is 45 kg stays held, with the hint', () => {
      const s0: LiftState = { ...initLiftState('squat', 'novice', null, NOW), workingLoad: 40, extraReps: MAX_EXTRA_REPS };
      const rx = prescribe(lpPlan, s0, {}, BIG_PLATES);
      expect(rx.reasons).toContain(OUTGROWN_REASON);
      const s1 = updateLiftState(s0, rx, sets('squat', 40, Array(rx.sets).fill(rx.reps), 2), lpCtx, BIG_PLATES);
      expect(s1.workingLoad).toBe(40);
      // Compound dumbbell lifts stay strict too.
      const db = maxed('db_bench', 8);
      const plan = { ...dpPlan, exerciseId: 'db_bench' };
      expect(updateLiftState(db, prescribe(plan, db), topSets('db_bench', prescribe(plan, db)), ctx).workingLoad).toBe(8);
    });

    it('accessory step limit: max(25% of the load, 2.5 kg); bigger steps hold with the hint', () => {
      expect(accessoryStepLimit(4)).toBe(2.5);
      expect(accessoryStepLimit(20)).toBe(5);
      // Custom dumbbells [5, 10, 20]: a 10 kg curl's next step is 20 kg (+100%), so it holds.
      const sparse = { ...DEFAULT_EQUIPMENT, dumbbells: { step: 5, max: 20, custom: [5, 10, 20] } };
      const c0 = maxed('curl', 10);
      const crx = prescribe(dpPlan, c0, {}, sparse);
      expect(crx.reasons).toContain(OUTGROWN_REASON);
      expect(updateLiftState(c0, crx, topSets('curl', crx), ctx, sparse).workingLoad).toBe(10);
      // 5 kg -> 6 kg (+1 kg) and 12.5 -> 15 kg (+2.5 kg) are within the limit.
      expect(accessoryStep(getExercise('curl'), DEFAULT_EQUIPMENT, 5)).toBe(6);
      expect(accessoryStep(getExercise('lateral_raise'), DEFAULT_EQUIPMENT, 12.5)).toBe(15);
      // A light calf raise on a 10 kg stack step: 10 -> 20 kg is over the limit, so it holds.
      const bigStack = { ...DEFAULT_EQUIPMENT, stackStep: 10 };
      const plan = { ...dpPlan, exerciseId: 'calf_raise' };
      const k0 = maxed('calf_raise', 10);
      const krx = prescribe(plan, k0, {}, bigStack);
      expect(krx.reasons).toContain(OUTGROWN_REASON);
      expect(updateLiftState(k0, krx, topSets('calf_raise', krx), ctx, bigStack).workingLoad).toBe(10);
    });

    it('a pain flag or a deload blocks the accessory jump', () => {
      const s0 = maxed('curl', 5);
      const rx = prescribe(dpPlan, s0);
      expect(updateLiftState(s0, rx, topSets('curl', rx, { pain: true }), ctx).workingLoad).toBe(5);
      expect(updateLiftState(s0, rx, topSets('curl', rx), { ...ctx, deload: true }).workingLoad).toBe(5);
      // Still flagged next time: the prescription does not rise either.
      expect(prescribe(dpPlan, { ...s0, painFlag: true }).load).toBe(5);
    });
  });

  it('re-snaps old loads to new equipment and snaps deloads', () => {
    const s: LiftState = { ...ohp40, workingLoad: 42.5 };
    expect(prescribe(ohpLp, s, {}, BIG_PLATES).load).toBe(40);
    expect(prescribe(ohpLp, { ...s, workingLoad: 60 }, { deload: true }, BIG_PLATES).load).toBe(50); // 52.5 -> 50
  });

  it('autoregulation snaps and never offers a jump past the cap', () => {
    const t = { exerciseId: 'ohp', load: 40, reps: 5, targetRir: 2 };
    expect(autoregulate(t, { reps: 5, rir: 5 }, BIG_PLATES).kind).toBe('none');
    expect(autoregulate(t, { reps: 5, rir: 5 }, { ...DEFAULT_EQUIPMENT, microplates: true })).toMatchObject({ kind: 'offer_up', load: 41 });
    expect(autoregulate(t, { reps: 3, rir: 0 }, BIG_PLATES)).toMatchObject({ kind: 'down', load: 35 });
    expect(autoregulate({ ...t, exerciseId: 'push_up', load: 0 }, { reps: 3 }).load).toBe(0);
  });
});

describe('plate inventory and the safety caps', () => {
  const MINE: EquipmentProfile = { ...HOME_DEFAULT, plates: plateStock([20, 15, 10, 5, 2.5]) }; // smallest jump 5 kg
  const LIMITED: EquipmentProfile = { ...HOME_DEFAULT, plates: [{ kg: 20, pairs: 1 }, { kg: 15, pairs: 1 }, { kg: 10, pairs: 1 }, { kg: 5, pairs: 1 }, { kg: 2.5, pairs: 2 }] };
  const ohpLp: PlannedExercise = { ...lpPlan, exerciseId: 'ohp' };
  const lpCtx = { date: NOW, experienceMonths: 2 };

  /** The load is bar + 2 x owned plates (pair counts honoured), or a dumbbell the lifter has. */
  const buildable = (eq: EquipmentProfile, id: string, load: number) => {
    const ex = getExercise(id);
    if (ex.loadType === 'dumbbell') return dumbbellLoads(eq).includes(load);
    if (ex.loadType !== 'barbell') return true;
    const b = plateBreakdown(eq, load, barWeightFor(id, eq));
    const inv = plateInventory(eq);
    return b.exact && b.perSide.every((kg) => b.perSide.filter((x) => x === kg).length <= (inv.find((p) => p.kg === kg)?.pairs ?? 0));
  };

  it('holds and adds reps when the smallest jump the plates allow is over the cap', () => {
    // 2.5 kg plates: the smallest jump is 5 kg, 8.3% of a 60 kg press (> 5% upper-body cap).
    const s0: LiftState = { ...initLiftState('ohp', 'novice', null, NOW), workingLoad: 60 };
    const rx = prescribe(ohpLp, s0, {}, MINE);
    const s1 = updateLiftState(s0, rx, sets('ohp', 60, [5, 5, 5], 2), lpCtx, MINE);
    expect(s1.workingLoad).toBe(60);
    expect(s1.extraReps).toBe(1);
    expect(prescribe(ohpLp, s1, {}, MINE)).toMatchObject({ load: 60, extraReps: 1 });
    expect(prescribe(ohpLp, s1, {}, MINE).reasons).toContain('Your smallest jump is 5 kg; adding reps first.');
    expect(progressedLoad(getExercise('ohp'), MINE, 60, 2.5)).toBeNull();
    // A lower-body lift at 80 kg can take the 5 kg jump (6.25% <= 7.5%).
    expect(progressedLoad(getExercise('squat'), MINE, 80, 2.5)).toBe(85);
    // With reps maxed it still never jumps past the cap.
    const maxed: LiftState = { ...s0, extraReps: MAX_EXTRA_REPS };
    const rx2 = prescribe(ohpLp, maxed, {}, MINE);
    const s2 = updateLiftState(maxed, rx2, sets('ohp', 60, [10, 10, 10], 2), lpCtx, MINE);
    expect(s2.workingLoad).toBe(60);
    expect(prescribe(ohpLp, s2, {}, MINE).reasons).toContain(OUTGROWN_REASON);
  });

  it('holds at the heaviest load the plates can make', () => {
    const top = 20 + 2 * (20 + 15 + 10 + 5 + 2.5 * 2); // 130 kg
    const s0: LiftState = { ...initLiftState('squat', 'novice', null, NOW), workingLoad: top };
    const rx = prescribe(lpPlan, s0, {}, LIMITED);
    expect(rx.load).toBe(top);
    const s1 = updateLiftState(s0, rx, sets('squat', top, [5, 5, 5], 2), lpCtx, LIMITED);
    expect(s1.workingLoad).toBe(top);
    expect(prescribe(lpPlan, s1, {}, LIMITED).reasons).toContain('This is the heaviest weight your equipment allows: adding reps.');
  });

  it('every prescription across a sweep of loads can be built', () => {
    const kits = [MINE, LIMITED, DEFAULT_EQUIPMENT, { ...DEFAULT_EQUIPMENT, microplates: true, barWeight: 15 }];
    const plans: PlannedExercise[] = [
      lpPlan, { ...lpPlan, exerciseId: 'ohp' }, dupPlan, { ...dupPlan, exerciseId: 'hex_deadlift' },
      { ...dpPlan, exerciseId: 'ez_curl' }, dpPlan, { ...dupPlan, exerciseId: 'smith_squat', scheme: 'block' },
    ];
    let checked = 0;
    for (const eq of kits) {
      for (const plan of plans) {
        for (let base = 10; base <= 200; base += 3.7) {
          const track = plan.scheme === 'lp' ? 'novice' : 'main';
          let s = initLiftState(plan.exerciseId, track, { load: base, reps: 6, rir: 2 }, NOW, eq);
          // A few sessions of progress, a miss and a deload: every load along the way must be loadable.
          for (let i = 0; i < 6; i++) {
            for (const opts of [{}, { deload: true }, { lightDay: true }]) {
              const rx = prescribe(plan, s, opts, eq);
              expect(buildable(eq, plan.exerciseId, rx.load), `${plan.exerciseId} ${base} #${i} ${JSON.stringify(opts)} -> ${rx.load}`).toBe(true);
              checked++;
            }
            const rx = prescribe(plan, s, {}, eq);
            const reps = i === 3 ? Math.max(1, rx.repMin - 3) : rx.reps + 1;
            s = updateLiftState(s, rx, sets(plan.exerciseId, rx.load, [reps, reps, reps], 2), { date: `2027-01-${String(2 + i).padStart(2, '0')}`, experienceMonths: 24 }, eq);
            expect(buildable(eq, plan.exerciseId, s.workingLoad), `${plan.exerciseId} working ${s.workingLoad}`).toBe(true);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
});

describe('rep ranges and double progression', () => {
  const settled = (id: string, workingLoad: number, e1rm: number, extra: Partial<LiftState> = {}): LiftState => ({
    ...initLiftState(id, 'main', null, NOW), workingLoad, e1rm, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: e1rm })), ...extra,
  });

  it('reads legacy single targets as a range: [reps - 2, reps]', () => {
    expect(repRange({ reps: 5 })).toEqual([3, 5]);
    expect(repRange({ repMin: 5, repMax: 5 })).toEqual([3, 5]);
    expect(repRange({ repMin: 1, repMax: 1 })).toEqual([1, 3]);
    expect(repRange({ repMin: 6, repMax: 8 })).toEqual([6, 8]);
    expect(repRange({ repMin: 10, repMax: 15 })).toEqual([10, 15]);
  });

  it('every scheme prescribes a range, with the load set for the bottom', () => {
    const lp = prescribe({ ...lpPlan, repMin: 6, repMax: 8 }, initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW));
    expect(lp).toMatchObject({ repMin: 6, repMax: 8, reps: 6, startReps: 6 });
    expect(prescribe(dpPlan, settled('curl', 15, 25))).toMatchObject({ repMin: 10, repMax: 12, reps: 10 });
    const dup = prescribe(dupPlan, settled('bench', 90, 116));
    expect(dup).toMatchObject({ repMin: 6, repMax: 8, reps: 6 });
    // 116 / (1 + (6 + 2) / 30) = 91.6 -> 92.5 at the bottom of the range, within 5% of 90.
    expect(dup.load).toBe(92.5);
    expect(dup.reasons).toContain('Double progression: reach 8 reps on all sets, then add weight');
    const blk = prescribe({ ...dupPlan, scheme: 'block', repMin: 3, repMax: 5 }, settled('bench', 100, 116));
    expect(blk).toMatchObject({ repMin: 3, repMax: 5, reps: 3 });
    // Calibration (no e1RM yet): a range too, and the RIR leads.
    const cal = prescribe(dupPlan, initLiftState('bench', 'main', null, NOW));
    expect(cal).toMatchObject({ repMin: 6, repMax: 8 });
    expect(cal.reasons.join(' ')).toMatch(/Calibration/);
  });

  it('dp: inside the range holds the load; the top on every set adds load and resets to the bottom', () => {
    const pdPlan: PlannedExercise = { ...dpPlan, exerciseId: 'pushdown' };
    const s0 = settled('pushdown', 50, 80);
    const rx0 = prescribe(pdPlan, s0);
    const s1 = updateLiftState(s0, rx0, sets('pushdown', 50, [11, 10, 10], 1), ctx);
    expect(s1.workingLoad).toBe(50);
    const rx1 = prescribe(pdPlan, s1);
    expect(rx1.load).toBe(50);
    expect(rx1.startReps).toBe(10); // last time's lowest set, inside the range
    const s2 = updateLiftState(s1, rx1, sets('pushdown', 50, [12, 11, 11], 1), ctx);
    expect(s2.outcomes.at(-1)).toBe('progress'); // more reps at the same load
    const s3 = updateLiftState(s2, prescribe(pdPlan, s2), sets('pushdown', 50, [12, 12, 12], 1), ctx);
    expect(s3.workingLoad).toBe(52.5);
    const rx3 = prescribe(pdPlan, s3);
    expect(rx3).toMatchObject({ reps: 10, startReps: 10, repMax: 12 });
  });

  it('lp: the top of the range on every set adds the novice step; inside the range holds', () => {
    const plan = { ...lpPlan, repMin: 6, repMax: 8 };
    const s0 = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    const s1 = updateLiftState(s0, prescribe(plan, s0), sets('squat', 80, [7, 6, 6], 2), ctx);
    expect(s1.workingLoad).toBe(80);
    expect(s1.missStreak).toBe(0);
    const s2 = updateLiftState(s1, prescribe(plan, s1), sets('squat', 80, [8, 8, 8], 2), ctx);
    expect(s2.workingLoad).toBe(85);
    expect(prescribe(plan, s2)).toMatchObject({ load: 85, reps: 6, startReps: 6 });
  });

  it('below the bottom of the range two sessions in a row drops the load', () => {
    const s0 = settled('curl', 20, 30);
    const s1 = updateLiftState(s0, prescribe(dpPlan, s0), sets('curl', 20, [10, 9, 8], 1), ctx);
    expect(s1.workingLoad).toBe(20);
    expect(s1.missStreak).toBe(1);
    const s2 = updateLiftState(s1, prescribe(dpPlan, s1), sets('curl', 20, [9, 8, 8], 1), ctx);
    expect(s2.workingLoad).toBeLessThan(20);
    expect(s2.outcomes.at(-1)).toBe('reset');
  });

  it('dup: the load holds until the top of the range is made, then rises within the strict cap', () => {
    const s0 = settled('bench', 92.5, 116);
    const rx0 = prescribe(dupPlan, s0);
    expect(rx0.load).toBe(92.5);
    // 7 reps at RIR 2: the e1RM trend uses those reps, but the load holds.
    const s1 = updateLiftState(s0, rx0, sets('bench', 92.5, [7, 7, 7], 2), ctx);
    expect(s1.e1rm!).toBeGreaterThan(116);
    expect(s1.planE1rm).toBe(116);
    const rx1 = prescribe(dupPlan, s1);
    expect(rx1.load).toBe(92.5);
    expect(rx1.startReps).toBe(7);
    // 8 on every set at RIR 2: the load goes up, by no more than 5%, and reps restart at the bottom.
    const s2 = updateLiftState(s1, rx1, sets('bench', 92.5, [8, 8, 8], 2), ctx);
    const rx2 = prescribe(dupPlan, s2);
    expect(rx2.load).toBeGreaterThan(92.5);
    expect(rx2.load).toBeLessThanOrEqual(92.5 * 1.05);
    expect(rx2).toMatchObject({ reps: 6, startReps: 6 });
    expect(s2.outcomes.at(-1)).toBe('progress');
  });

  it('dup: the top at a lower RIR than the target does not add load', () => {
    const s0 = settled('bench', 92.5, 116);
    const s1 = updateLiftState(s0, prescribe(dupPlan, s0), sets('bench', 92.5, [8, 8, 8], 0), ctx);
    expect(prescribe(dupPlan, s1).load).toBe(92.5);
  });

  it('dup: below the range twice resets the load down', () => {
    const s0 = settled('bench', 92.5, 116);
    const s1 = updateLiftState(s0, prescribe(dupPlan, s0), sets('bench', 92.5, [6, 5, 5], 2), ctx);
    expect(prescribe(dupPlan, s1).load).toBe(92.5);
    const s2 = updateLiftState(s1, prescribe(dupPlan, s1), sets('bench', 92.5, [5, 5, 4], 2), ctx);
    expect(s2.outcomes.at(-1)).toBe('reset');
    expect(prescribe(dupPlan, s2).load).toBeLessThan(92.5);
  });

  it('e1RM follows the reps actually done at their RIR, not the target', () => {
    const s0 = settled('bench', 92.5, 116);
    const rx = prescribe(dupPlan, s0);
    const a = updateLiftState(s0, rx, sets('bench', 92.5, [6, 6, 6], 2), ctx);
    const b = updateLiftState(s0, rx, sets('bench', 92.5, [8, 8, 8], 2), ctx);
    const c = updateLiftState(s0, rx, sets('bench', 92.5, [8, 8, 8], 4), ctx);
    expect(b.e1rm!).toBeGreaterThan(a.e1rm!);
    expect(c.e1rm!).toBeGreaterThan(b.e1rm!);
  });

  it('a capped main lift that makes the top still holds and adds reps (strict cap, range top applies)', () => {
    const BIG = { ...DEFAULT_EQUIPMENT, plates: platesFor(2.5) };
    const s0 = settled('bench', 40, 52);
    const rx0 = prescribe(dupPlan, s0, {}, BIG);
    expect(rx0.load).toBe(40);
    const s1 = updateLiftState(s0, rx0, sets('bench', 40, [8, 8, 8], 2), ctx, BIG);
    const rx1 = prescribe(dupPlan, s1, {}, BIG);
    expect(rx1.load).toBe(40); // 45 would be 12.5%
    expect(rx1.reps).toBeLessThanOrEqual(rx1.repMax);
  });

  it('pain and deloads still block a top-of-range jump', () => {
    const s0 = settled('curl', 15, 25);
    const rx = prescribe(dpPlan, s0);
    expect(updateLiftState(s0, rx, sets('curl', 15, [12, 12, 12], 1, { pain: true }), ctx).workingLoad).toBe(15);
    expect(updateLiftState(s0, rx, sets('curl', 15, [12, 12, 12], 1), { ...ctx, deload: true }).workingLoad).toBe(15);
    const b0 = settled('bench', 92.5, 116);
    const b1 = updateLiftState(b0, prescribe(dupPlan, b0), sets('bench', 92.5, [8, 8, 8], 2, { pain: true }), ctx);
    expect(prescribe(dupPlan, b1).load).toBeLessThanOrEqual(92.5);
  });

  it('the prefill ignores last time when the load changed', () => {
    const s: LiftState = { ...settled('curl', 15, 25), lastSets: { load: 12.5, reps: [11, 11, 11] } };
    expect(prescribe(dpPlan, s).startReps).toBe(10);
    expect(prescribe(dpPlan, { ...s, lastSets: { load: 15, reps: [14, 14, 14] } }).startReps).toBe(10); // above the range
  });
});

describe('small accessories catch up from an estimated start when the first sets are easy', () => {
  const EPS = 1e-6;
  const known = [{ exerciseId: 'bench', e1rm: 90 }, { exerciseId: 'squat', e1rm: 130 }, { exerciseId: 'deadlift', e1rm: 160 }, { exerciseId: 'ohp', e1rm: 55 }, { exerciseId: 'row', e1rm: 80 }, { exerciseId: 'pulldown', e1rm: 75 }];
  const seeded = (id: string, eq: EquipmentProfile = DEFAULT_EQUIPMENT) => initLiftState(id, 'main', null, NOW, eq, { seed: estimateFromRelated(id, known) });
  const accPlan = (id: string, targetRir = 1, repMin = 10, repMax = 15): PlannedExercise => ({ exerciseId: id, scheme: 'dp', sets: 3, repMin, repMax, targetRir, reasons: [] });
  /** Every set at the top of the range with `rir` reps left. */
  const top = (rx: Prescription, rir: number) => sets(rx.exerciseId, rx.load, Array(rx.sets).fill(rx.repMax), rir);
  /** A lifter with a true e1RM `e1rm` doing what an honest user logs: the top with reps left (shown up to 4+), else what they can at the target. */
  const honest = (rx: Prescription, e1rm: number): LoggedSet[] => {
    const max = Math.floor(30 * (e1rm / rx.load - 1) + EPS);
    if (max - rx.repMax >= rx.targetRir) return top(rx, Math.min(4, max - rx.repMax));
    return sets(rx.exerciseId, rx.load, Array(rx.sets).fill(Math.max(1, Math.min(rx.repMax, max - rx.targetRir))), rx.targetRir);
  };
  /** The same state with a baseline: the strict rules apply. */
  const withBaseline = (s: LiftState, userSet = true): LiftState => ({ ...s, origin: { ...s.origin!, baseline: { load: s.workingLoad, reps: 10 }, ...(userSet ? { userSet: true } : {}) } });

  it('only small accessories from an estimate with no baseline, until 3 sessions or e1RM points', () => {
    expect(canCatchUp(seeded('curl'))).toBe(true);
    expect(canCatchUp(initLiftState('lateral_raise', 'main', null, NOW))).toBe(true); // conservative no-history start
    for (const id of ['bench', 'squat', 'db_bench', 'db_row', 'cable_row', 'pulldown', 'goblet_squat', 'incline_bench', 'band_curl']) expect(canCatchUp(seeded(id)), id).toBe(false);
    expect(canCatchUp(withBaseline(seeded('curl')))).toBe(false);
    expect(canCatchUp(withBaseline(seeded('curl'), false))).toBe(false); // entered or imported baseline too
    expect(canCatchUp(initLiftState('curl', 'main', { load: 10, reps: 12 }, NOW))).toBe(false);
    const { origin: _o, ...legacy } = seeded('curl');
    expect(canCatchUp(legacy as LiftState)).toBe(false); // older states without an origin stay strict
    expect(canCatchUp({ ...seeded('curl'), outcomes: ['progress', 'progress', 'repeat'] })).toBe(false);
    expect(canCatchUp({ ...seeded('curl'), e1rmHistory: [1, 2, 3].map((v) => ({ date: NOW, value: v })) })).toBe(false);
  });

  it('the easy threshold is target RIR + 2, or 4+ (the most the logger records)', () => {
    expect([0, 1, 2, 3, 4].map(catchUpRir)).toEqual([2, 3, 4, 4, 4]);
    expect(catchUpLimit(4)).toBeCloseTo(6); // 1.5x binds under 5 kg
    expect(catchUpLimit(8)).toBeCloseTo(10.5); // +2.5 kg
    expect(catchUpLimit(20)).toBeCloseTo(25); // +25%
  });

  it('an estimated curl with easy sets catches up in 1-2 sessions; strict rules need 5+', () => {
    const plan = accPlan('curl');
    const start = seeded('curl');
    const first = prescribe(plan, start).load;
    const strong = first * 1.25 * (1 + 16 / 30); // the right working load is about 25% above the estimate
    const goal = (l: number) => l >= first * 1.2 - EPS;
    const run = (s0: LiftState) => {
      let s = s0;
      for (let i = 1; i <= 12; i++) {
        const rx = prescribe(plan, s);
        s = updateLiftState(s, rx, honest(rx, strong), ctx);
        if (goal(prescribe(plan, s).load)) return i;
      }
      return Infinity;
    };
    expect(run(start)).toBeLessThanOrEqual(2);
    expect(run(withBaseline({ ...start, workingLoad: first }))).toBeGreaterThanOrEqual(5);
    // The first catch-up is shown as the why line.
    const rx = prescribe(plan, start);
    const s1 = updateLiftState(start, rx, top(rx, 4), ctx);
    expect(s1.catchUp).toBe(true);
    expect(s1.extraReps).toBe(0);
    const rx1 = prescribe(plan, s1);
    expect(rx1.reasons).toContain(CATCH_UP_REASON);
    expect(rx1.reps).toBe(plan.repMin); // back to the bottom of the range
    expect(rx1.load).toBeGreaterThan(rx.load);
  });

  it('a big gap still climbs at most 1.5x and the accessory step limit per session, then calibration ends', () => {
    const plan = accPlan('lateral_raise', 1, 10, 12);
    let s = initLiftState('lateral_raise', 'main', null, NOW); // conservative start, the lifter is far stronger
    const loads: number[] = [];
    for (let i = 0; i < 6; i++) {
      const rx = prescribe(plan, s);
      loads.push(rx.load);
      s = updateLiftState(s, rx, top(rx, 4), ctx);
    }
    for (let i = 1; i < loads.length; i++) {
      expect(loads[i], `session ${i}`).toBeLessThanOrEqual(catchUpLimit(loads[i - 1]) + EPS);
      expect(loads[i]).toBeLessThanOrEqual(loads[i - 1] * 1.5 + EPS);
    }
    expect(loads[3]).toBeGreaterThan(loads[0]); // it did catch up
    // Calibration ended after 3 sessions: from then on the strict rules (5% cap, reps first) apply.
    for (let i = 4; i < loads.length; i++) expect(loads[i]).toBeLessThanOrEqual(Math.max(loads[i - 1] * 1.05, accessoryStep(getExercise('lateral_raise'), DEFAULT_EQUIPMENT, loads[i - 1]) ?? 0) + EPS);
    expect(s.catchUp).toBeUndefined();
  });

  it('hard, unreported or below-top sets do not trigger it', () => {
    const plan = accPlan('curl', 1);
    const s0 = seeded('curl');
    const rx = prescribe(plan, s0);
    const strictNext = updateLiftState(withBaseline(s0), rx, top(rx, 3), ctx).workingLoad;
    for (const logged of [
      top(rx, 2), // only target + 1
      sets('curl', rx.load, Array(rx.sets).fill(rx.repMax)), // no RIR reported
      sets('curl', rx.load, [rx.repMax, rx.repMax, rx.repMax - 1], 4), // one set below the top
      [...top(rx, 4).slice(0, 2), { ...top(rx, 4)[2], rir: 1 }], // one set harder
      top(rx, 4).slice(0, 2), // fewer sets than planned
    ]) {
      const s1 = updateLiftState(s0, rx, logged, ctx);
      expect(s1.catchUp).toBeUndefined();
      expect(s1.workingLoad).toBeLessThanOrEqual(Math.max(rx.load, strictNext) + EPS);
    }
    // Pain and deloads still block any jump.
    expect(updateLiftState(s0, rx, sets('curl', rx.load, Array(rx.sets).fill(rx.repMax), 4, { pain: true }), ctx).workingLoad).toBe(rx.load);
    expect(updateLiftState(s0, rx, top(rx, 4), { ...ctx, deload: true }).workingLoad).toBe(s0.workingLoad);
    // A flagged state never shows the catch-up line, nor does a deload.
    const s1 = updateLiftState(s0, rx, top(rx, 4), ctx);
    expect(prescribe(plan, { ...s1, painFlag: true }).reasons).not.toContain(CATCH_UP_REASON);
    expect(prescribe(plan, s1, { deload: true }).reasons).not.toContain(CATCH_UP_REASON);
    expect(prescribe(plan, s1, { deload: true }).load).toBeLessThan(s1.workingLoad);
    // The next session clears the flag.
    expect(updateLiftState(s1, prescribe(plan, s1), top(prescribe(plan, s1), 1), ctx).catchUp).toBeUndefined();
  });

  it('a user-set baseline stays strict (5% cap, reps first)', () => {
    const plan = accPlan('curl', 1);
    const s0 = initLiftState('curl', 'main', { load: 12, reps: 12 }, NOW, DEFAULT_EQUIPMENT, { userSet: true });
    const rx = prescribe(plan, s0);
    const s1 = updateLiftState(s0, rx, top(rx, 4), ctx);
    expect(s1.catchUp).toBeUndefined();
    expect(s1.workingLoad).toBeLessThanOrEqual(rx.load * 1.05 + EPS);
    expect(s1.extraReps).toBe(1); // held and added a rep
  });

  it('main and compound lifts are unchanged by easy sets', () => {
    for (const id of ['db_bench', 'db_row', 'cable_row', 'pulldown', 'goblet_squat', 'leg_press', 'db_ohp']) {
      const plan = accPlan(id, 1, 8, 12);
      const s0 = seeded(id);
      const rx = prescribe(plan, s0);
      const s1 = updateLiftState(s0, rx, top(rx, 4), ctx);
      const lower = getExercise(id).lower;
      expect(s1.workingLoad, id).toBeLessThanOrEqual(rx.load * (1 + (lower ? 0.075 : 0.05)) + EPS);
      expect(s1.catchUp).toBeUndefined();
    }
    // An e1RM-driven main lift with no baseline keeps its own calibration limit (1.5x), nothing more.
    const b0 = seeded('bench');
    const brx = prescribe(dupPlan, b0);
    const b1 = updateLiftState(b0, brx, sets('bench', brx.load, [8, 8, 8], 4), ctx);
    expect(b1.catchUp).toBeUndefined();
    expect(prescribe(dupPlan, b1).load).toBeLessThanOrEqual(b1.workingLoad * CALIBRATION_LOAD_CAP + EPS);
  });

  it('sweep: every small accessory on varied equipment stays capped, on the kit and finite', () => {
    const kits: EquipmentProfile[] = [
      DEFAULT_EQUIPMENT, HOME_DEFAULT,
      { ...DEFAULT_EQUIPMENT, stackStep: 5 }, { ...DEFAULT_EQUIPMENT, stackStep: 10 },
      { ...DEFAULT_EQUIPMENT, dumbbells: { step: 2.5, max: 30, custom: [] } },
      { ...DEFAULT_EQUIPMENT, dumbbells: { step: 5, max: 20, custom: [5, 10, 20] } },
    ];
    const accessories = EXERCISES.filter((e) => takesSmallestStep(e));
    expect(accessories.length).toBeGreaterThan(10);
    let caught = 0;
    for (const ex of accessories) {
      for (const eq of kits) {
        for (const [targetRir, rir] of [[1, 4], [2, 4], [3, 4], [0, 2]]) {
          for (const start of [seeded(ex.id, eq), initLiftState(ex.id, 'main', null, NOW, eq)]) {
            const plan = accPlan(ex.id, targetRir);
            const kit = loadableLoads(ex, eq);
            let s = start;
            let prev: number | null = null;
            for (let i = 0; i < 6; i++) {
              const rx = prescribe(plan, s, {}, eq);
              const label = `${ex.id} ${JSON.stringify(eq.dumbbells)} stack ${eq.stackStep} rir ${targetRir}/${rir} #${i}`;
              expect(Number.isFinite(rx.load), label).toBe(true);
              expect(kit.some((k) => Math.abs(k - rx.load) < EPS), label).toBe(true);
              if (prev !== null) {
                expect(rx.load, label).toBeLessThanOrEqual(Math.max(catchUpLimit(prev), prev + accessoryStepLimit(prev)) + EPS);
                expect(rx.load, label).toBeLessThanOrEqual(prev * CALIBRATION_LOAD_CAP + EPS);
              }
              const next = updateLiftState(s, rx, top(rx, rir), ctx, eq);
              if (next.catchUp) {
                caught++;
                expect(next.workingLoad - rx.load, label).toBeLessThanOrEqual(Math.min(rx.load * 0.5, accessoryStepLimit(rx.load)) + EPS);
              }
              for (const v of [next.workingLoad, next.e1rm ?? 0, next.planE1rm ?? 0]) expect(Number.isFinite(v), label).toBe(true);
              prev = rx.load;
              s = next;
            }
          }
        }
      }
    }
    expect(caught).toBeGreaterThan(accessories.length); // it does fire broadly
  });
});

describe('aimReps: one number to go for', () => {
  const settled = (id: string, workingLoad: number, e1rm: number, extra: Partial<LiftState> = {}): LiftState => ({
    ...initLiftState(id, 'main', null, NOW), workingLoad, e1rm, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: e1rm })), ...extra,
  });
  const wide: PlannedExercise = { exerciseId: 'db_row', scheme: 'dp', sets: 3, repMin: 8, repMax: 12, targetRir: 2, reasons: [] };
  const withLast = (reps: number[], load = 30) => settled('db_row', load, 60, { lastSets: { load, reps } });

  it('a new load or first time aims at the bottom of the range', () => {
    expect(prescribe(wide, settled('db_row', 30, 60)).aimReps).toBe(8);
    expect(prescribe(wide, { ...withLast([12, 12, 12]), lastSets: { load: 27.5, reps: [12, 12, 12] } }).aimReps).toBe(8); // load differs from last time
  });
  it('same load: the weakest set plus one, never above the top, never below the bottom', () => {
    expect(prescribe(wide, withLast([10, 9, 8])).aimReps).toBe(9);
    expect(prescribe(wide, withLast([12, 12, 11])).aimReps).toBe(12);
    expect(prescribe(wide, withLast([12, 12, 12])).aimReps).toBe(12);
    expect(prescribe(wide, withLast([7, 6, 6])).aimReps).toBe(8);
  });
  it('e1RM schemes use the Epley inverse at the target RIR, clamped to the range', () => {
    const block: PlannedExercise = { exerciseId: 'squat', scheme: 'block', sets: 4, repMin: 3, repMax: 5, targetRir: 2, reasons: [] };
    // 140 / 117.5: floor(30 x 0.1915) - 2 = 3
    const s = settled('squat', 117.5, 140);
    const rx = prescribe(block, s);
    expect(rx.load).toBeGreaterThan(0);
    const manual = Math.max(3, Math.min(5, Math.floor(30 * (140 / rx.load - 1) + 1e-6) - 2));
    expect(rx.aimReps).toBe(manual);
    // Very high estimate: clamped to the top; very low: clamped to the bottom.
    const hi = prescribe(block, { ...s, e1rm: 400, planE1rm: 140, workingLoad: 117.5 });
    expect(hi.aimReps).toBeLessThanOrEqual(5);
    expect(hi.aimReps).toBeGreaterThanOrEqual(3);
  });
  it('calibrating, deload and light days aim at the bottom', () => {
    expect(prescribe(dupPlan, initLiftState('bench', 'main', null, NOW)).aimReps).toBe(6);
    expect(prescribe(wide, withLast([10, 9, 8]), { deload: true }).aimReps).toBe(8);
    expect(prescribe(wide, withLast([10, 9, 8]), { lightDay: true }).aimReps).toBe(8);
  });
  it('with extra reps the aim stays inside [repMin, repMax + extra]', () => {
    const s = withLast([13, 13, 13]);
    const rx = prescribe(wide, { ...s, extraReps: 2 });
    expect(rx.repMax).toBe(14);
    expect(rx.aimReps).toBe(14);
    expect(rx.aimReps!).toBeGreaterThanOrEqual(rx.repMin);
  });
  it('6 reps when the aim is 8 in a 6-8 range is on plan, never a miss', () => {
    const plan: PlannedExercise = { ...wide, repMin: 6, repMax: 8 };
    const s = settled('db_row', 30, 60, { lastSets: { load: 30, reps: [7, 7, 7] } });
    const rx = prescribe(plan, s);
    expect(rx.aimReps).toBe(8);
    expect(autoregulate({ ...rx, targetRir: 2 }, { reps: 6, rir: 2 }).kind).toBe('none');
    const next = updateLiftState(s, rx, sets('db_row', 30, [6, 6, 6], 2), ctx);
    expect(next.missStreak).toBe(0);
    expect(['repeat', 'progress']).toContain(next.outcomes.at(-1));
  });
});

describe('nextStep', () => {
  const settled = (id: string, workingLoad: number, e1rm: number, extra: Partial<LiftState> = {}): LiftState => ({
    ...initLiftState(id, 'main', null, NOW), workingLoad, e1rm, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: e1rm })), ...extra,
  });
  const run = (plan: PlannedExercise, s: LiftState, reps: number[], rir = 1, opts: { deload?: boolean } = {}) => {
    const rx = prescribe(plan, s, opts);
    const after = updateLiftState(s, rx, sets(plan.exerciseId, rx.load, reps, rir), { ...ctx, deload: opts.deload });
    return { rx, after, step: nextStep(s, after, rx) };
  };
  const pd: PlannedExercise = { ...dpPlan, exerciseId: 'pushdown' };

  it('load_up: top of the range on every set, within the cap', () => {
    const s = settled('pushdown', 50, 80);
    const { rx, step } = run(pd, s, [12, 12, 12]);
    expect(step?.kind).toBe('load_up');
    expect(step!.load).toBeGreaterThan(rx.load);
    expect(step!.load).toBeLessThanOrEqual(rx.load + Math.max(0.25 * rx.load, 2.5));
  });
  it('add_reps: inside the range holds the load and carries the reps to beat', () => {
    const s = settled('pushdown', 50, 80);
    const { step } = run(pd, s, [11, 10, 10]);
    expect(step).toMatchObject({ kind: 'add_reps', load: 50, last: [11, 10, 10], aim: 11 });
  });
  it('repeat: a set below the bottom of the range', () => {
    const { step } = run(pd, settled('pushdown', 50, 80), [12, 12, 8]);
    expect(step).toMatchObject({ kind: 'repeat', load: 50 });
  });
  it('reset: second miss in a row steps back', () => {
    const s = settled('pushdown', 50, 80, { missStreak: 1 });
    const { step } = run(pd, s, [8, 8, 8]);
    expect(step?.kind).toBe('reset');
    expect(step!.load).toBeLessThan(50);
  });
  it('hold_pain: no increase while the flag is on', () => {
    const s = settled('pushdown', 50, 80);
    const rx = prescribe(pd, s);
    const after = updateLiftState(s, rx, sets('pushdown', 50, [12, 12, 12], 1, { pain: true }), ctx);
    expect(nextStep(s, after, rx)).toMatchObject({ kind: 'hold_pain', load: 50 });
  });
  it('deload: no change to the weights', () => {
    const { step } = run(pd, settled('pushdown', 50, 80), [10, 10, 10], 4, { deload: true });
    expect(step?.kind).toBe('deload');
  });
  it('reps_first: the smallest jump is over the cap, so the load holds and the aim rises', () => {
    // A 30 kg dumbbell press: the next dumbbell jump is far over +5%.
    const eq: EquipmentProfile = { ...DEFAULT_EQUIPMENT, dumbbells: { step: 10, max: 50 } };
    const plan: PlannedExercise = { exerciseId: 'db_bench', scheme: 'dp', sets: 3, repMin: 8, repMax: 10, targetRir: 1, reasons: [] };
    const s = settled('db_bench', 30, 50);
    const rx = prescribe(plan, s, {}, eq);
    const after = updateLiftState(s, rx, sets('db_bench', rx.load, [10, 10, 10], 1), ctx, eq);
    const step = nextStep(s, after, rx, eq);
    expect(['reps_first', 'load_up']).toContain(step?.kind);
    if (step?.kind === 'reps_first') expect(step.load).toBe(rx.load);
  });
  it('returns null when nothing was logged', () => {
    const s = settled('pushdown', 50, 80);
    const rx = prescribe(pd, s);
    expect(nextStep(s, updateLiftState(s, rx, [], ctx), rx)).toBeNull();
  });
});
