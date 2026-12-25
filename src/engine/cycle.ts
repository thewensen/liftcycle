import { blendParams, chooseModel, normaliseGoals } from './goals';
import type { Periodisation } from './goals';
import { canDo, DEFAULT_EQUIPMENT, preferredVariant, substitute } from './equipment';
import { ACCESSORY_FOR, ALL_GROUPS, EXERCISES, getExercise, hasExercise } from './exercises';
import { dayIntents, demandOf, estimateMinutes, HEAVY_HINGES, orderIds, orderSession, roleOf, sessionWhy, zoneOf, zonesFor } from './session';
import { HARD_CAP_FACTOR, maxSetsFor, volumeTargets, weekVolume } from './volume';
import type {
  Adjustments, BlockPhase, EquipmentProfile, Goals, LiftState, Mesocycle, Model, MuscleGroup, Pattern, PlannedExercise, PlannedSession, Scheme, SessionIntent, SplitId, Track,
} from './types';
import { balanceVolume } from './volume';
import { repairPlan, sessionLengthAdvice, type SessionLengthAdvice } from './quality';

/**
 * 1.6.0: session construction rules (computed order, one intent per session, region-aware additions,
 * frequency and pattern coverage, per-session caps). Plans made by older versions keep their sessions
 * until Rebuild plan or the next cycle.
 * 1.7.0: every generated plan is audited (audit.ts) and soft findings are repaired (quality.ts).
 */
export const ENGINE_VERSION = '1.8.0';

export const EMPTY_ADJUSTMENTS: Adjustments = { swaps: {}, added: [], extraSets: {}, repShift: [] };

/** Day templates (exercise ids) by training days per week. */
export const TEMPLATES: Record<number, string[][]> = {
  // Full body A / B: both days push, pull, knee and hip (R2.3); the frequency repair adds the small muscles.
  2: [
    ['squat', 'bench', 'pulldown', 'rdl', 'lateral_raise', 'curl'],
    ['deadlift', 'ohp', 'incline_db', 'row', 'leg_press', 'pushdown', 'calf_raise'],
  ],
  3: [
    ['squat', 'bench', 'row', 'leg_curl', 'lateral_raise'],
    ['deadlift', 'ohp', 'pulldown', 'leg_press', 'curl'],
    ['squat', 'incline_db', 'db_row', 'hip_thrust', 'pushdown'],
  ],
  // Upper A heavy, Lower A heavy, Upper B moderate, Lower B moderate (spec task 9). Every muscle twice a week.
  // Lower days carry an extra quad and glute/hamstring exercise. Side and rear delt extras come from the
  // balancer only when presses leave the shoulders under their floor.
  4: [
    ['bench', 'pulldown', 'ohp', 'row', 'pushdown', 'lateral_raise', 'curl'],
    ['squat', 'rdl', 'leg_ext', 'hip_thrust', 'leg_curl', 'calf_raise'],
    ['bench', 'cable_row', 'pulldown', 'db_ohp', 'cable_fly', 'pushdown', 'curl'],
    ['deadlift', 'leg_press', 'split_squat', 'leg_curl', 'leg_ext', 'calf_raise'],
  ],
  5: [
    ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
    ['deadlift', 'row', 'pulldown', 'face_pull', 'curl'],
    ['squat', 'rdl', 'leg_press', 'leg_curl', 'calf_raise'],
    ['bench', 'row', 'ohp', 'pulldown', 'lateral_raise', 'curl'],
    // Not a copy of day 3: single-leg and glute work, the squat is the only repeat.
    ['squat', 'hip_thrust', 'split_squat', 'leg_ext', 'leg_curl', 'calf_raise'],
  ],
  6: [
    ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
    ['deadlift', 'row', 'pulldown', 'face_pull', 'curl'],
    ['squat', 'rdl', 'leg_press', 'leg_curl', 'calf_raise'],
    // The B days use other variants than the A days (no near-identical days).
    ['bench', 'db_ohp', 'cable_fly', 'lateral_raise', 'pushdown'],
    ['cable_row', 'pulldown', 'db_row', 'db_rear_delt_fly', 'cable_curl'],
    ['squat', 'hip_thrust', 'leg_ext', 'leg_curl', 'calf_raise'],
  ],
};

/**
 * Splits the user can pick instead of the standard template for their number of days (`Profile.split`).
 * `pplu`: Push / Legs / Pull / Upper, for people who want more pushing work. Push gets a full day, then a
 * second go on the upper day (push first, one row). Legs are trained once a week.
 */
export const SPLITS: Record<SplitId, { days: number; template: string[][] }> = {
  pplu: {
    days: 4,
    template: [
      ['bench', 'ohp', 'incline_db', 'lateral_raise', 'pushdown'],
      ['squat', 'rdl', 'leg_ext', 'leg_curl', 'calf_raise'],
      ['pulldown', 'row', 'db_rear_delt_fly', 'curl'],
      ['bench', 'incline_db', 'cable_row', 'cable_fly', 'lateral_raise', 'pushdown'],
    ],
  },
};
/** The split in use: a chosen one only counts at its own number of days (absent or unknown = standard). */
export function activeSplit(daysPerWeek: number, split?: SplitId): SplitId | undefined {
  return split && Object.hasOwn(SPLITS, split) && SPLITS[split].days === daysPerWeek ? split : undefined;
}

/** Exercises per session, hard bounds (R2.1). */
export const MAX_PER_DAY = 8;
/** Hard sets per session (R6.1): 25, or 30 for sessions of 90 minutes or more. */
export const SESSION_SET_CAP = 25;
export const LONG_SESSION_SET_CAP = 30;
/** Direct sets for one muscle in one session (R5.4): 10, 12 for a priority. */
export const MUSCLE_SESSION_CAP = 10;
export const PRIORITY_MUSCLE_SESSION_CAP = 12;

const LOWER_GROUPS: MuscleGroup[] = ['quads', 'hamstrings', 'glutes', 'calves'];
type Region = 'upper' | 'lower' | 'full';
export function dayRegion(day: readonly string[]): Region {
  const lower = day.filter((id) => getExercise(id).lower).length;
  return lower === 0 ? 'upper' : lower === day.length ? 'lower' : 'full';
}
/** An upper exercise never goes on a pure lower day, nor a lower one on a pure upper day (R1.2). */
const regionFits = (lower: boolean, day: readonly string[], g?: MuscleGroup) => {
  if (!day.length) return true;
  const r = dayRegion(day);
  return (r === 'full' || r === (lower ? 'lower' : 'upper')) && directionFits(g, day);
};
/** Same exercise or the same movement on other kit (R2.4). */
export const sameMovement = (a: string, b: string) => {
  if (a === b) return true;
  const ma = getExercise(a).movement;
  return (!!ma && ma === getExercise(b).movement) || (hingeFamily(a) && hingeFamily(b));
};
/** Loaded hip hinges (deadlifts, RDLs, good mornings): one per session, whatever the kit. */
const HINGE_FAMILY = new Set(['deadlift', 'rdl']);
export const hingeFamily = (id: string) => HINGE_FAMILY.has(getExercise(id).movement ?? '') || id === 'good_morning';
/** Upper days whose compounds all push (or all pull): no biceps work on a push day, no triceps on a pull day. */
export function dayDirection(day: readonly string[]): 'push' | 'pull' | null {
  const comp = day.filter((id) => !getExercise(id).lower && (roleOf(id) === 'primary' || roleOf(id) === 'secondary'));
  if (comp.length < 2 || day.some((id) => getExercise(id).lower)) return null;
  const push = comp.filter((id) => ['h_push', 'v_push'].includes(getExercise(id).pattern)).length;
  return push === comp.length ? 'push' : push === 0 ? 'pull' : null;
}
const directionFits = (g: MuscleGroup | undefined, day: readonly string[]) => {
  const d = dayDirection(day);
  return !(d === 'push' && g === 'biceps') && !(d === 'pull' && g === 'triceps');
};
/** A day trains a muscle when its exercises add up to a full set-equivalent per set (1 direct, or 2 x 0.5). */
const trains = (day: readonly string[], g: MuscleGroup) =>
  day.reduce((a, id) => a + (getExercise(id).muscles.find((m) => m.group === g)?.weight ?? 0), 0) >= 1;
const directSets = (day: readonly string[], g: MuscleGroup) =>
  day.filter((id) => getExercise(id).muscles.some((m) => m.group === g && m.weight >= 1)).length;

/** Weekly movement-pattern coverage (R2.3): minimum days per week with the pattern, and where to find one. */
const COVERAGE: { name: string; days: number; patterns: Pattern[]; from: MuscleGroup[]; first?: string[] }[] = [
  { name: 'horizontal push', days: 2, patterns: ['h_push'], from: ['chest'] },
  { name: 'horizontal pull', days: 1, patterns: ['h_pull'], from: ['back'] },
  { name: 'vertical pull', days: 1, patterns: ['v_pull'], from: ['back'] },
  { name: 'vertical push', days: 1, patterns: ['v_push'], from: ['shoulders'] },
  { name: 'knee-dominant', days: 2, patterns: ['squat', 'lunge'], from: ['quads'] },
  { name: 'hip-dominant', days: 2, patterns: ['hinge'], from: ['hamstrings', 'glutes'], first: ['rdl', 'db_rdl', 'hip_thrust'] },
];
export const COVERAGE_RULES = COVERAGE.map(({ name, days, patterns }) => ({ name, days, patterns }));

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
export function planDays(
  daysPerWeek: number, adj: Adjustments, eq: EquipmentProfile = DEFAULT_EQUIPMENT, prefer: string[] = [],
  /** Muscles that must be trained twice a week (R1.1); also turns on the pattern coverage repair (R2.3). */
  repair?: MuscleGroup[],
  split?: SplitId,
): DayPlan {
  const chosen = activeSplit(daysPerWeek, split);
  const base = chosen ? SPLITS[chosen].template : TEMPLATES[Math.min(6, Math.max(2, Math.round(daysPerWeek)))];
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
      if (used !== null && !out.some((x) => sameMovement(x, used))) out.push(used);
    }
    return out;
  });
  // Added exercises (user, review and balancer) go to a day of their region (never an upper muscle on a
  // leg day), the one with the fewest direct exercises for that muscle, then the shortest (R1.2).
  const addTo = (id: string, unique: boolean): boolean => {
    const ex = getExercise(id);
    const g = ex.muscles[0].group;
    const order = days.map((_, i) => i)
      .filter((i) => days[i].length < MAX_PER_DAY && regionFits(ex.lower, days[i], g))
      .sort((a, b) => directSets(days[a], g) - directSets(days[b], g) || days[a].length - days[b].length || a - b);
    for (const i of order) {
      const used = place(id, days[i], unique ? days.flat() : days[i]);
      if (used === null) return false;
      if (unique && days.some((d) => d.includes(used))) return false;
      if (days[i].some((x) => sameMovement(x, used))) continue;
      days[i].push(used);
      return true;
    }
    return false;
  };
  if (repair && days.length >= 2) {
    // Frequency floor: every muscle in `repair` on at least 2 days (R1.1; the caller leaves out calves unless a priority).
    for (const g of ALL_GROUPS.filter((x) => repair.includes(x))) {
      for (let guard = 0; guard < 3 && days.filter((d) => trains(d, g)).length < 2; guard++) {
        const lower = LOWER_GROUPS.includes(g);
        const day = days.map((_, i) => i).filter((i) => !trains(days[i], g) && days[i].length < MAX_PER_DAY && regionFits(lower, days[i], g))
          .sort((a, b) => days[a].length - days[b].length || a - b)[0];
        if (day === undefined) break;
        const id = ACCESSORY_FOR[g].find((x) => canDo(x, eq) && !days[day].some((y) => sameMovement(y, x)) && roleOf(x) !== 'primary');
        if (!id) break;
        days[day].push(preferredVariant(id, eq, prefer, days[day]) ?? id);
      }
    }
    // Weekly pattern coverage.
    for (const rule of COVERAGE) {
      const has = (d: string[]) => d.some((id) => rule.patterns.includes(getExercise(id).pattern));
      for (let guard = 0; guard < 3 && days.filter(has).length < rule.days; guard++) {
        const lower = LOWER_GROUPS.includes(rule.from[0]);
        const day = days.map((_, i) => i).filter((i) => !has(days[i]) && days[i].length < MAX_PER_DAY && regionFits(lower, days[i]))
          .sort((a, b) => days[a].length - days[b].length || a - b)[0];
        if (day === undefined) break;
        const id = [...(rule.first ?? []), ...rule.from.flatMap((g) => ACCESSORY_FOR[g])]
          .find((x) => rule.patterns.includes(getExercise(x).pattern) && canDo(x, eq) && !days[day].some((y) => sameMovement(y, x)) && roleOf(x) !== 'primary');
        if (!id) break;
        days[day].push(preferredVariant(id, eq, prefer, days[day]) ?? id);
      }
    }
  }
  // Additions come after the hard frequency and coverage repairs, into the room that is left.
  for (const id of adj.added) addTo(id, true);
  if (repair) varyDays(days, eq);
  return { days, substitutions, dropped: [...dropped], usual };
}

/** Share of the smaller day's exercises that the other day also has. */
export function dayOverlap(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  return n ? a.filter((id) => b.includes(id)).length / n : 0;
}
/** Two days this alike are near-identical (spec review: vary the days). */
export const NEAR_IDENTICAL = 0.8;
/** A non-barbell exercise on this many days a week is varied (no goblet squats three days running). */
export const MAX_SAME_DAYS = 3;

/**
 * Vary the week (in place): a later day that is near-identical to an earlier one, or a non-barbell
 * exercise on 3+ days, gets another exercise of the same pattern and muscle that the kit allows.
 */
export function varyDays(days: string[][], eq: EquipmentProfile): void {
  const swapIn = (d: string[], id: string, avoid: readonly string[]): boolean => {
    const ex = getExercise(id);
    // Same muscle and role, a compatible pattern (squat and lunge are both knee-dominant); another movement
    // first, else the same movement on other kit.
    const pats = KNEE.includes(ex.pattern) ? KNEE : [ex.pattern];
    const alt = EXERCISES.filter((e) => pats.includes(e.pattern)).map((e) => e.id)
      .filter((x) => x !== id && canDo(x, eq) && roleOf(x) === roleOf(id) && getExercise(x).muscles[0].group === ex.muscles[0].group
        && !avoid.includes(x) && !d.some((y) => y !== id && sameMovement(y, x)))
      .sort((a, b) => (sameMovement(a, id) ? 1 : 0) - (sameMovement(b, id) ? 1 : 0))[0];
    if (!alt) return false;
    d[d.indexOf(id)] = alt;
    return true;
  };
  for (let j = 1; j < days.length; j++) {
    for (let i = 0; i < j; i++) {
      for (let guard = 0; guard < 4 && dayOverlap(days[i], days[j]) >= NEAR_IDENTICAL; guard++) {
        const shared = days[j].filter((id) => days[i].includes(id) && !getExercise(id).main).sort((a, b) => demandOf(a) - demandOf(b) || (a < b ? -1 : 1));
        if (!shared.some((id) => swapIn(days[j], id, days.flat()))) break;
      }
    }
  }
  for (const id of [...new Set(days.flat())]) {
    if (getExercise(id).main) continue;
    const on = days.filter((d) => d.includes(id));
    for (const d of on.slice(MAX_SAME_DAYS - 1)) swapIn(d, id, days.flat());
  }
}
const KNEE: Pattern[] = ['squat', 'lunge'];

export function buildDays(daysPerWeek: number, adj: Adjustments, eq: EquipmentProfile = DEFAULT_EQUIPMENT, split?: SplitId): string[][] {
  return planDays(daysPerWeek, adj, eq, [], undefined, split).days;
}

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
  /** A split picked by the user; only used at its own number of days (see SPLITS). Absent = the standard one. */
  split?: SplitId;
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
  /** Session length from the settings (minutes): caps the estimated time and, at 90+, allows 30 sets. Absent = no time cap. */
  sessionMinutes?: number;
  /** Hard limit: the session length is never exceeded, even if that cuts below the usual floors (volume, 3 exercises, 2 sets). Absent = soft. */
  hardLimit?: boolean;
  /** The user's periodisation choice (DUP or block). Absent = automatic from the goals; novices stay on LP. */
  periodisation?: Periodisation;
  /** Internal (balancer fallback): the frequency floor covers the goal's muscles only, not extra priorities. */
  frequencyOnlyForGoals?: boolean;
  /** Per-exercise set change from the balancer (internal; see balanceVolume). */
  balance?: Record<string, number>;
  /** false: skip the audit-driven repair (tests compare with and without it). */
  repair?: boolean;
  /** false: leave a day's spare time unused (the next cycle's volume budget compares plans before the fill). */
  fill?: boolean;
  /** The spare-time fill never takes a week past this many sets (next cycle: +20% on the last one). */
  maxFillSets?: number;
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

/**
 * Generate a cycle. With `priorities` (the app always passes them) the volume balancer runs, then the
 * plan is audited and soft findings are repaired where the rules allow (quality.ts): the plan that
 * comes out has no hard findings.
 */
export function generateMesocycle(input: GenerateInput): Mesocycle {
  if (!input.priorities || input.balance) return buildMesocycle(input);
  // The repair and the spare-time fill stay within the balancer's hard cap, measured against the plain template.
  const cap = Math.floor(weeklySets(buildMesocycle({ ...input, priorities: undefined, balance: undefined })) * HARD_CAP_FACTOR);
  const meso = input.repair === false ? balanceVolume(input, buildMesocycle) : repairPlan(input, (i) => balanceVolume(i, buildMesocycle), cap);
  return input.fill === false ? meso : fillSpareTime(meso, input, Math.min(cap, input.maxFillSets ?? cap));
}

/** Session length the plan needs, and the trade-off at the user's length (see quality.ts). */
export function recommendedSessionMins(input: GenerateInput): SessionLengthAdvice {
  return sessionLengthAdvice(input, generateMesocycle);
}

function buildMesocycle(input: GenerateInput): Mesocycle {
  const goals = normaliseGoals(input.goals);
  const track = overallTrack(input);
  const model: Model = chooseModel(goals, track, input.periodisation);
  const params = blendParams(goals);
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const prefer = input.preferred ?? historyPreference(input.liftStates);
  const priorities = input.priorities ?? [];
  // Frequency floor (R1.1) for every muscle with a weekly target; calves only when a priority.
  const repair = ALL_GROUPS.filter((g) => (priorities.includes(g) && !input.frequencyOnlyForGoals) || (goals.hyp >= 0.3 && g !== 'calves'));
  const plan = planDays(input.daysPerWeek, input.adjustments, eq, prefer, repair, input.split);
  const { substitutions, dropped, usual } = plan;
  // Order is computed, never inherited from the template (R3.1).
  const days = plan.days.map((d) => orderIds(d, { priorities }));
  const subFrom = new Map(Object.entries(substitutions).map(([from, to]) => [to, from]));
  const usualFrom = new Map(Object.entries(usual).map(([from, to]) => [to, from]));
  const blockPhase = model === 'block' ? input.blockPhase ?? 'accumulation' : undefined;

  // One intent per day (R4.1, R4.3). A rep shift (a stalled lift) swaps heavy and moderate on its days.
  // Block and novice LP: every day is a heavy day for the main lifts (LP uses the goal's heavy range).
  // Strength blocks vary heavy and moderate days too (review: not every day heavy); novice LP stays heavy.
  const intents: SessionIntent[] = model !== 'lp' ? dayIntents(days) : days.map(() => 'heavy');
  for (const id of input.adjustments.repShift) {
    days.forEach((d, i) => { if (d.includes(id)) intents[i] = intents[i] === 'heavy' ? 'moderate' : 'heavy'; });
  }
  // Deadlifts and other high-fatigue hinges only on heavy days: a moderate day hinges with an RDL (6-10).
  const hingeSwap = new Map<string, string>();
  days.forEach((d, i) => {
    if (intents[i] !== 'moderate') return;
    for (const id of d.filter((x) => HEAVY_HINGES.has(x))) {
      const rdl = ['rdl', 'db_rdl', 'smith_rdl', 'sl_rdl'].find((x) => canDo(x, eq));
      // (the hinge family counts as one movement, so only other exercises block the RDL)
      const k = d.indexOf(id);
      if (rdl && !d.some((x) => x !== id && sameMovement(x, rdl))) { d[k] = rdl; hingeSwap.set(`${i}:${rdl}`, id); } else d.splice(k, 1);
    }
    days[i] = orderIds(d, { priorities });
  });
  // With a strength goal (30%+), the heavy lower day hinges with the deadlift (3-6 reps) instead of the
  // RDL, so the lift is still trained. Beside a squat it is held at 2 sets (<= 70% of the squat's, R3.3).
  const pairedHinge = new Set<string>();
  if (model !== 'lp' && goals.str >= 0.3) {
    const moved = [...new Set(hingeSwap.values())];
    for (const h of moved) {
      const i = days.findIndex((d, j) => intents[j] === 'heavy' && dayRegion(d) !== 'upper' && d.some((x) => getExercise(x).movement === 'rdl'));
      if (i < 0 || !canDo(h, eq)) continue;
      const k = days[i].findIndex((x) => getExercise(x).movement === 'rdl');
      days[i][k] = h;
      if (days[i].some((x) => x !== h && demandOf(x) === 5)) pairedHinge.add(`${i}:${h}`);
      days[i] = orderIds(days[i], { priorities });
    }
  }
  // The hinge swaps can make two days alike again: vary once more, then re-sort.
  { varyDays(days, eq); days.forEach((d, i) => { days[i] = orderIds(d, { priorities }); }); }
  const zonesOf = (intent: SessionIntent) => {
    const z = zonesFor(intent, goals, blockPhase);
    // Novice LP: the goal's heavy range on the main lifts, as before.
    return model === 'lp' ? { ...z, primary: params.mainReps } : z;
  };

  const weeks = model === 'lp' ? 4 : model === 'block' ? BLOCK_WEEKS[blockPhase!] : 5;
  const hasDeload = model !== 'lp';
  const workWeeks = hasDeload ? weeks - 1 : weeks;
  const setCap = (input.sessionMinutes ?? 0) >= 90 ? LONG_SESSION_SET_CAP : SESSION_SET_CAP;

  const sessions: PlannedSession[] = [];
  for (let w = 1; w <= weeks; w++) {
    const deload = hasDeload && w === weeks;
    const frac = workWeeks > 1 ? (Math.min(w, workWeeks) - 1) / (workWeeks - 1) : 0;
    const weekRir = Math.round(params.rirStart - (params.rirStart - params.rirEnd) * frac);
    days.forEach((day, di) => {
      const intent = intents[di];
      const zones = zonesOf(intent);
      let exercises: PlannedExercise[] = day.map((id) => {
        const ex = getExercise(id);
        const role = roleOf(id);
        const extra = input.adjustments.extraSets[id] ?? 0;
        const liftTrack = input.liftTracks[id] ?? input.defaultTrack;
        let scheme: Scheme;
        let sets: number;
        let targetRir: number;
        // Every exercise takes its range from the day's intent and its tier (R4.2), never from a `main` flag alone.
        const [repMin, repMax] = zoneOf(id, zones);
        const reasons: string[] = [];
        const from = subFrom.get(id);
        if (from) reasons.push(`Equipment swap: replaces ${getExercise(from).name}`);
        const hinge = hingeSwap.get(`${di}:${id}`);
        if (hinge) reasons.push(`Moderate day: RDL instead of ${getExercise(hinge).name}`);
        const usualOf = usualFrom.get(id);
        if (usualOf) reasons.push(`Your usual variant of ${getExercise(usualOf).name}`);
        if (ex.main && liftTrack === 'novice') {
          scheme = 'lp';
          // RIR-led first sessions, then double progression adds weight once the top is made on every set.
          sets = id === 'deadlift' ? 2 : 3;
          targetRir = 2;
        } else if (ex.main) {
          scheme = model === 'block' ? 'block' : 'dup';
          if (scheme === 'block') {
            sets = BLOCK_SETS[blockPhase!];
            reasons.push(`Strength block: ${blockPhase}`);
          } else {
            sets = 3;
            reasons.push(intent === 'heavy' ? 'Heavy day' : 'Moderate day');
          }
          if (id === 'deadlift') sets = Math.min(sets, 3);
          targetRir = Math.max(1, weekRir);
        } else {
          scheme = 'dp';
          sets = 3;
          // Volume ramp for hypertrophy-leaning goals in the second half of the block (not the heavy vertical pull).
          if (role !== 'primary' && goals.hyp >= 0.3 && !deload && w > Math.ceil(workWeeks / 2)) {
            sets += 1;
            reasons.push('Volume ramp');
          }
          if (role === 'primary') reasons.push(intent === 'heavy' ? 'Heavy day' : 'Moderate day');
          // Compounds stop short of failure (R4.5); isolations may reach it.
          targetRir = role === 'primary' || role === 'secondary' ? Math.max(1, weekRir) : Math.max(0, weekRir);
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
        sets = Math.min(sets, maxSetsFor(id) + Math.max(0, extra));
        if (pairedHinge.has(`${di}:${id}`)) {
          sets = 2;
          reasons.push('Heavy day: deadlift 2 sets after the squat');
        }
        return { exerciseId: id, scheme, sets, repMin, repMax, targetRir, reasons };
      });
      exercises = capSession(exercises, priorities, setCap);
      const block = model === 'block' ? blockPhase : undefined;
      const why = (deload ? 'Deload week: same lifts, fewer sets, easier effort. ' : '') + sessionWhy(intent, zones, day, { block, priorities });
      sessions.push({ id: `${input.id}-w${w}d${di + 1}`, week: w, day: di + 1, deload, exercises, intent, zones, why });
    });
    const thisWeek = sessions.filter((s) => s.week === w);
    fitWeek(thisWeek, priorities, input.sessionMinutes, goals.hyp >= 0.5 && !deload ? WEEKLY_FLOOR : 0, input.hardLimit);
    if (!deload) {
      capWeekVolume(thisWeek, priorities, volumeTargets(goals, priorities), params.setsBand[1], input.sessionMinutes);
      // The cap may have trimmed a priority: run the priority guard again (no time trimming).
      if (priorities.length) fitWeek(thisWeek, priorities);
    }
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

const TRIM = 'Fewer sets: keeps the session within its cap';

/**
 * Hard caps per session (R5.4, R6.1): at most 10 direct sets per muscle (12 for a priority) and 25 sets
 * in all (30 for 90+ minute sessions). Then, when a session length is set, non-priority isolation sets
 * come off until the estimate fits (R6.3), never below 2 sets an exercise. Trims isolations first,
 * non-priority before priority, the exercise with the most sets first.
 */
export function capSession(exercises: PlannedExercise[], priorities: readonly MuscleGroup[], setCap = SESSION_SET_CAP): PlannedExercise[] {
  const out = exercises.map((e) => ({ ...e }));
  const prio = (e: PlannedExercise) => priorities.includes(getExercise(e.exerciseId).muscles[0].group);
  const rank = (e: PlannedExercise) => {
    const r = roleOf(e.exerciseId);
    const tier = r === 'primary' ? 3 : r === 'secondary' ? 1 : 0;
    return tier + (prio(e) ? 2 : 0);
  };
  const trim = (pool: PlannedExercise[]): boolean => {
    const c = pool.filter((e) => e.sets > 2).sort((a, b) => rank(a) - rank(b) || b.sets - a.sets)[0];
    if (!c) return false;
    c.sets -= 1;
    if (!c.reasons.includes(TRIM)) c.reasons.push(TRIM);
    return true;
  };
  for (const g of ALL_GROUPS) {
    const cap = priorities.includes(g) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP;
    const hit = () => out.filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1));
    while (hit().reduce((a, e) => a + e.sets, 0) > cap && trim(hit())) { /* trimmed */ }
  }
  while (out.reduce((a, e) => a + e.sets, 0) > setCap && trim(out)) { /* trimmed */ }
  return out;
}

export const TIME_TRIM = 'Fewer sets: fits your session length';
export const PRIORITY_TRIM = 'Fewer sets: your priority muscles come first';
export const TIME_MOVE = 'One set more: moved from a day short on time';
/** Over the session length by more than this fraction: the session shows its estimate with a warning. */
export const OVER_TIME_FACTOR = 1.1;
/** After dropping an exercise the day still has compounds for every region it trains (no calves left on an upper day). */
export function regionSafe(day: readonly string[]): boolean {
  const comp = day.filter((id) => roleOf(id) === 'primary' || roleOf(id) === 'secondary');
  const lower = comp.filter((id) => getExercise(id).lower).length;
  if (!comp.length) return true;
  if (lower === 0) return day.every((id) => !getExercise(id).lower);
  if (lower === comp.length) return day.every((id) => getExercise(id).lower);
  return true;
}
/** Never more than this over the session length (a hard rule): whole exercises come off first. */
export const HARD_OVER_TIME = 1.2;

/**
 * Fit one week's sessions to the session length (R6.3), never changing order or intent (sets only):
 * a) non-priority exercises down to 2 sets; b) priority exercises down to 3; c) the sets taken off go to a
 * day with spare time that trains the same muscle (a lower day first), within the per-exercise and
 * per-session caps; d) a session still over the length + 10% is flagged `overTime`.
 * Sessions are changed in place. Without a session length only the estimate is recorded.
 */
export function fitWeek(week: PlannedSession[], priorities: readonly MuscleGroup[], minutes?: number, floor = 0, hard = false): void {
  const est = (s: PlannedSession) => estimateMinutes(s.exercises, s.intent);
  const prio = (id: string) => priorities.includes(getExercise(id).muscles[0].group);
  const removed: { id: string; from: PlannedSession }[] = [];
  if (minutes) {
    // Weekly direct sets per muscle (an exercise's weight-1 muscles), and with partial sets (weekVolume).
    const direct = () => {
      const v = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
      for (const s of week) for (const e of s.exercises) for (const m of getExercise(e.exerciseId).muscles) if (m.weight >= 1 && m.group in v) v[m.group] += e.sets;
      return v;
    };
    const weekNo = week[0]?.week ?? 1;
    const tier = (id: string) => { const r = roleOf(id); return r === 'primary' ? 2 : r === 'secondary' ? 1 : 0; };
    const take = (s: PlannedSession, e: PlannedExercise) => {
      e.sets -= 1;
      if (!e.reasons.includes(TIME_TRIM)) e.reasons.push(TIME_TRIM);
      removed.push({ id: e.exerciseId, from: s });
    };
    // Two demand-5 lifts in a session: the lighter one stays at <= 70% of the other's sets (R3.3).
    const pairOk = (s: PlannedSession, e: PlannedExercise) => {
      if (demandOf(e.exerciseId) !== 5) return true;
      const other = s.exercises.find((x) => x !== e && demandOf(x.exerciseId) === 5);
      return !other || other.sets <= 0.7 * (e.sets - 1) || e.sets - 1 <= 0.7 * other.sets;
    };
    for (const s of week) {
      // 1. Drop a non-priority isolation outright when its muscles stay at the weekly floor without it.
      while (est(s) > minutes) {
        const v = weekVolume({ sessions: week }, weekNo);
        const c = s.exercises.filter((e) => tier(e.exerciseId) === 0 && !prio(e.exerciseId)
          && getExercise(e.exerciseId).muscles.every((m) => !(m.group in v) || v[m.group] - e.sets * m.weight >= WEEKLY_FLOOR - 1e-9))
          .sort((a, b) => b.sets - a.sets || (a.exerciseId < b.exerciseId ? -1 : 1))[0];
        // A session keeps at least 3 exercises (R2.1).
        if (!c || s.exercises.length <= 3) break;
        if (!week.every((o) => o === s || dayOverlap(s.exercises.filter((x) => x !== c).map((x) => x.exerciseId), ids(o)) < NEAR_IDENTICAL || dayOverlap(ids(s), ids(o)) >= NEAR_IDENTICAL)) break;
        s.exercises = s.exercises.filter((e) => e !== c);
      }
      // 2. Non-priority sets down to 2: isolations, then secondary compounds, then primaries.
      for (const t of [0, 1, 2]) {
        while (est(s) > minutes) {
          const c = s.exercises.filter((e) => tier(e.exerciseId) === t && !prio(e.exerciseId) && e.sets > 2 && pairOk(s, e))
            .sort((a, b) => b.sets - a.sets || (a.exerciseId < b.exerciseId ? -1 : 1))[0];
          if (!c) break;
          take(s, c);
        }
      }
      // 3. Priority sets down to 3, only while the muscle keeps 12+ direct sets a week and stays ahead of
      // every non-priority muscle. Otherwise the priority keeps its sets and the session warns about time.
      while (est(s) > minutes) {
        const d = direct();
        const top = Math.max(0, ...ALL_GROUPS.filter((g) => !priorities.includes(g)).map((g) => d[g]));
        const c = s.exercises.filter((e) => prio(e.exerciseId) && e.sets > 3 && getExercise(e.exerciseId).muscles
          .every((m) => !(m.weight >= 1 && priorities.includes(m.group)) || (d[m.group] - e.sets >= 12 - 1e-9 && d[m.group] - 1 >= top)))
          .sort((a, b) => tier(a.exerciseId) - tier(b.exerciseId) || b.sets - a.sets || (a.exerciseId < b.exerciseId ? -1 : 1))[0];
        if (!c) break;
        take(s, c);
      }
      // Dropping an exercise must not make this day a near-copy of another one.
      const staysDistinct = (s: PlannedSession, e: PlannedExercise) => {
        const rest = s.exercises.filter((x) => x !== e).map((x) => x.exerciseId);
        return week.every((o) => o === s || dayOverlap(rest, ids(o)) < NEAR_IDENTICAL || dayOverlap(ids(s), ids(o)) >= NEAR_IDENTICAL);
      };
      // 4. Still more than 20% over (a hard limit): drop whole exercises, non-priority isolations first,
      // never below 3 exercises; then primaries down to 2 sets.
      while (est(s) > minutes * HARD_OVER_TIME && s.exercises.length > 3) {
        const c = s.exercises.filter((e) => tier(e.exerciseId) < 2 && regionSafe(s.exercises.filter((x) => x !== e).map((x) => x.exerciseId)) && staysDistinct(s, e))
          .sort((a, b) => (prio(a.exerciseId) ? 1 : 0) - (prio(b.exerciseId) ? 1 : 0) || tier(a.exerciseId) - tier(b.exerciseId) || (a.exerciseId < b.exerciseId ? 1 : -1))[0];
        if (!c) break;
        s.exercises = s.exercises.filter((e) => e !== c);
      }
      while (est(s) > minutes * HARD_OVER_TIME) {
        const c = s.exercises.filter((e) => e.sets > 2 && pairOk(s, e)).sort((a, b) => b.sets - a.sets || (a.exerciseId < b.exerciseId ? -1 : 1))[0];
        if (!c) break;
        take(s, c);
      }
      // 5. Hard limit: keep cutting until it fits. Non-priority accessories go first (sets to 1, then the
      // exercise), then priority and secondary lifts, and main lifts last. A session keeps 2 exercises.
      while (hard && est(s) > minutes) {
        const rank = (e: PlannedExercise) => (prio(e.exerciseId) ? 3 : 0) + tier(e.exerciseId);
        const c = [...s.exercises].filter((e) => e.sets > 1 || s.exercises.length > 2)
          .sort((a, b) => rank(a) - rank(b) || b.sets - a.sets || (a.exerciseId < b.exerciseId ? -1 : 1))[0];
        if (!c) break;
        if (c.sets > 1) take(s, c);
        else s.exercises = s.exercises.filter((e) => e !== c);
      }
    }
    for (const { id, from } of removed) {
      const g = getExercise(id).muscles[0].group;
      const max = maxSetsFor;
      const target = week.filter((s) => s !== from)
        .sort((a, b) => (dayRegion(ids(b)) === 'lower' ? 1 : 0) - (dayRegion(ids(a)) === 'lower' ? 1 : 0) || est(a) - est(b))
        .flatMap((s) => s.exercises.filter((e) => !HEAVY_HINGES.has(e.exerciseId) && getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1) && e.sets < max(e.exerciseId)).map((e) => ({ s, e })))
        .find(({ s, e }) => {
          e.sets += 1;
          const ok = est(s) <= minutes && s.exercises.reduce((a, x) => a + x.sets, 0) <= SESSION_SET_CAP
            && s.exercises.filter((x) => getExercise(x.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1)).reduce((a, x) => a + x.sets, 0)
              <= (priorities.includes(g) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP);
          e.sets -= 1;
          return ok;
        });
      if (!target) continue;
      target.e.sets += 1;
      if (!target.e.reasons.includes(TIME_MOVE)) target.e.reasons.push(TIME_MOVE);
    }
  }
  // Priority guard: no non-priority muscle ends the week above the lowest priority. Non-priority accessory
  // sets (not primaries, not ones that train a priority directly) come off, down to 2 an exercise and the
  // weekly floor for their muscles.
  if (priorities.length) {
    const weekNo = week[0]?.week ?? 1;
    for (let guard = 0; guard < 200; guard++) {
      const v = weekVolume({ sessions: week }, weekNo);
      // R5.1 counting (half sets for secondary muscles): small priorities like triceps are trained mostly by presses.
      const tracked = priorities.filter((g) => g in v);
      if (!tracked.length) break;
      const pmin = Math.min(...tracked.map((g) => v[g]));
      const over = ALL_GROUPS.filter((g) => !priorities.includes(g) && v[g] > pmin + 1e-9);
      const c = week.flatMap((s) => s.exercises.map((e) => ({ s, e })))
        .filter(({ e }) => {
          const ex = getExercise(e.exerciseId);
          return e.sets > 2 && roleOf(e.exerciseId) !== 'primary'
            && ex.muscles.some((m) => m.weight >= 1 && over.includes(m.group))
            && !ex.muscles.some((m) => m.weight >= 1 && priorities.includes(m.group))
            && ex.muscles.every((m) => !(m.group in v) || priorities.includes(m.group) || v[m.group] - m.weight >= Math.min(WEEKLY_FLOOR, v[m.group]) - 1e-9 && v[m.group] - m.weight >= WEEKLY_FLOOR - 1e-9);
        })
        .sort((a, b) => Math.max(...getExercise(b.e.exerciseId).muscles.map((m) => v[m.group] ?? 0)) - Math.max(...getExercise(a.e.exerciseId).muscles.map((m) => v[m.group] ?? 0))
          || b.e.sets - a.e.sets || (a.e.exerciseId < b.e.exerciseId ? -1 : 1))[0];
      if (!c) break;
      c.e.sets -= 1;
      if (!c.e.reasons.includes(PRIORITY_TRIM)) c.e.reasons.push(PRIORITY_TRIM);
    }
  }
  for (const s of week) {
    s.minutes = est(s);
    if (minutes && s.minutes > minutes * OVER_TIME_FACTOR) s.overTime = true;
  }
  // A major muscle the trim took under the weekly floor: say so on the sessions it was cut from.
  if (floor > 0 && removed.length) {
    const v = weekVolume({ sessions: week }, week[0]?.week ?? 1);
    for (const g of MAJOR_MUSCLES.filter((x) => v[x] < floor - 0.5)) {
      for (const s of new Set(removed.filter((r) => getExercise(r.id).muscles.some((m) => m.group === g)).map((r) => r.from))) {
        s.lowVolume = [...new Set([...(s.lowVolume ?? []), g])];
      }
    }
  }
}
export const VOLUME_CAP_TRIM = 'Fewer sets: this muscle is at the top of its weekly range';

/**
 * Weekly volume cap: no muscle with a target above the band top (+2 for a priority). Accessory sets come
 * off first (down to 2), then an isolation that only trains muscles over the cap is dropped (never below
 * 3 exercises). Sessions are changed in place; minutes are recomputed.
 */
export function capWeekVolume(week: PlannedSession[], priorities: readonly MuscleGroup[], targets: Record<MuscleGroup, number>, top: number, minutes?: number): void {
  const weekNo = week[0]?.week ?? 1;
  const capOf = (g: MuscleGroup) => top + (priorities.includes(g) ? 2 : 0);
  for (let guard = 0; guard < 200; guard++) {
    const v = weekVolume({ sessions: week }, weekNo);
    // A priority is never capped below a non-priority muscle (the priority guard).
    const topOther = Math.max(0, ...ALL_GROUPS.filter((g) => !priorities.includes(g)).map((g) => v[g]));
    const over = ALL_GROUPS.filter((g) => targets[g] > 0 && v[g] > (priorities.includes(g) ? Math.max(capOf(g), topOther) : capOf(g)) + 0.5);
    if (!over.length) break;
    // An exercise may give sets when every muscle it trains directly is over the cap.
    const ok = (id: string) => roleOf(id) !== 'primary' && getExercise(id).muscles.filter((m) => m.weight >= 1).every((m) => over.includes(m.group) || !(m.group in v))
      && getExercise(id).muscles.some((m) => m.weight >= 1 && over.includes(m.group));
    const all = week.flatMap((s) => s.exercises.map((e) => ({ s, e }))).filter(({ e }) => ok(e.exerciseId));
    const c = all.filter(({ e }) => e.sets > 2).sort((a, b) => b.e.sets - a.e.sets || (a.e.exerciseId < b.e.exerciseId ? -1 : 1))[0];
    if (c) { c.e.sets -= 1; if (!c.e.reasons.includes(VOLUME_CAP_TRIM)) c.e.reasons.push(VOLUME_CAP_TRIM); continue; }
    const d = all.filter(({ s, e }) => s.exercises.length > 3 && ['isolation', 'calves'].includes(roleOf(e.exerciseId)))
      .sort((a, b) => b.s.exercises.length - a.s.exercises.length || (a.e.exerciseId < b.e.exerciseId ? -1 : 1))[0];
    if (!d) break;
    d.s.exercises = d.s.exercises.filter((e) => e !== d.e);
  }
  for (const s of week) {
    s.minutes = estimateMinutes(s.exercises, s.intent);
    s.overTime = minutes && s.minutes > minutes * OVER_TIME_FACTOR ? true : undefined;
    if (!s.overTime) delete s.overTime;
  }
}

export const TIME_FILL = 'One set more: this day had time to spare';
/** The fill stops at this many sets of one exercise: spread over the day's lifts beats a sixth set of curls. */
export const MAX_FILL_SETS = 5;

/**
 * Spare time on a day goes to that day's muscles (sets only: never a new exercise, never another day).
 * Priorities come first, then the muscle with the fewest weekly sets. A muscle fills up to the middle of
 * its band in week 1, rising to the top in the last working week, so volume still builds over the cycle
 * (+2 for a priority), and a non-priority muscle never passes the lowest priority. The session length and
 * every set cap (exercise, muscle, session, week) hold. Squats, heavy hinges, novice progression lifts, peaking blocks, sore lifts
 * (and their muscles) and deload weeks are left alone.
 */
export function fillSpareTime(meso: Mesocycle, input: GenerateInput, maxWeekSets: number): Mesocycle {
  const minutes = input.sessionMinutes;
  const goals = normaliseGoals(input.goals);
  if (!minutes || goals.hyp < 0.3) return meso;
  const priorities = input.priorities ?? [];
  const isPrio = (g: MuscleGroup) => priorities.includes(g);
  const [lo, hi] = blendParams(goals).setsBand;
  const setCap = minutes >= 90 ? LONG_SESSION_SET_CAP : SESSION_SET_CAP;
  const sessions = meso.sessions.map((s) => (s.deload ? s : { ...s, exercises: s.exercises.map((e) => ({ ...e, reasons: [...e.reasons] })) }));
  const workWeeks = [...new Set(sessions.filter((s) => !s.deload).map((s) => s.week))];
  const last = Math.max(...workWeeks);
  const sum = (es: readonly PlannedExercise[]) => es.reduce((a, e) => a + e.sets, 0);
  // No extra work on a pain-flagged lift or the muscles it trains directly; a peaking block keeps its low sets.
  const sore = new Set(input.liftStates.filter((s) => s.painFlag).map((s) => s.exerciseId));
  const soreMuscles = new Set([...sore].filter(hasExercise).flatMap((id) => getExercise(id).muscles.filter((m) => m.weight >= 1).map((m) => m.group)));
  const peaking = (e: PlannedExercise) => e.scheme === 'block' && meso.blockPhase === 'realisation';
  // Last week first: an earlier week is never filled past what a later one reaches, so volume does not drop.
  let later: Record<MuscleGroup, number> | null = null;
  let laterTotal = maxWeekSets;
  for (const w of [...workWeeks].sort((a, b) => b - a)) {
    const week = sessions.filter((s) => s.week === w);
    const total = () => week.reduce((a, s) => a + sum(s.exercises), 0);
    const room = lo + (hi - lo) * (last > 1 ? 0.5 + (0.5 * (w - 1)) / (last - 1) : 1);
    while (total() < Math.min(maxWeekSets, laterTotal)) {
      const v = weekVolume({ sessions: week }, w);
      const tracked = priorities.filter((g) => g in v);
      const lowest = tracked.length ? Math.min(...tracked.map((g) => v[g])) : Infinity;
      // A muscle is already ahead of a priority (nothing left to trim): spare time then only goes to priorities.
      const behind = ALL_GROUPS.some((g) => !isPrio(g) && v[g] > lowest + 1e-9);
      const fits = (s: PlannedSession, e: PlannedExercise) => {
        const muscles = getExercise(e.exerciseId).muscles.filter((m) => m.group in v);
        const direct = muscles.filter((m) => m.weight >= 1);
        if (!direct.length || sore.has(e.exerciseId) || direct.some((m) => soreMuscles.has(m.group)) || peaking(e)) return false;
        if (e.scheme === 'lp' || demandOf(e.exerciseId) === 5 || HEAVY_HINGES.has(e.exerciseId) || e.sets >= Math.min(MAX_FILL_SETS, maxSetsFor(e.exerciseId))) return false;
        if (sum(s.exercises) >= setCap || (behind && !direct.some((m) => isPrio(m.group)))) return false;
        if (estimateMinutes(s.exercises.map((x) => (x === e ? { ...x, sets: x.sets + 1 } : x)), s.intent) > minutes) return false;
        // Direct muscles stay within this week's room; muscles that only assist stay within the band.
        if (!muscles.every((m) => v[m.group] + m.weight <= (m.weight >= 1 ? room : hi) + (isPrio(m.group) ? 2 : 0) + 1e-9
          && (isPrio(m.group) || v[m.group] + m.weight <= lowest + 1e-9))) return false;
        const cap = later;
        if (cap && !direct.every((m) => v[m.group] + m.weight <= cap[m.group] + 1e-9)) return false;
        return direct.every((m) => sum(s.exercises.filter((x) => getExercise(x.exerciseId).muscles.some((y) => y.group === m.group && y.weight >= 1)))
          < (isPrio(m.group) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP));
      };
      const rank = (e: PlannedExercise) => {
        const direct = getExercise(e.exerciseId).muscles.filter((m) => m.weight >= 1 && m.group in v);
        return { prio: direct.some((m) => isPrio(m.group)) ? 0 : 1, vol: Math.min(...direct.map((m) => v[m.group])) };
      };
      const pick = week.flatMap((s) => s.exercises.filter((e) => fits(s, e)).map((e) => ({ e, ...rank(e) })))
        .sort((a, b) => a.prio - b.prio || a.vol - b.vol || a.e.sets - b.e.sets || (a.e.exerciseId < b.e.exerciseId ? -1 : 1))[0];
      if (!pick) break;
      pick.e.sets += 1;
      if (!pick.e.reasons.includes(TIME_FILL)) pick.e.reasons.push(TIME_FILL);
    }
    for (const s of week) s.minutes = estimateMinutes(s.exercises, s.intent);
    later = weekVolume({ sessions: week }, w);
    laterTotal = total();
  }
  return { ...meso, sessions };
}

/** Week sets per muscle counting only the muscles an exercise trains directly (weight 1). */
export function directVolume(sessions: readonly Pick<PlannedSession, 'exercises'>[]): Record<MuscleGroup, number> {
  const v = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
  for (const s of sessions) for (const e of s.exercises) for (const m of getExercise(e.exerciseId).muscles) if (m.weight >= 1 && m.group in v) v[m.group] += e.sets;
  return v;
}
/** Muscles the weekly floor check covers (R5.2): not the small ones. */
export const MAJOR_MUSCLES: MuscleGroup[] = ['chest', 'back', 'shoulders', 'quads', 'hamstrings', 'glutes'];
/** Weekly sets (week 1) a hypertrophy-leaning plan keeps every major muscle at, time allowing. */
export const WEEKLY_FLOOR = 8;
const ids = (s: PlannedSession) => s.exercises.map((e) => e.exerciseId);

/**
 * A planned exercise moved onto another exercise (a user swap or "use anyway"). On plans with session
 * zones (engine 1.6+) the new exercise takes its own role: its range comes from the day's intent and its
 * tier (R3.8, R4.1), so a bench swapped to a DB press on a heavy day gets the secondary heavy range.
 * Older plans keep the old rule: accessories use double progression, a main lift keeps the scheme.
 * Replay passes the same session, so replay equals live.
 */
export function swapPlanned(pe: PlannedExercise, toId: string, session?: Pick<PlannedSession, 'zones'>): PlannedExercise {
  const to = getExercise(toId);
  const scheme: Scheme = to.main && pe.scheme !== 'dp' ? pe.scheme : 'dp';
  const reasons = [...pe.reasons, `Swapped in for ${getExercise(pe.exerciseId).name}`];
  // A custom plan's fixed range stays with the slot; otherwise no zones = the old rule.
  if (!session?.zones || pe.pinned?.reps) return { ...pe, exerciseId: toId, scheme, reasons };
  const [repMin, repMax] = zoneOf(toId, session.zones);
  return { ...pe, exerciseId: toId, scheme, repMin, repMax, reasons };
}

/** Re-sort a session after a swap, addition or "use anyway" (R3.8): only on 1.6+ plans, logged exercises stay put. */
export function reorderSession<S extends Pick<PlannedSession, 'exercises' | 'intent'>>(s: S, priorities: readonly MuscleGroup[] = [], done: ReadonlySet<string> = new Set()): S {
  if (!s.intent) return s;
  return { ...s, exercises: orderSession(s.exercises, { priorities }, done) };
}
