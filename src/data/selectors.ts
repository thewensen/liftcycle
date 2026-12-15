// The plan selectors. One function per concept; every screen and service reads these and nothing else, so an
// adjustment (skip, repeat, move, swap, rebuild, link, schedule, program, backfill, sync pull) cannot show in one
// place and not another.
//   next lifting session  -> `liftingNow`       (wraps `nextPlannedSession`)
//   next cardio session   -> `nextCardioSession` (= `cardioNow`: replay + link position + the draft that still follows it)
//   this week's calendar  -> `weekCalendar`     (= `cardioWeek`: lifting days and cardio placed around them)
//   cycle progress        -> `cycleProgress`
import { nextPlannedSession, getActiveMeso, getLogs } from './app';
import { cardioNow, cardioWeek } from './cardioPlan';
import type { CardioNow, CardioWeek, DayOf } from './cardioPlan';
import type { LiftCycleDB } from './db';
import type { LoggedSession, Mesocycle, PlannedSession } from '../engine';

export interface LiftingNow {
  meso: Mesocycle | null;
  logs: LoggedSession[];
  /** The next lifting session, null when the cycle is complete or there is none. */
  next: PlannedSession | null;
  /** Week of the next session (the last week once the cycle is done), null with no cycle. */
  week: number | null;
}

export function liftingFrom(meso: Mesocycle | null, logs: LoggedSession[]): LiftingNow {
  const next = meso ? nextPlannedSession(meso, logs) : null;
  return { meso, logs, next, week: meso ? next?.week ?? meso.weeks : null };
}

/** The next lifting session of the active cycle. */
export async function liftingNow(db: LiftCycleDB): Promise<LiftingNow> {
  const meso = await getActiveMeso(db);
  return liftingFrom(meso, meso ? await getLogs(db, meso.id) : []);
}

/** The next cardio session (with the run draft that still follows it). */
export const nextCardioSession = (db: LiftCycleDB, today: string, dayOf?: DayOf): Promise<CardioNow> => cardioNow(db, today, dayOf);

/** This week's calendar: lifting and cardio on one set of days, built around `nextCardioSession` and `liftingNow`. */
export const weekCalendar = (db: LiftCycleDB, today: string, dayOf?: DayOf): Promise<CardioWeek> => cardioWeek(db, today, dayOf);

export interface CycleProgress {
  lifting: { done: number; total: number; week: number | null; weeks: number; complete: boolean };
  cardio: { week: number | null; weeks: number; complete: boolean };
}

/** Lifting sessions done in the cycle and where the cardio program is. */
export function cycleProgress(lifting: LiftingNow, cardio: Pick<CardioNow, 'cycle' | 'rx'>): CycleProgress {
  const { meso, logs } = lifting;
  const ids = new Set(meso?.sessions.map((s) => s.id));
  const done = new Set(logs.map((l) => l.plannedSessionId).filter((id) => ids.has(id))).size;
  return {
    lifting: { done, total: meso?.sessions.length ?? 0, week: lifting.week, weeks: meso?.weeks ?? 0, complete: !!meso && !lifting.next },
    cardio: { week: cardio.rx?.week ?? null, weeks: cardio.cycle.weeks, complete: !cardio.rx },
  };
}
