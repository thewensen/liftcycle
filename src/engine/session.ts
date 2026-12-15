// Session construction rules (spec: aios/plans/session-construction-rules.md). Pure and deterministic.
//
// - Roles and demand per exercise (R2.2), derived from the library so every exercise has one.
// - `orderSession`: the order of a session is computed, never inherited from the template (R3.1-R3.6).
// - Session intent (heavy / moderate) and the rep zone of each tier on that day (R4.1-R4.3).
// - A time estimate for a session (R6.3).
import { getExercise } from './exercises';
import type { BlockPhase, Exercise, Goals, MuscleGroup, PlannedExercise, SessionIntent, SessionZones } from './types';

export type Role = 'primary' | 'secondary' | 'isolation' | 'calves' | 'core';
export type Loading = 'free' | 'cable' | 'machine';

/** Compounds that are primary although they are not barbell `main` lifts (R2.2): heavy vertical pulls. */
const EXTRA_PRIMARY = new Set(['pull_up', 'chin_up']);
const UNILATERAL = new Set(['db_row', 'sl_rdl', 'sl_hip_thrust', 'kb_press', 'landmine_press', 'landmine_row']);
const DEMAND: Record<string, number> = {
  squat: 5, front_squat: 5, smith_squat: 5, deadlift: 5, hex_deadlift: 5,
  bench: 4, cg_bench: 4, smith_bench: 4, ohp: 4, smith_ohp: 4, row: 4, smith_row: 4, pull_up: 4, chin_up: 4,
  rdl: 4, smith_rdl: 4, good_morning: 4, incline_bench: 4,
};
/** Size rank of a muscle (R3.2 step 6): bigger first. */
const SIZE: MuscleGroup[] = ['quads', 'glutes', 'back', 'hamstrings', 'chest', 'shoulders', 'triceps', 'biceps', 'calves', 'core'];
const TIER: Role[] = ['primary', 'secondary', 'isolation', 'calves', 'core'];

export function primaryMuscle(ex: Exercise): MuscleGroup {
  return ex.muscles[0].group;
}

export function roleOf(id: string): Role {
  const ex = getExercise(id);
  const m = primaryMuscle(ex);
  if (m === 'core') return 'core';
  if (m === 'calves') return 'calves';
  if (ex.main || EXTRA_PRIMARY.has(id)) return 'primary';
  return ex.pattern === 'isolation' ? 'isolation' : 'secondary';
}

/** Systemic fatigue plus skill and stability, 1-5 (R2.2). */
export function demandOf(id: string): number {
  if (DEMAND[id]) return DEMAND[id];
  const role = roleOf(id);
  if (role === 'calves' || role === 'core') return 1;
  if (role === 'isolation') return 2;
  return 3;
}

export function isBilateral(id: string): boolean {
  return getExercise(id).pattern !== 'lunge' && !UNILATERAL.has(id);
}

export function loadingOf(id: string): Loading {
  const ex = getExercise(id);
  if (ex.loadType !== 'stack') return 'free';
  return ex.requires.some((r) => r.includes('cable')) ? 'cable' : 'machine';
}

/** Compound = primary or secondary. */
export const isCompound = (id: string) => { const r = roleOf(id); return r === 'primary' || r === 'secondary'; };

type Dir = 'push' | 'pull' | null;
const dirOf = (id: string): Dir => {
  const p = getExercise(id).pattern;
  return p === 'h_push' || p === 'v_push' ? 'push' : p === 'h_pull' || p === 'v_pull' ? 'pull' : null;
};

export interface OrderContext {
  priorities?: readonly MuscleGroup[];
}

/** Tier index; calves that are a priority move up into the isolation tier, first in it (R3.6). */
function tierOf(id: string, prio: ReadonlySet<MuscleGroup>): number {
  const r = roleOf(id);
  if (r === 'calves' && prio.has('calves')) return TIER.indexOf('isolation');
  return TIER.indexOf(r);
}

/** The lexicographic key of R3.2 (smaller sorts first). */
function key(id: string, prio: ReadonlySet<MuscleGroup>): (number | string)[] {
  const ex = getExercise(id);
  const m = primaryMuscle(ex);
  const loading = loadingOf(id);
  return [
    tierOf(id, prio),
    // The most demanding lift (squat, deadlift) opens the session, ahead of a priority (review).
    roleOf(id) === 'primary' && demandOf(id) === 5 ? 0 : 1,
    prio.has(m) ? 0 : 1,
    // A priority calf raise goes first among the isolations (it costs almost nothing).
    roleOf(id) === 'calves' ? 0 : 1,
    -demandOf(id),
    isBilateral(id) ? 0 : 1,
    loading === 'free' ? 0 : loading === 'cable' ? 1 : 2,
    SIZE.indexOf(m),
    id,
  ];
}

const cmp = (a: (number | string)[], b: (number | string)[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};

/**
 * Sort exercise ids into session order (R3.2): tier (primary, secondary, isolation, calves, core),
 * then priority muscle, demand, bilateral, free weight, muscle size, id. Among primaries that tie on
 * priority and demand, push and pull alternate (R3.4). Deterministic, idempotent and a permutation.
 */
export function orderIds(ids: readonly string[], ctx: OrderContext = {}): string[] {
  const prio = new Set(ctx.priorities ?? []);
  const rest = [...ids].sort((a, b) => cmp(key(a, prio), key(b, prio)));
  const out: string[] = [];
  let last: Dir = null;
  while (rest.length) {
    let pick = 0;
    const k0 = key(rest[0], prio);
    if (roleOf(rest[0]) === 'primary' && last) {
      // Same tier, priority flag and demand as the best candidate: prefer the other direction.
      const i = rest.findIndex((id) => { const k = key(id, prio); return k[0] === k0[0] && k[1] === k0[1] && k[2] === k0[2] && k[4] === k0[4] && dirOf(id) && dirOf(id) !== last; });
      if (i > 0 && dirOf(rest[0]) === last) pick = i;
    }
    const [id] = rest.splice(pick, 1);
    out.push(id);
    if (roleOf(id) === 'primary') last = dirOf(id);
  }
  return out;
}

/**
 * Order a session's planned exercises. `done` exercises (sets already logged today) keep their exact
 * place; only the rest are sorted, into the remaining slots (R3.8).
 */
export function orderSession<T extends Pick<PlannedExercise, 'exerciseId'>>(exercises: readonly T[], ctx: OrderContext = {}, done: ReadonlySet<string> = new Set()): T[] {
  const open = exercises.filter((e) => !done.has(e.exerciseId));
  const byId = new Map(open.map((e) => [e.exerciseId, e]));
  const sorted = orderIds(open.map((e) => e.exerciseId), ctx).map((id) => byId.get(id)!);
  return exercises.map((e) => (done.has(e.exerciseId) ? e : sorted.shift()!));
}

// ---------------------------------------------------------------- intent and rep zones (R4)

/** Block periodisation only for strength-dominant goals (R4.4): never at the 40% default. */
export const BLOCK_MIN_STRENGTH = 0.6;

export const STRENGTH_HEAVY: [number, number] = [3, 6];
export const BLOCK_PRIMARY: Record<BlockPhase, [number, number]> = { accumulation: [6, 8], intensification: [3, 5], realisation: [1, 3] };

/** Rep zones per tier for an intent and goal blend (R4.2). Every range is 2-5 reps wide. */
export function zonesFor(intent: SessionIntent, goals: Goals, block?: BlockPhase): SessionZones {
  const s = goals.str;
  // Strength-dominant goals (0.6+): heavy primaries 3-6 reps (review); otherwise the blend.
  const heavy: [number, number] = s >= BLOCK_MIN_STRENGTH ? STRENGTH_HEAVY : [Math.max(3, Math.round(6 - 2 * s)), Math.min(8, Math.round(8 - 2 * s))];
  const moderate: [number, number] = s < 0.5 ? [8, 10] : [6, 8];
  // Blocks: the phase sets the heavy days (accumulation 3-6); moderate days stay 6-8.
  const primary = block ? (intent === 'heavy' ? (block === 'accumulation' ? STRENGTH_HEAVY : BLOCK_PRIMARY[block]) : [6, 8] as [number, number]) : intent === 'heavy' ? heavy : moderate;
  const secondary: [number, number] = intent === 'heavy' ? [6, 10] : [8, 12];
  return { primary, secondary, isolation: [10, 15] };
}

/** Exercises that work best with higher reps (R4.2: lateral raises 12-20, kept to a 2-5 wide range). */
const HIGH_REP = new Set(['lateral_raise', 'rear_delt', 'face_pull']);

/** High-fatigue hinges: never more than 6 reps a set, and only on heavy days (moderate days use an RDL). */
export const HEAVY_HINGES = new Set(['deadlift', 'hex_deadlift', 'good_morning']);
export const HINGE_REPS: [number, number] = [3, 6];
/** Romanian deadlifts (any kit): 6-10 reps on every day. */
export const RDL_REPS: [number, number] = [6, 10];

/** The rep range an exercise gets on a session with these zones. */
export function zoneOf(id: string, zones: SessionZones): [number, number] {
  if (HEAVY_HINGES.has(id)) {
    const [lo, hi] = id === 'good_morning' ? zones.secondary : zones.primary;
    const bottom = Math.max(HINGE_REPS[0], Math.min(lo, HINGE_REPS[1] - 2));
    const top = Math.min(HINGE_REPS[1], Math.max(hi, bottom + 2));
    return [bottom, top];
  }
  if (getExercise(id).movement === 'rdl') return RDL_REPS;
  const r = roleOf(id);
  if (r === 'primary') {
    // A bodyweight pull-up is not a 1-3 rep lift: non-barbell primaries bottom out at 3-5.
    const [lo, hi] = zones.primary;
    return getExercise(id).main || lo >= 3 ? [lo, hi] : [3, 5];
  }
  if (r === 'secondary') return zones.secondary;
  if (HIGH_REP.has(getExercise(id).movement ?? '')) return [12, 15];
  return zones.isolation;
}

/**
 * Intent per training day (R4.3). Each primary lift trained on two or more days alternates heavy and
 * moderate across them; a lift trained once keeps its day's intent. Heavy days come earlier in the
 * week and the split is about half heavy. Small search (2^days, days <= 6).
 */
export function dayIntents(days: readonly string[][]): SessionIntent[] {
  const n = days.length;
  const lifts = [...new Set(days.flat().filter((id) => roleOf(id) === 'primary'))];
  let best: SessionIntent[] = [];
  let bestScore = Infinity;
  for (let mask = 0; mask < 1 << n; mask++) {
    const it: SessionIntent[] = days.map((_, i) => ((mask >> i) & 1 ? 'moderate' : 'heavy'));
    let score = 0;
    for (const id of lifts) {
      const on = days.map((d, i) => (d.includes(id) ? it[i] : null)).filter(Boolean);
      if (on.length > 1 && new Set(on).size === 1) score += 100;
    }
    const heavy = it.filter((x) => x === 'heavy').length;
    score += 10 * Math.abs(heavy - Math.ceil(n / 2));
    it.forEach((x, i) => { if (x === 'heavy') score += i; });
    if (score < bestScore) { bestScore = score; best = it; }
  }
  return best;
}

// ---------------------------------------------------------------- time (R6.3)

const restSec = (id: string, repMin: number) => {
  const r = roleOf(id);
  if (r === 'primary') return repMin <= 6 ? 180 : 135;
  if (r === 'secondary') return repMin <= 8 ? 135 : 105;
  return 75;
};

/** Ramp-up sets the estimate counts (R6.3): primaries 3 (heavy day 4), the first secondary of a pattern 1. */
export function estimateMinutes(exercises: readonly Pick<PlannedExercise, 'exerciseId' | 'sets' | 'repMin' | 'repMax'>[], intent?: SessionIntent): number {
  const patterns = new Set<string>();
  let sec = 5 * 60;
  for (const e of exercises) {
    const r = roleOf(e.exerciseId);
    let warm = 0;
    if (r === 'primary') warm = intent === 'heavy' ? 4 : 3;
    else if (r === 'secondary' && !patterns.has(getExercise(e.exerciseId).pattern)) warm = 1;
    if (r === 'primary' || r === 'secondary') patterns.add(getExercise(e.exerciseId).pattern);
    const reps = (e.repMin + e.repMax) / 2;
    sec += warm * 90 + e.sets * (reps * 4 + restSec(e.exerciseId, e.repMin));
  }
  return Math.round(sec / 60);
}

// ---------------------------------------------------------------- copy

const range = ([a, b]: [number, number]) => `${a}–${b}`;

/** One short line: why the session looks the way it does (the day's intent and its order). */
export function sessionWhy(intent: SessionIntent, zones: SessionZones, ids: readonly string[], opts: { block?: BlockPhase; priorities?: readonly MuscleGroup[] } = {}): string {
  const head = opts.block
    ? `Strength block (${opts.block}): main lifts ${range(zones.primary)} reps`
    : `${intent === 'heavy' ? 'Heavy' : 'Moderate'} day: main lifts ${range(zones.primary)} reps`;
  const hasSecondary = ids.some((id) => roleOf(id) === 'secondary');
  const parts = [head + (hasSecondary ? `, other compounds ${range(zones.secondary)}` : '') + '.'];
  parts.push('Heaviest lifts first while you are fresh, then accessories.');
  const prio = new Set(opts.priorities ?? []);
  if (prio.has('calves') && ids.some((id) => roleOf(id) === 'calves')) parts.push('Calves come early: a priority.');
  return parts.join(' ');
}
