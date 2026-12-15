import { getExercise, isCustomId } from './exercises';
import { HOWTO } from './howtoData';
import type { HowToCues } from './howtoData';
import type { MuscleGroup } from './types';

export type { HowToCues };

const MUSCLE_NAME: Record<MuscleGroup, string> = {
  chest: 'Chest', back: 'Back', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps',
  quads: 'Quads', hamstrings: 'Hamstrings', glutes: 'Glutes', calves: 'Calves', core: 'Abs',
};

export interface HowTo extends HowToCues {
  id: string;
  name: string;
  /** Muscles worked most (weight 1). */
  primary: string[];
  /** Muscles that help (weight under 1). */
  secondary: string[];
}

/** Everything the info sheet shows for an exercise. Throws on an unknown id, like `getExercise`. */
export function howToFor(id: string): HowTo {
  const ex = getExercise(id);
  const cues = HOWTO[id] ?? (isCustomId(id) ? { setup: [], execution: [], mistakes: [] } : undefined);
  if (!cues) throw new Error(`No how-to for exercise: ${id}`);
  const names = (primary: boolean) => ex.muscles.filter((m) => (m.weight >= 1) === primary).map((m) => MUSCLE_NAME[m.group]);
  return { id, name: ex.name, ...cues, primary: names(true), secondary: names(false) };
}

/** YouTube search (no hard-coded video ids, so nothing can go dead or be wrong). */
export function watchHowUrl(name: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`how to do ${name} proper form`)}`;
}

/**
 * The "New exercise. See how" prompt shows only when there is no logged history for the exercise.
 * `loggedIds` is null while history is still loading: show nothing until we know.
 */
export function isNewExercise(id: string, loggedIds: ReadonlySet<string> | null): boolean {
  return loggedIds !== null && !loggedIds.has(id);
}
