import type { Exercise, MuscleGroup } from './types';

const P = 1;
const S = 0.5;
const m = (...xs: [MuscleGroup, number][]) => xs.map(([group, weight]) => ({ group, weight }));

export const EXERCISES: Exercise[] = [
  { id: 'squat', minLoad: 20, name: 'Back Squat', muscles: m(['quads', P], ['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: true, variation: 'front_squat' },
  { id: 'front_squat', minLoad: 20, name: 'Front Squat', muscles: m(['quads', P], ['glutes', S]), increment: 2.5, lower: true, main: true, variation: 'squat' },
  { id: 'deadlift', minLoad: 20, name: 'Deadlift', muscles: m(['hamstrings', P], ['glutes', P], ['back', S], ['quads', S]), increment: 2.5, lower: true, main: true, variation: 'rdl' },
  { id: 'bench', minLoad: 20, name: 'Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2.5, lower: false, main: true, variation: 'cg_bench' },
  { id: 'cg_bench', minLoad: 20, name: 'Close-Grip Bench Press', muscles: m(['chest', P], ['triceps', P]), increment: 2.5, lower: false, main: true, variation: 'bench' },
  { id: 'ohp', minLoad: 20, name: 'Overhead Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_ohp' },
  { id: 'row', minLoad: 20, name: 'Barbell Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_row' },
  { id: 'rdl', minLoad: 20, name: 'Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2.5, lower: true, main: false },
  { id: 'leg_press', name: 'Leg Press', muscles: m(['quads', P], ['glutes', S]), increment: 5, lower: true, main: false, variation: 'split_squat' },
  { id: 'split_squat', name: 'DB Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, variation: 'leg_press' },
  { id: 'leg_curl', name: 'Leg Curl', muscles: m(['hamstrings', P]), increment: 2.5, lower: true, main: false },
  { id: 'leg_ext', name: 'Leg Extension', muscles: m(['quads', P]), increment: 2.5, lower: true, main: false },
  { id: 'hip_thrust', minLoad: 20, name: 'Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: false },
  { id: 'calf_raise', name: 'Calf Raise', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false },
  { id: 'pulldown', name: 'Lat Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false },
  { id: 'db_row', name: 'One-Arm DB Row', muscles: m(['back', P], ['biceps', S]), increment: 2, lower: false, main: false, variation: 'pulldown' },
  { id: 'incline_db', name: 'Incline DB Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2, lower: false, main: false },
  { id: 'db_ohp', name: 'Seated DB Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2, lower: false, main: false },
  { id: 'lateral_raise', name: 'Lateral Raise', muscles: m(['shoulders', P]), increment: 1, lower: false, main: false },
  { id: 'face_pull', name: 'Face Pull', muscles: m(['shoulders', P], ['back', S]), increment: 2.5, lower: false, main: false },
  { id: 'curl', name: 'DB Curl', muscles: m(['biceps', P]), increment: 1, lower: false, main: false },
  { id: 'pushdown', name: 'Triceps Pushdown', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false },
];

const BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));

/** Clamp a load to the exercise's minimum (e.g. the empty bar). */
export function atLeastMin(id: string, load: number): number {
  return Math.max(BY_ID.get(id)?.minLoad ?? 0, load);
}

export function getExercise(id: string): Exercise {
  const e = BY_ID.get(id);
  if (!e) throw new Error(`Unknown exercise: ${id}`);
  return e;
}

/** Preferred accessory for directly adding volume to a muscle group. */
export const ACCESSORY_FOR: Record<MuscleGroup, string> = {
  chest: 'incline_db',
  back: 'pulldown',
  shoulders: 'lateral_raise',
  biceps: 'curl',
  triceps: 'pushdown',
  quads: 'leg_ext',
  hamstrings: 'leg_curl',
  glutes: 'hip_thrust',
  calves: 'calf_raise',
};

export const MAIN_LIFTS = ['squat', 'deadlift', 'bench', 'ohp', 'row'] as const;

export const ALL_GROUPS: MuscleGroup[] = [
  'chest', 'back', 'shoulders', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves',
];

/** Antagonist / paired groups checked for balance. */
export const PAIRS: [MuscleGroup, MuscleGroup][] = [
  ['chest', 'back'],
  ['quads', 'hamstrings'],
  ['biceps', 'triceps'],
];
