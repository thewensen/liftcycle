// Plan check in the data layer: the audit summary, the one-tap session length choice and swap warnings.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB } from './db';
import { chooseSessionLength, getActiveMeso, getSettings, isPlanStale, onboard, planQuality, saveSettings, swapWarnings } from './app';
import { auditPlan } from '../engine';

let n = 0;
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();
async function setup(minutes: number) {
  const db = new LiftCycleDB(`plan-quality-${++n}`);
  await saveSettings(db, { sessionMinutes: minutes });
  await onboard(db, { experienceMonths: 24, goals: { hyp: 0.6, str: 0.4 }, daysPerWeek: 4, baselines: {}, now: day(0), mesoId: 'm1', priorities: ['chest', 'triceps', 'calves'] });
  return db;
}

describe('plan check', () => {
  it('the onboarded plan has no hard findings and explains itself in plain words', async () => {
    const db = await setup(60);
    const m = (await getActiveMeso(db))!;
    expect(auditPlan(m, { priorities: m.priorities, sessionMinutes: 60 }).hard).toEqual([]);
    const q = (await planQuality(db, day(1)))!;
    expect(q.explanation.problems).toEqual([]);
    expect(q.explanation.inRange.length).toBeGreaterThan(0);
    for (const b of q.explanation.below) expect(b.why).toMatch(/^Held back by /);
    expect(q.explanation.advice.recommendedSessionMins).toBeGreaterThanOrEqual(45);
  });

  it('"Use 75 min" saves the length and asks for a rebuild; "Keep 60" is remembered', async () => {
    const db = await setup(45);
    const q = (await planQuality(db, day(1)))!;
    const rec = q.explanation.advice.recommendedSessionMins;
    expect(rec).toBeGreaterThan(45);
    expect(q.explanation.advice.tradeOff).toMatch(new RegExp(`^45 min: .*; ${rec} min: `));
    await chooseSessionLength(db, { keep: 45 });
    expect((await planQuality(db, day(1)))!.accepted).toBe(true);
    await chooseSessionLength(db, { use: rec });
    expect((await getSettings(db)).sessionMinutes).toBe(rec);
    expect(await isPlanStale(db)).toBe(true);
    expect((await planQuality(db, day(1)))!.accepted).toBe(false);
  });

  it('a swap that breaks a rule is reported before it is saved', async () => {
    const db = await setup(60);
    const m = (await getActiveMeso(db))!;
    const s = m.sessions.find((x) => x.intent === 'moderate' && x.exercises.some((e) => e.exerciseId === 'rdl'))!;
    expect((await swapWarnings(db, s, 'rdl', 'good_morning', 'today')).block).toEqual([expect.stringMatching(/Good Morning only on heavy days/)]);
    expect(await swapWarnings(db, s, 'leg_ext', 'leg_ext', 'today')).toEqual({ block: [], warn: [] });
  });
});
