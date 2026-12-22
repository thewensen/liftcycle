import { describe, expect, it } from 'vitest';
import { isOutlierSet,
  autoregulate, repRange, checkOverride, initLiftState, isStalled, OUTGROWN_ADVICE_REPS, OUTGROWN_REASON, prescribe, shouldGraduate,
  nextStep, shouldReactiveDeload, updateLiftState, performanceLoad, sizedJump, reentryFactor,
} from './progression';
import { lightestLoad, snapLoad } from './equipment';
import { barWeightFor, DEFAULT_EQUIPMENT, dumbbellLoads, HOME_DEFAULT,  plateBreakdown, plateInventory, plateStock, platesFor } from './equipment';
import { getExercise } from './exercises';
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
  it('re-entry after a break: 14+ days off lightens the load for one session, sets unchanged', () => {
    expect([0, 13, 14, 20, 21, 41, 42, 200].map(reentryFactor)).toEqual([1, 1, 0.9, 0.9, 0.85, 0.85, 0.8, 0.8]);
    expect(reentryFactor(undefined)).toBe(1);
    const s = initLiftState('squat', 'novice', { load: 100, reps: 5 }, NOW);
    const base = prescribe(lpPlan, s);
    const back = prescribe(lpPlan, s, { daysOff: 38 });
    expect(back.sets).toBe(base.sets);
    expect(back.load).toBeLessThanOrEqual(base.load * 0.85);
    expect(back.load).toBeGreaterThan(base.load * 0.75);
    expect(back.aimReps).toBe(back.repMin);
    expect(back.reasons.some((r) => /Back after 38 days off: 15% lighter/.test(r))).toBe(true);
    expect(prescribe(lpPlan, s, { daysOff: 10 }).load).toBe(base.load);
    // A deload is already lighter: no extra cut.
    expect(prescribe(lpPlan, s, { deload: true, daysOff: 60 }).load).toBe(prescribe(lpPlan, s, { deload: true }).load);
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
    // 40 -> 42.5 (6.25%): no % cap any more, the novice step stands.
    const b40 = { ...b, workingLoad: 40 };
    const s40 = updateLiftState(b40, prescribe({ ...lpPlan, exerciseId: 'bench' }, b40), sets('bench', 40, [5, 5, 5], 2), ctx);
    expect(s40.workingLoad).toBe(42.5);
  });
  it('top reps at failure (RIR 0) still progress, by the smallest step', () => {
    const s = updateLiftState(start, plan, sets('squat', 80, [5, 5, 5], 0), ctx);
    expect(s.workingLoad).toBe(82.5);
  });
  it('holds through stalls and drops 5% (strength range) after three in a row', () => {
    const s0 = updateLiftState(start, plan, sets('squat', 80, [4, 3, 3], 1), ctx);
    expect(s0.missStreak).toBe(0); // first session at this load: not a stall
    const s1 = updateLiftState(s0, prescribe(lpPlan, s0), sets('squat', 80, [4, 3, 3], 1), ctx);
    expect(s1.missStreak).toBe(1);
    const s2 = updateLiftState(s1, prescribe(lpPlan, s1), sets('squat', 80, [4, 3, 2], 1), ctx);
    expect(s2.workingLoad).toBe(80);
    const s3 = updateLiftState(s2, prescribe(lpPlan, s2), sets('squat', 80, [4, 3, 2], 1), ctx);
    expect(s3.workingLoad).toBe(75); // 76 floored to the plate step
    expect(s3.resets).toBe(1);
    expect(s3.outcomes.at(-1)).toBe('reset');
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
  it('adds one increment when all sets hit the top of the range at target RIR', () => {
    // 20 -> 21 kg is exactly 5%; needs a rack with 1 kg steps there.
    const fine = { ...DEFAULT_EQUIPMENT, dumbbells: { step: 1, max: 50 } };
    const s20 = { ...start, workingLoad: 20 };
    expect(updateLiftState(s20, prescribe(dpPlan, s20, {}, fine), sets('curl', 20, [12, 12, 12], 1), ctx, fine).workingLoad).toBe(21);
  });
  it('a pass always takes at least the smallest step, even an 8 -> 9 kg dumbbell (12.5%)', () => {
    const s = updateLiftState(start, plan, sets('curl', 8, [12, 12, 12], 1), ctx);
    expect(s.workingLoad).toBe(9);
    expect(s.extraReps).toBe(0);
  });
  it('holds load inside the range', () => {
    const s = updateLiftState(start, plan, sets('curl', 8, [12, 11, 10], 1), ctx);
    expect(s.workingLoad).toBe(8);
    expect(s.missStreak).toBe(0);
  });
  it('top reps at 1 below the target RIR still earn the step', () => {
    expect(updateLiftState(start, plan, sets('curl', 8, [12, 12, 12], 0), ctx).workingLoad).toBe(9);
  });
  it('more total reps is progress, never a stall', () => {
    const s1 = updateLiftState(start, plan, sets('curl', 8, [9, 8, 8], 2), ctx);
    const s2 = updateLiftState(s1, plan, sets('curl', 8, [9, 9, 8], 2), ctx);
    expect(s2.missStreak).toBe(0);
    expect(s2.outcomes.at(-1)).toBe('progress');
  });
  it('resets 10% after three stalled sessions', () => {
    let s = updateLiftState(start, plan, sets('curl', 8, [9, 8, 8], 2), ctx);
    for (let i = 0; i < 3; i++) s = updateLiftState(s, plan, sets('curl', 8, [9, 8, 8], 2), ctx);
    expect(s.workingLoad).toBe(7);
    expect(s.resets).toBe(1);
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
  it('never lowers the next load after a completed session, even with low logged RIR', () => {
    const settled = { ...start, e1rmHistory: [1, 2, 3].map((i) => ({ date: `d${i}`, value: start.e1rm! })) };
    const s = updateLiftState(settled, plan, sets('bench', plan.load, [plan.repMin, plan.repMin, plan.repMin], 0), ctx);
    expect(prescribe(dupPlan, s).load).toBeGreaterThanOrEqual(plan.load);
  });
  it('excludes override sets from the e1RM update when other sets exist', () => {
    const logged = [...sets('bench', 90, [7, 7], 2), { exerciseId: 'bench', load: 120, reps: 7, rir: 2, override: true }];
    const a = updateLiftState(start, plan, logged, ctx);
    const b = updateLiftState(start, plan, sets('bench', 90, [7, 7], 2), ctx);
    expect(a.e1rm).toBeCloseTo(b.e1rm!, 6);
  });
  it('drops e1RM after three stalled sessions', () => {
    let s2 = updateLiftState(start, plan, sets('bench', 90, [5, 4, 4], 0), ctx);
    for (let i = 0; i < 3; i++) s2 = updateLiftState(s2, prescribe(dupPlan, s2), sets('bench', 90, [5, 4, 4], 0), ctx);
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
  const ohp40: LiftState = { ...initLiftState('ohp', 'novice', null, NOW), workingLoad: 40 };
  const ohpLp: PlannedExercise = { ...lpPlan, exerciseId: 'ohp' };
  const lpCtx = { date: NOW, experienceMonths: 2 };







  it('a reset drops the added reps before the load', () => {
    const s0: LiftState = { ...ohp40, extraReps: 2, missStreak: 2, lastSets: { load: 40, reps: [3, 2, 2] } };
    const rx = prescribe(ohpLp, s0, {}, BIG_PLATES);
    const s = updateLiftState(s0, rx, sets('ohp', 40, [3, 2, 2], 2), lpCtx, BIG_PLATES);
    expect(s.extraReps).toBe(0);
    expect(s.workingLoad).toBe(40);
    const s2 = updateLiftState({ ...s, missStreak: 2 }, prescribe(ohpLp, s, {}, BIG_PLATES), sets('ohp', 40, [2, 2, 2], 2), lpCtx, BIG_PLATES);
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






  it('re-snaps old loads to new equipment and snaps deloads', () => {
    const s: LiftState = { ...ohp40, workingLoad: 42.5 };
    expect(prescribe(ohpLp, s, {}, BIG_PLATES).load).toBe(40);
    expect(prescribe(ohpLp, { ...s, workingLoad: 60 }, { deload: true }, BIG_PLATES).load).toBe(50); // 52.5 -> 50
  });

});

describe('plate inventory and the safety caps', () => {
  const MINE: EquipmentProfile = { ...HOME_DEFAULT, plates: plateStock([20, 15, 10, 5, 2.5]) }; // smallest jump 5 kg
  const LIMITED: EquipmentProfile = { ...HOME_DEFAULT, plates: [{ kg: 20, pairs: 1 }, { kg: 15, pairs: 1 }, { kg: 10, pairs: 1 }, { kg: 5, pairs: 1 }, { kg: 2.5, pairs: 2 }] };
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

  it('three stalled sessions in a row drop the load', () => {
    const s0 = settled('curl', 20, 30, { lastSets: { load: 20, reps: [10, 9, 8] } });
    const s1 = updateLiftState(s0, prescribe(dpPlan, s0), sets('curl', 20, [10, 9, 8], 1), ctx);
    expect(s1.workingLoad).toBe(20);
    expect(s1.missStreak).toBe(1);
    const s1b = updateLiftState(s1, prescribe(dpPlan, s1), sets('curl', 20, [9, 9, 8], 1), ctx);
    expect(s1b.missStreak).toBe(2);
    const s2 = updateLiftState(s1b, prescribe(dpPlan, s1b), sets('curl', 20, [9, 8, 8], 1), ctx);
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

  it('dup: the top at RIR 0 still adds load', () => {
    const s0 = settled('bench', 92.5, 116);
    const s1 = updateLiftState(s0, prescribe(dupPlan, s0), sets('bench', 92.5, [8, 8, 8], 0), ctx);
    expect(prescribe(dupPlan, s1).load).toBeGreaterThan(92.5);
  });

  it('dup: three stalls in a row reset the load down', () => {
    const s0 = settled('bench', 92.5, 116, { lastSets: { load: 92.5, reps: [6, 5, 5] }, missStreak: 1 });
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
    expect(next.workingLoad).toBe(30); // a stall only counts towards a drop after three in a row
    expect(next.missStreak).toBe(1);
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

  it('load_up: top of the range on every set', () => {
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
  it('repeat: no more reps than last time at this load', () => {
    const { step } = run(pd, settled('pushdown', 50, 80, { lastSets: { load: 50, reps: [12, 12, 8] } }), [12, 12, 8]);
    expect(step).toMatchObject({ kind: 'repeat', load: 50 });
  });
  it('reset: third stall in a row steps back', () => {
    const s = settled('pushdown', 50, 80, { missStreak: 2, lastSets: { load: 50, reps: [8, 8, 8] } });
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

describe('performance-led progression (no % caps)', () => {
  const rowPlan: PlannedExercise = { exerciseId: 'row', scheme: 'dp', sets: 3, repMin: 6, repMax: 10, targetRir: 2, reasons: [] };
  const latPlan: PlannedExercise = { exerciseId: 'lateral_raise', scheme: 'dp', sets: 3, repMin: 12, repMax: 15, targetRir: 2, reasons: [] };
  const at = (id: string, load: number): LiftState => ({ ...initLiftState(id, 'main', null, NOW), workingLoad: load });

  it('barbell row 3x10 with 4 left at 60 kg goes to 67.5 kg (predicted 6+ reps at RIR 2)', () => {
    const s = at('row', 60);
    const rx = prescribe(rowPlan, s);
    const next = updateLiftState(s, rx, sets('row', 60, [10, 10, 10], 4), ctx);
    expect(next.workingLoad).toBe(67.5);
    expect(next.extraReps).toBe(0);
    const step = nextStep(s, next, rx)!;
    expect(step.kind).toBe('load_up');
    expect(step.reason).toMatch(/you did 3x10 .*should give 6\+ reps with 2 left/);
  });

  it('lateral raise 3x15 with 4 left at 5 kg takes the next dumbbell, even a big jump', () => {
    const s = at('lateral_raise', 5);
    const next = updateLiftState(s, prescribe(latPlan, s), sets('lateral_raise', 5, [15, 15, 15], 4), ctx);
    expect(next.workingLoad).toBe(7); // 4 reps left on average: two steps
    expect(next.extraReps).toBe(0);
  });

  it('reps above the range have no ceiling; the outgrown advice shows past +5', () => {
    let s = at('lateral_raise', 5);
    for (let i = 0; i < OUTGROWN_ADVICE_REPS + 2; i++) {
      const rx = prescribe(latPlan, s);
      expect(rx.reasons.includes(OUTGROWN_REASON)).toBe((s.extraReps ?? 0) >= OUTGROWN_ADVICE_REPS);
      s = updateLiftState(s, rx, sets('lateral_raise', rx.load, Array(3).fill(rx.repMax), 2), ctx);
    }
    expect(s.workingLoad).toBeGreaterThan(5); // enough extra reps make the step predictable, then it is taken
  });

  it('holds below the top; RIR only sizes the jump; three stalls drop the load', () => {
    const s = at('row', 60);
    const rx = prescribe(rowPlan, s);
    expect(updateLiftState(s, rx, sets('row', 60, [10, 10, 9], 3), ctx).workingLoad).toBe(60);
    expect(updateLiftState(s, rx, sets('row', 60, [10, 10, 10], 0), ctx).workingLoad).toBe(62.5); // RIR 0: smallest step
    let m = updateLiftState(s, rx, sets('row', 60, [5, 5, 5], 2), ctx);
    for (let i = 0; i < 2; i++) { m = updateLiftState(m, prescribe(rowPlan, m), sets('row', 60, [5, 5, 5], 2), ctx); expect(m.workingLoad).toBe(60); }
    expect(updateLiftState(m, prescribe(rowPlan, m), sets('row', 60, [5, 5, 5], 2), ctx).workingLoad).toBeLessThan(60);
  });

  it('typo guard: a session implying > 1.5x the e1RM moves nothing until a second session confirms it', () => {
    const s: LiftState = { ...at('row', 60), e1rm: 80, e1rmHistory: [{ date: NOW, value: 80 }, { date: NOW, value: 80 }, { date: NOW, value: 80 }] };
    const rx = prescribe(rowPlan, s);
    expect(updateLiftState(s, rx, sets('row', 60, [40, 40, 40], 2), ctx).workingLoad).toBe(60); // a 40-rep typo
    const typo = updateLiftState(s, rx, sets('row', 100, [10, 10, 10], 2), ctx);
    expect(typo.workingLoad).toBe(60);
    expect(typo.e1rm).toBe(80);
    expect(typo.pendingE1rm).toBeGreaterThan(120);
    expect(typo.workingLoad).toBe(60);
    const again = updateLiftState(typo, prescribe(rowPlan, typo), sets('row', 100, [10, 10, 10], 2), ctx);
    expect(again.pendingE1rm).toBeUndefined();
    expect(again.e1rm!).toBeGreaterThan(80);
    // a load over 2x the plan is held the same way
    expect(updateLiftState(s, rx, sets('row', 150, [10, 10, 10], 2), ctx).workingLoad).toBe(60);
  });

  it('typo guard: a set the user confirmed ("Yes, it\'s right") counts at once, with no second session', () => {
    const s: LiftState = { ...at('row', 60), e1rm: 80, e1rmHistory: [{ date: NOW, value: 80 }, { date: NOW, value: 80 }, { date: NOW, value: 80 }] };
    const rx = prescribe(rowPlan, s);
    expect(isOutlierSet(80, rx, { load: 100, reps: 10, rir: 2 })).toBe(true);
    expect(isOutlierSet(80, rx, { load: 60, reps: 10, rir: 2 })).toBe(false);
    expect(isOutlierSet(null, rx, { load: 100, reps: 10, rir: 2 })).toBe(false); // no data of its own yet: calibration
    expect(isOutlierSet(80, rx, { load: 100, reps: 10, rir: 2, warmup: true })).toBe(false);
    const confirmed = sets('row', 100, [10, 10, 10], 2).map((x) => ({ ...x, confirmed: true }));
    const done = updateLiftState(s, rx, confirmed, ctx);
    expect(done.pendingE1rm).toBeUndefined();
    expect(done.e1rm!).toBeGreaterThan(80);
    // only some outlying sets confirmed: still held for a second session
    const partly = sets('row', 100, [10, 10, 10], 2).map((x, i) => (i === 0 ? { ...x, confirmed: true } : x));
    const held = updateLiftState(s, rx, partly, ctx);
    expect(held.e1rm).toBe(80);
    expect(held.pendingE1rm).toBeGreaterThan(120);
  });

  it('override: confirm only above +20% or below -30%; never blocked unless pain-flagged', () => {
    expect(checkOverride(100, 120, { painFlag: false }).status).toBe('ok');
    expect(checkOverride(100, 121, { novice: true, weeksInApp: 1, painFlag: false }).status).toBe('confirm');
    expect(checkOverride(100, 71, { painFlag: false }).status).toBe('ok');
    expect(checkOverride(100, 69, { painFlag: false }).status).toBe('confirm');
    expect(checkOverride(100, 101, { painFlag: true }).status).toBe('blocked');
  });

  it('property sweep: finite, equipment-valid, earned and predicted; pain never rises', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const kits: EquipmentProfile[] = [DEFAULT_EQUIPMENT, HOME_DEFAULT, { ...DEFAULT_EQUIPMENT, dumbbells: { step: 1, max: 50 } }];
    const ids = ['row', 'squat', 'bench', 'lateral_raise', 'curl', 'pushdown', 'cable_lateral', 'db_row'];
    for (let n = 0; n < 600; n++) {
      const id = ids[n % ids.length];
      const eq = kits[n % kits.length];
      const plan: PlannedExercise = { exerciseId: id, scheme: n % 4 === 0 ? 'lp' : 'dp', sets: 3, repMin: 6 + (n % 3) * 2, repMax: 10 + (n % 3) * 2, targetRir: 1 + (n % 3), reasons: [] };
      let s = { ...initLiftState(id, 'main', null, NOW), workingLoad: snapLoad(id, eq, 5 + rnd() * 80, 'floor') };
      for (let k = 0; k < 6; k++) {
        const rx = prescribe(plan, s, {}, eq);
        const reps = Array.from({ length: 3 }, () => Math.round(rx.reps - 2 + rnd() * (rx.repMax - rx.reps + 4)));
        const rir = rnd() < 0.2 ? undefined : Math.floor(rnd() * 5);
        const pain = rnd() < 0.1;
        const logged = sets(id, rx.load, reps, rir, pain ? { pain: true } : {});
        const next = updateLiftState(s, rx, logged, ctx, eq);
        const tag = `${id} ${n}/${k}`;
        expect(Number.isFinite(next.workingLoad), tag).toBe(true);
        expect(next.workingLoad, tag).toBe(snapLoad(id, eq, next.workingLoad, 'floor'));
        expect(next.workingLoad, tag).toBeGreaterThanOrEqual(lightestLoad(id, eq) - 1e-9);
        if (next.workingLoad > rx.load + 1e-9) {
          expect(pain, tag).toBe(false);
          expect(reps.every((r) => r >= rx.repMax) && true, tag).toBe(true);
          if (plan.scheme === 'dp') expect(sizedJump(getExercise(id), eq, rx.load, performanceLoad(getExercise(id), eq, rx.load, logged, repRange(plan)[0], rx.targetRir), logged), tag).toBe(next.workingLoad);
        }
        s = next;
      }
    }
  });
});

describe('sets lighter than the plan', () => {
  const ctx = { date: '2026-12-20', experienceMonths: 18 };
  it('top reps at a much lighter load never earn a rise or count as a stall (dp and dup)', () => {
    for (const scheme of ['dp', 'dup'] as const) {
      const base: LiftState = { ...initLiftState('bench', 'main', { load: 55, reps: 8, rir: 1 }, '2026-12-01'), e1rm: 70, planE1rm: 70, workingLoad: 55 };
      const plan = prescribe({ exerciseId: 'bench', sets: 3, scheme, repMin: 6, repMax: 8, targetRir: 2, reasons: [] } as never, base);
      let s = base;
      for (let i = 0; i < 4; i++) s = updateLiftState(s, plan, [1, 2, 3].map(() => ({ exerciseId: 'bench', load: 20, reps: 8, rir: 3 })), ctx);
      expect(s.outcomes.slice(-4)).toEqual(['repeat', 'repeat', 'repeat', 'repeat']);
      expect(s.resets).toBe(base.resets);
      expect(prescribe({ exerciseId: 'bench', sets: 3, scheme, repMin: 6, repMax: 8, targetRir: 2, reasons: [] } as never, s).load).toBe(plan.load);
    }
  });
});
