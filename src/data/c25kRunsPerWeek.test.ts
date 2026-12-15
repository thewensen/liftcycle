import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB } from './db';
import { nextRun, onboard, saveRun, saveRunPlan, skipRun } from './app';
import { cycleProgress, liftingNow, nextCardioSession, weekCalendar } from './selectors';
import { USER_WEEK1 } from '../engine';

let n = 0;
const prog = (week: number, run: number) => ({ program: 'c25k' as const, week, run });

async function user(perWeek: number) {
  const db = new LiftCycleDB(`c25k-rpw-${++n}`);
  await onboard(db, { experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4, baselines: { squat: { load: 80, reps: 5 } }, now: '2027-01-01T00:00:00.000Z', mesoId: 'm1' });
  await saveRunPlan(db, { runsPerWeek: perWeek, runDays: [], liftDays: [] }, '2027-01-01T01:00:00.000Z');
  return db;
}
const run = (db: LiftCycleDB, id: string, day: string, week: number, r: number) =>
  saveRun(db, { id, date: `${day}T06:00:00.000Z`, structure: USER_WEEK1, durationSecs: 2280, source: 'timer', planned: prog(week, r) }, `${day}T07:00:00.000Z`);

// Every screen asks these three; they must name the same run.
async function agree(db: LiftCycleDB, today: string) {
  const [now, cal, nr, lifting] = await Promise.all([nextCardioSession(db, today), weekCalendar(db, today), nextRun(db), liftingNow(db)]);
  const progress = cycleProgress(lifting, now);
  const planned = cal.days.flatMap((d) => d.planned.filter((p) => p.next).map((p) => p.session.id));
  if (now.rx) {
    expect(nr).toEqual(prog(now.rx.week, now.rx.slot));
    expect(progress.cardio.week).toBe(now.rx.week);
    expect(cal.now.rx?.sessionId).toBe(now.rx.sessionId);
    expect(planned.length).toBeLessThanOrEqual(1);
    if (planned.length) expect(planned[0]).toBe(now.rx.sessionId);
  }
  return now.rx;
}

describe('Couch to 5K follows the runs a week across Today, Plan and Cardio', () => {
  it("2 a week, W1R1 and W1R2 done: everything says Week 2 · Run 1, also in the next calendar week", async () => {
    const db = await user(2);
    await run(db, 'a', '2027-01-04', 1, 1);
    expect((await agree(db, '2027-01-05'))).toMatchObject({ week: 1, slot: 2 });
    await run(db, 'b', '2027-01-06', 1, 2);
    expect(await agree(db, '2027-01-07')).toMatchObject({ week: 2, slot: 1 });
    expect(await agree(db, '2027-01-12')).toMatchObject({ week: 2, slot: 1 });
  });

  it('an old W1R3 log (3 a week before) is mapped: week 1 is complete and Run 3 never comes back', async () => {
    const db = await user(2);
    await run(db, 'a', '2027-01-04', 1, 1);
    await run(db, 'b', '2027-01-05', 1, 2);
    await run(db, 'c', '2027-01-06', 1, 3);
    expect(await agree(db, '2027-01-13')).toMatchObject({ week: 2, slot: 1 });
  });

  it('a new calendar week with the program week unfinished keeps the position', async () => {
    const db = await user(2);
    await run(db, 'a', '2027-01-04', 1, 1);
    expect(await agree(db, '2027-01-14')).toMatchObject({ week: 1, slot: 2 });
  });

  it('changing runs a week re-plans from where the user is, with no reset', async () => {
    const db = await user(2);
    await run(db, 'a', '2027-01-04', 1, 1);
    await run(db, 'b', '2027-01-05', 1, 2);
    await run(db, 'c', '2027-01-11', 2, 1);
    expect(await agree(db, '2027-01-12')).toMatchObject({ week: 2, slot: 2 });
    await saveRunPlan(db, { runsPerWeek: 3, runDays: [], liftDays: [] }, '2027-01-12T01:00:00.000Z');
    expect(await agree(db, '2027-01-12')).toMatchObject({ week: 2, slot: 2 });
    await saveRunPlan(db, { runsPerWeek: 1, runDays: [], liftDays: [] }, '2027-01-12T02:00:00.000Z');
    expect(await agree(db, '2027-01-12')).toMatchObject({ week: 2, slot: 1 });
  });

  it('skip never lands on a run the week does not have', async () => {
    const db = await user(2);
    expect(await skipRun(db, '2027-01-03T00:00:00.000Z')).toEqual(prog(1, 2));
    expect(await skipRun(db, '2027-01-03T01:00:00.000Z')).toEqual(prog(2, 1));
    expect(await agree(db, '2027-01-04')).toMatchObject({ week: 2, slot: 1 });
  });
});
