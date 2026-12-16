import { describe, expect, it } from 'vitest';
import type { LiftDay } from '../runSchedule';
import { accessoryTrims, alignRecoveryWeek, hardnessOf, loadTrend, planCalendarWeek, sessionLoad, weeklyLoad } from './calendar';
import type { CalendarCardioSession } from './calendar';
import type { CardioSessionType } from './types';

const MON = 1; const TUE = 2; const WED = 3; const THU = 4; const FRI = 5; const SAT = 6; const SUN = 0;
const L = (weekday: number, heavyLower: boolean, day = 1): LiftDay => ({ weekday, day, heavyLower });
const C = (id: string, type: CardioSessionType, minutes = 30): CalendarCardioSession => ({ id, type, minutes });
const dayOf = (cal: ReturnType<typeof planCalendarWeek>, id: string) => cal.placements.find((p) => p.sessionId === id)!.weekday;

describe('placing cardio beside lifting', () => {
  const lifts = [L(MON, true, 1), L(WED, false, 2), L(FRI, true, 3)];

  it('keeps hard sessions off heavy-legs days, apart from each other, and spreads rest', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('e', 'easy'), C('t', 'tempo'), C('l', 'long', 60)] });
    for (const p of cal.placements.filter((x) => x.hardness !== 'easy')) expect([MON, FRI]).not.toContain(p.weekday);
    expect(Math.abs(dayOf(cal, 't') - dayOf(cal, 'l'))).not.toBe(1);
    expect(cal.days.some((d) => d.rest)).toBe(true);
    expect(cal.days.map((d) => d.weekday)).toEqual([MON, TUE, WED, THU, FRI, SAT, SUN]);
    expect(cal.days.find((d) => d.weekday === MON)!.lift).toEqual(lifts[0]);
  });

  it('honours the chosen days and only decides which session goes where', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('i', 'intervals'), C('e', 'easy')], chosenDays: [MON, TUE] });
    expect(cal.placements.map((p) => p.weekday).sort()).toEqual([MON, TUE]);
    expect(dayOf(cal, 'i')).toBe(TUE);
    expect(dayOf(cal, 'e')).toBe(MON);
    expect(cal.placements.find((p) => p.sessionId === 'e')!.notes[0]).toMatch(/After your lift/);
  });

  it('when same day is unavoidable: lift first and 6-8 hours or more apart', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('i', 'intervals')], chosenDays: [FRI] });
    const p = cal.placements[0];
    expect(p).toMatchObject({ weekday: FRI, afterLift: true, gapHours: 6 });
    expect(p.notes[0]).toMatch(/lift first, then this session 6-8 hours/);
    expect(cal.notes[0]).toMatch(/no other day was free/);
  });

  it('the day before heavy legs is only a light preference', () => {
    // Only Thursday (before Friday's heavy legs) and Wednesday (a lifting day) are available.
    const cal = planCalendarWeek({ lifts, cardio: [C('t', 'tempo')], availableDays: [WED, THU] });
    expect(dayOf(cal, 't')).toBe(THU);
    expect(cal.placements[0].notes.join(' ')).toMatch(/Heavy legs tomorrow/);
  });

  it('pairs sessions on one day only when there are more sessions than days', () => {
    const cal = planCalendarWeek({ lifts: [], cardio: [C('a', 'easy'), C('b', 'easy'), C('c', 'tempo')], availableDays: [TUE, THU] });
    expect(cal.placements).toHaveLength(3);
    expect(new Set(cal.placements.map((p) => p.weekday))).toEqual(new Set([TUE, THU]));
  });

  it('sweep: never a hard session on a heavy-legs day while a non-heavy day is available', () => {
    const types: CardioSessionType[] = ['easy', 'tempo', 'intervals', 'long', 'runwalk'];
    let checked = 0;
    for (let mask = 0; mask < 128; mask++) {
      const liftDays = [MON, TUE, WED, THU, FRI, SAT, SUN].filter((_, i) => mask & (1 << i)).slice(0, 6);
      for (let hv = 0; hv < 3; hv++) {
        const ls = liftDays.map((d, i) => L(d, (i + hv) % 2 === 0, i + 1));
        for (let n = 1; n <= 5; n++) {
          const cardio = Array.from({ length: n }, (_, i) => C(`s${i}`, types[(i * 3 + mask + hv) % types.length]));
          for (const avail of [undefined, [TUE, THU, SAT], [MON, FRI]]) {
            const cal = planCalendarWeek({ lifts: ls, cardio, availableDays: avail });
            const pool = avail ?? [MON, TUE, WED, THU, FRI, SAT, SUN];
            const heavy = new Set(ls.filter((l) => l.heavyLower).map((l) => l.weekday));
            const nonHeavyAvailable = pool.some((d) => !heavy.has(d));
            expect(cal.placements).toHaveLength(n);
            for (const p of cal.placements) {
              expect(pool).toContain(p.weekday);
              if (p.hardness !== 'easy' && nonHeavyAvailable) expect(heavy.has(p.weekday)).toBe(false);
            }
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(128 * 3 * 5 * 3);
  }, 60_000);

  it('an explicit empty list of available days places nothing, with a reason', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('e', 'easy'), C('t', 'tempo')], availableDays: [] });
    expect(cal.placements).toEqual([]);
    expect(cal.unplaced).toEqual(['e', 't']);
    expect(cal.notes[0]).toMatch(/No days are available/);
    expect(cal.days.filter((d) => d.lift).map((d) => d.weekday)).toEqual([MON, WED, FRI]);
    // Chosen days still stand when nothing else is available.
    const chosen = planCalendarWeek({ lifts, cardio: [C('e', 'easy'), C('t', 'tempo')], availableDays: [], chosenDays: [TUE] });
    expect(chosen.placements.map((p) => p.weekday)).toEqual([TUE, TUE]);
    expect(chosen.unplaced).toEqual([]);
  });

  it('hardness by type', () => {
    expect(['easy', 'runwalk', 'strides', 'free', 'tempo', 'intervals', 'long'].map((t) => hardnessOf(t as CardioSessionType)))
      .toEqual(['easy', 'easy', 'easy', 'easy', 'quality', 'quality', 'long']);
  });
});

describe('combined load (shown only)', () => {
  it('is RPE x minutes, with an estimate for lifting when no session RPE is given', () => {
    expect(sessionLoad(6, 40)).toBe(240);
    expect(sessionLoad(NaN, 40)).toBe(0);
    expect(sessionLoad(12, -5)).toBe(0);
    const w = weeklyLoad({ lifting: [{ minutes: 60 }, { minutes: 60, rpe: 8 }, { minutes: 40, deload: true }], cardio: [{ minutes: 30, rpe: 4 }, { minutes: 20 }] });
    expect(w).toEqual({ lifting: 420 + 480 + 200, cardio: 120 + 80, total: 1300, liftingEstimated: 2, cardioEstimated: 1 });
    expect(loadTrend([900, 1000, 1100, 1500])).toEqual({ thisWeek: 1500, previousAverage: 1000 });
    expect(loadTrend([500])).toEqual({ thisWeek: 500, previousAverage: null });
    expect(Object.keys(loadTrend([1, 2]))).toEqual(['thisWeek', 'previousAverage']); // no ratio, no flag
  });
});

describe('deload alignment', () => {
  it('moves a recovery week onto a lifting deload within a week, never further', () => {
    expect(alignRecoveryWeek({ recoveryWeekStart: '2027-02-01', liftDeloadWeekStarts: ['2027-02-08'] })).toMatchObject({ weekStart: '2027-02-08', moved: true });
    expect(alignRecoveryWeek({ recoveryWeekStart: '2027-02-01', liftDeloadWeekStarts: ['2027-01-25', '2027-02-08'] }).weekStart).toBe('2027-01-25');
    expect(alignRecoveryWeek({ recoveryWeekStart: '2027-02-01', liftDeloadWeekStarts: ['2027-02-15'] })).toEqual({ weekStart: '2027-02-01', moved: false, reason: null });
    expect(alignRecoveryWeek({ recoveryWeekStart: '2027-02-01', liftDeloadWeekStarts: ['2027-02-01'] }).moved).toBe(false);
  });
});

describe('endurance share: accessory trims', () => {
  const ex = (exerciseId: string, sets: number) => ({ exerciseId, sets }) as never;
  const lifting = [
    { id: 'd1', day: 1, exercises: [ex('squat', 4), ex('leg_press', 3), ex('leg_curl', 3)] },
    { id: 'd2', day: 2, exercises: [ex('bench', 4), ex('lateral_raise', 4)] },
  ];
  // 18 sets x 3 min = 54 min of lifting.

  it('does nothing within the budget or when turned off', () => {
    expect(accessoryTrims({ lifting, cardioMinutes: 60, budgetMinutes: 120, enabled: true }).trims).toEqual([]);
    const off = accessoryTrims({ lifting, cardioMinutes: 90, budgetMinutes: 120, enabled: false });
    expect(off).toMatchObject({ enabled: false, overByMinutes: 24, trims: [] });
  });

  it('trims accessories, largest first, never main lifts, with a reason', () => {
    const plan = accessoryTrims({ lifting, cardioMinutes: 90, budgetMinutes: 130, enabled: true });
    expect(plan.overByMinutes).toBe(14);
    expect(plan.trims.reduce((a, t) => a + t.fromSets - t.toSets, 0)).toBe(5);
    expect(plan.trims.every((t) => !['squat', 'bench'].includes(t.exerciseId))).toBe(true);
    expect(plan.trims.find((t) => t.exerciseId === 'lateral_raise')).toMatchObject({ fromSets: 4, toSets: 2 });
    expect(plan.trims[0].reason).toMatch(/Main lifts are kept\. You can turn this off/);
    expect(plan.uncoveredMinutes).toBe(0);
  });

  it('treats a missing or NaN budget as no budget: nothing to trim', () => {
    for (const budgetMinutes of [NaN, Infinity]) {
      expect(accessoryTrims({ lifting, cardioMinutes: 999, budgetMinutes, enabled: true })).toEqual({ enabled: true, overByMinutes: 0, trims: [], uncoveredMinutes: 0, reason: null });
    }
  });

  it('reports what it cannot cover', () => {
    const plan = accessoryTrims({ lifting, cardioMinutes: 300, budgetMinutes: 100, enabled: true });
    expect(plan.trims.every((t) => t.toSets === 1)).toBe(true);
    expect(plan.uncoveredMinutes).toBeGreaterThan(0);
    expect(plan.reason).toMatch(/only part/);
  });
});

describe('moved sessions and calendar order', () => {
  const lifts = [L(MON, true, 1), L(WED, false, 2), L(FRI, true, 3)];

  it('a moved session stays on its day; the rest are placed around it and scored with it', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('e', 'easy'), C('t', 'tempo'), C('l', 'long', 60)], fixed: [{ sessionId: 't', weekday: SAT }] });
    expect(dayOf(cal, 't')).toBe(SAT);
    expect(cal.placements.find((p) => p.sessionId === 't')!.chosen).toBe(true);
    // The long run is not put next to the pinned tempo (back-to-back hard) nor on heavy legs.
    expect([FRI, SUN, MON]).not.toContain(dayOf(cal, 'l'));
  });

  it('a hard session moved onto a heavy-legs day stays there, gets the same-day advice, and the rest avoid heavy legs', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('i', 'intervals'), C('t', 'tempo'), C('e', 'easy')], fixed: [{ sessionId: 'i', weekday: FRI }] });
    const moved = cal.placements.find((p) => p.sessionId === 'i')!;
    expect(moved).toMatchObject({ weekday: FRI, chosen: true, afterLift: true, gapHours: 6 });
    expect(moved.notes[0]).toMatch(/Same day as heavy legs: lift first, then this session 6-8 hours/);
    // The other hard session is still kept off heavy legs (and off the days next to the moved one).
    expect([MON, FRI]).not.toContain(dayOf(cal, 't'));
    expect([THU, SAT]).not.toContain(dayOf(cal, 't'));
    // The user chose that day: the note says so, not that no other day was free.
    expect(cal.notes.some((n) => /no other day was free/.test(n))).toBe(false);
    expect(cal.notes.some((n) => /You moved a hard session onto a heavy-legs day/.test(n))).toBe(true);
  });

  it('warns about hard sessions on back-to-back days when the user puts them there', () => {
    const cal = planCalendarWeek({ lifts: [], cardio: [C('t', 'tempo'), C('l', 'long')], fixed: [{ sessionId: 't', weekday: SAT }, { sessionId: 'l', weekday: SUN }] });
    expect(cal.placements.every((p) => p.notes.some((n) => /back-to-back/.test(n)))).toBe(true);
  });

  it('sessions of the same type keep program order through the week', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('r1', 'runwalk'), C('r2', 'runwalk'), C('r3', 'runwalk')], chosenDays: [THU, SAT], availableDays: [WED, THU, FRI, SAT, SUN] });
    const order = ['r1', 'r2', 'r3'].map((id) => (dayOf(cal, id) + 6) % 7);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('with no free day the moved session still shows and the others are listed as unplaced', () => {
    const cal = planCalendarWeek({ lifts, cardio: [C('a', 'easy'), C('b', 'easy')], availableDays: [], fixed: [{ sessionId: 'a', weekday: TUE }] });
    expect(cal.placements.map((p) => p.sessionId)).toEqual(['a']);
    expect(cal.unplaced).toEqual(['b']);
  });
});

