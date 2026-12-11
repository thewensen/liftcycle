// Cardio cycle generation (pure). A cycle is the plan: weeks of sessions, each with a type, a structure
// and a target RPE. What the user actually gets next is decided from the logs (`replay.ts`), which can hold,
// repeat or step back, and is always trimmed by the safety caps (`caps.ts`). Ids are passed in.
import { buildC25kCycle } from './legacy';
import { buildSegments, ladderFor } from './prescription';
import type { Ladder } from './prescription';
import type { CardioCycle, CardioModality, CardioSessionType, PlannedCardioSession } from './types';

export const CARDIO_GOALS = ['c25k', 'base', '5k', '10k'] as const;
export type CardioGoal = (typeof CARDIO_GOALS)[number];

export const CARDIO_GOAL_LABELS: Record<CardioGoal, string> = { c25k: 'Couch to 5K', base: 'Build a base', '5k': 'Run a faster 5K', '10k': 'Run a 10K' };

/** Recovery weeks: every 4th week (3:1) at 75% of the volume, quality kept short [CONVENTION]. */
export const RECOVERY_EVERY = 4;
export const RECOVERY_FACTOR = 0.75;
/** Race taper: the last week at 50%, the one before at 70% (long blocks), or one week at 60% [Bosquet 2007]. */
export const TAPER_FACTORS = { last: 0.5, secondLast: 0.7, single: 0.6 } as const;
/** Weeks of easy-only base before quality sessions start (race goals). */
export const BUILD_WEEKS = 2;

export interface CardioCycleInput {
  id: string;
  /** ISO time the cycle starts (its origin). */
  at: string;
  index?: number;
  goal: CardioGoal;
  modality?: CardioModality;
  weeks: number;
  sessionsPerWeek: number;
  /** Recent weekly minutes, when known: sets the easy and long starting lengths and the first weekly ramp baseline. */
  baselineWeeklyMins?: number | null;
  /** Weekly ramp the user chose, percent (absent = the +10% default; 0 holds). */
  rampPct?: number;
}

export interface GeneratedCardioCycle { cycle: CardioCycle; notes: string[] }

const clampInt = (n: number, lo: number, hi: number, dflt: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt);

/** Session types per slot for a week. Quality slots are easy during the build weeks. */
function slotTypes(modality: CardioModality, goal: CardioGoal, perWeek: number, week: number, weeks: number): CardioSessionType[] {
  const building = week <= Math.min(BUILD_WEEKS, Math.max(1, weeks - 4));
  if (modality !== 'run') {
    const q: CardioSessionType = building ? 'easy' : 'intervals';
    const table: Record<number, CardioSessionType[]> = { 1: ['easy'], 2: ['easy', q], 3: ['easy', q, 'long'], 4: ['easy', q, 'easy', 'long'], 5: ['easy', q, 'easy', q, 'long'] };
    return table[perWeek];
  }
  if (goal === 'base') {
    const table: Record<number, CardioSessionType[]> = { 1: ['easy'], 2: ['easy', 'long'], 3: ['easy', 'easy', 'long'], 4: ['easy', 'easy', 'easy', 'long'], 5: ['easy', 'easy', 'easy', 'easy', 'long'] };
    return table[perWeek];
  }
  const main: CardioSessionType = building ? 'easy' : goal === '5k' ? 'intervals' : 'tempo';
  const second: CardioSessionType = building ? 'easy' : goal === '5k' ? 'tempo' : 'intervals';
  const table: Record<number, CardioSessionType[]> = { 2: ['easy', main], 3: ['easy', main, 'long'], 4: ['easy', main, 'easy', 'long'], 5: ['easy', main, 'easy', second, 'long'] };
  return table[perWeek];
}

/** Volume factor of a week: recovery and taper weeks scale volume, keep intensity. */
export function weekFactor(w: { recovery: boolean; taper: boolean }, week: number, weeks: number): number {
  if (w.taper) {
    const fromEnd = weeks - week;
    if (weeks >= 8) return fromEnd === 0 ? TAPER_FACTORS.last : TAPER_FACTORS.secondLast;
    return TAPER_FACTORS.single;
  }
  return w.recovery ? RECOVERY_FACTOR : 1;
}

/**
 * The planned ladder step of a session: how many earlier full weeks (not recovery, not taper) had a session
 * of the same type. Deterministic from the cycle's sessions, so replay and rebuilds agree.
 */
export function plannedStep(cycle: Pick<CardioCycle, 'sessions'>, s: Pick<PlannedCardioSession, 'week' | 'type'>): number {
  const weeks = new Set(cycle.sessions.filter((x) => x.week < s.week && x.type === s.type && !x.recovery && !x.taper).map((x) => x.week));
  return weeks.size;
}

/** The ladder a stored cycle was built with (modality from its sessions, starts from its origin baseline). */
export function cycleLadder(cycle: Pick<CardioCycle, 'sessions' | 'origin'>): Ladder {
  const modality = cycle.sessions[0]?.modality ?? 'run';
  const perWeek = cycle.sessions.filter((s) => s.week === 1).length || 1;
  return ladderFor(modality, cycle.origin.baselineWeeklyMins, perWeek);
}

/** Planned sessions of one week, in slot order. */
export const weekSessions = (cycle: Pick<CardioCycle, 'sessions'>, week: number) =>
  cycle.sessions.filter((s) => s.week === week).sort((a, b) => a.slot - b.slot);

/**
 * Build a cardio mesocycle. Couch to 5K uses the verified `C25K` table (9 weeks x 3 run/walk sessions).
 * Base, 5K and 10K (running) and every incline-walk or cycling block are generated from the ladders:
 * steady and interval sessions by duration and RPE, a 3:1 recovery rhythm, and a taper for race goals.
 */
export function generateCardioCycle(i: CardioCycleInput): GeneratedCardioCycle {
  const notes: string[] = [];
  const modality: CardioModality = i.modality ?? 'run';
  let goal: CardioGoal = i.goal;
  if (modality !== 'run' && goal !== 'base') {
    notes.push(`${CARDIO_GOAL_LABELS[goal]} is a running goal: built a steady and interval block for ${modality === 'cycle' ? 'cycling' : 'incline walking'} instead.`);
    goal = 'base';
  }
  const rampPct = typeof i.rampPct === 'number' && Number.isFinite(i.rampPct) && i.rampPct >= 0 ? i.rampPct : undefined;

  if (goal === 'c25k') {
    const c = buildC25kCycle({ id: i.id, at: i.at });
    if (i.weeks !== c.weeks || i.sessionsPerWeek !== 3) notes.push('Couch to 5K is 9 weeks of 3 run/walk sessions; the program keeps that shape.');
    return { cycle: { ...c, index: i.index ?? 1, ...(rampPct !== undefined ? { rampPct } : {}) }, notes };
  }

  const race = modality === 'run' && (goal === '5k' || goal === '10k');
  const minWeeks = race ? 6 : 4;
  const weeks = clampInt(i.weeks, minWeeks, 16, 8);
  const perWeek = clampInt(i.sessionsPerWeek, race ? 2 : 1, 5, 3);
  if (weeks !== i.weeks) notes.push(`${CARDIO_GOAL_LABELS[goal]} blocks run ${minWeeks} to 16 weeks: planned ${weeks}.`);
  if (perWeek !== i.sessionsPerWeek) notes.push(`Planned ${perWeek} sessions a week (${race ? 2 : 1} to 5).`);
  const baseline = typeof i.baselineWeeklyMins === 'number' && Number.isFinite(i.baselineWeeklyMins) && i.baselineWeeklyMins > 0 ? Math.round(i.baselineWeeklyMins) : null;
  const ladder = ladderFor(modality, baseline, perWeek);
  const taperWeeks = race ? (weeks >= 8 ? 2 : 1) : 0;

  const sessions: PlannedCardioSession[] = [];
  for (let week = 1; week <= weeks; week++) {
    const taper = week > weeks - taperWeeks;
    const recovery = !taper && week % RECOVERY_EVERY === 0;
    const factor = weekFactor({ recovery, taper }, week, weeks);
    slotTypes(modality, goal, perWeek, week, weeks).forEach((type, k) => {
      const draft = { week, type };
      const step = plannedStep({ sessions }, draft);
      sessions.push({ id: `${i.id}-w${week}s${k + 1}`, week, slot: k + 1, type, modality, segments: buildSegments(ladder, type, step, factor), recovery, taper });
    });
  }
  const cycle: CardioCycle = {
    id: i.id, index: i.index ?? 1, program: goal, goal, weeks, sessions,
    origin: { placedAt: null, baselineWeeklyMins: baseline, at: i.at },
    ...(rampPct !== undefined ? { rampPct } : {}),
    status: 'active', createdAt: i.at, updatedAt: i.at,
  };
  return { cycle, notes };
}
