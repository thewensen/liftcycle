import { describe, expect, it } from 'vitest';
import { blendParams, chooseModel, initialTrack, normaliseGoals, weaknessWeight } from './goals';
import { buildDays, EMPTY_ADJUSTMENTS, ENGINE_VERSION, generateMesocycle, nextBlockPhase, planDays, swapPlanned, TEMPLATES, weeklySets } from './cycle';
import { canDo, DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import { getExercise } from './exercises';
import type { Equipment, Goals } from './types';

const HYP: Goals = { hyp: 1, str: 0, fit: 0, fat: 0 };
const STR: Goals = { hyp: 0, str: 1, fit: 0, fat: 0 };

const gen = (over: Partial<Parameters<typeof generateMesocycle>[0]> = {}) =>
  generateMesocycle({
    id: 'm1', index: 1, goals: HYP, daysPerWeek: 3, liftTracks: {}, defaultTrack: 'main',
    adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01', ...over,
  });

describe('goals', () => {
  it('normalises and falls back to hypertrophy', () => {
    expect(normaliseGoals({ hyp: 3, str: 1 })).toEqual({ hyp: 0.75, str: 0.25, fit: 0, fat: 0 });
    expect(normaliseGoals({})).toEqual(HYP);
  });
  it('blends parameters by goal weight', () => {
    expect(blendParams(HYP).setsBand).toEqual([10, 20]);
    expect(blendParams(STR).mainReps).toEqual([3, 5]);
    const mix = blendParams({ hyp: 0.5, str: 0.5, fit: 0, fat: 0 });
    expect(mix.setsBand).toEqual([8, 16]);
  });
  it('chooses the model from goals and track', () => {
    expect(chooseModel(HYP, 'novice')).toBe('lp');
    expect(chooseModel(HYP, 'main')).toBe('dup');
    // Block only from 60% strength (R4.4): the 60/40 default is DUP with one intent per day.
    expect(chooseModel({ hyp: 0.6, str: 0.4, fit: 0, fat: 0 }, 'main')).toBe('dup');
    expect(chooseModel({ hyp: 0.3, str: 0.7, fit: 0, fat: 0 }, 'main')).toBe('block');
    expect(chooseModel({ hyp: 1, str: 0, fit: 0, fat: 0 }, 'main')).toBe('dup');
    expect(chooseModel({ hyp: 0.7, str: 0.3, fit: 0, fat: 0 }, 'main')).toBe('dup');
  });
  it('honours the periodisation choice for experienced lifters, never for novices', () => {
    expect(chooseModel(HYP, 'main', 'block')).toBe('block');
    expect(chooseModel(STR, 'main', 'dup')).toBe('dup');
    expect(chooseModel(STR, 'novice', 'block')).toBe('lp');
    expect(gen({ periodisation: 'block' }).model).toBe('block');
    expect(gen({ periodisation: 'block' }).blockPhase).toBe('accumulation');
    expect(gen({ goals: STR, periodisation: 'dup' }).model).toBe('dup');
    expect(gen({ defaultTrack: 'novice', periodisation: 'block' }).model).toBe('lp');
  });
  it('weights weakness types by goal', () => {
    expect(weaknessWeight('ratio', STR)).toBe(1);
    expect(weaknessWeight('ratio', HYP)).toBe(0.5);
    expect(weaknessWeight('retention', { hyp: 0, str: 0, fit: 0, fat: 1 })).toBe(1);
  });
  it('assigns novices under 6 months', () => {
    expect(initialTrack(3)).toBe('novice');
    expect(initialTrack(6)).toBe('main');
  });
});

describe('buildDays', () => {
  it('has a template for 2-6 days and clamps out-of-range input', () => {
    for (const d of [2, 3, 4, 5, 6]) expect(buildDays(d, EMPTY_ADJUSTMENTS)).toHaveLength(d);
    expect(buildDays(9, EMPTY_ADJUSTMENTS)).toHaveLength(6);
    expect(buildDays(1, EMPTY_ADJUSTMENTS)).toHaveLength(2);
  });
  it('only references known exercises', () => {
    for (const days of Object.values(TEMPLATES)) for (const d of days) for (const id of d) expect(() => getExercise(id)).not.toThrow();
  });
  it('applies swaps and adds exercises to the shortest day', () => {
    const days = buildDays(4, { ...EMPTY_ADJUSTMENTS, swaps: { leg_press: 'split_squat' }, added: ['split_squat', 'face_pull'] });
    expect(days.flat()).not.toContain('leg_press');
    expect(days.flat()).toContain('split_squat');
    expect(days[1].filter((x) => x === 'split_squat')).toHaveLength(0); // already present via swap
    expect(days.flat().filter((x) => x === 'face_pull')).toHaveLength(1); // not duplicated
  });
});

describe('generateMesocycle', () => {
  it('novice: 4 weeks of LP with a rep range on main lifts, DP accessories, no deload', () => {
    const m = gen({ defaultTrack: 'novice' });
    expect(m.model).toBe('lp');
    expect(m.weeks).toBe(4);
    expect(m.sessions).toHaveLength(12);
    expect(m.sessions.some((s) => s.deload)).toBe(false);
    const sq = m.sessions[0].exercises.find((e) => e.exerciseId === 'squat')!;
    expect(sq).toMatchObject({ scheme: 'lp', sets: 3, repMin: 6, repMax: 8 }); // the hypertrophy heavy range
    expect(m.sessions[0].exercises.find((e) => e.exerciseId === 'leg_curl')!.scheme).toBe('dp');
  });
  it('DUP: 5 weeks with a final deload and an RIR ramp', () => {
    const m = gen();
    expect(m.model).toBe('dup');
    expect(m.weeks).toBe(5);
    expect(m.sessions.filter((s) => s.deload).every((s) => s.week === 5)).toBe(true);
    const rir = (w: number) => m.sessions.find((s) => s.week === w)!.exercises[0].targetRir;
    expect(rir(1)).toBe(3);
    expect(rir(4)).toBe(1);
  });
  it('DUP undulates a lift trained twice a week', () => {
    const m = gen();
    const squats = m.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises.filter((e) => e.exerciseId === 'squat'));
    expect(squats).toHaveLength(2);
    expect(squats[0].repMax).toBeLessThanOrEqual(squats[1].repMin);
    expect(squats[0].repMin).toBeLessThan(squats[1].repMin);
  });
  it('rep shift inverts the heavy/moderate order', () => {
    const m = gen({ adjustments: { ...EMPTY_ADJUSTMENTS, repShift: ['squat'] } });
    const squats = m.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises.filter((e) => e.exerciseId === 'squat'));
    expect(squats[0].repMin).toBeGreaterThanOrEqual(squats[1].repMax);
    expect(squats[0].repMin).toBeGreaterThan(squats[1].repMin);
  });
  it('hypertrophy ramps accessory volume in the second half', () => {
    const m = gen();
    const lc = (w: number) => m.sessions.find((s) => s.week === w)!.exercises.find((e) => e.exerciseId === 'leg_curl')!.sets;
    expect(lc(1)).toBe(3);
    expect(lc(4)).toBe(4);
  });
  it('strength goal uses a block with phase-specific reps', () => {
    const m = gen({ goals: STR, blockPhase: 'intensification' });
    expect(m.model).toBe('block');
    expect(m.weeks).toBe(4);
    const b = m.sessions[0].exercises.find((e) => e.exerciseId === 'bench')!;
    expect([b.repMin, b.repMax]).toEqual([3, 5]);
  });
  it('mixed tracks: graduated lifts use the main scheme while others stay on LP', () => {
    const m = gen({ defaultTrack: 'novice', liftTracks: { squat: 'main', bench: 'novice', deadlift: 'novice' } });
    expect(m.model).toBe('lp');
    const ex = m.sessions[0].exercises;
    expect(ex.find((e) => e.exerciseId === 'squat')!.scheme).toBe('dup');
    expect(ex.find((e) => e.exerciseId === 'bench')!.scheme).toBe('lp');
  });
  it('switches to the main model when 3+ lifts have graduated', () => {
    const m = gen({ defaultTrack: 'novice', liftTracks: { squat: 'main', bench: 'main', deadlift: 'main', ohp: 'novice' } });
    expect(m.model).toBe('dup');
  });
  it('extra sets apply to every occurrence and are explained', () => {
    const m = gen({ adjustments: { ...EMPTY_ADJUSTMENTS, extraSets: { row: 1 } } });
    const row = m.sessions[0].exercises.find((e) => e.exerciseId === 'row')!;
    expect(row.sets).toBe(4);
    expect(row.reasons.join(' ')).toMatch(/weakness/);
  });
  it('is deterministic and uses stable session ids', () => {
    expect(gen()).toEqual(gen());
    expect(gen().sessions[0].id).toBe('m1-w1d1');
  });
  it('records starting e1RMs', () => {
    const m = gen({ liftStates: [{ exerciseId: 'bench', track: 'main', workingLoad: 80, e1rm: 100, e1rmHistory: [], outcomes: [], missStreak: 0, resets: 0, painFlag: false, updatedAt: '' }] });
    expect(m.startE1rm).toEqual({ bench: 100 });
  });
  it('weeklySets counts week 1 only', () => {
    const m = gen({ defaultTrack: 'novice' });
    expect(weeklySets(m)).toBe(m.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises).reduce((a, e) => a + e.sets, 0));
  });
  it('cycles block phases', () => {
    expect(nextBlockPhase(undefined)).toBe('accumulation');
    expect(nextBlockPhase('accumulation')).toBe('intensification');
    expect(nextBlockPhase('intensification')).toBe('realisation');
    expect(nextBlockPhase('realisation')).toBe('accumulation');
  });
});

describe('equipment in plan generation', () => {
  const allIds = (m: ReturnType<typeof gen>) => [...new Set(m.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))];

  it('a home gym never gets machine or cable exercises, on any template', () => {
    for (const daysPerWeek of [2, 3, 4, 5, 6]) {
      const m = gen({ daysPerWeek, equipment: HOME_DEFAULT });
      for (const id of allIds(m)) expect(canDo(id, HOME_DEFAULT), `${daysPerWeek}d ${id}`).toBe(true);
      expect(allIds(m)).not.toContain('leg_press');
      expect(allIds(m)).not.toContain('pulldown');
      for (const s of m.sessions) expect(new Set(s.exercises.map((e) => e.exerciseId)).size).toBe(s.exercises.length);
    }
  });

  it('records substitutions and explains them', () => {
    const m = gen({ daysPerWeek: 2, equipment: HOME_DEFAULT });
    expect(m.substitutions!.leg_press).toBe('goblet_squat');
    expect(m.engineVersion).toBe(ENGINE_VERSION);
    expect(m.equipmentSnapshot).toEqual(HOME_DEFAULT);
    const goblet = m.sessions[1].exercises.find((e) => e.exerciseId === 'goblet_squat')!;
    expect(goblet.reasons).toContain('Equipment swap: replaces Leg Press');
    expect(goblet.scheme).toBe('dp');
  });

  it('builds a bodyweight-and-bands plan and drops nothing it can replace', () => {
    const bands = { ...HOME_DEFAULT, gymType: 'custom' as const, available: ['bodyweight', 'band'] as Equipment[] };
    const m = gen({ daysPerWeek: 3, equipment: bands });
    expect(m.dropped).toEqual([]);
    for (const id of allIds(m)) expect(['bodyweight', 'band']).toContain(getExercise(id).loadType);
  });

  it('drops exercises with no substitute and notes them', () => {
    const bw = { ...HOME_DEFAULT, gymType: 'custom' as const, available: ['bodyweight'] as Equipment[] };
    const m = gen({ daysPerWeek: 3, equipment: bw });
    expect(m.dropped).toContain('row');
    expect(m.sessions.every((s) => s.exercises.length > 0)).toBe(true);
  });

  it('default equipment gives the same plan as no equipment', () => {
    const a = gen();
    const b = gen({ equipment: DEFAULT_EQUIPMENT });
    expect(b.sessions).toEqual(a.sessions);
    expect(b.substitutions).toEqual({});
  });

  it('maps swaps and added exercises through the equipment too', () => {
    const days = buildDays(3, { ...EMPTY_ADJUSTMENTS, swaps: { row: 'pulldown' }, added: ['leg_curl'] }, HOME_DEFAULT);
    expect(days.flat()).not.toContain('pulldown');
    expect(days.flat()).not.toContain('leg_curl');
    expect(days.flat()).toContain('db_leg_curl');
  });
});

describe('swapPlanned', () => {
  const pe = { exerciseId: 'bench', scheme: 'dup' as const, sets: 3, repMin: 6, repMax: 8, targetRir: 2, reasons: [] };
  it('accessory swaps use double progression, main-for-main keeps the scheme', () => {
    expect(swapPlanned(pe, 'db_bench')).toMatchObject({ exerciseId: 'db_bench', scheme: 'dp', sets: 3, repMin: 6 });
    expect(swapPlanned(pe, 'cg_bench').scheme).toBe('dup');
    expect(swapPlanned(pe, 'db_bench').reasons).toEqual(['Swapped in for Bench Press']);
  });
});

describe('added exercises and usual variants', () => {
  it('an added exercise is not turned into a variant that is already planned', () => {
    // History prefers Calf Raise; an added DB Calf Raise must stay (not collapse into the planned Calf Raise).
    // The balancer adds Calf Raise, then DB Calf Raise for more calf volume.
    const { days } = planDays(3, { ...EMPTY_ADJUSTMENTS, added: ['calf_raise', 'db_calf_raise'] }, undefined, ['calf_raise']);
    expect(days.flat()).toContain('calf_raise');
    expect(days.flat()).toContain('db_calf_raise');
    // Alone, an added exercise still becomes the user's usual variant.
    expect(planDays(3, { ...EMPTY_ADJUSTMENTS, added: ['db_calf_raise'] }, undefined, ['calf_raise']).days.flat()).toContain('calf_raise');
  });
});

describe('rep ranges for every exercise and goal', () => {
  const GOALS: Goals[] = [
    HYP, { hyp: 0, str: 1, fit: 0, fat: 0 }, { hyp: 0, str: 0, fit: 1, fat: 0 }, { hyp: 0, str: 0, fit: 0, fat: 1 },
    { hyp: 0.5, str: 0.5, fit: 0, fat: 0 }, { hyp: 0.6, str: 0.2, fit: 0.2, fat: 0 }, { hyp: 0.25, str: 0.25, fit: 0.25, fat: 0.25 },
  ];
  it('every planned exercise has a range 2 to 5 reps wide (all goals, tracks, phases and splits)', () => {
    for (const goals of GOALS) {
      for (const defaultTrack of ['novice', 'main'] as const) {
        for (const blockPhase of ['accumulation', 'intensification', 'realisation'] as const) {
          for (const daysPerWeek of [2, 3, 4, 5, 6]) {
            const m = gen({ goals, defaultTrack, blockPhase, daysPerWeek });
            for (const s of m.sessions) for (const e of s.exercises) {
              const w = e.repMax - e.repMin;
              expect(w, `${JSON.stringify(goals)} ${defaultTrack} ${e.exerciseId} ${e.repMin}-${e.repMax}`).toBeGreaterThanOrEqual(2);
              expect(w).toBeLessThanOrEqual(5);
              expect(e.repMin).toBeGreaterThanOrEqual(1);
            }
          }
        }
      }
    }
  });
  it('range table by goal (heavy / moderate main days, accessories)', () => {
    const t = (g: Goals) => { const p = blendParams(g); return [p.mainReps, p.mainRepsAlt, p.accReps]; };
    expect(t(HYP)).toEqual([[6, 8], [10, 12], [10, 15]]);
    expect(t({ hyp: 0, str: 1, fit: 0, fat: 0 })).toEqual([[3, 5], [6, 8], [6, 10]]);
    expect(t({ hyp: 0, str: 0, fit: 1, fat: 0 })).toEqual([[8, 10], [10, 12], [10, 15]]);
    expect(t({ hyp: 0, str: 0, fit: 0, fat: 1 })).toEqual([[5, 8], [8, 10], [8, 12]]);
    expect(t({ hyp: 0.5, str: 0.5, fit: 0, fat: 0 })).toEqual([[5, 7], [8, 10], [8, 13]]);
  });
  it('weekly undulation shifts the range: heavy and moderate days differ', () => {
    const m = gen();
    const squats = m.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises.filter((e) => e.exerciseId === 'squat'));
    // R4.2: heavy primary zone round(6-2s)..round(8-2s); moderate 8-10 below 50% strength.
    expect(squats.map((e) => [e.repMin, e.repMax])).toEqual([[6, 8], [8, 10]]);
  });
});
