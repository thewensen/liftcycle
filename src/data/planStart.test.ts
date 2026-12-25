import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { startWeekOptions, waitingFor } from '../engine';
import { applyRebuild, completeSession, getActiveMeso, getLogs, nextPlannedSession, onboard, prescribeSession, previewRebuild, setPlanStart } from './app';
import { toBackup, parseBackup } from './backup';
import { LiftCycleDB, readSnapshot } from './db';
import { weekCalendar } from './selectors';

// Friday 25 Dec 2026: the lifting days (Mon, Tue, Thu, Fri) are mostly gone. The plan is wanted from Monday 28 Dec.
const FRI = '2026-12-25';
const MON = '2026-12-28';
const at = (day: string) => `${day}T09:00:00.000Z`;
let n = 0;

async function setup() {
  const db = new LiftCycleDB(`plan-start-${++n}`);
  await onboard(db, { experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4, baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: at('2026-12-21'), mesoId: 'm1' });
  return db;
}
async function train(db: LiftCycleDB, day: string) {
  const meso = (await getActiveMeso(db))!;
  const session = nextPlannedSession(meso, await getLogs(db, meso.id))!;
  const rx = await prescribeSession(db, session, { now: at(day) });
  await completeSession(db, { id: `log-${day}`, meso, session, prescriptions: rx, now: at(day), sets: rx.map((p) => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: 2 })) });
}
async function rebuild(db: LiftCycleDB, startsOn?: string | null, day = FRI) {
  const r = await previewRebuild(db, at(day), `t${++n}`, startsOn === undefined ? {} : { startsOn });
  if (!r.ok) throw new Error(r.reason);
  await applyRebuild(db, r.preview);
  return r.preview;
}
const liftDays = async (db: LiftCycleDB, today: string) => (await weekCalendar(db, today)).days.filter((d) => d.lift).map((d) => [d.weekday, d.lift!.day, d.liftDone]);
const FULL = [[1, 1, false], [2, 2, false], [4, 3, false], [5, 4, false]];

describe('choosing the week a plan starts', () => {
  it('offers this week and the next Mondays, on a Sunday too', () => {
    expect(startWeekOptions(FRI)).toEqual(['2026-12-21', MON, '2027-01-04', '2027-01-11']);
    expect(startWeekOptions('2026-12-27')[1]).toBe(MON);
    expect(waitingFor({ startsOn: MON }, '2026-12-27')).toBe(MON);
    expect(waitingFor({ startsOn: MON }, MON)).toBeNull();
    expect(waitingFor({ startsOn: 'soon' }, FRI)).toBeNull();
  });

  it('nothing done: no lifting day this week, a whole week 1 from the chosen Monday', async () => {
    const db = await setup();
    expect(await liftDays(db, FRI)).toEqual(FULL); // the complaint: a week that looks missed
    const p = await rebuild(db, MON);
    expect([p.week, p.repeats]).toEqual([1, false]);
    expect(await liftDays(db, FRI)).toEqual([]);
    expect(await liftDays(db, MON)).toEqual(FULL);
  });

  it('under half done: keeps the workout and starts the whole week again', async () => {
    const db = await setup();
    await train(db, '2026-12-22');
    const logs = await getLogs(db, 'm1');
    const lifts = await db.lifts.toArray();
    const weeks = (await getActiveMeso(db))!.weeks;
    const p = await rebuild(db, MON);
    expect([p.week, p.repeats]).toEqual([2, true]);
    const meso = (await getActiveMeso(db))!;
    expect(meso.weeks).toBe(weeks + 1);
    expect(meso.sessions.at(-1)!.deload).toBe(true);
    expect(new Set(meso.sessions.map((s) => s.id)).size).toBe(meso.sessions.length);
    expect(await getLogs(db, 'm1')).toEqual(logs);
    expect(await db.lifts.toArray()).toEqual(lifts);
    expect(await liftDays(db, FRI)).toEqual([[2, 1, true]]); // the workout still shows, nothing else does
    expect(await liftDays(db, MON)).toEqual(FULL);
    // Later rebuilds keep the place in the cycle: the same choice again does not add another week.
    await rebuild(db, MON);
    const again = (await getActiveMeso(db))!;
    expect(again.weeks).toBe(weeks + 1);
    const shape = (m: typeof meso) => m.sessions.map((s) => [s.week, s.day, s.deload, s.exercises.map((e) => [e.exerciseId, e.sets])]);
    expect(shape(again)).toEqual(shape(meso));
  });

  it('half or more done: moves on to the next week of the plan', async () => {
    const db = await setup();
    await train(db, '2026-12-21');
    await train(db, '2026-12-22');
    const weeks = (await getActiveMeso(db))!.weeks;
    const p = await rebuild(db, MON);
    expect([p.week, p.repeats]).toEqual([2, false]);
    const meso = (await getActiveMeso(db))!;
    expect(meso.weeks).toBe(weeks);
    expect(meso.sessions.filter((s) => s.week === 1)).toHaveLength(2);
    expect(await liftDays(db, MON)).toEqual(FULL);
  });

  it('a day done early is not planned again in the start week', async () => {
    const db = await setup();
    await rebuild(db, MON);
    await train(db, '2026-12-26');
    expect(await liftDays(db, '2026-12-27')).toEqual([[6, 1, true]]);
    expect(await liftDays(db, MON)).toEqual([[1, 2, false], [2, 3, false], [4, 4, false]]);
  });

  it('a rebuild keeps the chosen start unless told otherwise; null goes back to this week', async () => {
    const db = await setup();
    await rebuild(db, MON);
    await rebuild(db);
    expect((await getActiveMeso(db))!.startsOn).toBe(MON);
    await rebuild(db, null);
    expect((await getActiveMeso(db))!.startsOn).toBeUndefined();
    await setPlanStart(db, '2027-01-06', at(FRI));
    expect((await getActiveMeso(db))!.startsOn).toBe('2027-01-04');
    await setPlanStart(db, null, at(FRI));
    expect(await liftDays(db, FRI)).toEqual(FULL);
  });

  it('travels in a backup', async () => {
    const db = await setup();
    await setPlanStart(db, MON, at(FRI));
    const file = parseBackup(JSON.stringify(toBackup(await readSnapshot(db), at(FRI))));
    expect(file.mesocycles[0].startsOn).toBe(MON);
  });
});
