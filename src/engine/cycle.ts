import { blendParams, chooseModel, normaliseGoals } from './goals';
import { DEFAULT_EQUIPMENT, preferredVariant, substitute } from './equipment';
import { getExercise } from './exercises';
import type {
  Adjustments, BlockPhase, EquipmentProfile, Goals, LiftState, Mesocycle, Model, MuscleGroup, PlannedExercise, PlannedSession, Scheme, Track,
} from './types';
import { balanceVolume } from './volume';

export const ENGINE_VERSION = '1.5.0';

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

export interface DayPlan {
  days: string[][];
  /** Exercise the program asked for -> the one used because of the equipment. */
  substitutions: Record<string, string>;
  /** Exercises with no possible substitute for the equipment. */
  dropped: string[];
  /** Template exercise -> the variant of the same movement the user does (from their history). */
  usual: Record<string, string>;
}

/**
 * Apply swaps and added exercises to a template, then replace anything the equipment cannot do with
 * its best alternative (never duplicating an exercise within a day). Added exercises go to the
 * shortest day.
 */
export function planDays(daysPerWeek: number, adj: Adjustments, eq: EquipmentProfile = DEFAULT_EQUIPMENT, prefer: string[] = []): DayPlan {
  const base = TEMPLATES[Math.min(6, Math.max(2, Math.round(daysPerWeek)))];
  const substitutions: Record<string, string> = {};
  const usual: Record<string, string> = {};
  const dropped = new Set<string>();
  const place = (id: string, day: string[], planned: string[] = day) => {
    // The user's own variant of this movement (e.g. cable lateral raise) wins when their kit allows it,
    // unless that variant is already in the plan (`planned`): an added exercise must stay an addition.
    const mine = preferredVariant(id, eq, prefer, planned);
    if (mine) {
      if (mine !== id) usual[id] = mine;
      return mine;
    }
    const sub = substitute(id, eq, day, prefer);
    if (sub === null) {
      dropped.add(id);
      return null;
    }
    if (sub !== id) substitutions[id] = sub;
    return sub;
  };
  const days = base.map((d) => {
    const out: string[] = [];
    for (const id of d) {
      const swapped = adj.swaps[id] ?? id;
      if (out.includes(swapped)) continue;
      // A swap the user chose despite missing equipment stays as chosen (rebuilds, next cycles).
      if (adj.swaps[id] && adj.keep?.includes(swapped)) { out.push(swapped); continue; }
      const used = place(swapped, out);
      if (used !== null && !out.includes(used)) out.push(used);
    }
    return out;
  });
  for (const id of adj.added) {
    const target = days.reduce((best, d) => (d.length < best.length ? d : best), days[0]);
    const used = place(id, target, days.flat());
    if (used === null || days.some((d) => d.includes(used))) continue;
    if (target.length < MAX_PER_DAY) target.push(used);
  }
  return { days, substitutions, dropped: [...dropped], usual };
}

export function buildDays(daysPerWeek: number, adj: Adjustments, eq: EquipmentProfile = DEFAULT_EQUIPMENT): string[][] {
  return planDays(daysPerWeek, adj, eq).days;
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
  /** Absent = commercial gym (DEFAULT_EQUIPMENT). */
  equipment?: EquipmentProfile;
  /** Exercises the user actually does, most-used first. Absent = lifts with logged history. */
  preferred?: string[];
  /**
   * Muscles to bring up (user picks, pre-filled from detected weaknesses). When present (even empty)
   * the volume balancer runs: growth muscles start at the band floor, priorities at floor + 2.
   */
  priorities?: MuscleGroup[];
  /** Per-exercise set change from the balancer (internal; see balanceVolume). */
  balance?: Record<string, number>;
}

/** Exercises with logged history, most-trained first (for picking the user's usual variants). */
export function historyPreference(states: LiftState[]): string[] {
  return states.filter((s) => s.e1rmHistory.length > 0 || s.outcomes.length > 0 || s.origin?.baseline)
    .sort((a, b) => (b.e1rmHistory.length + b.outcomes.length) - (a.e1rmHistory.length + a.outcomes.length))
    .map((s) => s.exerciseId);
}

/** Overall model: novice LP until 3+ main lifts have graduated. */
export function overallTrack(input: Pick<GenerateInput, 'liftTracks' | 'defaultTrack'>): Track {
  const tracks = Object.values(input.liftTracks);
  if (tracks.length === 0) return input.defaultTrack;
  return tracks.filter((t) => t === 'main').length >= 3 ? 'main' : 'novice';
}

export function generateMesocycle(input: GenerateInput): Mesocycle {
  if (input.priorities && !input.balance) return balanceVolume(input, buildMesocycle);
  return buildMesocycle(input);
}

function buildMesocycle(input: GenerateInput): Mesocycle {
  const goals = normaliseGoals(input.goals);
  const track = overallTrack(input);
  const model: Model = chooseModel(goals, track);
  const params = blendParams(goals);
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const prefer = input.preferred ?? historyPreference(input.liftStates);
  const { days, substitutions, dropped, usual } = planDays(input.daysPerWeek, input.adjustments, eq, prefer);
  const subFrom = new Map(Object.entries(substitutions).map(([from, to]) => [to, from]));
  const usualFrom = new Map(Object.entries(usual).map(([from, to]) => [to, from]));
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
        const from = subFrom.get(id);
        if (from) reasons.push(`Equipment swap: replaces ${getExercise(from).name}`);
        const usualOf = usualFrom.get(id);
        if (usualOf) reasons.push(`Your usual variant of ${getExercise(usualOf).name}`);
        if (ex.main && liftTrack === 'novice') {
          scheme = 'lp';
          // A range like every other lift (the goal's heavy range, e.g. 6–8 or 3–5): the first sessions are
          // RIR-led, then double progression adds weight once the top is made on every set.
          [repMin, repMax] = params.mainReps;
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
        const bal = input.balance?.[id] ?? 0;
        if (bal > 0) {
          sets += bal;
          reasons.push(`+${bal} set(s) to bring a muscle up to its target`);
        } else if (bal < 0) {
          const before = sets;
          sets = Math.max(2, sets + bal);
          if (sets < before) reasons.push('Fewer sets: these muscles are already ahead');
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
    equipmentSnapshot: input.equipment,
    substitutions,
    dropped,
    ...(input.priorities ? { priorities: [...input.priorities] } : {}),
    status: 'active',
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/** Weekly planned sets in week 1 (used for the +/-20% guardrail). */
export function weeklySets(meso: Pick<Mesocycle, 'sessions'>): number {
  return meso.sessions.filter((s) => s.week === 1).reduce((a, s) => a + s.exercises.reduce((b, e) => b + e.sets, 0), 0);
}

/**
 * A planned exercise moved onto another exercise (a user swap). Accessories use double progression;
 * a main lift keeps the original main-lift scheme.
 */
export function swapPlanned(pe: PlannedExercise, toId: string): PlannedExercise {
  const to = getExercise(toId);
  const scheme: Scheme = to.main && pe.scheme !== 'dp' ? pe.scheme : 'dp';
  return { ...pe, exerciseId: toId, scheme, reasons: [...pe.reasons, `Swapped in for ${getExercise(pe.exerciseId).name}`] };
}
