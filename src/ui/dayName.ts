import { dayDirection, getExercise } from '../engine';
import type { PlannedSession } from '../engine';

/** The one name for a lifting day ("Lower body", "Upper body", "Push", "Pull", "Full body"), from what the session trains. Used everywhere a day is titled. */
export function sessionName(s: Pick<PlannedSession, 'exercises'>): string {
  const lower = s.exercises.filter((e) => getExercise(e.exerciseId).lower).length;
  if (lower === s.exercises.length) return 'Lower body';
  if (lower > 0) return 'Full body';
  const direction = dayDirection(s.exercises.map((e) => e.exerciseId));
  return direction === 'push' ? 'Push' : direction === 'pull' ? 'Pull' : 'Upper body';
}

/** Day number to name for a week's sessions, so calendar chips and titles agree. */
export const dayNames = (sessions: Pick<PlannedSession, 'day' | 'exercises'>[]): Record<number, string> =>
  Object.fromEntries(sessions.map((s) => [s.day, sessionName(s)]));
