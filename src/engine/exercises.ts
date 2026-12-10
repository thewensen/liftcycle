import type { Equipment, Exercise, LoadType, MuscleGroup, Pattern } from './types';

const P = 1;
const S = 0.5;
const m = (...xs: [MuscleGroup, number][]) => xs.map(([group, weight]) => ({ group, weight }));

type Def = Omit<Exercise, 'requires' | 'loadType' | 'pattern'>;
const x = (d: Def, loadType: LoadType, pattern: Pattern, ...requires: Equipment[][]): Exercise =>
  ({ ...d, loadType, pattern, requires });

const BB_RACK: Equipment[] = ['barbell', 'rack'];
const BB_BENCH: Equipment[] = ['barbell', 'rack', 'flat_bench'];

export const EXERCISES: Exercise[] = [
  // Main barbell lifts
  x({ id: 'squat', minLoad: 20, name: 'Back Squat', muscles: m(['quads', P], ['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: true, variation: 'front_squat' }, 'barbell', 'squat', BB_RACK),
  x({ id: 'front_squat', minLoad: 20, name: 'Front Squat', muscles: m(['quads', P], ['glutes', S]), increment: 2.5, lower: true, main: true, variation: 'squat' }, 'barbell', 'squat', BB_RACK),
  x({ id: 'deadlift', minLoad: 20, name: 'Deadlift', muscles: m(['hamstrings', P], ['glutes', P], ['back', S], ['quads', S]), increment: 2.5, lower: true, main: true, variation: 'rdl' }, 'barbell', 'hinge', ['barbell']),
  x({ id: 'bench', minLoad: 20, name: 'Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2.5, lower: false, main: true, variation: 'cg_bench' }, 'barbell', 'h_push', BB_BENCH),
  x({ id: 'cg_bench', minLoad: 20, name: 'Close-Grip Bench Press', muscles: m(['chest', P], ['triceps', P]), increment: 2.5, lower: false, main: true, variation: 'bench' }, 'barbell', 'h_push', BB_BENCH),
  x({ id: 'incline_bench', minLoad: 20, name: 'Incline Bench Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'incline_press' }, 'barbell', 'h_push', ['barbell', 'rack', 'adj_bench'], ['barbell', 'adj_bench']),
  x({ id: 'ohp', minLoad: 20, name: 'Overhead Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_ohp' }, 'barbell', 'v_push', BB_RACK),
  x({ id: 'row', minLoad: 20, name: 'Barbell Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_row' }, 'barbell', 'h_pull', ['barbell']),
  // Accessories
  x({ id: 'rdl', minLoad: 20, name: 'Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2.5, lower: true, main: false }, 'barbell', 'hinge', ['barbell']),
  x({ id: 'leg_press', name: 'Leg Press', muscles: m(['quads', P], ['glutes', S]), increment: 5, lower: true, main: false, variation: 'split_squat' }, 'stack', 'squat', ['machine']),
  x({ id: 'split_squat', name: 'DB Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, variation: 'leg_press' }, 'dumbbell', 'lunge', ['dumbbell']),
  x({ id: 'leg_curl', name: 'Leg Curl', muscles: m(['hamstrings', P]), increment: 2.5, lower: true, main: false, movement: 'leg_curl' }, 'stack', 'isolation', ['machine']),
  x({ id: 'leg_ext', name: 'Leg Extension', muscles: m(['quads', P]), increment: 2.5, lower: true, main: false, movement: 'leg_ext' }, 'stack', 'isolation', ['machine']),
  x({ id: 'hip_thrust', minLoad: 20, name: 'Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: false }, 'barbell', 'hinge', ['barbell', 'flat_bench'], ['barbell', 'adj_bench']),
  x({ id: 'calf_raise', name: 'Calf Raise', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false, movement: 'calf_raise' }, 'stack', 'isolation', ['machine']),
  x({ id: 'pulldown', name: 'Lat Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false }, 'stack', 'v_pull', ['cable'], ['machine']),
  x({ id: 'db_row', name: 'One-Arm DB Row', muscles: m(['back', P], ['biceps', S]), increment: 2, lower: false, main: false, variation: 'pulldown' }, 'dumbbell', 'h_pull', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'incline_db', name: 'Incline DB Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2, lower: false, main: false, movement: 'incline_press' }, 'dumbbell', 'h_push', ['dumbbell', 'adj_bench']),
  x({ id: 'db_ohp', name: 'Seated DB Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2, lower: false, main: false }, 'dumbbell', 'v_push', ['dumbbell']),
  x({ id: 'lateral_raise', name: 'Lateral Raise', muscles: m(['shoulders', P]), increment: 1, lower: false, main: false, movement: 'lateral_raise' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'cable_fly', name: 'Cable Crossover Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['cable']),
  x({ id: 'low_high_fly', name: 'Low-to-High Cable Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['cable']),
  x({ id: 'rope_hammer_curl', name: 'Cable Rope Hammer Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'hammer_curl' }, 'stack', 'isolation', ['cable']),
  x({ id: 'cable_crunch', name: 'Cable Crunch', muscles: m(['core', P]), increment: 2.5, lower: false, main: false, movement: 'crunch' }, 'stack', 'isolation', ['cable']),
  x({ id: 'crunch', name: 'Crunch', muscles: m(['core', P]), increment: 0, lower: false, main: false, movement: 'crunch' }, 'bodyweight', 'isolation', ['bodyweight']),
  x({ id: 'face_pull', name: 'Face Pull', muscles: m(['shoulders', P], ['back', S]), increment: 2.5, lower: false, main: false, movement: 'face_pull' }, 'stack', 'isolation', ['cable']),
  x({ id: 'curl', name: 'DB Curl', muscles: m(['biceps', P]), increment: 1, lower: false, main: false, movement: 'curl' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'pushdown', name: 'Triceps Pushdown', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'pushdown' }, 'stack', 'isolation', ['cable']),
  // Equipment-coverage alternatives (engine 1.1)
  x({ id: 'db_bench', name: 'DB Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2, lower: false, main: false }, 'dumbbell', 'h_push', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'machine_chest', name: 'Machine Chest Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 5, lower: false, main: false }, 'stack', 'h_push', ['machine']),
  x({ id: 'push_up', name: 'Push-up', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'h_push', ['bodyweight']),
  x({ id: 'goblet_squat', name: 'Goblet Squat', muscles: m(['quads', P], ['glutes', S]), increment: 2, lower: true, main: false }, 'dumbbell', 'squat', ['dumbbell']),
  x({ id: 'bw_split_squat', name: 'Bodyweight Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 0, lower: true, main: false }, 'bodyweight', 'lunge', ['bodyweight']),
  x({ id: 'db_rdl', name: 'DB Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2, lower: true, main: false }, 'dumbbell', 'hinge', ['dumbbell']),
  x({ id: 'sl_rdl', name: 'Single-Leg RDL', muscles: m(['hamstrings', P], ['glutes', P]), increment: 0, lower: true, main: false }, 'bodyweight', 'hinge', ['bodyweight']),
  x({ id: 'sl_hip_thrust', name: 'Single-Leg Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 0, lower: true, main: false }, 'bodyweight', 'hinge', ['bodyweight']),
  x({ id: 'db_leg_curl', name: 'DB Leg Curl', muscles: m(['hamstrings', P]), increment: 2, lower: true, main: false, movement: 'leg_curl' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench']),
  x({ id: 'band_leg_curl', name: 'Band Leg Curl', muscles: m(['hamstrings', P]), increment: 0, lower: true, main: false, movement: 'leg_curl' }, 'band', 'isolation', ['band']),
  x({ id: 'db_calf_raise', name: 'DB Calf Raise', muscles: m(['calves', P]), increment: 2, lower: true, main: false, movement: 'calf_raise' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'bw_calf_raise', name: 'Bodyweight Calf Raise', muscles: m(['calves', P]), increment: 0, lower: true, main: false, movement: 'calf_raise' }, 'bodyweight', 'isolation', ['bodyweight']),
  x({ id: 'cable_row', name: 'Seated Cable Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false }, 'stack', 'h_pull', ['cable']),
  x({ id: 'inverted_row', name: 'Inverted Row', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'h_pull', ['barbell', 'rack']),
  x({ id: 'band_row', name: 'Band Row', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false }, 'band', 'h_pull', ['band']),
  x({ id: 'pull_up', name: 'Pull-up', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'v_pull', ['pullup_bar']),
  x({ id: 'chin_up', name: 'Chin-up', muscles: m(['back', P], ['biceps', P]), increment: 0, lower: false, main: false }, 'bodyweight', 'v_pull', ['pullup_bar']),
  x({ id: 'band_pulldown', name: 'Band Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false }, 'band', 'v_pull', ['band']),
  x({ id: 'pike_push_up', name: 'Pike Push-up', muscles: m(['shoulders', P], ['triceps', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'v_push', ['bodyweight']),
  x({ id: 'band_pull_apart', name: 'Band Pull-Apart', muscles: m(['shoulders', P], ['back', S]), increment: 0, lower: false, main: false, movement: 'face_pull' }, 'band', 'isolation', ['band']),
  x({ id: 'band_lateral', name: 'Band Lateral Raise', muscles: m(['shoulders', P]), increment: 0, lower: false, main: false, movement: 'lateral_raise' }, 'band', 'isolation', ['band']),
  x({ id: 'band_curl', name: 'Band Curl', muscles: m(['biceps', P]), increment: 0, lower: false, main: false, movement: 'curl' }, 'band', 'isolation', ['band']),
  x({ id: 'db_triceps_ext', name: 'Overhead DB Triceps Extension', muscles: m(['triceps', P]), increment: 2, lower: false, main: false, movement: 'triceps_ext' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'band_pushdown', name: 'Band Pushdown', muscles: m(['triceps', P]), increment: 0, lower: false, main: false, movement: 'pushdown' }, 'band', 'isolation', ['band']),
  x({ id: 'bench_dip', name: 'Bench Dip', muscles: m(['triceps', P], ['chest', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'isolation', ['flat_bench'], ['adj_bench']),
  // Equipment variants of common accessories (same movement, different kit).
  x({ id: 'cable_lateral', name: 'Cable Lateral Raise', muscles: m(['shoulders', P]), increment: 2.5, lower: false, main: false, movement: 'lateral_raise' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_lateral', name: 'Machine Lateral Raise', muscles: m(['shoulders', P]), increment: 2.5, lower: false, main: false, movement: 'lateral_raise' }, 'stack', 'isolation', ['machine']),
  x({ id: 'cable_curl', name: 'Cable Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'stack', 'isolation', ['cable']),
  x({ id: 'barbell_curl', minLoad: 20, name: 'Barbell Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'barbell', 'isolation', ['barbell']),
  x({ id: 'cable_leg_curl', name: 'Cable Leg Curl', muscles: m(['hamstrings', P]), increment: 2.5, lower: true, main: false, movement: 'leg_curl' }, 'stack', 'isolation', ['cable']),
  x({ id: 'cable_leg_ext', name: 'Cable Leg Extension', muscles: m(['quads', P]), increment: 2.5, lower: true, main: false, movement: 'leg_ext' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_incline', name: 'Incline Machine Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'incline_press' }, 'stack', 'h_push', ['machine']),
  x({ id: 'cable_triceps_ext', name: 'Overhead Cable Triceps Extension', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'triceps_ext' }, 'stack', 'isolation', ['cable']),
  x({ id: 'db_fly', name: 'DB Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 1, lower: false, main: false, movement: 'fly' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'pec_deck', name: 'Pec Deck', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['machine']),
];

const BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));

/** Clamp a load to the exercise's minimum (e.g. the empty bar). Legacy helper; prefer `snapLoad`. */
export function atLeastMin(id: string, load: number): number {
  return Math.max(BY_ID.get(id)?.minLoad ?? 0, load);
}

export function getExercise(id: string): Exercise {
  const e = BY_ID.get(id);
  if (!e) throw new Error(`Unknown exercise: ${id}`);
  return e;
}

export function hasExercise(id: string): boolean {
  return BY_ID.has(id);
}

/** Accessories for directly adding volume to a muscle group, best first (filter by equipment). */
export const ACCESSORY_FOR: Record<MuscleGroup, string[]> = {
  chest: ['incline_db', 'db_bench', 'machine_chest', 'push_up'],
  back: ['pulldown', 'cable_row', 'db_row', 'pull_up', 'band_row', 'band_pulldown'],
  shoulders: ['lateral_raise', 'band_lateral', 'pike_push_up'],
  biceps: ['curl', 'band_curl', 'chin_up'],
  triceps: ['pushdown', 'db_triceps_ext', 'band_pushdown', 'bench_dip'],
  quads: ['leg_ext', 'split_squat', 'goblet_squat', 'bw_split_squat'],
  hamstrings: ['leg_curl', 'db_leg_curl', 'band_leg_curl', 'db_rdl', 'sl_rdl'],
  glutes: ['hip_thrust', 'sl_hip_thrust'],
  calves: ['calf_raise', 'db_calf_raise', 'bw_calf_raise'],
  core: ['cable_crunch', 'crunch'], // not volume-tracked, so never added by the review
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
