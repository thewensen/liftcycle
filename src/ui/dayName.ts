import { getExercise } from '../engine';
import type { PlannedSession } from '../engine';

/** The one name for a lifting day ("Lower body", "Upper body", "Full body"), from what the session trains. Used everywhere a day is titled. */
export function sessionName(s: Pick<PlannedSession, 'exercises'>): string {
  const lower = s.exercises.filter((e) => getExercise(e.exerciseId).lower).length;
  return lower === s.exercises.length ? 'Lower body' : lower === 0 ? 'Upper body' : 'Full body';
}

/** Day number to name for a week's sessions, so calendar chips and titles agree. */
export const dayNames = (sessions: Pick<PlannedSession, 'day' | 'exercises'>[]): Record<number, string> =>
  Object.fromEntries(sessions.map((s) => [s.day, sessionName(s)]));
