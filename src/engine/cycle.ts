import { blendParams, chooseModel, normaliseGoals } from './goals';
import { canDo, DEFAULT_EQUIPMENT, preferredVariant, substitute } from './equipment';
import { ACCESSORY_FOR, ALL_GROUPS, getExercise } from './exercises';
import { dayIntents, demandOf, estimateMinutes, HEAVY_HINGES, orderIds, orderSession, roleOf, sessionWhy, zoneOf, zonesFor } from './session';
import { HARD_CAP_FACTOR, MAX_SETS, weekVolume } from './volume';
import type {
  Adjustments, BlockPhase, EquipmentProfile, Goals, LiftState, Mesocycle, Model, MuscleGroup, Pattern, PlannedExercise, PlannedSession, Scheme, SessionIntent, Track,
} from './types';
import { balanceVolume } from './volume';
import { repairPlan, sessionLengthAdvice, type SessionLengthAdvice } from './quality';

/**
 * 1.6.0: session construction rules (computed order, one intent per session, region-aware additions,
 * frequency and pattern coverage, per-session caps). Plans made by older versions keep their sessions
 * until Rebuild plan or the next cycle.
 * 1.7.0: every generated plan is audited (audit.ts) and soft findings are repaired (quality.ts).
 */
export const ENGINE_VERSION = '1.7.0';

export const EMPTY_ADJUSTMENTS: Adjustments = { swaps: {}, added: [], extraSets: {}, repShift: [] };

/** Day templates (exercise ids) by training days per week. */
export const TEMPLATES: Record<number, string[][]> = {
  // Full body A / B: both days push, pull, knee and hip (R2.3); the frequency repair adds the small muscles.
  2: [
    ['squat', 'bench', 'pulldown', 'rdl', 'lateral_raise', 'curl'],
    ['deadlift', 'ohp', 'incline_db', 'row', 'leg_press', 'pushdown'],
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
const regionFits = (lower: boolean, day: readonly string[]) => {
  if (!day.length) return true;
  const r = dayRegion(day);
  return r === 'full' || r === (lower ? 'lower' : 'upper');
};
/** Same exercise or the same movement on other kit (R2.4). */
export const sameMovement = (a: string, b: string) => {
  if (a === b) return true;
  const ma = getExercise(a).movement;
  return !!ma && ma === getExercise(b).movement;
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
): DayPlan {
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
      .filter((i) => days[i].length < MAX_PER_DAY && regionFits(ex.lower, days[i]))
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
        const day = days.map((_, i) => i).filter((i) => !trains(days[i], g) && days[i].length < MAX_PER_DAY && regionFits(lower, days[i]))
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
  return { days, substitutions, dropped: [...dropped], usual };
}

export function buildDays(daysPerWeek: number, adj: Adjustments, eq: EquipmentProfile = DEFAULT_EQUIPMENT): string[][] {
  return planDays(daysPerWeek, adj, eq).days;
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
  /** Internal (balancer fallback): the frequency floor covers the goal's muscles only, not extra priorities. */
  frequencyOnlyForGoals?: boolean;
  /** Per-exercise set change from the balancer (internal; see balanceVolume). */
  balance?: Record<string, number>;
  /** false: skip the audit-driven repair (tests compare with and without it). */
  repair?: boolean;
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
  if (input.priorities && !input.balance && input.repair === false) return balanceVolume(input, buildMesocycle);
  if (input.priorities && !input.balance) {
    // The repair stays within the balancer's hard cap, measured against the plain template.
    const cap = Math.floor(weeklySets(buildMesocycle({ ...input, priorities: undefined, balance: undefined })) * HARD_CAP_FACTOR);
    return repairPlan(input, (i) => balanceVolume(i, buildMesocycle), cap);
  }
  return buildMesocycle(input);
}

/** Session length the plan needs, and the trade-off at the user's length (see quality.ts). */
export function recommendedSessionMins(input: GenerateInput): SessionLengthAdvice {
  return sessionLengthAdvice(input, generateMesocycle);
}

function buildMesocycle(input: GenerateInput): Mesocycle {
  const goals = normaliseGoals(input.goals);
  const track = overallTrack(input);
  const model: Model = chooseModel(goals, track);
  const params = blendParams(goals);
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const prefer = input.preferred ?? historyPreference(input.liftStates);
  const priorities = input.priorities ?? [];
  // Frequency floor (R1.1) for every muscle with a weekly target; calves only when a priority.
  const repair = ALL_GROUPS.filter((g) => (priorities.includes(g) && !input.frequencyOnlyForGoals) || (goals.hyp >= 0.3 && g !== 'calves'));
  const plan = planDays(input.daysPerWeek, input.adjustments, eq, prefer, repair);
  const { substitutions, dropped, usual } = plan;
  // Order is computed, never inherited from the template (R3.1).
  const days = plan.days.map((d) => orderIds(d, { priorities }));
  const subFrom = new Map(Object.entries(substitutions).map(([from, to]) => [to, from]));
  const usualFrom = new Map(Object.entries(usual).map(([from, to]) => [to, from]));
  const blockPhase = model === 'block' ? input.blockPhase ?? 'accumulation' : undefined;

  // One intent per day (R4.1, R4.3). A rep shift (a stalled lift) swaps heavy and moderate on its days.
  // Block and novice LP: every day is a heavy day for the main lifts (LP uses the goal's heavy range).
  const intents: SessionIntent[] = model === 'dup' ? dayIntents(days) : days.map(() => 'heavy');
  for (const id of input.adjustments.repShift) {
    days.forEach((d, i) => { if (d.includes(id)) intents[i] = intents[i] === 'heavy' ? 'moderate' : 'heavy'; });
  }
  // Deadlifts and other high-fatigue hinges only on heavy days: a moderate day hinges with an RDL (6-10).
  const hingeSwap = new Map<string, string>();
  days.forEach((d, i) => {
    if (intents[i] !== 'moderate') return;
    for (const id of d.filter((x) => HEAVY_HINGES.has(x))) {
      const rdl = ['rdl', 'db_rdl', 'smith_rdl', 'sl_rdl'].find((x) => canDo(x, eq));
      const k = d.indexOf(id);
      if (rdl && !d.some((x) => sameMovement(x, rdl))) { d[k] = rdl; hingeSwap.set(`${i}:${rdl}`, id); } else d.splice(k, 1);
    }
    days[i] = orderIds(d, { priorities });
  });
  // With a strength goal (30%+), the heavy lower day hinges with the deadlift (3-6 reps) instead of the
  // RDL, so the lift is still trained. Beside a squat it is held at 2 sets (<= 70% of the squat's, R3.3).
  const pairedHinge = new Set<string>();
  if (model === 'dup' && goals.str >= 0.3) {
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
    fitWeek(sessions.filter((s) => s.week === w), priorities, input.sessionMinutes, goals.hyp >= 0.5 && !deload ? WEEKLY_FLOOR : 0);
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

/**
 * Fit one week's sessions to the session length (R6.3), never changing order or intent (sets only):
 * a) non-priority exercises down to 2 sets; b) priority exercises down to 3; c) the sets taken off go to a
 * day with spare time that trains the same muscle (a lower day first), within the per-exercise and
 * per-session caps; d) a session still over the length + 10% is flagged `overTime`.
 * Sessions are changed in place. Without a session length only the estimate is recorded.
 */
export function fitWeek(week: PlannedSession[], priorities: readonly MuscleGroup[], minutes?: number, floor = 0): void {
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
    }
    for (const { id, from } of removed) {
      const g = getExercise(id).muscles[0].group;
      const max = (x: string) => (x === 'deadlift' ? MAX_SETS.deadlift : roleOf(x) === 'primary' ? MAX_SETS.main : MAX_SETS.accessory);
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
  if (!session?.zones) return { ...pe, exerciseId: toId, scheme, reasons };
  const [repMin, repMax] = zoneOf(toId, session.zones);
  return { ...pe, exerciseId: toId, scheme, repMin, repMax, reasons };
}

/** Re-sort a session after a swap, addition or "use anyway" (R3.8): only on 1.6+ plans, logged exercises stay put. */
export function reorderSession<S extends Pick<PlannedSession, 'exercises' | 'intent'>>(s: S, priorities: readonly MuscleGroup[] = [], done: ReadonlySet<string> = new Set()): S {
  if (!s.intent) return s;
  return { ...s, exercises: orderSession(s.exercises, { priorities }, done) };
}
