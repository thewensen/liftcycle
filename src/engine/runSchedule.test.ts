import { describe, expect, it } from 'vitest';
import {
  assumedLiftDays, isHeavyLower, liftWeek, mondayOf, nextRunDay, normaliseRunPlan, resolveRunDays, runNudges, suggestRunDays, weekAgenda, weekdayOf,
} from './runSchedule';
import { longestContinuousSecs, runStats } from './runStats';
import { USER_WEEK1 } from './runs';
import type { RunLog } from './runs';

// 2026-12-14 is a Monday.
const MON = 1; const TUE = 2; const WED = 3; const THU = 4; const FRI = 5; const SAT = 6; const SUN = 0;
const sess = (day: number, ids: string[], deload = false) => ({ day, deload, exercises: ids.map((exerciseId) => ({ exerciseId })) }) as never;
const LOWER = sess(1, ['squat', 'leg_curl']);
const UPPER = sess(2, ['bench', 'row']);

describe('lifting week mapping', () => {
  it('finds heavy lower-body sessions (main lower lift, not a deload)', () => {
    expect(isHeavyLower(LOWER)).toBe(true);
    expect(isHeavyLower(UPPER)).toBe(false);
    expect(isHeavyLower(sess(1, ['squat'], true))).toBe(false);
    expect(isHeavyLower(sess(1, ['leg_curl', 'calf_raise']))).toBe(false);
  });

  it('puts sessions on the lifting weekdays in order, Monday first', () => {
    const w = liftWeek([sess(2, ['bench']), sess(1, ['squat']), sess(3, ['deadlift'])], [FRI, SUN, WED]);
    expect(w.map((l) => [l.day, l.weekday, l.heavyLower])).toEqual([[1, WED, true], [2, FRI, false], [3, SUN, true]]);
    expect(assumedLiftDays(3)).toEqual([MON, WED, FRI]);
  });
});

describe('suggesting run days', () => {
  const lifts = liftWeek([LOWER, UPPER, sess(3, ['bench'])], [MON, WED, FRI]); // heavy legs on Monday only
  const heavyFri = liftWeek([LOWER, UPPER, sess(3, ['deadlift'])], [MON, WED, FRI]); // heavy on Monday and Friday

  it('avoids lifting days, the day before a heavy lower session and back-to-back runs when it can', () => {
    const days = suggestRunDays(3, lifts);
    expect(days).toEqual([TUE, THU, SAT]);
    expect(suggestRunDays(3, lifts)).toEqual(days); // deterministic
    expect(suggestRunDays(2, lifts)).toEqual([TUE, THU]);
    expect(suggestRunDays(2, lifts)).not.toContain(SUN); // the day before Monday's squats
  });

  it('takes the least bad day when it cannot avoid every clash', () => {
    const days = suggestRunDays(3, heavyFri); // Sun and Thu are both the day before a heavy session
    expect(days).toHaveLength(3);
    expect(days).toContain(TUE);
    expect(days).toContain(SAT);
  });

  it('keeps the days the user chose and fills the rest', () => {
    const days = resolveRunDays({ runsPerWeek: 3, runDays: [THU], liftDays: [] }, heavyFri);
    expect(days).toContain(THU);
    expect(days).toHaveLength(3);
    expect(resolveRunDays({ runsPerWeek: 2, runDays: [SAT, TUE], liftDays: [] }, lifts)).toEqual([TUE, SAT]);
  });

  it('only nudges, with a better day to move to, and never changes the chosen days', () => {
    const chosen = [THU, SAT];
    const nudges = runNudges(chosen, heavyFri);
    expect(nudges).toEqual([{ day: THU, reason: 'before-heavy-lower', heavyDay: FRI, moveTo: TUE }]);
    expect(chosen).toEqual([THU, SAT]);
    expect(runNudges([TUE, SAT], heavyFri)).toEqual([]);
    // Every alternative is worse than the day it would replace: no suggestion, the run stays.
    expect(runNudges([TUE, THU, SAT], heavyFri)).toEqual([{ day: THU, reason: 'before-heavy-lower', heavyDay: FRI, moveTo: null }]);
  });

  it('never suggests moving a run onto a lifting day', () => {
    const everyDay = liftWeek([LOWER, UPPER, UPPER, UPPER, UPPER, UPPER, UPPER].map((s, i) => ({ ...(s as object), day: i + 1 }) as never), [MON, TUE, WED, THU, FRI, SAT, SUN]);
    const nudges = runNudges([SUN], everyDay);
    expect(nudges).toHaveLength(1);
    expect(nudges[0].moveTo).toBeNull();
    const w = liftWeek([LOWER, UPPER], [MON, TUE]); // Monday legs: Sunday is the day before; Tuesday is a lifting day
    expect(runNudges([SUN], w)[0].moveTo).toBe(WED);
  });

  it('normalises a stored plan', () => {
    expect(normaliseRunPlan(null)).toEqual({ runsPerWeek: 3, runDays: [], liftDays: [] });
    expect(normaliseRunPlan({ runsPerWeek: 9, runDays: [6, 2, 2, 9, 1.5, 4], liftDays: [5, 1] })).toEqual({ runsPerWeek: 5, runDays: [TUE, THU, SAT], liftDays: [MON, FRI] });
    expect(normaliseRunPlan({ runsPerWeek: 2, runDays: [1, 2, 3] }).runDays).toEqual([MON, TUE]);
  });
});

describe('week agenda and next run day', () => {
  const next = { program: 'c25k' as const, week: 2, run: 1 };
  const lifts = liftWeek([LOWER, UPPER], [MON, THU]);

  it('dates', () => {
    expect(weekdayOf('2026-12-14')).toBe(MON);
    expect(mondayOf('2026-12-20')).toBe('2026-12-14'); // Sunday belongs to the week before
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
  });

  it('lays planned runs beside lifting days in program order, skipping done and missed days', () => {
    const a = weekAgenda({ today: '2026-12-16', runDays: [TUE, WED, SAT], runsPerWeek: 3, lifts, runDates: ['2026-12-15'], next });
    expect(a.map((d) => d.date)[0]).toBe('2026-12-14');
    expect(a[0].lift).toMatchObject({ day: 1, heavyLower: true });
    expect(a[3].lift).toMatchObject({ day: 2 });
    expect(a[1].run).toEqual({ state: 'done' }); // Tuesday
    expect(a[2].run).toEqual({ state: 'planned', ref: next }); // Wednesday (today)
    expect(a[5].run).toEqual({ state: 'planned', ref: { program: 'c25k', week: 2, run: 2 } }); // Saturday
    const missed = weekAgenda({ today: '2026-12-18', runDays: [TUE, WED, SAT], runsPerWeek: 3, lifts, runDates: [], next });
    expect(missed[1].run).toEqual({ state: 'missed' });
    expect(missed[5].run).toEqual({ state: 'planned', ref: next });
  });

  it('plans no more runs than the week still owes', () => {
    const a = weekAgenda({ today: '2026-12-14', runDays: [TUE, THU, SAT], runsPerWeek: 2, lifts: [], runDates: ['2026-12-14'], next });
    expect(a.filter((d) => d.run?.state === 'planned')).toHaveLength(1);
  });

  it('finds the next scheduled day without a run, skipping a week whose runs are done', () => {
    const base = { runDays: [TUE, THU, SAT], runsPerWeek: 3 };
    expect(nextRunDay({ ...base, today: '2026-12-14', runDates: [] })).toEqual({ date: '2026-12-15', daysAway: 1 });
    expect(nextRunDay({ ...base, today: '2026-12-15', runDates: [] })).toEqual({ date: '2026-12-15', daysAway: 0 });
    expect(nextRunDay({ ...base, today: '2026-12-15', runDates: ['2026-12-15'] })).toEqual({ date: '2026-12-17', daysAway: 2 });
    expect(nextRunDay({ ...base, today: '2026-12-18', runDates: ['2026-12-14', '2026-12-15', '2026-12-16'] })).toEqual({ date: '2026-12-22', daysAway: 4 });
    expect(nextRunDay({ runDays: [], runsPerWeek: 3, today: '2026-12-14', runDates: [] })).toBeNull();
  });
});

const run = (id: string, date: string, extra: Partial<RunLog> = {}): RunLog => ({
  id, date, structure: USER_WEEK1, durationSecs: 38 * 60, distanceKm: 4, source: 'timer', updatedAt: date, ...extra,
});
const dayOf = (iso: string) => iso.slice(0, 10);

describe('run stats', () => {
  it('buckets weekly time, distance and count, oldest first, with empty weeks as zero', () => {
    const s = runStats([run('a', '2026-12-08T06:00:00.000Z'), run('b', '2026-12-10T06:00:00.000Z', { distanceKm: undefined, durationSecs: 600 }), run('c', '2026-12-15T06:00:00.000Z', { distanceKm: 3.5 })], dayOf, '2026-12-16', 4);
    expect(s.weeks.map((w) => w.start)).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
    expect(s.weeks.map((w) => w.sessions)).toEqual([0, 0, 2, 1]);
    expect(s.weeks[2]).toMatchObject({ secs: 38 * 60 + 600, km: 4 });
    expect(s.weeks[3]).toMatchObject({ secs: 38 * 60, km: 3.5 });
    expect(s.totalSessions).toBe(3);
    expect(s.totalKm).toBe(7.5);
  });

  it('finds the longest unbroken run actually done, clipped when a run was stopped early and ignoring unknown breakdowns', () => {
    expect(longestContinuousSecs(run('a', 'd'))).toBe(300);
    // Stopped 7 minutes in: 2 minutes of the first run's walk... the first 5' run was complete, the second had not started.
    expect(longestContinuousSecs(run('b', 'd', { durationSecs: 7 * 60 }))).toBe(120);
    expect(longestContinuousSecs(run('c', 'd', { structure: { warmup: 0, blocks: [{ run: 1800, walk: 0, reps: 1 }], cooldown: 0 }, durationSecs: 1500 }))).toBe(1500);
    expect(longestContinuousSecs(run('d', 'd', { structure: { warmup: 0, blocks: [{ run: 3600, walk: 0, reps: 1 }], cooldown: 0 }, mixed: true }))).toBe(0);
    const s = runStats([run('a', '2026-12-08T06:00:00.000Z'), run('c', '2026-12-09T06:00:00.000Z', { structure: { warmup: 300, blocks: [{ run: 1200, walk: 0, reps: 1 }], cooldown: 300 }, durationSecs: 1800 })], dayOf, '2026-12-10');
    expect(s.longest).toEqual({ secs: 1200, date: '2026-12-09T06:00:00.000Z' });
    expect(runStats([], dayOf, '2026-12-10').longest).toBeNull();
  });

  it('counts program weeks with all three runs logged', () => {
    const p = (week: number, r: number) => run(`${week}-${r}`, `2026-12-0${r}T06:00:00.000Z`, { planned: { program: 'c25k', week, run: r } });
    const s = runStats([p(1, 1), p(1, 2), p(1, 3), p(2, 1), p(2, 2)], dayOf, '2026-12-10');
    expect(s.program).toMatchObject({ completed: 1, total: 9 });
    expect(s.program.done.slice(0, 3)).toEqual([true, false, false]);
  });
});
