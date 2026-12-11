import { snapLoad } from './equipment';
import { getExercise } from './exercises';
import type { EquipmentProfile, Exercise, MuscleGroup } from './types';

/**
 * Warm-ups. Pure helpers: the general warm-up (easy cardio + mobility chosen by the session's muscles) and
 * ramp-up sets before working sets. Warm-up sets are logged with `warmup: true`, which every engine and data
 * function that counts work (e1RM, progression, weekly volume, weakness, PRs, merge replay) already skips.
 */

export type Region = 'legs' | 'hips' | 'push' | 'pull' | 'spine';

export interface MobilityMove {
  id: string;
  name: string;
  regions: Region[];
  /** One short cue. */
  cue: string;
  /** Reps or time, e.g. "10 each side". */
  dose: string;
}

export const MOBILITY: MobilityMove[] = [
  { id: 'leg_swings', name: 'Leg swings', regions: ['legs', 'hips'], cue: 'Hold a wall. Swing one leg forward and back in a smooth, easy arc.', dose: '10 each leg' },
  { id: 'bw_squats', name: 'Bodyweight squats', regions: ['legs', 'hips'], cue: 'Feet shoulder width. Sit down between your hips with your chest tall, then stand.', dose: '10 reps' },
  { id: 'hip_circles', name: 'Hip circles', regions: ['hips'], cue: 'Hold a wall and stand on one leg. Draw slow, big circles with your other knee.', dose: '6 each way, each leg' },
  { id: 'glute_bridges', name: 'Glute bridges', regions: ['hips', 'legs'], cue: 'Lie on your back with knees bent. Squeeze your glutes to lift your hips, then lower.', dose: '10 reps' },
  { id: 'lunge_reach', name: 'Lunge and reach', regions: ['legs', 'hips', 'spine'], cue: 'Step into a long lunge, then reach the arm on the back-leg side up and back.', dose: '5 each side' },
  { id: 'ankle_rocks', name: 'Ankle rocks', regions: ['legs'], cue: 'Face a wall with one foot forward. Bend your knee towards the wall, heel down.', dose: '10 each foot' },
  { id: 'hip_hinge_reach', name: 'Hip hinge', regions: ['legs', 'hips'], cue: 'Soft knees. Push your hips back with a flat back, then stand tall.', dose: '10 reps' },
  { id: 'side_lunges', name: 'Side lunges', regions: ['legs', 'hips'], cue: 'Step wide to one side and sit back into that hip, other leg straight, then return.', dose: '5 each side' },
  { id: 'cat_cow', name: 'Cat-cow', regions: ['spine', 'pull'], cue: 'On hands and knees, round your back, then lower your belly and lift your chest. Go slowly.', dose: '8 slow reps' },
  { id: 'bird_dog', name: 'Bird dog', regions: ['spine', 'hips'], cue: 'On hands and knees, reach one arm and the opposite leg long. Keep your hips level.', dose: '5 each side' },
  { id: 'thoracic_rotation', name: 'Thoracic rotation', regions: ['spine', 'pull', 'push'], cue: 'On hands and knees with a hand behind your head, turn your elbow down, then up to the ceiling.', dose: '6 each side' },
  { id: 'arm_circles', name: 'Arm circles', regions: ['push'], cue: 'Arms out to the sides. Make small circles and let them get bigger.', dose: '10 each way' },
  { id: 'band_pull_aparts', name: 'Band pull-aparts', regions: ['push', 'pull'], cue: 'Hold a light band at chest height and pull it apart, squeezing your shoulder blades.', dose: '12 reps' },
  { id: 'scap_push_ups', name: 'Scapular push-ups', regions: ['push'], cue: 'In a push-up position with straight arms, let your chest sink between your shoulder blades, then push the floor away.', dose: '10 reps' },
  { id: 'dead_hang', name: 'Dead hang', regions: ['pull'], cue: 'Hang from a bar with relaxed shoulders. Step down if your grip fades. Skip if you have no bar.', dose: '20 to 30 seconds' },
  { id: 'wall_slides', name: 'Wall slides', regions: ['push', 'pull'], cue: 'Back and forearms against a wall. Slide your arms up and down without arching your back.', dose: '10 reps' },
  { id: 'arm_swings', name: 'Arm swings', regions: ['push', 'pull'], cue: 'Swing your arms across your chest, then open them wide. Keep it easy.', dose: '10 reps' },
  { id: 'wrist_circles', name: 'Wrist circles', regions: ['push', 'pull'], cue: 'Make loose fists and draw slow circles with your wrists.', dose: '10 each way' },
];

const REGIONS_FOR: Record<MuscleGroup, Region[]> = {
  quads: ['legs'], hamstrings: ['legs', 'hips'], glutes: ['hips', 'legs'], calves: ['legs'],
  chest: ['push'], shoulders: ['push'], triceps: ['push'], back: ['pull'], biceps: ['pull'], core: ['spine'],
};

export interface GeneralWarmup {
  cardioMinutes: number;
  cardio: string;
  moves: MobilityMove[];
}

/** 3-5 min easy cardio and 4-6 mobility moves, chosen by the muscles the session trains. */
export function generalWarmup(exerciseIds: string[]): GeneralWarmup {
  const weight: Record<Region, number> = { legs: 0, hips: 0, push: 0, pull: 0, spine: 0 };
  for (const id of exerciseIds) for (const m of getExercise(id).muscles) for (const r of REGIONS_FOR[m.group]) weight[r] += m.weight;
  const active = (Object.keys(weight) as Region[]).filter((r) => weight[r] > 0).length;
  const score = (mv: MobilityMove) => mv.regions.reduce((a, r) => a + weight[r], 0);
  const ranked = MOBILITY.map((mv, i) => ({ mv, i, s: score(mv) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const count = active >= 3 ? 6 : 5;
  const cardioMinutes = exerciseIds.length <= 4 ? 3 : exerciseIds.length >= 7 ? 5 : 4;
  return {
    cardioMinutes,
    cardio: 'Easy pace on a bike, rower, treadmill or a brisk walk. You should be able to chat.',
    moves: ranked.slice(0, count).map((r) => r.mv),
  };
}

export interface WarmupSet {
  load: number;
  reps: number;
  /** bar: empty bar only. ramp: build-up set. feel: one light set for isolation and machine lifts. */
  kind: 'bar' | 'ramp' | 'feel';
}

const RAMP: readonly (readonly [number, number])[] = [[0.5, 8], [0.7, 5], [0.85, 3]];
const EPS = 1e-6;

/**
 * Ramp-up sets before the first working set. Compound barbell (incl. Smith, EZ and hex bar) and dumbbell
 * lifts ramp 50% x 8, 70% x 5, 85% x 3, each snapped down to a load the equipment can make; the first is the
 * empty bar when 50% would be at or under it, and light loads get fewer sets. Isolation, machine, cable and
 * kettlebell lifts get one feel set at about 50% x 10. Bodyweight and band lifts get none.
 */
export function rampSets(ex: Exercise | string, eq: EquipmentProfile, workLoad: number): WarmupSet[] {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  if (e.loadType === 'bodyweight' || e.loadType === 'band' || workLoad <= 0) return [];
  const lightest = snapLoad(e, eq, 0, 'floor');
  if (lightest <= 0 || workLoad <= lightest + EPS) return [];
  const barbell = e.loadType === 'barbell';
  const compound = e.main || e.pattern !== 'isolation';

  if (!(compound && (barbell || e.loadType === 'dumbbell'))) {
    const load = snapLoad(e, eq, workLoad * 0.5, 'floor');
    return load < workLoad - EPS ? [{ load, reps: 10, kind: barbell && load <= lightest + EPS ? 'bar' : 'feel' }] : [];
  }

  const light = barbell ? workLoad < 2 * lightest : workLoad < 16;
  const out: WarmupSet[] = [];
  for (const [pct, reps] of light ? RAMP.slice(0, 2) : RAMP) {
    let set: WarmupSet = { load: snapLoad(e, eq, workLoad * pct, 'floor'), reps, kind: 'ramp' };
    if (barbell && out.length === 0 && set.load <= lightest + EPS) set = { load: lightest, reps: 10, kind: 'bar' };
    const prev = out.length ? out[out.length - 1].load : -1;
    if (set.load < workLoad - EPS && set.load > prev + EPS) out.push(set);
  }
  return out;
}

const RAMP_MIN_PER_SET = 1;

export const rampMinutes = (sets: WarmupSet[]): number => sets.length * RAMP_MIN_PER_SET;

export const generalWarmupMinutes = (g: GeneralWarmup): number => g.cardioMinutes + Math.ceil(g.moves.length / 2);

/** Total warm-up minutes for a session: the general warm-up (when on) plus every lift's ramp sets. */
export function sessionWarmupMinutes(lifts: { exerciseId: string; load: number }[], eq: EquipmentProfile, general: boolean): number {
  const ramps = lifts.reduce((a, l) => a + rampMinutes(rampSets(l.exerciseId, eq, l.load)), 0);
  return ramps + (general ? generalWarmupMinutes(generalWarmup(lifts.map((l) => l.exerciseId))) : 0);
}

