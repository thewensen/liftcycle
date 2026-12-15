import { afterEach, describe, expect, it } from 'vitest';
import { detectWeaknesses } from './weakness';
import { auditPlan } from './audit';
import { isValidTemplate, auditTemplate, blankTemplate, generateFromTemplate, PICK_REASON, templateFromMeso, templateProblems, validRepRange } from './custom';
import { EMPTY_ADJUSTMENTS, generateMesocycle, swapPlanned } from './cycle';
import type { GenerateInput } from './cycle';
import { DEFAULT_EQUIPMENT } from './equipment';
import { getExercise, setCustomExercises } from './exercises';
import { relationFor } from './related';
import { SAFETY_RULES } from './audit';
import type { CustomTemplate, TemplateExercise } from './types';

const input = (over: Partial<GenerateInput> = {}): GenerateInput => ({
  id: 'c1', index: 1, goals: { hyp: 1, str: 0, fit: 0, fat: 0 }, daysPerWeek: 3, liftTracks: {}, defaultTrack: 'main',
  adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01T00:00:00.000Z', equipment: DEFAULT_EQUIPMENT, priorities: [], sessionMinutes: 75, ...over,
});
const auto = (exerciseId: string, extra: Partial<TemplateExercise> = {}): TemplateExercise => ({ exerciseId, sets: null, repMin: null, repMax: null, ...extra });
const tpl = (days: TemplateExercise[][], over: Partial<CustomTemplate> = {}): CustomTemplate => ({
  v: 1, weeks: 5, deload: 'auto', days: days.map((exercises, i) => ({ id: `d${i + 1}`, type: 'full', exercises })), ...over,
});
const upper = [auto('bench'), auto('row'), auto('ohp'), auto('pulldown'), auto('lateral_raise')];
const lower = [auto('squat'), auto('rdl'), auto('leg_curl'), auto('calf_raise')];

afterEach(() => setCustomExercises([]));

describe('custom plan: sessions from a template', () => {
  it('is deterministic and keeps the user order, with the app ramp, deload and pinned fields', () => {
    const t = tpl([upper, lower]);
    const a = generateFromTemplate(t, input());
    expect(generateFromTemplate(t, input())).toEqual(a);
    expect(a.authoring).toBe('custom');
    expect(a.template).toBe(t);
    expect(a.sessions).toHaveLength(10);
    const w1 = a.sessions.filter((s) => s.week === 1);
    expect(w1[0].exercises.map((e) => e.exerciseId)).toEqual(upper.map((e) => e.exerciseId));
    expect(w1[0].exercises[0].reasons).toContain(PICK_REASON);
    expect(a.sessions.filter((s) => s.deload).map((s) => s.week)).toEqual([5, 5]);
    // Auto sets ramp (hypertrophy: accessories +1 in the second half); main lifts stay at 3.
    const lat = (w: number) => a.sessions.find((s) => s.week === w && s.day === 1)!.exercises.find((e) => e.exerciseId === 'lateral_raise')!.sets;
    expect(lat(1)).toBe(3);
    expect(lat(4)).toBe(4);
  });

  it('fixed sets and reps stay fixed every week and are pinned; Auto follows the day', () => {
    const t = tpl([[auto('bench', { sets: 5, repMin: 6, repMax: 8 }), ...upper.slice(1)], lower]);
    const m = generateFromTemplate(t, input());
    for (const s of m.sessions.filter((x) => x.day === 1)) {
      const b = s.exercises[0];
      expect([b.sets, b.repMin, b.repMax]).toEqual([5, 6, 8]);
      expect(b.pinned).toEqual({ sets: true, reps: true });
      expect(s.exercises[1].pinned).toBeUndefined();
    }
  });

  it('deload off: no deload week', () => {
    const m = generateFromTemplate(tpl([upper, lower], { deload: 'off' }), input());
    expect(m.sessions.some((s) => s.deload)).toBe(false);
  });

  it('a swap inside a custom plan keeps a pinned rep range; a rebuild applies cycle swaps to the template', () => {
    const t = tpl([[auto('bench', { repMin: 6, repMax: 8 }), ...upper.slice(1)], lower]);
    const m = generateFromTemplate(t, input());
    const pe = m.sessions[0].exercises[0];
    const swapped = swapPlanned(pe, 'db_bench', m.sessions[0]);
    expect([swapped.exerciseId, swapped.repMin, swapped.repMax]).toEqual(['db_bench', 6, 8]);
    const re = generateFromTemplate(t, input({ adjustments: { ...EMPTY_ADJUSTMENTS, swaps: { bench: 'db_bench' } } }));
    expect(re.sessions[0].exercises[0].exerciseId).toBe('db_bench');
    expect(re.sessions[0].exercises[0].pinned).toEqual({ reps: true });
  });

  it('starts from the app plan with every field Auto, and round-trips to the same exercises', () => {
    const app = generateMesocycle(input({ priorities: [] }));
    const t = templateFromMeso(app, (i) => `d${i}`);
    expect(t.derivedFrom).toBe('app');
    expect(t.days.flatMap((d) => d.exercises).every((e) => e.sets === null && e.repMin === null)).toBe(true);
    const back = generateFromTemplate(t, input());
    const w1 = (m: typeof app) => m.sessions.filter((s) => s.week === 1).map((s) => s.exercises.map((e) => e.exerciseId));
    expect(w1(back)).toEqual(w1(app));
  });
});

describe('custom plan: block vs warn', () => {
  it('blank days and short days block (structure)', () => {
    const t = blankTemplate(['upper', 'lower'], 5, (i) => `d${i}`);
    expect(auditTemplate(t, input()).blockers.length).toBeGreaterThan(0);
    expect(templateProblems(tpl([[auto('bench'), auto('row')]]))[0].message).toMatch(/2 exercises/);
  });

  it('a clean template has no blockers', () => {
    expect(auditTemplate(tpl([upper, lower]), input()).blockers).toEqual([]);
  });

  it('every safety rule blocks saving', () => {
    // heavy-pair: three very demanding lifts on one day
    const heavyPair = tpl([[auto('squat'), auto('deadlift'), auto('front_squat'), auto('leg_curl')], upper]);
    // hinge: a deadlift at 8-12
    const hinge = tpl([[auto('deadlift', { repMin: 8, repMax: 12 }), auto('leg_ext'), auto('leg_curl')], upper]);
    // exercise-sets: 6 sets of deadlift (max 3)
    const exSets = tpl([[auto('deadlift', { sets: 6 }), auto('leg_ext'), auto('leg_curl')], upper]);
    // muscle-session-sets: 18 sets of chest
    const chest = tpl([[auto('bench', { sets: 6 }), auto('incline_db', { sets: 6 }), auto('cable_fly', { sets: 6 })], lower]);
    // session-sets: 8 x 4-6 sets
    const lots = tpl([['bench', 'row', 'ohp', 'pulldown', 'lateral_raise', 'curl', 'pushdown', 'face_pull'].map((id) => auto(id, { sets: 4 })), lower]);
    // Only the heavy-hinge rule blocks; set limits and the heavy pair are quality warnings.
    const audits = [heavyPair, hinge, exSets, chest, lots].map((t) => auditTemplate(t, input()));
    const rules = audits.map((a) => a.blockers.map((b) => b.rule));
    const warned = audits.map((a) => a.warnings.map((b) => b.rule));
    expect(rules[1]).toContain('hinge');
    expect(warned[0]).toContain('heavy-pair');
    expect(warned[2]).toContain('exercise-sets');
    expect(warned[3]).toContain('muscle-session-sets');
    expect(warned[4]).toContain('session-sets');
    for (const r of rules.flat()) expect([...SAFETY_RULES, 'template']).toContain(r);
  });

  it('pull-ups late and mixed rep zones only warn, and can be dismissed', () => {
    const late = tpl([[auto('lateral_raise'), auto('curl'), auto('bench', { repMin: 3, repMax: 5 }), auto('row', { repMin: 12, repMax: 20 }), auto('pull_up')], lower]);
    const check = auditTemplate(late, input());
    expect(check.blockers).toEqual([]);
    const rules = check.warnings.map((w) => w.rule);
    expect(rules).toContain('demanding-first');
    expect(rules).toContain('mixed-zones');
    const dismissed = auditTemplate({ ...late, dismissed: [{ day: 'd1', rule: 'mixed-zones' }] }, input());
    expect(dismissed.warnings.map((w) => w.rule)).not.toContain('mixed-zones');
  });

  it('deload off warns', () => {
    expect(auditTemplate(tpl([upper, lower], { deload: 'off' }), input()).warnings.map((w) => w.rule)).toContain('no-deload');
  });

  it('rep ranges: 2 to 8 wide, compounds from 3 reps', () => {
    expect(validRepRange('bench', 6, 8)).toBe(true);
    expect(validRepRange('bench', 12, 20)).toBe(true);
    expect(validRepRange('bench', 6, 7)).toBe(false);
    expect(validRepRange('bench', 1, 3)).toBe(false);
    expect(validRepRange('curl', 1, 3)).toBe(true);
  });
});

describe('custom exercises in the engine', () => {
  it('resolve through the registry, accessory-only, with a pattern-based relation for compounds', () => {
    setCustomExercises([
      { id: 'x_a', name: 'Hotel Fly', primary: 'chest', loadType: 'stack', equipment: ['cable'], pattern: 'isolation', updatedAt: 't' },
      { id: 'x_b', name: 'Odd Press', primary: 'chest', secondary: ['triceps'], loadType: 'dumbbell', equipment: ['dumbbell'], pattern: 'h_push', updatedAt: 't' },
    ]);
    expect(getExercise('x_a').main).toBe(false);
    expect(getExercise('x_b').muscles).toEqual([{ group: 'chest', weight: 1 }, { group: 'triceps', weight: 0.5 }]);
    expect(relationFor('x_a')).toBeNull();
    expect(relationFor('x_b')).toEqual({ anchor: 'bench', ratio: 0.27, confidence: 'low' });
    const m = generateFromTemplate(tpl([[auto('bench'), auto('x_a'), auto('row')], lower]), input());
    expect(m.sessions[0].exercises[1].scheme).toBe('dp');
  });
});

describe('custom plan: safety caps at generation', () => {
  const evil = tpl([
    [auto('squat', { sets: 99 }), auto('deadlift', { sets: 6, repMin: 8, repMax: 12 }), auto('front_squat', { sets: 6 }), auto('leg_curl', { sets: 6 }), auto('calf_raise', { sets: -3, repMin: 1, repMax: 50 })],
    [...['bench', 'incline_db', 'cable_fly'].map((id) => auto(id, { sets: 6 })), auto('bench', { sets: 6 })],
    ['bench', 'row', 'ohp', 'pulldown', 'lateral_raise', 'curl', 'pushdown', 'face_pull'].map((id) => auto(id, { sets: 6 })),
  ]);

  it('clamps sets, reps, heavy pairs and session and muscle caps whatever the template says', () => {
    const meso = generateFromTemplate(evil, input());
    expect(auditPlan(meso, {}).findings.filter((f) => SAFETY_RULES.includes(f.rule))).toEqual([]);
    for (const s of meso.sessions) {
      for (const e of s.exercises) expect(e.sets).toBeGreaterThanOrEqual(1);
      expect(s.exercises.filter((e) => e.exerciseId === 'deadlift').every((e) => e.repMax <= 6 && s.intent === 'heavy')).toBe(true);
    }
    expect(meso.sessions[0].exercises.find((e) => e.exerciseId === 'calf_raise')!.sets).toBeLessThanOrEqual(6);
    expect(meso.sessions[1].exercises.map((e) => e.exerciseId)).toEqual(['bench', 'incline_db', 'cable_fly']); // no duplicate
  });

  it('auditTemplate still reports the raw template so the editor can block saving', () => {
    expect(auditTemplate(evil, input()).blockers.length).toBeGreaterThan(0);
  });

  it('isValidTemplate rejects malformed or out-of-range templates and accepts good ones', () => {
    expect(isValidTemplate(tpl([upper, lower]))).toBe(true);
    for (const bad of [null, 'x', {}, tpl([upper], { weeks: 99 }), tpl([upper], { deload: 'maybe' as never }), tpl([[auto('bench', { sets: 99 }), auto('row'), auto('ohp')]]),
      tpl([[auto('bench', { repMin: 1, repMax: 40 }), auto('row'), auto('ohp')]]), tpl([[auto('bench'), auto('row')]]), { ...tpl([upper]), days: 'x' }]) {
      expect(isValidTemplate(bad)).toBe(false);
    }
  });

  it('a duplicate of an unknown custom id does not throw in templateProblems', () => {
    expect(() => templateProblems(tpl([[auto('x_ghost'), auto('x_ghost'), auto('bench')]]))).not.toThrow();
  });
});

describe('weakness: Quick workouts are not planned sessions', () => {
  it('adhoc logs do not count toward adherence', () => {
    const meso = generateMesocycle(input());
    const log = { id: 'l', mesoId: meso.id, plannedSessionId: 'adhoc:q1', date: '2027-01-02', sets: [], updatedAt: '2027-01-02' } as never;
    const logs = Array.from({ length: meso.sessions.length }, () => log);
    const w = detectWeaknesses({ meso, logs, liftStates: [], goals: { hyp: 1, str: 0, fit: 0, fat: 0 }, novice: false });
    expect(w.find((x) => x.type === 'adherence')?.evidence).toMatch(/^Completed 0 of /);
  });
});
