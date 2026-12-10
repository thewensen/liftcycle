import { blendParams, chooseModel, normaliseGoals } from './goals';
import { getExercise } from './exercises';
import type {
  Adjustments, BlockPhase, Goals, LiftState, Mesocycle, Model, PlannedExercise, PlannedSession, Scheme, Track,
} from './types';

export const ENGINE_VERSION = '1.0.0';

export const EMPTY_ADJUSTMENTS: Adjustments = { swaps: {}, added: [], extraSets: {}, repShift: [] };

/** Day templates (exercise ids) by training days per week. */
export const TEMPLATES: Record<number, string[][]> = {
  2: [
    ['squat', 'bench', 'row', 'leg_curl', 'lateral_raise'],
    ['deadlift', 'ohp', 'pulldown', 'leg_press', 'curl'],
  ],
  3: [
    ['squat', 'bench', 'row', 'leg_curl', 'lateral_raise'],
    ['deadlift', 'ohp', 'pulldown', 'leg_press', 'curl'],
    ['squat', 'incline_db', 'db_row', 'hip_thrust', 'pushdown'],
  ],
  4: [
    ['bench', 'row', 'ohp', 'pulldown', 'lateral_raise', 'curl'],
    ['squat', 'rdl', 'leg_curl', 'calf_raise'],
    ['incline_db', 'db_row', 'bench', 'face_pull', 'pushdown', 'curl'],
    ['deadlift', 'leg_press', 'leg_ext', 'hip_thrust', 'calf_raise'],
  ],
  5: [
    ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
    ['deadlift', 'row', 'pulldown', 'face_pull', 'curl'],
    ['squat', 'rdl', 'leg_press', 'leg_curl', 'calf_raise'],
    ['bench', 'row', 'ohp', 'pulldown', 'lateral_raise', 'curl'],
    ['squat', 'rdl', 'leg_curl', 'calf_raise'],
  ],
  6: [
    ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
    ['deadlift', 'row', 'pulldown', 'face_pull', 'curl'],
    ['squat', 'rdl', 'leg_press', 'leg_curl', 'calf_raise'],
    ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
    ['row', 'pulldown', 'db_row', 'face_pull', 'curl'],
    ['squat', 'hip_thrust', 'leg_ext', 'leg_curl', 'calf_raise'],
  ],
};

const MAX_PER_DAY = 7;

/** Apply swaps and added exercises to a template. Added exercises go to the shortest day. */
export function buildDays(daysPerWeek: number, adj: Adjustments): string[][] {
  const base = TEMPLATES[Math.min(6, Math.max(2, Math.round(daysPerWeek)))];
  const days = base.map((d) => {
    const out: string[] = [];
    for (const id of d) {
      const swapped = adj.swaps[id] ?? id;
      if (!out.includes(swapped)) out.push(swapped);
    }
    return out;
  });
  for (const id of adj.added) {
    if (days.some((d) => d.includes(id))) continue;
    const target = days.reduce((best, d) => (d.length < best.length ? d : best), days[0]);
    if (target.length < MAX_PER_DAY) target.push(id);
  }
  return days;
}

const BLOCK_REPS: Record<BlockPhase, [number, number]> = {
  accumulation: [6, 8],
  intensification: [3, 5],
  realisation: [1, 3],
};
const BLOCK_WEEKS: Record<BlockPhase, number> = { accumulation: 5, intensification: 4, realisation: 3 };
const BLOCK_SETS: Record<BlockPhase, number> = { accumulation: 4, intensification: 4, realisation: 3 };

export function nextBlockPhase(prev?: BlockPhase): BlockPhase {
  if (prev === 'accumulation') return 'intensification';
  if (prev === 'intensification') return 'realisation';
  return 'accumulation';
}

export interface GenerateInput {
  id: string;
  index: number;
  goals: Goals;
  daysPerWeek: number;
  /** Track per main lift; missing = profile default. */
  liftTracks: Record<string, Track>;
  defaultTrack: Track;
  adjustments: Adjustments;
  blockPhase?: BlockPhase;
  liftStates: LiftState[];
  now: string;
}

/** Overall model: novice LP until 3+ main lifts have graduated. */
export function overallTrack(input: Pick<GenerateInput, 'liftTracks' | 'defaultTrack'>): Track {
  const tracks = Object.values(input.liftTracks);
  if (tracks.length === 0) return input.defaultTrack;
  return tracks.filter((t) => t === 'main').length >= 3 ? 'main' : 'novice';
}

export function generateMesocycle(input: GenerateInput): Mesocycle {
  const goals = normaliseGoals(input.goals);
  const track = overallTrack(input);
  const model: Model = chooseModel(goals, track);
  const params = blendParams(goals);
  const days = buildDays(input.daysPerWeek, input.adjustments);
  const blockPhase = model === 'block' ? input.blockPhase ?? 'accumulation' : undefined;

  const weeks = model === 'lp' ? 4 : model === 'block' ? BLOCK_WEEKS[blockPhase!] : 5;
  const hasDeload = model !== 'lp';
  const workWeeks = hasDeload ? weeks - 1 : weeks;

  const sessions: PlannedSession[] = [];
  for (let w = 1; w <= weeks; w++) {
    const deload = hasDeload && w === weeks;
    const frac = workWeeks > 1 ? (Math.min(w, workWeeks) - 1) / (workWeeks - 1) : 0;
    const weekRir = Math.round(params.rirStart - (params.rirStart - params.rirEnd) * frac);
    const occurrences: Record<string, number> = {};
    days.forEach((day, di) => {
      const exercises: PlannedExercise[] = day.map((id) => {
        const ex = getExercise(id);
        const occ = (occurrences[id] = (occurrences[id] ?? -1) + 1);
        const extra = input.adjustments.extraSets[id] ?? 0;
        const liftTrack = input.liftTracks[id] ?? input.defaultTrack;
        let scheme: Scheme;
        let repMin: number;
        let repMax: number;
        let sets: number;
        let targetRir: number;
        const reasons: string[] = [];
        if (ex.main && liftTrack === 'novice') {
          scheme = 'lp';
          repMin = repMax = 5;
          sets = id === 'deadlift' ? 2 : 3;
          targetRir = 2;
        } else if (ex.main) {
          scheme = model === 'block' ? 'block' : 'dup';
          if (scheme === 'block') {
            [repMin, repMax] = BLOCK_REPS[blockPhase!];
            sets = BLOCK_SETS[blockPhase!];
            reasons.push(`Strength block: ${blockPhase}`);
          } else {
            // Undulate within the week; a lift trained once a week alternates week to week.
            const perWeek = days.flat().filter((x) => x === id).length;
            let heavy = perWeek > 1 ? occ % 2 === 0 : w % 2 === 1;
            if (input.adjustments.repShift.includes(id)) heavy = !heavy;
            [repMin, repMax] = heavy ? params.mainReps : params.mainRepsAlt;
            sets = 3;
            reasons.push(heavy ? 'Heavy day' : 'Moderate day');
          }
          if (id === 'deadlift') sets = Math.min(sets, 3);
          targetRir = Math.max(1, weekRir);
        } else {
          scheme = 'dp';
          [repMin, repMax] = params.accReps;
          sets = 3;
          // Volume ramp for hypertrophy-leaning goals in the second half of the block.
          if (goals.hyp >= 0.3 && !deload && w > Math.ceil(workWeeks / 2)) {
            sets += 1;
            reasons.push('Volume ramp');
          }
          targetRir = Math.max(0, weekRir);
        }
        if (extra > 0) {
          sets += extra;
          reasons.push(`+${extra} set(s) targeting a weakness`);
        }
        return { exerciseId: id, scheme, sets, repMin, repMax, targetRir, reasons };
      });
      sessions.push({ id: `${input.id}-w${w}d${di + 1}`, week: w, day: di + 1, deload, exercises });
    });
  }

  const startE1rm: Record<string, number> = {};
  for (const s of input.liftStates) if (s.e1rm !== null) startE1rm[s.exerciseId] = s.e1rm;

  return {
    id: input.id,
    index: input.index,
    model,
    blockPhase,
    goals,
    weeks,
    sessions,
    engineVersion: ENGINE_VERSION,
    startE1rm,
    adjustments: input.adjustments,
    status: 'active',
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/** Weekly planned sets in week 1 (used for the +/-20% guardrail). */
export function weeklySets(meso: Pick<Mesocycle, 'sessions'>): number {
  return meso.sessions.filter((s) => s.week === 1).reduce((a, s) => a + s.exercises.reduce((b, e) => b + e.sets, 0), 0);
}
