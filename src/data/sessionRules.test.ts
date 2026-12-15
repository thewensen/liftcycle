import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB } from './db';
import { getActiveMeso, onboard, swapForCycle } from './app';
import { orderIds } from '../engine/session';
import type { Mesocycle } from '../engine';
import { ENGINE_VERSION } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`session-rules-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();
const PRIOS = ['chest', 'triceps', 'calves'] as const;

async function setup() {
  const db = freshDb();
  await onboard(db, { experienceMonths: 24, goals: { hyp: 0.6, str: 0.4 }, daysPerWeek: 4, baselines: {}, now: day(0), mesoId: 'm1', priorities: [...PRIOS] });
  return db;
}
const sorted = (m: Mesocycle) => m.sessions.every((s) => {
  const ids = s.exercises.map((e) => e.exerciseId);
  return JSON.stringify(orderIds(ids, { priorities: m.priorities })) === JSON.stringify(ids);
});

describe('session rules in the data layer', () => {
  it('a new plan carries an intent, zones and a why line on every session', async () => {
    const m = (await getActiveMeso(await setup()))!;
    expect(m.engineVersion).toBe(ENGINE_VERSION);
    for (const s of m.sessions) expect(s.why).toMatch(/^(Deload week: .*)?(Heavy|Moderate) day: main lifts \d+–\d+ reps/);
  });

  it('a cycle swap (and "use anyway") re-sorts the remaining sessions: a curl swapped to chin-ups moves up', async () => {
    const db = await setup();
    await swapForCycle(db, 'curl', 'chin_up', day(1), 'curl', { anyway: true });
    const m = (await getActiveMeso(db))!;
    expect(sorted(m)).toBe(true);
    const upper = m.sessions.find((s) => s.exercises.some((e) => e.exerciseId === 'chin_up'))!;
    const ids = upper.exercises.map((e) => e.exerciseId);
    expect(ids.indexOf('chin_up')).toBeLessThan(ids.indexOf('pushdown'));
  });

  it('a plan made before 1.6 keeps its order and ranges on a cycle swap (no silent rewrite)', async () => {
    const db = await setup();
    const m = (await getActiveMeso(db))!;
    // An older plan: no intent or zones, template order with the vertical pull late.
    const old: Mesocycle = {
      ...m, engineVersion: '1.5.0',
      sessions: m.sessions.map(({ intent: _i, zones: _z, why: _w, ...s }) => ({ ...s, exercises: [...s.exercises].reverse() })),
    };
    await db.mesocycles.put(old);
    await swapForCycle(db, 'curl', 'chin_up', day(1), 'curl');
    const after = (await getActiveMeso(db))!;
    after.sessions.forEach((s, i) => {
      const before = old.sessions[i].exercises;
      expect(s.exercises.map((e) => (e.exerciseId === 'chin_up' ? 'curl' : e.exerciseId))).toEqual(before.map((e) => e.exerciseId));
      s.exercises.forEach((e, j) => expect([e.repMin, e.repMax]).toEqual([before[j].repMin, before[j].repMax]));
    });
  });
});
