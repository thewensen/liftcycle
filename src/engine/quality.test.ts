// Plan quality: the audit's rules, the repair, the session-length advice and the explanation.
import { describe, expect, it } from 'vitest';
import { auditPlan, auditSwap, HARD_RULES } from './audit';
import { generateMesocycle, recommendedSessionMins, reorderSession, swapPlanned } from './cycle';
import { alternativesFor, DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import { getExercise } from './exercises';
import { explainPlan, explanationLines, profileOf, tradeOffText } from './quality';
import { MINIMAL, sweepInput } from './quality.sweep';
import type { GenerateInput } from './cycle';
import type { Mesocycle, PlannedSession } from './types';

const USER = (minutes = 60): GenerateInput => ({ ...sweepInput({ days: 4, goals: { hyp: 0.6, str: 0.4 }, priorities: ['chest', 'triceps', 'calves'], equipment: DEFAULT_EQUIPMENT, minutes, track: 'main' }), preferred: ['pull_up'] });
const clone = (m: Mesocycle): Mesocycle => JSON.parse(JSON.stringify(m));
const rules = (m: Mesocycle, i: GenerateInput) => auditPlan(m, profileOf(i)).hard.map((f) => f.rule);
const first = (m: Mesocycle) => m.sessions[0];

describe('auditPlan: hard rules', () => {
  const input = USER();
  const meso = generateMesocycle(input);
  it('a generated plan has no hard findings', () => {
    expect(auditPlan(meso, profileOf(input)).hard).toEqual([]);
  });
  it('order: an accessory before the main lifts', () => {
    const m = clone(meso);
    first(m).exercises.reverse();
    expect(rules(m, input)).toContain('order');
  });
  it('intent: a rep range that is not the day\'s zone', () => {
    const m = clone(meso);
    first(m).exercises[0].repMin = 12; first(m).exercises[0].repMax = 15;
    expect(rules(m, input)).toContain('intent');
  });
  it('hinge: a deadlift on a moderate day, or more than 6 reps', () => {
    const m = clone(meso);
    const s = m.sessions.find((x) => x.exercises.some((e) => e.exerciseId === 'deadlift'))!;
    s.intent = 'moderate';
    expect(rules(m, input)).toContain('hinge');
  });
  it('region: an upper-body isolation on a leg day', () => {
    const m = clone(meso);
    const legs = m.sessions.find((s) => s.exercises.every((e) => getExercise(e.exerciseId).lower))!;
    legs.exercises.push({ exerciseId: 'curl', scheme: 'dp', sets: 2, repMin: 10, repMax: 15, targetRir: 2, reasons: [] });
    expect(rules(m, input)).toContain('region');
  });
  it('duplicate variants, caps and the priority guard', () => {
    const m = clone(meso);
    const s = first(m);
    s.exercises.push({ ...s.exercises[0], exerciseId: 'db_bench' === s.exercises[0].exerciseId ? 'bench' : 'smith_bench' });
    s.exercises[0].sets = 30;
    const r = rules(m, input);
    for (const k of ['duplicate', 'session-sets', 'muscle-session-sets', 'exercise-sets'] as const) expect(r).toContain(k);
    const g = clone(meso);
    for (const x of g.sessions.filter((y) => y.week === 1)) for (const e of x.exercises) if (getExercise(e.exerciseId).muscles[0].group === 'shoulders') e.sets = 6;
    expect(rules(g, input)).toContain('priority-guard');
  });
  it('review rules: hinge duplicates, demanding lift first, time cap, goal reps, variation, near-identical days', () => {
    const m = clone(meso);
    const lower = m.sessions.find((x) => x.week === 1 && x.exercises.some((e) => e.exerciseId === 'squat'))!;
    lower.exercises.push({ ...lower.exercises[0], exerciseId: 'good_morning', sets: 2 });
    let r = rules(m, input);
    expect(r).toContain('hinge-duplicate');
    const g = clone(meso);
    const lw = g.sessions.find((x) => x.week === 1 && x.exercises[0].exerciseId === 'squat')!;
    lw.exercises.unshift({ ...lw.exercises[0], exerciseId: 'ohp' });
    expect(rules(g, input)).toContain('demanding-first');
    const t = clone(meso);
    t.sessions[0].minutes = 90;
    expect(rules(t, input)).toContain('time-cap');
    const v = clone(meso);
    for (const x of v.sessions) x.intent = 'heavy';
    expect(rules(v, input)).toContain('variation');
    const n = clone(meso);
    const w1 = n.sessions.filter((x) => x.week === 1);
    w1[2].exercises = w1[0].exercises.map((e) => ({ ...e }));
    w1[2].intent = w1[0].intent;
    r = rules(n, input);
    expect(r).toContain('near-identical');
    const strength = sweepInput({ days: 4, goals: { str: 1 }, priorities: [], equipment: DEFAULT_EQUIPMENT, minutes: 75, track: 'main' });
    const sm = generateMesocycle(strength);
    expect(new Set(sm.sessions.filter((x) => x.week === 1).map((x) => x.intent))).toEqual(new Set(['heavy', 'moderate']));
    for (const x of sm.sessions.filter((y) => y.intent === 'heavy')) for (const e of x.exercises.filter((y) => getExercise(y.exerciseId).main)) expect(e.repMax).toBeLessThanOrEqual(6);
    const bad = clone(sm);
    for (const x of bad.sessions.filter((y) => y.intent === 'heavy')) for (const e of x.exercises) if (e.exerciseId === 'bench') { e.repMin = 8; e.repMax = 10; }
    expect(rules(bad, strength)).toContain('goal-reps');
  });
  it('every hard rule has a plain message (no rule ids)', () => {
    const m = clone(meso);
    first(m).exercises.reverse();
    for (const f of auditPlan(m, profileOf(input)).findings) for (const r of HARD_RULES) expect(f.message).not.toContain(r);
  });
  it('plans made before engine 1.6 are audited for weekly volume only', () => {
    const m = clone(meso);
    for (const s of m.sessions) { delete s.intent; delete s.zones; s.exercises.reverse(); }
    const a = auditPlan(m, profileOf(input));
    expect(a.legacy).toBe(true);
    expect(a.hard).toEqual([]);
  });
});

describe('swaps are checked', () => {
  it('order, rep zones and caps hold after any offered swap; anything else it breaks is reported before saving', () => {
    const KEPT = ['order', 'intent', 'exercise-count', 'session-sets', 'muscle-session-sets'];
    let warned = 0;
    for (const input of [USER(), sweepInput({ days: 3, goals: { hyp: 1 }, priorities: ['biceps'], equipment: HOME_DEFAULT, minutes: 60, track: 'main' })]) {
      const meso = generateMesocycle(input);
      const bad: string[] = [];
      for (const id of [...new Set(meso.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises.map((e) => e.exerciseId)))]) {
        const exclude = meso.sessions.filter((s) => s.exercises.some((e) => e.exerciseId === id)).flatMap((s) => s.exercises.map((e) => e.exerciseId));
        for (const to of alternativesFor(id, input.equipment!, exclude).slice(0, 6)) {
          const sessions: PlannedSession[] = meso.sessions.map((s) => (s.exercises.some((e) => e.exerciseId === id)
            ? reorderSession({ ...s, exercises: s.exercises.map((e) => (e.exerciseId === id ? swapPlanned(e, to, s) : e)) }, input.priorities) : s));
          const after = auditPlan({ ...meso, sessions }, profileOf(input)).hard;
          for (const f of after.filter((x) => KEPT.includes(x.rule))) bad.push(`${id} -> ${to}: ${f.rule} ${f.message}`);
          const warnings = auditSwap(meso, sessions, profileOf(input));
          if (after.length && !warnings.length) bad.push(`${id} -> ${to}: not reported`);
          for (const w of warnings) expect(w.message).not.toMatch(/^Week /);
          warned += warnings.length ? 1 : 0;
        }
      }
      expect(bad).toEqual([]);
    }
    expect(warned).toBeGreaterThan(0);
  });
});

describe('session length', () => {
  it('the trade-off in plain words', () => {
    expect(tradeOffText(60, [{ group: 'back', sets: 9 }, { group: 'biceps', sets: 6 }], false, 75)).toBe('60 min: back 9 and biceps 6 sets a week (below target); 75 min: everything in range');
  });
  it('the user\'s profile: a recommended length, and at it the plan fits (+10%)', () => {
    const advice = recommendedSessionMins(USER());
    expect(advice.recommendedSessionMins).toBeGreaterThanOrEqual(45);
    const m = generateMesocycle(USER(advice.recommendedSessionMins));
    for (const s of m.sessions.filter((x) => x.week === 1)) expect(s.minutes!).toBeLessThanOrEqual(advice.recommendedSessionMins * 1.1);
    if (advice.recommendedSessionMins > 45) {
      const short = recommendedSessionMins(USER(45));
      expect(short.tradeOff).toMatch(/^45 min: .*; \d+ min: everything in range$/);
    }
  });
});

const show = (m: Mesocycle) => m.sessions.filter((s) => s.week === 1).map((s) => `  Day ${s.day} (${s.intent}, about ${s.minutes} min): `
  + s.exercises.map((e) => `${getExercise(e.exerciseId).name} ${e.sets}x${e.repMin}-${e.repMax}`).join(', ')).join('\n');

describe('representative weeks (text snapshot for the exercise scientist)', () => {
  it('week 1 and the explanation of five profiles', async () => {
    const profiles: [string, GenerateInput][] = [
      ['4 days, 60/40, chest/triceps/calves, commercial, 60 min, pull-ups', USER()],
      ['2 days, muscle, no priorities, home, 45 min', sweepInput({ days: 2, goals: { hyp: 1 }, priorities: [], equipment: HOME_DEFAULT, minutes: 45, track: 'main' })],
      ['3 days, 50/30/20, biceps, minimal kit, 60 min, novice', sweepInput({ days: 3, goals: { hyp: 0.5, str: 0.3, fit: 0.2 }, priorities: ['biceps'], equipment: MINIMAL, minutes: 60, track: 'novice' })],
      ['5 days, strength, no priorities, commercial, 75 min', sweepInput({ days: 5, goals: { str: 1 }, priorities: [], equipment: DEFAULT_EQUIPMENT, minutes: 75, track: 'main' })],
      ['6 days, muscle, back/biceps/calves, commercial, 90 min', sweepInput({ days: 6, goals: { hyp: 1 }, priorities: ['back', 'biceps', 'calves'], equipment: DEFAULT_EQUIPMENT, minutes: 90, track: 'main' })],
    ];
    const text = profiles.map(([name, input]) => {
      const m = generateMesocycle(input);
      const e = explainPlan(m, input, generateMesocycle);
      return `## ${name}\nRecommended session length: ${e.advice.recommendedSessionMins} min\n${show(m)}\n${explanationLines(e).map((l) => `  - ${l}`).join('\n')}\n`;
    }).join('\n');
    await expect(text).toMatchFileSnapshot('__snapshots__/plan-weeks.txt');
  }, 60_000);
});
