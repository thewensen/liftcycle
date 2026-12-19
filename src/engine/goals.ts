import type { GoalKey, Goals, Model, Track, WeaknessType } from './types';

export const GOAL_KEYS: GoalKey[] = ['hyp', 'str', 'fit', 'fat'];

export const GOAL_LABELS: Record<GoalKey, string> = {
  hyp: 'Build muscle',
  str: 'Get strong',
  fit: 'General fitness',
  fat: 'Lean out (keep muscle)',
};

/** Normalise to sum 1. All-zero input falls back to balanced hypertrophy. */
export function normaliseGoals(g: Partial<Goals>): Goals {
  const raw = GOAL_KEYS.map((k) => Math.max(0, g[k] ?? 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (sum === 0) return { hyp: 1, str: 0, fit: 0, fat: 0 };
  const out = {} as Goals;
  GOAL_KEYS.forEach((k, i) => (out[k] = raw[i] / sum));
  return out;
}

export function dominantGoal(g: Goals): GoalKey {
  return GOAL_KEYS.reduce((best, k) => (g[k] > g[best] ? k : best), GOAL_KEYS[0]);
}

interface GoalColumn {
  mainReps: [number, number]; // heavy-day rep range
  mainRepsAlt: [number, number]; // moderate-day rep range
  accReps: [number, number];
  setsBand: [number, number]; // weekly hard sets per muscle
  rirStart: number;
  rirEnd: number;
}

/** Plan section 2.1. Defaults; several are practitioner norms (thin evidence). */
const COLUMNS: Record<GoalKey, GoalColumn> = {
  hyp: { mainReps: [6, 8], mainRepsAlt: [10, 12], accReps: [10, 15], setsBand: [10, 20], rirStart: 3, rirEnd: 1 },
  str: { mainReps: [3, 5], mainRepsAlt: [6, 8], accReps: [6, 10], setsBand: [6, 12], rirStart: 3, rirEnd: 1 },
  fit: { mainReps: [8, 10], mainRepsAlt: [10, 12], accReps: [10, 15], setsBand: [4, 10], rirStart: 3, rirEnd: 2 },
  fat: { mainReps: [5, 8], mainRepsAlt: [8, 10], accReps: [8, 12], setsBand: [6, 12], rirStart: 3, rirEnd: 2 },
};

export interface BlendedParams {
  mainReps: [number, number];
  mainRepsAlt: [number, number];
  accReps: [number, number];
  setsBand: [number, number];
  rirStart: number;
  rirEnd: number;
}

const blend = (g: Goals, pick: (c: GoalColumn) => number) =>
  GOAL_KEYS.reduce((acc, k) => acc + g[k] * pick(COLUMNS[k]), 0);

/** Rep ranges are 2 to 5 reps wide (e.g. 6–8, 10–15): narrow enough to aim at, wide enough to progress through. */
export const MIN_RANGE_WIDTH = 2;
export const MAX_RANGE_WIDTH = 5;

const range = (g: Goals, pick: (c: GoalColumn) => [number, number]): [number, number] => {
  const lo = Math.round(blend(g, (c) => pick(c)[0]));
  const hi = Math.round(blend(g, (c) => pick(c)[1]));
  return [lo, Math.min(lo + MAX_RANGE_WIDTH, Math.max(lo + MIN_RANGE_WIDTH, hi))];
};

/** Like `range`, for set bands (any width). */
const band = (g: Goals, pick: (c: GoalColumn) => [number, number]): [number, number] => {
  const lo = Math.round(blend(g, (c) => pick(c)[0]));
  const hi = Math.round(blend(g, (c) => pick(c)[1]));
  return [lo, Math.max(lo + 1, hi)];
};

export function blendParams(goals: Goals): BlendedParams {
  const g = normaliseGoals(goals);
  return {
    mainReps: range(g, (c) => c.mainReps),
    mainRepsAlt: range(g, (c) => c.mainRepsAlt),
    accReps: range(g, (c) => c.accReps),
    setsBand: band(g, (c) => c.setsBand),
    rirStart: Math.round(blend(g, (c) => c.rirStart)),
    rirEnd: Math.round(blend(g, (c) => c.rirEnd)),
  };
}

/** Model for the main lifts. Block periodisation only when strength is 60% or more (R4.4); below, DUP with one intent per day. */
/**
 * Periodisation the user picked in Plan settings. Absent = automatic (from the goals). Novices always run
 * linear progression whatever the choice: it is the fastest safe model while every session can add load.
 */
export type Periodisation = 'dup' | 'block';

export function chooseModel(goals: Goals, track: Track, pref?: Periodisation): Model {
  if (track === 'novice') return 'lp';
  if (pref) return pref;
  const g = normaliseGoals(goals);
  if (g.str >= 0.6) return 'block';
  return 'dup';
}

/** Plan 2.6 goal weighting of weakness types. */
const WEIGHTS: Record<WeaknessType, Record<GoalKey, number>> = {
  volume: { hyp: 1, str: 0.4, fit: 0.6, fat: 0.4 },
  balance: { hyp: 1, str: 0.5, fit: 1, fat: 0.6 },
  ratio: { hyp: 0.5, str: 1, fit: 0.7, fat: 0.4 },
  stall: { hyp: 0.6, str: 1, fit: 0.4, fat: 0.5 },
  retention: { hyp: 0.3, str: 0.6, fit: 0.3, fat: 1 },
  adherence: { hyp: 0.8, str: 0.8, fit: 1, fat: 1 },
};

export function weaknessWeight(type: WeaknessType, goals: Goals): number {
  const g = normaliseGoals(goals);
  return GOAL_KEYS.reduce((acc, k) => acc + g[k] * WEIGHTS[type][k], 0);
}

/** Novice if under 6 months of training. */
export function initialTrack(experienceMonths: number): Track {
  return experienceMonths < 6 ? 'novice' : 'main';
}
