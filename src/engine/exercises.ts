import type { CustomExercise, Equipment, Exercise, LoadType, MuscleGroup, Pattern } from './types';

const P = 1;
const S = 0.5;
const m = (...xs: [MuscleGroup, number][]) => xs.map(([group, weight]) => ({ group, weight }));

type Def = Omit<Exercise, 'requires' | 'loadType' | 'pattern'>;
const x = (d: Def, loadType: LoadType, pattern: Pattern, ...requires: Equipment[][]): Exercise =>
  ({ ...d, loadType, pattern, requires });

const BB_RACK: Equipment[] = ['barbell', 'rack'];
const BB_BENCH: Equipment[] = ['barbell', 'rack', 'flat_bench'];
const SMITH: Equipment[] = ['smith'];
const SMITH_BENCH: Equipment[] = ['smith', 'flat_bench'];

/**
 * The exercise library. Ids are stable (history, plans and backups refer to them): never rename or
 * reuse one. `movement` groups the same movement on different kit, and `substitute` tries that group
 * first. Barbell- and Smith-loaded lifts use loadType 'barbell' (plates on a bar), so they stay under
 * the strict progression caps even when they are single-joint.
 */
export const EXERCISES: Exercise[] = [
  // ---- Main barbell lifts ----
  x({ id: 'squat', minLoad: 20, name: 'Back Squat', muscles: m(['quads', P], ['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: true, variation: 'front_squat', movement: 'squat' }, 'barbell', 'squat', BB_RACK),
  x({ id: 'front_squat', minLoad: 20, name: 'Front Squat', muscles: m(['quads', P], ['glutes', S]), increment: 2.5, lower: true, main: true, variation: 'squat' }, 'barbell', 'squat', BB_RACK),
  x({ id: 'deadlift', minLoad: 20, name: 'Deadlift', muscles: m(['hamstrings', P], ['glutes', P], ['back', S], ['quads', S]), increment: 2.5, lower: true, main: true, variation: 'rdl', movement: 'deadlift' }, 'barbell', 'hinge', ['barbell']),
  x({ id: 'bench', minLoad: 20, name: 'Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2.5, lower: false, main: true, variation: 'cg_bench', movement: 'bench' }, 'barbell', 'h_push', BB_BENCH),
  x({ id: 'cg_bench', minLoad: 20, name: 'Close-Grip Bench Press', muscles: m(['chest', P], ['triceps', P]), increment: 2.5, lower: false, main: true, variation: 'bench' }, 'barbell', 'h_push', BB_BENCH),
  x({ id: 'incline_bench', minLoad: 20, name: 'Incline Bench Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'incline_press' }, 'barbell', 'h_push', ['barbell', 'rack', 'adj_bench'], ['barbell', 'adj_bench']),
  x({ id: 'ohp', minLoad: 20, name: 'Overhead Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_ohp', movement: 'ohp' }, 'barbell', 'v_push', BB_RACK),
  x({ id: 'row', minLoad: 20, name: 'Barbell Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: true, variation: 'db_row', movement: 'row' }, 'barbell', 'h_pull', ['barbell']),
  // ---- Smith machine and hex bar versions of the main lifts (strictly capped like the barbell) ----
  x({ id: 'smith_squat', minLoad: 20, name: 'Smith Machine Squat', muscles: m(['quads', P], ['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: true, movement: 'squat' }, 'barbell', 'squat', SMITH),
  x({ id: 'smith_bench', minLoad: 20, name: 'Smith Machine Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2.5, lower: false, main: true, movement: 'bench' }, 'barbell', 'h_push', SMITH_BENCH),
  x({ id: 'smith_ohp', minLoad: 20, name: 'Smith Machine Shoulder Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2.5, lower: false, main: true, movement: 'ohp' }, 'barbell', 'v_push', SMITH),
  x({ id: 'smith_row', minLoad: 20, name: 'Smith Machine Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: true, movement: 'row' }, 'barbell', 'h_pull', SMITH),
  x({ id: 'hex_deadlift', minLoad: 20, name: 'Hex Bar Deadlift', muscles: m(['quads', P], ['glutes', P], ['hamstrings', P], ['back', S]), increment: 2.5, lower: true, main: true, movement: 'deadlift' }, 'barbell', 'hinge', ['hex_bar']),
  // ---- Squat pattern accessories ----
  x({ id: 'leg_press', name: 'Leg Press', muscles: m(['quads', P], ['glutes', S]), increment: 5, lower: true, main: false, variation: 'split_squat', movement: 'squat_acc' }, 'stack', 'squat', ['m_leg_press']),
  x({ id: 'hack_squat', name: 'Hack Squat', muscles: m(['quads', P], ['glutes', S]), increment: 5, lower: true, main: false, movement: 'squat_acc' }, 'stack', 'squat', ['m_hack_squat']),
  x({ id: 'goblet_squat', name: 'Goblet Squat', muscles: m(['quads', P], ['glutes', S]), increment: 2, lower: true, main: false, movement: 'squat_acc' }, 'dumbbell', 'squat', ['dumbbell']),
  x({ id: 'kb_goblet_squat', name: 'Kettlebell Goblet Squat', muscles: m(['quads', P], ['glutes', S]), increment: 4, lower: true, main: false, movement: 'squat_acc' }, 'kettlebell', 'squat', ['kettlebell']),
  // ---- Lunge and split squat ----
  x({ id: 'split_squat', name: 'DB Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, variation: 'leg_press', movement: 'split_squat' }, 'dumbbell', 'lunge', ['dumbbell']),
  x({ id: 'bulgarian_split_squat', name: 'DB Bulgarian Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, movement: 'split_squat' }, 'dumbbell', 'lunge', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'db_lunge', name: 'DB Walking Lunge', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, movement: 'split_squat' }, 'dumbbell', 'lunge', ['dumbbell']),
  x({ id: 'db_step_up', name: 'DB Step-up', muscles: m(['quads', P], ['glutes', P]), increment: 2, lower: true, main: false, movement: 'split_squat' }, 'dumbbell', 'lunge', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'smith_split_squat', minLoad: 20, name: 'Smith Machine Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'split_squat' }, 'barbell', 'lunge', SMITH),
  x({ id: 'barbell_lunge', minLoad: 20, name: 'Barbell Lunge', muscles: m(['quads', P], ['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'split_squat' }, 'barbell', 'lunge', BB_RACK),
  x({ id: 'bw_split_squat', name: 'Bodyweight Split Squat', muscles: m(['quads', P], ['glutes', P]), increment: 0, lower: true, main: false, movement: 'split_squat' }, 'bodyweight', 'lunge', ['bodyweight']),
  // ---- Quads isolation ----
  x({ id: 'leg_ext', name: 'Leg Extension', muscles: m(['quads', P]), increment: 2.5, lower: true, main: false, movement: 'leg_ext' }, 'stack', 'isolation', ['m_leg_ext']),
  x({ id: 'cable_leg_ext', name: 'Cable Leg Extension', muscles: m(['quads', P]), increment: 2.5, lower: true, main: false, movement: 'leg_ext' }, 'stack', 'isolation', ['cable']),
  // ---- Hinge and hamstrings ----
  x({ id: 'rdl', minLoad: 20, name: 'Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'rdl' }, 'barbell', 'hinge', ['barbell']),
  x({ id: 'smith_rdl', minLoad: 20, name: 'Smith Machine Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'rdl' }, 'barbell', 'hinge', SMITH),
  x({ id: 'db_rdl', name: 'DB Romanian Deadlift', muscles: m(['hamstrings', P], ['glutes', P]), increment: 2, lower: true, main: false, movement: 'rdl' }, 'dumbbell', 'hinge', ['dumbbell']),
  x({ id: 'sl_rdl', name: 'Single-Leg RDL', muscles: m(['hamstrings', P], ['glutes', P]), increment: 0, lower: true, main: false, movement: 'rdl' }, 'bodyweight', 'hinge', ['bodyweight']),
  x({ id: 'good_morning', minLoad: 20, name: 'Good Morning', muscles: m(['hamstrings', P], ['glutes', P], ['back', S]), increment: 2.5, lower: true, main: false }, 'barbell', 'hinge', BB_RACK, ['barbell', 'smith']),
  x({ id: 'back_extension', name: 'Back Extension', muscles: m(['glutes', P], ['hamstrings', P], ['back', S]), increment: 0, lower: true, main: false }, 'bodyweight', 'hinge', ['m_back_ext']),
  x({ id: 'kb_swing', name: 'Kettlebell Swing', muscles: m(['glutes', P], ['hamstrings', P]), increment: 4, lower: true, main: false }, 'kettlebell', 'hinge', ['kettlebell']),
  x({ id: 'cable_pull_through', name: 'Cable Pull-Through', muscles: m(['glutes', P], ['hamstrings', P]), increment: 2.5, lower: true, main: false }, 'stack', 'hinge', ['cable']),
  x({ id: 'leg_curl', name: 'Leg Curl', muscles: m(['hamstrings', P]), increment: 2.5, lower: true, main: false, movement: 'leg_curl' }, 'stack', 'isolation', ['m_leg_curl']),
  x({ id: 'cable_leg_curl', name: 'Cable Leg Curl', muscles: m(['hamstrings', P]), increment: 2.5, lower: true, main: false, movement: 'leg_curl' }, 'stack', 'isolation', ['cable']),
  x({ id: 'db_leg_curl', name: 'DB Leg Curl', muscles: m(['hamstrings', P]), increment: 2, lower: true, main: false, movement: 'leg_curl' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench']),
  x({ id: 'band_leg_curl', name: 'Band Leg Curl', muscles: m(['hamstrings', P]), increment: 0, lower: true, main: false, movement: 'leg_curl' }, 'band', 'isolation', ['band']),
  // ---- Glutes ----
  x({ id: 'hip_thrust', minLoad: 20, name: 'Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: false, movement: 'hip_thrust' }, 'barbell', 'hinge', ['barbell', 'flat_bench'], ['barbell', 'adj_bench']),
  x({ id: 'smith_hip_thrust', minLoad: 20, name: 'Smith Machine Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2.5, lower: true, main: false, movement: 'hip_thrust' }, 'barbell', 'hinge', SMITH_BENCH, ['smith', 'adj_bench']),
  x({ id: 'machine_hip_thrust', name: 'Machine Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 5, lower: true, main: false, movement: 'hip_thrust' }, 'stack', 'hinge', ['m_hip_thrust']),
  x({ id: 'db_hip_thrust', name: 'DB Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2, lower: true, main: false, movement: 'hip_thrust' }, 'dumbbell', 'hinge', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'db_glute_bridge', name: 'DB Glute Bridge', muscles: m(['glutes', P], ['hamstrings', S]), increment: 2, lower: true, main: false, movement: 'hip_thrust' }, 'dumbbell', 'hinge', ['dumbbell']),
  x({ id: 'glute_bridge', name: 'Glute Bridge', muscles: m(['glutes', P], ['hamstrings', S]), increment: 0, lower: true, main: false, movement: 'hip_thrust' }, 'bodyweight', 'hinge', ['bodyweight']),
  x({ id: 'sl_hip_thrust', name: 'Single-Leg Hip Thrust', muscles: m(['glutes', P], ['hamstrings', S]), increment: 0, lower: true, main: false, movement: 'hip_thrust' }, 'bodyweight', 'hinge', ['bodyweight']),
  x({ id: 'hip_abduction', name: 'Hip Abduction Machine', muscles: m(['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'hip_abduction' }, 'stack', 'isolation', ['m_abductor']),
  x({ id: 'cable_kickback', name: 'Cable Glute Kickback', muscles: m(['glutes', P]), increment: 2.5, lower: true, main: false, movement: 'hip_abduction' }, 'stack', 'isolation', ['cable']),
  x({ id: 'band_hip_abduction', name: 'Band Hip Abduction', muscles: m(['glutes', P]), increment: 0, lower: true, main: false, movement: 'hip_abduction' }, 'band', 'isolation', ['band']),
  // ---- Calves: same movement on every kind of kit, loaded before bodyweight ----
  x({ id: 'calf_raise', name: 'Standing Calf Raise Machine', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false, movement: 'calf_raise' }, 'stack', 'isolation', ['m_calf']),
  x({ id: 'seated_calf_raise', name: 'Seated Calf Raise Machine', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false, movement: 'calf_raise' }, 'stack', 'isolation', ['m_seated_calf']),
  x({ id: 'leg_press_calf', name: 'Leg Press Calf Raise', muscles: m(['calves', P]), increment: 5, lower: true, main: false, movement: 'calf_raise' }, 'stack', 'isolation', ['m_leg_press']),
  x({ id: 'smith_calf_raise', minLoad: 20, name: 'Smith Machine Calf Raise', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false, movement: 'calf_raise' }, 'barbell', 'isolation', SMITH),
  x({ id: 'barbell_calf_raise', minLoad: 20, name: 'Barbell Calf Raise', muscles: m(['calves', P]), increment: 2.5, lower: true, main: false, movement: 'calf_raise' }, 'barbell', 'isolation', BB_RACK),
  x({ id: 'db_calf_raise', name: 'DB Calf Raise', muscles: m(['calves', P]), increment: 2, lower: true, main: false, movement: 'calf_raise' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'db_seated_calf_raise', name: 'DB Seated Calf Raise', muscles: m(['calves', P]), increment: 2, lower: true, main: false, movement: 'calf_raise' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'bw_calf_raise', name: 'Bodyweight Calf Raise', muscles: m(['calves', P]), increment: 0, lower: true, main: false, movement: 'calf_raise' }, 'bodyweight', 'isolation', ['bodyweight']),
  // ---- Horizontal push ----
  x({ id: 'db_bench', name: 'DB Bench Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2, lower: false, main: false, movement: 'chest_press' }, 'dumbbell', 'h_push', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'machine_chest', name: 'Machine Chest Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 5, lower: false, main: false, movement: 'chest_press' }, 'stack', 'h_push', ['m_chest_press']),
  x({ id: 'cable_chest_press', name: 'Cable Chest Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'chest_press' }, 'stack', 'h_push', ['cable']),
  x({ id: 'db_floor_press', name: 'DB Floor Press', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 2, lower: false, main: false, movement: 'chest_press' }, 'dumbbell', 'h_push', ['dumbbell']),
  x({ id: 'push_up', name: 'Push-up', muscles: m(['chest', P], ['triceps', S], ['shoulders', S]), increment: 0, lower: false, main: false, movement: 'chest_press' }, 'bodyweight', 'h_push', ['bodyweight']),
  x({ id: 'incline_db', name: 'Incline DB Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2, lower: false, main: false, movement: 'incline_press' }, 'dumbbell', 'h_push', ['dumbbell', 'adj_bench']),
  x({ id: 'smith_incline', minLoad: 20, name: 'Smith Machine Incline Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'incline_press' }, 'barbell', 'h_push', ['smith', 'adj_bench']),
  x({ id: 'machine_incline', name: 'Incline Machine Press', muscles: m(['chest', P], ['shoulders', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'incline_press' }, 'stack', 'h_push', ['m_incline_press']),
  x({ id: 'dip', name: 'Dip', muscles: m(['chest', P], ['triceps', P], ['shoulders', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'h_push', ['dip_station']),
  // ---- Chest isolation ----
  x({ id: 'cable_fly', name: 'Cable Crossover Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['cable']),
  x({ id: 'low_high_fly', name: 'Low-to-High Cable Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['cable']),
  x({ id: 'pec_deck', name: 'Pec Deck', muscles: m(['chest', P], ['shoulders', S]), increment: 2.5, lower: false, main: false, movement: 'fly' }, 'stack', 'isolation', ['m_pec_deck']),
  x({ id: 'db_fly', name: 'DB Fly', muscles: m(['chest', P], ['shoulders', S]), increment: 1, lower: false, main: false, movement: 'fly' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  // ---- Vertical push ----
  x({ id: 'db_ohp', name: 'Seated DB Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 2, lower: false, main: false, movement: 'shoulder_press' }, 'dumbbell', 'v_push', ['dumbbell']),
  x({ id: 'machine_shoulder_press', name: 'Machine Shoulder Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 5, lower: false, main: false, movement: 'shoulder_press' }, 'stack', 'v_push', ['m_shoulder_press']),
  x({ id: 'landmine_press', minLoad: 20, name: 'Landmine Press', muscles: m(['shoulders', P], ['chest', S], ['triceps', S]), increment: 2.5, lower: false, main: false, movement: 'shoulder_press' }, 'barbell', 'v_push', ['barbell', 'landmine']),
  x({ id: 'kb_press', name: 'Kettlebell Press', muscles: m(['shoulders', P], ['triceps', S]), increment: 4, lower: false, main: false, movement: 'shoulder_press' }, 'kettlebell', 'v_push', ['kettlebell']),
  x({ id: 'pike_push_up', name: 'Pike Push-up', muscles: m(['shoulders', P], ['triceps', S]), increment: 0, lower: false, main: false, movement: 'shoulder_press' }, 'bodyweight', 'v_push', ['bodyweight']),
  // ---- Shoulder isolation ----
  x({ id: 'lateral_raise', name: 'Lateral Raise', muscles: m(['shoulders', P]), increment: 1, lower: false, main: false, movement: 'lateral_raise' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'cable_lateral', name: 'Cable Lateral Raise', muscles: m(['shoulders', P]), increment: 2.5, lower: false, main: false, movement: 'lateral_raise' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_lateral', name: 'Machine Lateral Raise', muscles: m(['shoulders', P]), increment: 2.5, lower: false, main: false, movement: 'lateral_raise' }, 'stack', 'isolation', ['m_lateral']),
  x({ id: 'band_lateral', name: 'Band Lateral Raise', muscles: m(['shoulders', P]), increment: 0, lower: false, main: false, movement: 'lateral_raise' }, 'band', 'isolation', ['band']),
  x({ id: 'db_rear_delt_fly', name: 'DB Rear Delt Fly', muscles: m(['shoulders', P], ['back', S]), increment: 1, lower: false, main: false, movement: 'rear_delt' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'machine_rear_delt', name: 'Reverse Pec Deck', muscles: m(['shoulders', P], ['back', S]), increment: 2.5, lower: false, main: false, movement: 'rear_delt' }, 'stack', 'isolation', ['m_pec_deck']),
  x({ id: 'face_pull', name: 'Face Pull', muscles: m(['shoulders', P], ['back', S]), increment: 2.5, lower: false, main: false, movement: 'face_pull' }, 'stack', 'isolation', ['cable']),
  x({ id: 'band_pull_apart', name: 'Band Pull-Apart', muscles: m(['shoulders', P], ['back', S]), increment: 0, lower: false, main: false, movement: 'face_pull' }, 'band', 'isolation', ['band']),
  // ---- Vertical pull ----
  x({ id: 'pulldown', name: 'Lat Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false, movement: 'pulldown' }, 'stack', 'v_pull', ['cable'], ['m_lat_pulldown']),
  x({ id: 'neutral_pulldown', name: 'Close-Grip Lat Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false, movement: 'pulldown' }, 'stack', 'v_pull', ['cable'], ['m_lat_pulldown']),
  x({ id: 'pull_up', name: 'Pull-up', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false, movement: 'pulldown' }, 'bodyweight', 'v_pull', ['pullup_bar']),
  x({ id: 'chin_up', name: 'Chin-up', muscles: m(['back', P], ['biceps', P]), increment: 0, lower: false, main: false, movement: 'pulldown' }, 'bodyweight', 'v_pull', ['pullup_bar']),
  x({ id: 'band_pulldown', name: 'Band Pulldown', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false, movement: 'pulldown' }, 'band', 'v_pull', ['band']),
  x({ id: 'straight_arm_pulldown', name: 'Straight-Arm Pulldown', muscles: m(['back', P]), increment: 2.5, lower: false, main: false }, 'stack', 'isolation', ['cable']),
  // ---- Horizontal pull accessories ----
  x({ id: 'cable_row', name: 'Seated Cable Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false, movement: 'row_acc' }, 'stack', 'h_pull', ['cable']),
  x({ id: 'machine_row', name: 'Seated Machine Row', muscles: m(['back', P], ['biceps', S]), increment: 5, lower: false, main: false, movement: 'row_acc' }, 'stack', 'h_pull', ['m_row']),
  x({ id: 'db_row', name: 'One-Arm DB Row', muscles: m(['back', P], ['biceps', S]), increment: 2, lower: false, main: false, variation: 'pulldown', movement: 'row_acc' }, 'dumbbell', 'h_pull', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'db_bent_row', name: 'Bent-Over DB Row', muscles: m(['back', P], ['biceps', S]), increment: 2, lower: false, main: false, movement: 'row_acc' }, 'dumbbell', 'h_pull', ['dumbbell']),
  x({ id: 'cs_db_row', name: 'Chest-Supported DB Row', muscles: m(['back', P], ['biceps', S]), increment: 2, lower: false, main: false, movement: 'row_acc' }, 'dumbbell', 'h_pull', ['dumbbell', 'adj_bench']),
  x({ id: 'landmine_row', minLoad: 20, name: 'Landmine T-Bar Row', muscles: m(['back', P], ['biceps', S]), increment: 2.5, lower: false, main: false, movement: 'row_acc' }, 'barbell', 'h_pull', ['barbell', 'landmine']),
  x({ id: 'inverted_row', name: 'Inverted Row', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false, movement: 'row_acc' }, 'bodyweight', 'h_pull', ['barbell', 'rack'], ['smith']),
  x({ id: 'band_row', name: 'Band Row', muscles: m(['back', P], ['biceps', S]), increment: 0, lower: false, main: false, movement: 'row_acc' }, 'band', 'h_pull', ['band']),
  x({ id: 'db_shrug', name: 'DB Shrug', muscles: m(['back', P]), increment: 2, lower: false, main: false, movement: 'shrug' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'barbell_shrug', minLoad: 20, name: 'Barbell Shrug', muscles: m(['back', P]), increment: 2.5, lower: false, main: false, movement: 'shrug' }, 'barbell', 'isolation', ['barbell'], ['smith']),
  // ---- Biceps ----
  x({ id: 'curl', name: 'DB Curl', muscles: m(['biceps', P]), increment: 1, lower: false, main: false, movement: 'curl' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'incline_db_curl', name: 'Incline DB Curl', muscles: m(['biceps', P]), increment: 1, lower: false, main: false, movement: 'curl' }, 'dumbbell', 'isolation', ['dumbbell', 'adj_bench']),
  x({ id: 'cable_curl', name: 'Cable Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_curl', name: 'Machine Biceps Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'stack', 'isolation', ['m_curl']),
  x({ id: 'ez_curl', minLoad: 20, name: 'EZ-Bar Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'barbell', 'isolation', ['ez_bar']),
  x({ id: 'barbell_curl', minLoad: 20, name: 'Barbell Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'curl' }, 'barbell', 'isolation', ['barbell']),
  x({ id: 'band_curl', name: 'Band Curl', muscles: m(['biceps', P]), increment: 0, lower: false, main: false, movement: 'curl' }, 'band', 'isolation', ['band']),
  x({ id: 'db_hammer_curl', name: 'DB Hammer Curl', muscles: m(['biceps', P]), increment: 1, lower: false, main: false, movement: 'hammer_curl' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'rope_hammer_curl', name: 'Cable Rope Hammer Curl', muscles: m(['biceps', P]), increment: 2.5, lower: false, main: false, movement: 'hammer_curl' }, 'stack', 'isolation', ['cable']),
  // ---- Triceps ----
  x({ id: 'pushdown', name: 'Triceps Pushdown', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'pushdown' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_triceps_ext', name: 'Machine Triceps Extension', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'pushdown' }, 'stack', 'isolation', ['m_triceps']),
  x({ id: 'band_pushdown', name: 'Band Pushdown', muscles: m(['triceps', P]), increment: 0, lower: false, main: false, movement: 'pushdown' }, 'band', 'isolation', ['band']),
  x({ id: 'db_triceps_ext', name: 'Overhead DB Triceps Extension', muscles: m(['triceps', P]), increment: 2, lower: false, main: false, movement: 'triceps_ext' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'cable_triceps_ext', name: 'Overhead Cable Triceps Extension', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'triceps_ext' }, 'stack', 'isolation', ['cable']),
  x({ id: 'skull_crusher', minLoad: 20, name: 'Skull Crusher', muscles: m(['triceps', P]), increment: 2.5, lower: false, main: false, movement: 'triceps_ext' }, 'barbell', 'isolation', ['ez_bar', 'flat_bench'], ['barbell', 'flat_bench']),
  x({ id: 'db_skull_crusher', name: 'DB Skull Crusher', muscles: m(['triceps', P]), increment: 1, lower: false, main: false, movement: 'triceps_ext' }, 'dumbbell', 'isolation', ['dumbbell', 'flat_bench'], ['dumbbell', 'adj_bench']),
  x({ id: 'bench_dip', name: 'Bench Dip', muscles: m(['triceps', P], ['chest', S]), increment: 0, lower: false, main: false }, 'bodyweight', 'isolation', ['flat_bench'], ['adj_bench']),
  // ---- Core (not volume-tracked) ----
  x({ id: 'cable_crunch', name: 'Cable Crunch', muscles: m(['core', P]), increment: 2.5, lower: false, main: false, movement: 'crunch' }, 'stack', 'isolation', ['cable']),
  x({ id: 'machine_crunch', name: 'Machine Crunch', muscles: m(['core', P]), increment: 2.5, lower: false, main: false, movement: 'crunch' }, 'stack', 'isolation', ['m_ab']),
  x({ id: 'weighted_crunch', name: 'Weighted Crunch', muscles: m(['core', P]), increment: 2, lower: false, main: false, movement: 'crunch' }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'crunch', name: 'Crunch', muscles: m(['core', P]), increment: 0, lower: false, main: false, movement: 'crunch' }, 'bodyweight', 'isolation', ['bodyweight']),
  x({ id: 'hanging_leg_raise', name: 'Hanging Leg Raise', muscles: m(['core', P]), increment: 0, lower: false, main: false, movement: 'leg_raise' }, 'bodyweight', 'isolation', ['pullup_bar'], ['dip_station']),
  x({ id: 'lying_leg_raise', name: 'Lying Leg Raise', muscles: m(['core', P]), increment: 0, lower: false, main: false, movement: 'leg_raise' }, 'bodyweight', 'isolation', ['bodyweight']),
  x({ id: 'db_side_bend', name: 'DB Side Bend', muscles: m(['core', P]), increment: 2, lower: false, main: false }, 'dumbbell', 'isolation', ['dumbbell']),
  x({ id: 'landmine_twist', minLoad: 20, name: 'Landmine Twist', muscles: m(['core', P]), increment: 2.5, lower: false, main: false }, 'barbell', 'isolation', ['barbell', 'landmine']),
];

const BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));

/**
 * User-made exercises (schema v7), registered by the data layer when they load or change. Kept apart from
 * the library: library tests (cues, relations, reachability) cover `EXERCISES` only. Tests reset it.
 */
const CUSTOM = new Map<string, Exercise>();
const ARCHIVED = new Set<string>();
export const CUSTOM_PREFIX = 'x_';
export const isCustomId = (id: string) => id.startsWith(CUSTOM_PREFIX);
/** Name shown for a custom exercise whose record has not arrived yet (sync). */
export const UNKNOWN_CUSTOM_NAME = 'Custom exercise';

const NOMINAL_STEP: Record<LoadType, number> = { barbell: 2.5, dumbbell: 2, kettlebell: 4, stack: 5, bodyweight: 0, band: 0 };
const LOWER_MUSCLES: MuscleGroup[] = ['quads', 'hamstrings', 'glutes', 'calves'];

/** A custom exercise as an engine exercise. Accessory-only: `main` is always false. */
export function customToExercise(c: CustomExercise): Exercise {
  const requires: Equipment[][] = c.equipment.length ? c.equipment.map((e) => [e]) : [['bodyweight']];
  return {
    id: c.id, name: c.name, requires, loadType: c.loadType, pattern: c.pattern,
    muscles: [{ group: c.primary, weight: 1 }, ...(c.secondary ?? []).filter((g) => g !== c.primary).map((group) => ({ group, weight: 0.5 }))],
    increment: NOMINAL_STEP[c.loadType], lower: LOWER_MUSCLES.includes(c.primary), main: false,
  };
}

/** Run `fn` with this custom list registered, then put the previous registry back (a merge must not change global state). */
export function withCustomExercises<T>(list: readonly CustomExercise[], fn: () => T): T {
  const prev = [new Map(CUSTOM), new Set(ARCHIVED)] as const;
  setCustomExercises(list);
  try { return fn(); } finally {
    CUSTOM.clear(); ARCHIVED.clear();
    prev[0].forEach((v, k) => CUSTOM.set(k, v)); prev[1].forEach((v) => ARCHIVED.add(v));
  }
}

/** Replace the registered custom exercises (archived ones stay resolvable for history). */
export function setCustomExercises(list: readonly CustomExercise[]): void {
  CUSTOM.clear();
  ARCHIVED.clear();
  for (const c of list) {
    if (!isCustomId(c.id)) continue;
    CUSTOM.set(c.id, customToExercise(c));
    if (c.archived) ARCHIVED.add(c.id);
  }
}

/** Registered custom exercises the pickers offer (archived ones only resolve, for history). */
export function customExerciseIds(): string[] {
  return [...CUSTOM.keys()].filter((id) => !ARCHIVED.has(id));
}

/** Clamp a load to the exercise's minimum (e.g. the empty bar). Legacy helper; prefer `snapLoad`. */
export function atLeastMin(id: string, load: number): number {
  return Math.max(BY_ID.get(id)?.minLoad ?? 0, load);
}

export function getExercise(id: string): Exercise {
  const e = BY_ID.get(id) ?? CUSTOM.get(id);
  if (!e) throw new Error(`Unknown exercise: ${id}`);
  return e;
}

/** A main (e1RM-tracked) lift; false for an unknown id (a custom exercise not synced yet). */
export const isMainLift = (id: string): boolean => hasExercise(id) && getExercise(id).main;

export function hasExercise(id: string): boolean {
  return BY_ID.has(id) || CUSTOM.has(id);
}

/** The library exercise (never a custom one). */
export function isLibraryExercise(id: string): boolean {
  return BY_ID.has(id);
}

/** Accessories for directly adding volume to a muscle group, best first (filter by equipment). */
export const ACCESSORY_FOR: Record<MuscleGroup, string[]> = {
  chest: ['incline_db', 'db_bench', 'machine_chest', 'cable_chest_press', 'smith_incline', 'dip', 'db_floor_press', 'push_up'],
  back: ['pulldown', 'cable_row', 'machine_row', 'db_row', 'db_bent_row', 'cs_db_row', 'landmine_row', 'pull_up', 'inverted_row', 'band_row', 'band_pulldown'],
  shoulders: ['lateral_raise', 'cable_lateral', 'machine_lateral', 'db_rear_delt_fly', 'machine_shoulder_press', 'landmine_press', 'band_lateral', 'pike_push_up'],
  biceps: ['curl', 'cable_curl', 'ez_curl', 'barbell_curl', 'machine_curl', 'db_hammer_curl', 'band_curl', 'chin_up'],
  triceps: ['pushdown', 'db_triceps_ext', 'cable_triceps_ext', 'skull_crusher', 'db_skull_crusher', 'machine_triceps_ext', 'band_pushdown', 'dip', 'bench_dip'],
  quads: ['leg_ext', 'split_squat', 'goblet_squat', 'hack_squat', 'smith_split_squat', 'barbell_lunge', 'bulgarian_split_squat', 'db_lunge', 'kb_goblet_squat', 'bw_split_squat'],
  hamstrings: ['leg_curl', 'cable_leg_curl', 'db_leg_curl', 'smith_rdl', 'db_rdl', 'good_morning', 'kb_swing', 'band_leg_curl', 'sl_rdl'],
  glutes: ['hip_thrust', 'machine_hip_thrust', 'smith_hip_thrust', 'db_hip_thrust', 'db_glute_bridge', 'hip_abduction', 'cable_kickback', 'cable_pull_through', 'band_hip_abduction', 'glute_bridge', 'sl_hip_thrust'],
  calves: ['calf_raise', 'seated_calf_raise', 'leg_press_calf', 'smith_calf_raise', 'barbell_calf_raise', 'db_calf_raise', 'db_seated_calf_raise', 'bw_calf_raise'],
  core: ['cable_crunch', 'machine_crunch', 'weighted_crunch', 'hanging_leg_raise', 'crunch', 'lying_leg_raise'], // not volume-tracked, so never added by the review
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
