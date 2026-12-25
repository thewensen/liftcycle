// Run scheduling (pure; dates are 'YYYY-MM-DD' strings and weekdays are JS getDay values, 0 = Sunday).
// Runs are planned beside the lifting week. A run the day before a heavy lower-body session is a gentle
// suggestion to move, never a rule: the user's chosen days always stand.
import { getExercise } from './exercises';
import type { Mesocycle, PlannedSession } from './types';
import type { RunCursor, RunProgramRef } from './runs';
import { advanceRun } from './runs';

export interface RunPlan {
  /** Runs a week, 1-5 (default 3). */
  runsPerWeek: number;
  /** Chosen run weekdays. Fewer than `runsPerWeek` (or none): the rest are suggested. */
  runDays: number[];
  /** Weekdays the user lifts. Empty = assumed from the lifting days per week. */
  liftDays: number[];
  cursor?: RunCursor;
  /**
   * Cardio sessions the user moved on the week calendar: the session in program slot `slot` goes on `weekday`.
   * Optional (absent = none), so older profiles are valid as they are.
   */
  pins?: { slot: number; weekday: number }[];
}

export const DEFAULT_RUN_PLAN: RunPlan = { runsPerWeek: 3, runDays: [], liftDays: [] };
export const MAX_RUNS_PER_WEEK = 5;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Position in a Monday-first week, 0..6. */
export const monFirst = (weekday: number) => (weekday + 6) % 7;
const byWeek = (a: number, b: number) => monFirst(a) - monFirst(b);

/** Clean up a stored plan: counts in range, weekdays unique and valid, never more run days than runs. */
export function normaliseRunPlan(p: Partial<RunPlan> | null | undefined): RunPlan {
  const days = (x: unknown) => [...new Set(Array.isArray(x) ? x.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6) : [])].sort(byWeek);
  const runsPerWeek = Math.min(MAX_RUNS_PER_WEEK, Math.max(1, Number.isInteger(p?.runsPerWeek) ? (p!.runsPerWeek as number) : 3));
  const okDay = (d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6;
  const pins = (Array.isArray(p?.pins) ? p!.pins : [])
    .filter((x) => x && Number.isInteger(x.slot) && x.slot >= 1 && x.slot <= 7 && okDay(x.weekday))
    .filter((x, i, a) => a.findIndex((y) => y.slot === x.slot || y.weekday === x.weekday) === i)
    .map((x) => ({ slot: x.slot, weekday: x.weekday }));
  return {
    runsPerWeek, runDays: days(p?.runDays).slice(0, runsPerWeek), liftDays: days(p?.liftDays), ...(p?.cursor ? { cursor: p.cursor } : {}),
    ...(pins.length ? { pins } : {}),
  };
}

/** Lifting weekdays assumed when the user has not said: spread across the week, Monday first. */
export function assumedLiftDays(daysPerWeek: number): number[] {
  const table: Record<number, number[]> = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 5, 6], 6: [1, 2, 3, 4, 5, 6] };
  return table[Math.min(6, Math.max(1, Math.round(daysPerWeek)))];
}

/** A session is heavy lower-body when it trains a main lower-body lift outside a deload. */
export const isHeavyLower = (s: Pick<PlannedSession, 'exercises' | 'deload'>) =>
  !s.deload && s.exercises.some((e) => { const x = getExercise(e.exerciseId); return x.main && x.lower; });

export interface LiftDay { weekday: number; day: number; heavyLower: boolean }

/** Put a week's sessions on the lifting weekdays, in order (day 1 on the first lifting day). */
export function liftWeek(sessions: Pick<PlannedSession, 'day' | 'exercises' | 'deload'>[], liftDays: number[]): LiftDay[] {
  const days = [...liftDays].sort(byWeek);
  return [...sessions].sort((a, b) => a.day - b.day).slice(0, days.length).map((s, i) => ({ weekday: days[i], day: s.day, heavyLower: isHeavyLower(s) }));
}

const nextDay = (d: number) => (d + 1) % 7;

/** How good a set of run weekdays is against the lifting week (lower is better). */
function penalty(days: number[], lifts: LiftDay[]): number {
  const lift = new Set(lifts.map((l) => l.weekday));
  const heavy = new Set(lifts.filter((l) => l.heavyLower).map((l) => l.weekday));
  let p = 0;
  for (const d of days) {
    if (lift.has(d)) p += 3;
    if (heavy.has(nextDay(d))) p += 4;
    if (days.includes(nextDay(d)) && days.length < 7) p += 2;
  }
  return p;
}

function combos(pool: number[], k: number): number[][] {
  if (k === 0) return [[]];
  if (pool.length < k) return [];
  const [h, ...rest] = pool;
  return [...combos(rest, k - 1).map((c) => [h, ...c]), ...combos(rest, k)];
}

/** The best `count` run weekdays given any already chosen (`fixed` always stay). Ties go to the earlier week position. */
export function suggestRunDays(count: number, lifts: LiftDay[], fixed: number[] = []): number[] {
  const keep = [...new Set(fixed)].sort(byWeek).slice(0, count);
  const pool = [0, 1, 2, 3, 4, 5, 6].sort(byWeek).filter((d) => !keep.includes(d));
  let best: number[] = keep;
  let bestP = Infinity;
  for (const c of combos(pool, count - keep.length)) {
    const days = [...keep, ...c].sort(byWeek);
    const p = penalty(days, lifts);
    if (p < bestP) { bestP = p; best = days; }
  }
  return best;
}

/** The run weekdays in use: the chosen ones, topped up with suggestions up to `runsPerWeek`. */
export function resolveRunDays(plan: RunPlan, lifts: LiftDay[]): number[] {
  const p = normaliseRunPlan(plan);
  return p.runDays.length >= p.runsPerWeek ? p.runDays : suggestRunDays(p.runsPerWeek, lifts, p.runDays);
}

export interface RunNudge { day: number; reason: 'before-heavy-lower'; heavyDay: number; /** A better day to move it to, when there is one. */ moveTo: number | null }

/** Gentle suggestions: a run the day before a heavy lower-body session, with a better rest day to move it to when one exists. */
export function runNudges(days: number[], lifts: LiftDay[]): RunNudge[] {
  const heavy = lifts.filter((l) => l.heavyLower).map((l) => l.weekday);
  return days.filter((d) => heavy.includes(nextDay(d))).map((d) => {
    const others = days.filter((x) => x !== d);
    const base = penalty(days, lifts);
    let moveTo: number | null = null;
    let bestP = base;
    for (const c of [0, 1, 2, 3, 4, 5, 6].sort(byWeek)) {
      if (days.includes(c) || lifts.some((l) => l.weekday === c)) continue; // never suggest piling a run onto a lifting day
      const p = penalty([...others, c].sort(byWeek), lifts);
      if (p < bestP) { bestP = p; moveTo = c; }
    }
    return { day: d, reason: 'before-heavy-lower', heavyDay: nextDay(d), moveTo };
  });
}

// ---- Dates ----

const parseDay = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(parseDay(d) + n * 86400000).toISOString().slice(0, 10);
export const weekdayOf = (d: string) => new Date(parseDay(d)).getUTCDay();
/** The Monday of the week containing `d`. */
export const mondayOf = (d: string) => addDays(d, -monFirst(weekdayOf(d)));

/** Weeks offered when choosing when a plan starts: this week and the next three. */
export const START_WEEKS = 4;
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(parseDay(d));

/** The Mondays a plan can start on. The first is this week's. */
export const startWeekOptions = (today: string): string[] => Array.from({ length: START_WEEKS }, (_, i) => addDays(mondayOf(today), 7 * i));

/** The Monday a plan is waiting for, or null once it has started (or never had a later start). */
export const waitingFor = (meso: Pick<Mesocycle, 'startsOn'> | null | undefined, today: string): string | null =>
  isDay(meso?.startsOn) && meso.startsOn > today ? meso.startsOn : null;

export interface AgendaDay {
  date: string;
  weekday: number;
  lift?: LiftDay;
  /** A run on this day: logged, planned (with its program run) or a scheduled day that passed without one. */
  run?: { state: 'done' | 'planned' | 'missed'; ref?: RunProgramRef };
}

/**
 * The Monday-to-Sunday week containing `today`: lifting sessions on their weekdays and runs beside them.
 * Scheduled days from today on (without a run logged that day) are planned, in program order from `next`,
 * only up to the runs still owed this week.
 */
export function weekAgenda(a: { today: string; runDays: number[]; runsPerWeek: number; lifts: LiftDay[]; runDates: string[]; next: RunProgramRef }): AgendaDay[] {
  const start = mondayOf(a.today);
  const logged = new Set(a.runDates);
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const doneThisWeek = week.filter((d) => logged.has(d)).length;
  let owed = Math.max(0, a.runsPerWeek - doneThisWeek);
  let ref = a.next;
  return week.map((date) => {
    const weekday = weekdayOf(date);
    const day: AgendaDay = { date, weekday, ...(a.lifts.find((l) => l.weekday === weekday) ? { lift: a.lifts.find((l) => l.weekday === weekday) } : {}) };
    if (logged.has(date)) day.run = { state: 'done' };
    else if (a.runDays.includes(weekday)) {
      if (date < a.today) day.run = { state: 'missed' };
      else if (owed > 0) { day.run = { state: 'planned', ref }; ref = advanceRun(ref, a.runsPerWeek); owed--; }
    }
    return day;
  });
}

/** The next scheduled run day on or after `today` with no run logged, skipping weeks whose quota is done. Null when no run days. */
export function nextRunDay(a: { today: string; runDays: number[]; runsPerWeek: number; runDates: string[] }): { date: string; daysAway: number } | null {
  if (!a.runDays.length) return null;
  const logged = new Set(a.runDates);
  const countIn = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => logged.has(d)).length;
  for (let i = 0; i < 21; i++) {
    const date = addDays(a.today, i);
    if (!a.runDays.includes(weekdayOf(date)) || logged.has(date)) continue;
    if (countIn(mondayOf(date)) >= a.runsPerWeek) continue;
    return { date, daysAway: i };
  }
  return null;
}
