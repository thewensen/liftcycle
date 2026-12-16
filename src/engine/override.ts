// Per-exercise overrides: the user fixes sets and/or rep range for one exercise on the sessions not yet done.
// The change is written into the stored plan (PlannedExercise + `pinned`), so replay and merge read the same plan.
import { maxSetsFor } from './volume';
import { doneSessionIds } from './backfill';
import type { LoggedSession, Mesocycle } from './types';

export interface ExerciseOverride {
  sets?: number;
  repMin?: number;
  repMax?: number;
}

export type OverrideResult = { ok: true; meso: Mesocycle; changed: number } | { ok: false; reason: string };

const MIN_WIDTH = 2;
const HEAVY_HINGE_MAX_REPS = 6;

export function applyExerciseOverride(
  meso: Mesocycle, logs: LoggedSession[], exerciseId: string, o: ExerciseOverride, now: string,
): OverrideResult {
  const { sets, repMin, repMax } = o;
  if ([sets, repMin, repMax].some((n) => n !== undefined && !Number.isInteger(n))) return { ok: false, reason: 'Use whole numbers.' };
  if ((repMin === undefined) !== (repMax === undefined)) return { ok: false, reason: 'Set both ends of the rep range.' };
  if (sets !== undefined && (sets < 1 || sets > maxSetsFor(exerciseId) + 2)) return { ok: false, reason: `Sets must be 1 to ${maxSetsFor(exerciseId) + 2}.` };
  if (repMin !== undefined && repMax !== undefined) {
    if (repMin < 1 || repMax > 30 || repMax - repMin < MIN_WIDTH) return { ok: false, reason: 'Reps must be 1 to 30, at least 2 wide.' };
    if (exerciseId === 'deadlift' && repMax > HEAVY_HINGE_MAX_REPS) return { ok: false, reason: 'Deadlifts stay at 6 reps or fewer.' };
  }
  const done = doneSessionIds(logs);
  let changed = 0;
  const sessions = meso.sessions.map((s) => {
    if (done.has(s.id)) return s;
    let hit = false;
    const exercises = s.exercises.map((e) => {
      if (e.exerciseId !== exerciseId) return e;
      hit = true;
      const pinned = { ...e.pinned };
      const next = { ...e };
      if (sets !== undefined) { next.sets = sets; pinned.sets = true; }
      if (repMin !== undefined && repMax !== undefined) { next.repMin = repMin; next.repMax = repMax; delete next.reps; pinned.reps = true; }
      return { ...next, pinned };
    });
    if (hit) changed += 1;
    return hit ? { ...s, exercises } : s;
  });
  if (!changed) return { ok: false, reason: 'This exercise has no sessions left to change.' };
  return { ok: true, changed, meso: { ...meso, sessions, updatedAt: now } };
}
