import { getExercise } from './exercises';
import type { LoggedSession, Mesocycle, PlannedSession } from './types';

/** `source` of the marker log written by "Fill in earlier days". It carries no sets (see `backfillMarker`). */
export const BACKFILL_SOURCE = 'backfill';


/** Planned sessions that count as done: any log (a real one or a backfill marker) points at them. */
export function doneSessionIds(logs: LoggedSession[]): Set<string> {
  return new Set(logs.map((l) => l.plannedSessionId));
}

/** The week the user is in: the week of the first undone session (null when the cycle is finished). */
export function currentWeek(meso: Mesocycle, logs: LoggedSession[]): number | null {
  const done = doneSessionIds(logs);
  return meso.sessions.find((s) => !done.has(s.id))?.week ?? null;
}

/** Undone sessions of the current week that come before a done day of that week. */
export function gapSessions(meso: Mesocycle, logs: LoggedSession[]): PlannedSession[] {
  const week = currentWeek(meso, logs);
  if (week === null) return [];
  const done = doneSessionIds(logs);
  const mine = meso.sessions.filter((s) => s.week === week);
  const lastDone = Math.max(0, ...mine.filter((s) => done.has(s.id)).map((s) => s.day));
  return mine.filter((s) => !done.has(s.id) && s.day < lastDone);
}

/**
 * Start of the current week (UTC Monday 00:00). Weeks carry no dates, so it is anchored on the first
 * real log of the week (the day the user actually started), else the cycle start for week 1, else `now`.
 */
export function weekStartIso(meso: Mesocycle, logs: LoggedSession[], now: string): string {
  const week = currentWeek(meso, logs);
  const ids = new Set(meso.sessions.filter((s) => s.week === week).map((s) => s.id));
  const real = logs.filter((l) => ids.has(l.plannedSessionId) && l.source !== BACKFILL_SOURCE).map((l) => l.date).sort();
  const anchor = real[0] ?? (week === 1 ? meso.createdAt : now);
  const d = new Date(Date.parse(anchor));
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString();
}

/** Imported logs dated in [weekStart, now] that no backfill marker points at yet. Oldest first. */
export function backfillCandidates(allLogs: LoggedSession[], meso: Mesocycle, weekStart: string, now: string): LoggedSession[] {
  const linked = new Set(allLogs.filter((l) => l.source === BACKFILL_SOURCE).map((l) => l.backfillOf));
  return allLogs
    .filter((l) => l.source && l.source !== BACKFILL_SOURCE && l.mesoId !== meso.id)
    .filter((l) => !linked.has(l.id) && l.date >= weekStart && l.date <= now && l.sets.some((s) => !s.warmup))
    .sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
}

/** Exercise ids a log did (working sets). */
export function loggedExercises(log: LoggedSession): string[] {
  return [...new Set(log.sets.filter((s) => !s.warmup).map((s) => s.exerciseId))];
}

/** Exercise overlap between a planned session and a log: 1 per same exercise, 0.5 per same movement. */
export function overlapScore(session: PlannedSession, log: LoggedSession): number {
  const did = loggedExercises(log);
  const used = new Set<string>();
  let score = 0;
  for (const pe of session.exercises) {
    if (did.includes(pe.exerciseId)) { score += 1; used.add(pe.exerciseId); }
  }
  for (const pe of session.exercises) {
    if (did.includes(pe.exerciseId)) continue;
    const mv = getExercise(pe.exerciseId).movement;
    if (mv && did.some((id) => !used.has(id) && getExercise(id).movement === mv && !session.exercises.some((x) => x.exerciseId === id))) score += 0.5;
  }
  return score;
}

export interface BackfillMatch { session: PlannedSession; log: LoggedSession | null; score: number }

/**
 * Best match per session, keeping day order and date order the same: a weighted order-preserving
 * assignment (each log used once, only pairs that share an exercise or movement). Pure and deterministic.
 */
export function matchBackfill(sessions: PlannedSession[], logs: LoggedSession[]): BackfillMatch[] {
  const ss = [...sessions].sort((a, b) => a.day - b.day);
  const n = ss.length;
  const m = logs.length;
  const w = ss.map((s) => logs.map((l) => overlapScore(s, l)));
  // best[i][j]: best total using sessions[i..] and logs[j..]
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const take = w[i][j] > 0 ? w[i][j] + best[i + 1][j + 1] : -1;
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], take);
    }
  }
  const out: BackfillMatch[] = ss.map((session) => ({ session, log: null, score: 0 }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const take = w[i][j] > 0 ? w[i][j] + best[i + 1][j + 1] : -1;
    if (take >= 0 && take === best[i][j]) { out[i] = { session: ss[i], log: logs[j], score: w[i][j] }; i++; j++; }
    else if (best[i + 1][j] === best[i][j]) i++;
    else j++;
  }
  return out;
}

/** Exercises of the imported workout that the planned day does not have. */
export function unmatchedExercises(session: PlannedSession, log: LoggedSession): string[] {
  const planned = new Set(session.exercises.map((e) => e.exerciseId));
  return loggedExercises(log).filter((id) => !planned.has(id));
}

/**
 * The record that marks a planned session done by an imported workout. It has NO sets on purpose: the
 * imported workout already seeded lift states, e1RM and volume, so replay, volume and PRs never see
 * these sets twice. Its id is derived from the session, so doing it twice writes the same record.
 */
export function backfillMarker(meso: Mesocycle, session: PlannedSession, imported: LoggedSession, now: string): LoggedSession {
  return {
    id: `backfill:${meso.id}:${session.id}`, mesoId: meso.id, plannedSessionId: session.id, date: imported.date,
    source: BACKFILL_SOURCE, backfillOf: imported.id, sets: [], updatedAt: now,
  };
}
