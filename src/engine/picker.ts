import { customExerciseIds, EXERCISES, getExercise } from './exercises';
import type { Equipment, Exercise, MuscleGroup, Pattern } from './types';

export interface LibraryFilter {
  /** Case-insensitive; every word must appear in the name. */
  query?: string;
  /** Any muscle the exercise trains (primary or secondary). */
  muscle?: MuscleGroup;
  /** Equipment the exercise can use (any of its alternative setups). */
  equipment?: Equipment;
  /** Movement pattern (squat, hinge, pushes, pulls, lunge, isolation). */
  pattern?: Pattern;
  /** Ids to leave out (the exercise being replaced, ones already in the session). */
  exclude?: string[];
}

/** Library exercises (then the user's own, not archived) matching every filter set, in library order. The swap sheet's "Choose any exercise" list. */
export function searchLibrary(f: LibraryFilter = {}): Exercise[] {
  const words = (f.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return [...EXERCISES, ...customExerciseIds().map(getExercise)].filter((e) => {
    if (f.exclude?.includes(e.id)) return false;
    if (f.muscle && !e.muscles.some((m) => m.group === f.muscle)) return false;
    if (f.pattern && e.pattern !== f.pattern) return false;
    if (f.equipment && !e.requires.some((g) => g.includes(f.equipment!))) return false;
    const name = e.name.toLowerCase();
    return words.every((w) => name.includes(w));
  });
}
