import { afterEach, describe, expect, it } from 'vitest';
import { buildQuickSession, pickedSession, quickMuscles } from './quick';
import type { QuickInput } from './quick';
import { canDo, DEFAULT_EQUIPMENT } from './equipment';
import { getExercise, setCustomExercises } from './exercises';
import { auditPlan } from './audit';
import { EMPTY_ADJUSTMENTS, hingeFamily, MUSCLE_SESSION_CAP, SESSION_SET_CAP } from './cycle';
import { demandOf, estimateMinutes } from './session';
import { maxSetsFor } from './volume';
import type { EquipmentProfile } from './types';

const goals = { hyp: 1, str: 0, fit: 0, fat: 0 };
const base = (over: Partial<QuickInput> = {}): QuickInput => ({ equipment: DEFAULT_EQUIPMENT, focus: 'full', minutes: 45, goals, seed: 0, ...over });
const dumbbellsOnly: EquipmentProfile = { ...DEFAULT_EQUIPMENT, gymType: 'custom', available: ['dumbbell', 'flat_bench', 'bodyweight'] };
const bandsOnly: EquipmentProfile = { ...DEFAULT_EQUIPMENT, gymType: 'custom', available: ['band', 'bodyweight'] };
const ok = (r: ReturnType<typeof buildQuickSession>) => { if (!r.ok) throw new Error('not built'); return r; };

afterEach(() => setCustomExercises([]));

describe('Quick workout: build it for me', () => {
  it('uses only the equipment given', () => {
    const r = ok(buildQuickSession(base({ equipment: dumbbellsOnly })));
    for (const e of r.exercises) expect(canDo(e.exerciseId, dumbbellsOnly)).toBe(true);
    expect(r.exercises.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps every safety cap: one hip hinge, no heavy pair, session, muscle and exercise set caps', () => {
    for (const focus of ['full', 'upper', 'lower', 'today'] as const) for (let seed = 0; seed < 6; seed++) {
      const r = ok(buildQuickSession(base({ focus, seed, minutes: 60, plannedDay: ['squat', 'rdl', 'leg_curl'], priorities: ['glutes', 'hamstrings'] })));
      const ids = r.exercises.map((e) => e.exerciseId);
      expect(ids.filter(hingeFamily).length).toBeLessThanOrEqual(1);
      expect(ids.filter((id) => demandOf(id) === 5).length).toBeLessThanOrEqual(1);
      expect(r.exercises.reduce((a, e) => a + e.sets, 0)).toBeLessThanOrEqual(SESSION_SET_CAP);
      for (const e of r.exercises) expect(e.sets).toBeLessThanOrEqual(maxSetsFor(e.exerciseId));
      const audit = auditPlan({ sessions: [{ id: 'q', week: 1, day: 1, deload: false, exercises: r.exercises }], goals, adjustments: EMPTY_ADJUSTMENTS });
      expect(audit.hard.filter((f) => ['heavy-pair', 'hinge', 'session-sets', 'muscle-session-sets', 'exercise-sets'].includes(f.rule))).toEqual([]);
      for (const g of ['quads', 'back', 'chest'] as const) {
        const n = r.exercises.filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1)).reduce((a, e) => a + e.sets, 0);
        expect(n).toBeLessThanOrEqual(12);
        if (!['glutes', 'hamstrings'].includes(g)) expect(n).toBeLessThanOrEqual(MUSCLE_SESSION_CAP);
      }
    }
  });

  it('fits the time and puts a compound first', () => {
    for (const minutes of [30, 45, 60]) {
      const r = ok(buildQuickSession(base({ minutes })));
      const floor = r.exercises.length === 3 && r.exercises.every((e) => e.sets <= 2); // the smallest session it builds
      expect(floor || estimateMinutes(r.exercises, 'moderate') <= minutes).toBe(true);
      expect(['primary', 'secondary'].some(() => getExercise(r.exercises[0].exerciseId).pattern !== 'isolation')).toBe(true);
    }
  });

  it("follows today's planned muscles", () => {
    expect(quickMuscles('today', ['squat', 'rdl', 'calf_raise'])).toEqual(['quads', 'glutes', 'hamstrings', 'calves']);
    const r = ok(buildQuickSession(base({ focus: 'today', plannedDay: ['squat', 'rdl', 'leg_curl', 'calf_raise'] })));
    expect(r.exercises.every((e) => getExercise(e.exerciseId).lower)).toBe(true);
  });

  it('priority muscles get +1 set and a hint', () => {
    const r = ok(buildQuickSession(base({ focus: 'lower', priorities: ['hamstrings'] })));
    const ham = r.exercises.find((e) => getExercise(e.exerciseId).muscles[0].group === 'hamstrings')!;
    expect(ham.sets).toBe(4);
    expect(r.hints[ham.exerciseId]).toMatch(/Hamstrings \+1 set to help your priority/);
  });

  it('skips muscles already at the top of their weekly band', () => {
    const r = ok(buildQuickSession(base({ focus: 'upper', weekSets: { chest: 30 } })));
    expect(r.exercises.some((e) => getExercise(e.exerciseId).muscles[0].group === 'chest')).toBe(false);
  });

  it('same seed, same session; another seed can pick another near-equal exercise', () => {
    const a = buildQuickSession(base({ seed: 3 }));
    expect(buildQuickSession(base({ seed: 3 }))).toEqual(a);
    const ids = new Set([0, 1, 2].map((seed) => ok(buildQuickSession(base({ seed }))).exercises.map((e) => e.exerciseId).join()));
    expect(ids.size).toBeGreaterThan(1);
  });

  it('builds with bands only', () => {
    expect(buildQuickSession(base({ focus: 'lower', equipment: bandsOnly })).ok).toBe(true);
  });

  it('includes custom exercises the equipment allows', () => {
    setCustomExercises([{ id: 'x_q', name: 'Band Thing', primary: 'biceps', loadType: 'band', equipment: ['band'], pattern: 'isolation', updatedAt: 't' }]);
    const r = ok(buildQuickSession(base({ focus: 'upper', equipment: { ...bandsOnly }, minutes: 60, known: ['x_q'] })));
    expect(r.exercises.map((e) => e.exerciseId)).toContain('x_q');
  });
});

describe("Quick workout: I'll pick", () => {
  it('gives 3 sets of the moderate range, heaviest first', () => {
    const p = pickedSession(['curl', 'squat', 'bench'], goals);
    expect(p.exercises[0].exerciseId).toBe('squat');
    expect(p.exercises.every((e) => e.sets === 3)).toBe(true);
  });
});
