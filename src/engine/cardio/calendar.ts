// One calendar, two tracks (pure). Lifting and cardio progress separately; this merges a lifting week and a
// cardio week onto the same seven days, places cardio with interference-aware scoring, shows the combined
// load (RPE x minutes; information only, no acute:chronic alerts), lines a cardio recovery week up with a
// nearby lifting deload (a suggestion, never forced) and, only when the user's weekly time budget is
// exceeded and the option is on, plans visible trims of lifting accessories. Main lifts are never trimmed.
import { getExercise, hasExercise } from '../exercises';
import { addDays, monFirst } from '../runSchedule';
import type { LiftDay } from '../runSchedule';
import type { PlannedSession } from '../types';
import type { CardioSessionType } from './types';

export type CardioHardness = 'easy' | 'quality' | 'long';

/** Tempo and intervals are quality sessions; the long session is long; everything else is easy. */
export const hardnessOf = (t: CardioSessionType): CardioHardness => (t === 'tempo' || t === 'intervals' ? 'quality' : t === 'long' ? 'long' : 'easy');
export const isHardCardio = (t: CardioSessionType) => hardnessOf(t) !== 'easy';

/** Placement penalties (lower is better). Hard on a heavy-legs day dominates every other rule. */
export const CALENDAR_PENALTY = {
  hardOnHeavyLower: 1000,
  hardOnLiftDay: 3,
  easyOnLiftDay: 1,
  /** The day before heavy legs: a light preference only [THIN]. */
  hardDayBeforeHeavyLower: 2,
  hardBackToBack: 8,
  sameDayCardio: 6,
  sameDayHard: 20,
  adjacentCardio: 1,
  noRestDay: 4,
  longBusyStreak: 2,
} as const;

/** Hours between lifting and a hard cardio session on the same day (lift first) [Sporer & Wenger 2003]. */
export const SAME_DAY_GAP_HOURS = 6;

export interface CalendarCardioSession { id: string; type: CardioSessionType; minutes: number; rpe?: number }

export interface CalendarPlacement {
  sessionId: string;
  type: CardioSessionType;
  hardness: CardioHardness;
  weekday: number;
  /** On a user-chosen day. */
  chosen: boolean;
  /** Shares the day with lifting: lift first. */
  afterLift: boolean;
  /** Hours to leave after lifting, when it matters. */
  gapHours: number | null;
  notes: string[];
}

export interface CalendarDay { weekday: number; lift?: LiftDay; cardio: CalendarPlacement[]; rest: boolean }

export interface WeekCalendar {
  days: CalendarDay[];
  placements: CalendarPlacement[];
  /** Sessions with no day to go on (no chosen days and no available days). */
  unplaced: string[];
  score: number;
  notes: string[];
}

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const validDays = (x: number[] | undefined) => [...new Set((x ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => monFirst(a) - monFirst(b));
const next = (d: number) => (d + 1) % 7;

function score(days: number[], sessions: CalendarCardioSession[], lifts: LiftDay[]): number {
  const P = CALENDAR_PENALTY;
  const lift = new Set(lifts.map((l) => l.weekday));
  const heavy = new Set(lifts.filter((l) => l.heavyLower).map((l) => l.weekday));
  const hardDays: number[] = [];
  const perDay = new Map<number, CardioHardness[]>();
  let p = 0;
  days.forEach((d, i) => {
    const h = hardnessOf(sessions[i].type);
    const hard = h !== 'easy';
    if (hard && heavy.has(d)) p += P.hardOnHeavyLower;
    else if (lift.has(d)) p += hard ? P.hardOnLiftDay : P.easyOnLiftDay;
    if (hard && heavy.has(next(d))) p += P.hardDayBeforeHeavyLower;
    if (hard) hardDays.push(d);
    perDay.set(d, [...(perDay.get(d) ?? []), h]);
  });
  for (const hs of perDay.values()) {
    if (hs.length > 1) p += P.sameDayCardio * (hs.length - 1);
    if (hs.filter((h) => h !== 'easy').length > 1) p += P.sameDayHard;
  }
  const hardSet = new Set(hardDays);
  for (const d of hardSet) if (hardSet.has(next(d))) p += P.hardBackToBack;
  const cardioDays = new Set(days);
  for (const d of cardioDays) if (cardioDays.has(next(d))) p += P.adjacentCardio;
  const busy = new Set([...cardioDays, ...lift]);
  if (busy.size >= 7) p += P.noRestDay;
  else {
    // Spread rest days: penalise streaks of more than 3 busy days in a row (the week wraps).
    const start = WEEK.find((d) => !busy.has(d))!;
    let run = 0;
    for (let i = 1; i <= 7; i++) {
      const d = (start + i) % 7;
      if (busy.has(d)) run++;
      else { if (run > 3) p += P.longBusyStreak * (run - 3); run = 0; }
    }
  }
  return p;
}

function combos<T>(pool: T[], k: number, repeat: boolean): T[][] {
  if (k === 0) return [[]];
  if (!pool.length) return [];
  const [h, ...rest] = pool;
  const withH = combos(repeat ? pool : rest, k - 1, repeat).map((c) => [h, ...c]);
  return [...withH, ...combos(rest, k, repeat)];
}

function permutations(n: number): number[][] {
  if (n <= 1) return [Array.from({ length: n }, (_, i) => i)];
  const out: number[][] = [];
  for (const p of permutations(n - 1)) for (let i = 0; i <= p.length; i++) out.push([...p.slice(0, i), n - 1, ...p.slice(i)]);
  return out;
}

/**
 * Place a cardio week beside a lifting week. Lifting days are fixed (from `liftWeek`). The user's chosen
 * cardio days always stand (only which session goes on which chosen day is decided); the rest are suggested
 * from `availableDays` (default every day). A hard session never lands on a heavy lower-body day while another
 * day can take it; when it must, it goes after the lift with 6+ hours between. Two sessions share a day only
 * when there are more sessions than days.
 */
export function planCalendarWeek(a: {
  lifts: LiftDay[]; cardio: CalendarCardioSession[]; chosenDays?: number[]; availableDays?: number[];
  /** Sessions the user moved to a day themselves: they stay there and the rest are placed around them. */
  fixed?: { sessionId: string; weekday: number }[];
}): WeekCalendar {
  const all = a.cardio.slice(0, 7);
  const fixedDay = new Map((a.fixed ?? []).filter((f) => validDays([f.weekday]).length && all.some((s) => s.id === f.sessionId)).map((f) => [f.sessionId, f.weekday]));
  const pinned = all.filter((s) => fixedDay.has(s.id));
  const pinDays = pinned.map((s) => fixedDay.get(s.id)!);
  const sessions = all.filter((s) => !fixedDay.has(s.id));
  const n = sessions.length;
  const chosen = validDays(a.chosenDays).filter((d) => !pinDays.includes(d)).slice(0, n);
  const avail = (a.availableDays ? validDays(a.availableDays) : WEEK).filter((d) => !pinDays.includes(d));
  const pool = avail.filter((d) => !chosen.includes(d));
  const need = n - chosen.length;
  // Sessions of the same type are interchangeable: keep one permutation per distinct type order.
  const seen = new Set<string>();
  const perms = permutations(n).filter((perm) => {
    const slotTypes: string[] = [];
    perm.forEach((slot, i) => { slotTypes[slot] = sessions[i].type; });
    const key = slotTypes.join();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const best = { days: [] as number[], p: Infinity };
  const search = (extras: number[][]) => {
    for (const extra of extras) {
      const dayList = [...chosen, ...extra];
      for (const perm of perms) {
        const days = sessions.map((_, i) => dayList[perm[i]]);
        const p = score([...pinDays, ...days], [...pinned, ...sessions], a.lifts);
        if (p < best.p) { best.days = days; best.p = p; }
      }
    }
  };
  const unplaced: string[] = [];
  if (n > 0 && !chosen.length && !pool.length) {
    unplaced.push(...sessions.map((s) => s.id));
    best.days = [];
    best.p = score(pinDays, pinned, a.lifts);
  } else {
    const doubled = () => combos(validDays([...pool, ...chosen]), need, true);
    search(need <= 0 ? [[]] : pool.length >= need ? combos(pool, need, false) : doubled());
    // Sharing a day beats a hard session on heavy legs: only then try doubling up.
    if (need > 0 && pool.length >= need && best.p >= CALENDAR_PENALTY.hardOnHeavyLower) search(doubled());
  }
  // Sessions of one type are interchangeable for the score: give them their days in week order, so the program
  // order (week 1 run 1 before run 2) is also the calendar order.
  const freeDays = unplaced.length ? [] : [...best.days];
  for (const type of new Set(sessions.map((s) => s.type))) {
    const idx = sessions.map((s, i) => (s.type === type ? i : -1)).filter((i) => i >= 0);
    const sorted = idx.map((i) => freeDays[i]).sort((x, y) => monFirst(x) - monFirst(y));
    idx.forEach((i, k) => { freeDays[i] = sorted[k]; });
  }
  const dayOfSession = new Map<string, number>([...pinned.map((s, i) => [s.id, pinDays[i]] as const), ...(unplaced.length ? [] : sessions.map((s, i) => [s.id, freeDays[i]] as const))]);
  const placed = all.filter((s) => dayOfSession.has(s.id));
  const days = placed.map((s) => dayOfSession.get(s.id)!);
  const heavy = new Set(a.lifts.filter((l) => l.heavyLower).map((l) => l.weekday));
  const hardDays = new Set(placed.filter((s) => hardnessOf(s.type) !== 'easy').map((s) => dayOfSession.get(s.id)!));
  const notes: string[] = unplaced.length ? ['No days are available for cardio this week: choose at least one day.'] : [];
  const placements: CalendarPlacement[] = placed.map((s, i) => {
    const d = days[i];
    const hardness = hardnessOf(s.type);
    const lift = a.lifts.find((l) => l.weekday === d);
    const pn: string[] = [];
    let gapHours: number | null = null;
    if (lift) {
      if (hardness !== 'easy' && lift.heavyLower) { gapHours = SAME_DAY_GAP_HOURS; pn.push(`Same day as heavy legs: lift first, then this session ${SAME_DAY_GAP_HOURS}-8 hours or more later.`); }
      else if (hardness !== 'easy') pn.push('Lift first, then this session later in the day.');
      else pn.push('After your lift is fine.');
    }
    if (hardness !== 'easy' && heavy.has(next(d))) pn.push('Heavy legs tomorrow: keep this one controlled if you can.');
    if (hardness !== 'easy' && (hardDays.has(next(d)) || hardDays.has((d + 6) % 7))) pn.push('Hard sessions on back-to-back days: keep one of them easy if you can.');
    return { sessionId: s.id, type: s.type, hardness, weekday: d, chosen: chosen.includes(d) || fixedDay.has(s.id), afterLift: !!lift, gapHours, notes: pn };
  });
  // Only the planner's own placements were forced; a session the user moved there is their choice.
  if (placements.some((p) => p.gapHours !== null && !fixedDay.has(p.sessionId))) notes.push('A hard session shares a day with heavy legs because no other day was free.');
  if (placements.some((p) => p.gapHours !== null && fixedDay.has(p.sessionId))) notes.push('You moved a hard session onto a heavy-legs day: lift first and keep the hours apart.');
  const calendar: CalendarDay[] = WEEK.map((weekday) => {
    const lift = a.lifts.find((l) => l.weekday === weekday);
    const cardio = placements.filter((p) => p.weekday === weekday);
    return { weekday, ...(lift ? { lift } : {}), cardio, rest: !lift && !cardio.length };
  });
  return { days: calendar, placements, unplaced, score: Number.isFinite(best.p) ? best.p : 0, notes };
}

// ---- Combined load (information only) ----

/** Rough lifting session RPE when the user gave none (CR-10): a normal session, and a deload. */
export const ESTIMATED_LIFT_RPE = 7;
export const ESTIMATED_DELOAD_RPE = 5;
/** Cardio sessions with no logged RPE count at an easy effort. */
export const ESTIMATED_CARDIO_RPE = 4;

/** Session load (Foster sRPE): RPE x minutes. Never negative or NaN. */
export function sessionLoad(rpe: number, minutes: number): number {
  const r = Number.isFinite(rpe) ? Math.min(10, Math.max(0, rpe)) : 0;
  const m = Number.isFinite(minutes) ? Math.max(0, minutes) : 0;
  return Math.round(r * m);
}

export interface LoadEntry { minutes: number; rpe?: number; deload?: boolean }

export interface WeeklyLoad { lifting: number; cardio: number; total: number; liftingEstimated: number; cardioEstimated: number }

/** This week's combined load by track. Lifting session RPE is optional and defaults to a rough estimate. */
export function weeklyLoad(a: { lifting: LoadEntry[]; cardio: LoadEntry[] }): WeeklyLoad {
  let liftingEstimated = 0;
  let cardioEstimated = 0;
  const has = (e: LoadEntry) => typeof e.rpe === 'number' && Number.isFinite(e.rpe);
  const lifting = a.lifting.reduce((t, e) => {
    if (!has(e)) liftingEstimated++;
    return t + sessionLoad(has(e) ? e.rpe! : e.deload ? ESTIMATED_DELOAD_RPE : ESTIMATED_LIFT_RPE, e.minutes);
  }, 0);
  const cardio = a.cardio.reduce((t, e) => {
    if (!has(e)) cardioEstimated++;
    return t + sessionLoad(has(e) ? e.rpe! : ESTIMATED_CARDIO_RPE, e.minutes);
  }, 0);
  return { lifting, cardio, total: lifting + cardio, liftingEstimated, cardioEstimated };
}

/** This week against the average of up to 3 weeks before it (oldest first, this week last). Numbers only: no thresholds or alerts. */
export function loadTrend(weeks: number[]): { thisWeek: number; previousAverage: number | null } {
  const clean = weeks.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const thisWeek = clean[clean.length - 1] ?? 0;
  const prev = clean.slice(0, -1).slice(-3);
  return { thisWeek, previousAverage: prev.length ? Math.round(prev.reduce((x, y) => x + y, 0) / prev.length) : null };
}

// ---- Deload alignment ----

/**
 * A cardio recovery week due within a week of a lifting deload moves onto the deload week (a suggestion;
 * nothing is forced). Week starts are Mondays (YYYY-MM-DD). Ties go to the earlier deload.
 */
export function alignRecoveryWeek(a: { recoveryWeekStart: string; liftDeloadWeekStarts: string[] }): { weekStart: string; moved: boolean; reason: string | null } {
  const days = (x: string) => Date.parse(`${x}T00:00:00Z`) / 86400000;
  const near = a.liftDeloadWeekStarts
    .filter((d) => Math.abs(days(d) - days(a.recoveryWeekStart)) <= 7)
    .sort((x, y) => Math.abs(days(x) - days(a.recoveryWeekStart)) - Math.abs(days(y) - days(a.recoveryWeekStart)) || (x < y ? -1 : 1))[0];
  if (!near || near === a.recoveryWeekStart) return { weekStart: a.recoveryWeekStart, moved: false, reason: near ? 'Your cardio recovery week already matches your lifting deload.' : null };
  return { weekStart: near, moved: true, reason: `Suggested: take the cardio recovery week the week of ${near} to line up with your lifting deload. You can keep it where it was.` };
}

/** Monday-to-Sunday dates for a week start, handy for the UI. */
export const weekDates = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

// ---- Endurance share: accessory trims ----

/** Rough minutes per working set, rest included, for the time budget. */
export const MINUTES_PER_SET = 3;

export interface AccessoryTrim { sessionId: string; day: number; exerciseId: string; name: string; fromSets: number; toSets: number; reason: string }

export interface AccessoryTrimPlan {
  enabled: boolean;
  /** Planned minutes (lifting + cardio) over the weekly budget; 0 when within it. */
  overByMinutes: number;
  trims: AccessoryTrim[];
  /** Minutes still over after every possible trim (main lifts are never trimmed). */
  uncoveredMinutes: number;
  reason: string | null;
}

/**
 * When the week's lifting plus cardio time exceeds the user's budget (and the option is on), trim lifting
 * accessories one set at a time, largest first, down to one set each, until it fits. Main lifts are
 * protected. Returns a visible plan with reasons; nothing changes when the budget is met or the option is off.
 */
export function accessoryTrims(a: {
  lifting: Pick<PlannedSession, 'id' | 'day' | 'exercises'>[];
  cardioMinutes: number;
  budgetMinutes: number;
  enabled: boolean;
  minutesPerSet?: number;
}): AccessoryTrimPlan {
  const mps = a.minutesPerSet && Number.isFinite(a.minutesPerSet) && a.minutesPerSet > 0 ? a.minutesPerSet : MINUTES_PER_SET;
  const liftMins = a.lifting.reduce((t, s) => t + s.exercises.reduce((x, e) => x + Math.max(0, e.sets) * mps, 0), 0);
  const cardio = Number.isFinite(a.cardioMinutes) ? Math.max(0, a.cardioMinutes) : 0;
  const need = liftMins + cardio;
  // No usable budget (NaN, Infinity, missing): there is nothing to exceed, so nothing is trimmed.
  if (!Number.isFinite(a.budgetMinutes)) return { enabled: a.enabled, overByMinutes: 0, trims: [], uncoveredMinutes: 0, reason: null };
  const budget = Math.max(0, a.budgetMinutes);
  const overByMinutes = Math.max(0, Math.round(need - budget));
  if (!a.enabled) return { enabled: false, overByMinutes, trims: [], uncoveredMinutes: overByMinutes, reason: overByMinutes ? 'Over your weekly time budget; accessory trimming is off.' : null };
  if (overByMinutes <= 0) return { enabled: true, overByMinutes: 0, trims: [], uncoveredMinutes: 0, reason: null };

  const cands = a.lifting.flatMap((s) => s.exercises
    .filter((e) => hasExercise(e.exerciseId) && !getExercise(e.exerciseId).main && e.sets > 1)
    .map((e) => ({ sessionId: s.id, day: s.day, exerciseId: e.exerciseId, from: e.sets, sets: e.sets })));
  let left = overByMinutes;
  while (left > 0) {
    const pick = cands.filter((c) => c.sets > 1).sort((x, y) => y.sets - x.sets || x.day - y.day)[0];
    if (!pick) break;
    pick.sets--;
    left -= mps;
  }
  const head = `Lifting and cardio need ${Math.round(need)} min this week, over your ${Math.round(budget)}-min budget`;
  const trims = cands.filter((c) => c.sets < c.from).map((c): AccessoryTrim => {
    const name = getExercise(c.exerciseId).name;
    const n = c.from - c.sets;
    return { sessionId: c.sessionId, day: c.day, exerciseId: c.exerciseId, name, fromSets: c.from, toSets: c.sets, reason: `${head}: ${name} trimmed by ${n} set${n > 1 ? 's' : ''}. Main lifts are kept. You can turn this off.` };
  });
  const uncoveredMinutes = Math.max(0, Math.round(left));
  return { enabled: true, overByMinutes, trims, uncoveredMinutes, reason: uncoveredMinutes ? `${head}; trimming accessories covers only part of it.` : `${head}: trimmed accessories to fit.` };
}
