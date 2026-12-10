import { estimate1RM, floorLoad, pctOf1RM, roundLoad, sessionE1RM, updateTrend } from './e1rm';
import { atLeastMin, getExercise } from './exercises';
import type { LiftState, LoggedSet, Outcome, PlannedExercise, Prescription, Track } from './types';

/** Hard cap on engine-prescribed load increase per session (plan 2.5). */
export function loadJumpCap(lower: boolean): number {
  return lower ? 0.075 : 0.05;
}

/** While calibrating, e1RM may grow at most this factor per session (guards fat-fingered loads). */
export const CALIBRATION_E1RM_GROWTH = 1.5;
/** While calibrating, prescribed load may be at most this factor of the last working load. */
export const CALIBRATION_LOAD_CAP = 1.5;

/** Novice LP step in kg. Halves after the first reset. */
export function noviceStep(lower: boolean, resets: number): number {
  if (resets >= 1) return 2.5;
  return lower ? 5 : 2.5;
}

export function initLiftState(
  exerciseId: string,
  track: Track,
  baseline: { load: number; reps: number; rir?: number } | null,
  now: string,
): LiftState {
  const ex = getExercise(exerciseId);
  let e1rm: number | null = null;
  let workingLoad = atLeastMin(exerciseId, ex.increment * 4); // conservative default; calibrated by the first sessions
  if (baseline && baseline.load > 0 && baseline.reps > 0) {
    e1rm = estimate1RM(baseline.load, baseline.reps, baseline.rir ?? 0);
    if (track === 'novice' || !ex.main) {
      // Start novices and accessories well below the tested set so technique comes first.
      workingLoad = atLeastMin(exerciseId, floorLoad(baseline.load * 0.8, ex.increment));
    } else {
      workingLoad = baseline.load;
    }
  }
  return {
    exerciseId,
    origin: { track, baseline: baseline ? { ...baseline } : null, at: now },
    track: ex.main ? track : 'main',
    workingLoad,
    e1rm,
    e1rmHistory: e1rm === null ? [] : [{ date: now, value: e1rm }],
    outcomes: [],
    missStreak: 0,
    resets: 0,
    painFlag: false,
    updatedAt: now,
  };
}

/** Fewer than 3 e1RM data points: estimates are still settling. */
export function isCalibrating(state: LiftState): boolean {
  return state.e1rmHistory.length < 3;
}

/** Target reps for a planned exercise: bottom of the range for dp/lp, mid for e1RM schemes. */
function targetReps(p: PlannedExercise): number {
  if (p.scheme === 'dup' || p.scheme === 'block') return Math.round((p.repMin + p.repMax) / 2);
  return p.repMin;
}

/** Build today's prescription for one planned exercise. */
export function prescribe(
  plan: PlannedExercise,
  state: LiftState,
  opts: { deload?: boolean; lightDay?: boolean } = {},
): Prescription {
  const ex = getExercise(plan.exerciseId);
  const reasons = [...plan.reasons];
  let sets = plan.sets;
  let reps = targetReps(plan);
  let rir = plan.targetRir;
  let load: number;

  if ((plan.scheme === 'dup' || plan.scheme === 'block') && state.e1rm !== null) {
    load = roundLoad(state.e1rm * pctOf1RM(reps, rir), ex.increment);
    const cap = floorLoad(state.workingLoad * (1 + loadJumpCap(ex.lower)), ex.increment);
    const calCap = floorLoad(state.workingLoad * CALIBRATION_LOAD_CAP, ex.increment);
    if (!isCalibrating(state) && load > cap) {
      load = cap;
      reasons.push('Capped: max load jump per session');
    } else if (isCalibrating(state) && load > calCap) {
      load = calCap;
      reasons.push('Capped: calibration load sanity limit');
    }
    reasons.push(`From e1RM ${state.e1rm.toFixed(1)} kg: ${reps} reps @ RIR ${rir}`);
  } else {
    load = state.workingLoad;
    if (plan.scheme === 'lp') reasons.push('Linear progression: add weight when all reps are made');
    else if (plan.scheme !== 'dp') reasons.push('Calibration: start light; enter honest RIR so the app can learn your level');
    else reasons.push(`Double progression: reach ${plan.repMax} reps on all sets, then add weight`);
    if (plan.scheme === 'dp') reps = Math.max(plan.repMin, Math.min(plan.repMax, reps));
  }

  if (state.painFlag) {
    load = Math.min(load, state.workingLoad);
    reasons.push('Pain flagged last time: no progression');
  }
  if (opts.deload) {
    sets = Math.max(1, Math.ceil(sets / 2));
    load = floorLoad(load * 0.875, ex.increment);
    rir = Math.max(rir, 4);
    reasons.push('Deload: half the sets, lighter load');
  } else if (opts.lightDay) {
    sets = Math.max(1, sets - 1);
    rir = rir + 1;
    reasons.push('Lighter day (low readiness): -1 set, +1 RIR');
  }

  load = atLeastMin(plan.exerciseId, load);

  return {
    exerciseId: plan.exerciseId,
    scheme: plan.scheme,
    sets,
    reps,
    repMin: plan.repMin,
    repMax: plan.repMax,
    targetRir: rir,
    load,
    reasons,
  };
}

/** Within-session autoregulation after a completed set (plan 2.4). */
export function autoregulate(
  target: { load: number; reps: number; targetRir: number; exerciseId: string },
  done: { reps: number; rir?: number },
): { load: number; message: string | null; kind: 'down' | 'offer_up' | 'none' } {
  const ex = getExercise(target.exerciseId);
  if (done.reps < target.reps || (done.rir !== undefined && done.rir < target.targetRir - 1)) {
    return {
      load: floorLoad(target.load * 0.95, ex.increment),
      message: 'Harder than planned: remaining sets reduced about 5%',
      kind: 'down',
    };
  }
  if (done.rir !== undefined && done.rir > target.targetRir + 2) {
    return {
      load: roundLoad(target.load * 1.025, ex.increment),
      message: 'Easier than planned: you can add a little weight to the remaining sets',
      kind: 'offer_up',
    };
  }
  return { load: target.load, message: null, kind: 'none' };
}

export type OverrideStatus = 'ok' | 'confirm' | 'blocked';

/** Plan 2.5 override policy for a user-entered load. */
export function checkOverride(
  prescribed: number,
  entered: number,
  ctx: { novice: boolean; weeksInApp: number; painFlag: boolean },
): { status: OverrideStatus; pct: number; message: string | null } {
  if (prescribed <= 0) return { status: 'ok', pct: 0, message: null };
  const pct = (entered - prescribed) / prescribed;
  if (ctx.painFlag && entered > prescribed) {
    return { status: 'blocked', pct, message: 'This exercise is pain-flagged. Clear the flag before going heavier.' };
  }
  if (pct > 0.1 && ctx.novice && ctx.weeksInApp < 8) {
    return { status: 'blocked', pct, message: 'In your first 8 weeks you can go at most 10% above the plan.' };
  }
  if (Math.abs(pct) > 0.1) {
    return { status: 'confirm', pct, message: `This is ${Math.round(Math.abs(pct) * 100)}% ${pct > 0 ? 'above' : 'below'} your plan.` };
  }
  return { status: 'ok', pct, message: null };
}

/** Did every working set meet the target? */
function allSetsMet(sets: LoggedSet[], reps: number, minRir: number, count: number): boolean {
  const work = sets.filter((s) => !s.warmup);
  if (work.length < count) return false;
  return work.every((s) => s.reps >= reps && (s.rir === undefined || s.rir >= minRir));
}

const pushOutcome = (o: Outcome[], x: Outcome) => [...o, x].slice(-8);

/**
 * Update a lift's state after a session. `plan` is what was prescribed (after deload / light-day
 * adjustments), `sets` what was logged for this exercise.
 */
export function updateLiftState(
  state: LiftState,
  plan: Prescription,
  sets: LoggedSet[],
  ctx: { date: string; experienceMonths: number; deload?: boolean },
): LiftState {
  const ex = getExercise(state.exerciseId);
  const work = sets.filter((s) => !s.warmup);
  const next: LiftState = { ...state, outcomes: [...state.outcomes], e1rmHistory: [...state.e1rmHistory], updatedAt: ctx.date };
  if (work.length === 0) return next; // skipped: no change

  const pain = work.some((s) => s.pain);
  next.painFlag = pain;

  // e1RM trend (all schemes, so graduation can seed it). Override sets never feed it.
  const eligible = work.filter((s) => !s.override);
  const se = eligible.length ? sessionE1RM(eligible, ctx.experienceMonths) : null;
  if (se !== null) {
    // While calibrating, take the higher estimate so a lifter who started light reaches realistic
    // loads quickly, but cap growth per session so one bad entry cannot stick.
    const trend = isCalibrating(state)
      ? (state.e1rm === null ? se : Math.max(state.e1rm, Math.min(se, state.e1rm * CALIBRATION_E1RM_GROWTH)))
      : updateTrend(state.e1rm, se, ex.lower);
    next.e1rm = trend;
    next.e1rmHistory = [...next.e1rmHistory, { date: ctx.date, value: trend }].slice(-24);
  }
  // Last load for e1RM schemes: ignore override sets so a mistyped load does not become the base.
  const lastLoad = eligible.length ? Math.max(...eligible.map((s) => s.load)) : state.workingLoad;

  if (ctx.deload) {
    return next; // deload sessions never progress or count as misses
  }

  if (pain) {
    next.outcomes = pushOutcome(next.outcomes, 'repeat');
    return next;
  }

  const minRepsHit = work.every((s) => s.reps >= plan.repMin);

  if (plan.scheme === 'lp') {
    if (allSetsMet(work, plan.reps, 1, plan.sets)) {
      const step = noviceStep(ex.lower, state.resets);
      next.workingLoad = roundLoad(plan.load + step, ex.increment);
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'progress');
    } else {
      next.missStreak = state.missStreak + 1;
      if (next.missStreak >= 2) {
        next.workingLoad = floorLoad(plan.load * 0.9, ex.increment);
        next.resets = state.resets + 1;
        next.missStreak = 0;
        next.outcomes = pushOutcome(next.outcomes, 'reset');
      } else {
        next.workingLoad = plan.load;
        next.outcomes = pushOutcome(next.outcomes, 'repeat');
      }
    }
    return maybeGraduate(next, ctx.date);
  }

  if (plan.scheme === 'dp') {
    if (allSetsMet(work, plan.repMax, plan.targetRir, plan.sets)) {
      next.workingLoad = roundLoad(plan.load + ex.increment, ex.increment);
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'progress');
    } else if (!minRepsHit) {
      next.missStreak = state.missStreak + 1;
      if (next.missStreak >= 2) {
        next.workingLoad = floorLoad(plan.load * 0.95, ex.increment);
        next.resets = state.resets + 1;
        next.missStreak = 0;
        next.outcomes = pushOutcome(next.outcomes, 'reset');
      } else {
        next.workingLoad = plan.load;
        next.outcomes = pushOutcome(next.outcomes, 'repeat');
      }
    } else {
      next.workingLoad = plan.load;
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'repeat');
    }
    return next;
  }

  // e1RM-driven schemes (dup, block)
  next.workingLoad = lastLoad;
  if (work.some((s) => s.reps < plan.reps)) {
    next.missStreak = state.missStreak + 1;
    if (next.missStreak >= 2 && next.e1rm !== null) {
      next.e1rm = next.e1rm * 0.93;
      next.resets = state.resets + 1;
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'reset');
    } else {
      next.outcomes = pushOutcome(next.outcomes, 'repeat');
    }
  } else {
    next.missStreak = 0;
    const improved = state.e1rm === null || (next.e1rm ?? 0) > state.e1rm;
    next.outcomes = pushOutcome(next.outcomes, improved ? 'progress' : 'repeat');
  }
  return next;
}

/** Novice lifts graduate after 2 resets or >= 2 repeats/resets in the last 4 sessions. */
export function shouldGraduate(state: LiftState): boolean {
  if (state.track !== 'novice') return false;
  if (state.resets >= 2) return true;
  const last4 = state.outcomes.slice(-4);
  return last4.length >= 4 && last4.filter((o) => o !== 'progress').length >= 2;
}

function maybeGraduate(state: LiftState, date: string): LiftState {
  if (!shouldGraduate(state)) return state;
  return { ...state, track: 'main', graduatedAt: date, missStreak: 0 };
}

/**
 * Stall: e1RM-driven lifts gained < 1% over the last 3+ exposures;
 * lp/dp lifts made no progress in the last 3 exposures.
 */
export function isStalled(state: LiftState, scheme: 'lp' | 'dp' | 'dup' | 'block'): boolean {
  if (scheme === 'dup' || scheme === 'block') {
    const h = state.e1rmHistory;
    if (h.length < 4) return false;
    const recent = h.slice(-4);
    return recent[recent.length - 1].value < recent[0].value * 1.01;
  }
  const last3 = state.outcomes.slice(-3);
  return last3.length === 3 && last3.every((o) => o !== 'progress');
}

/** Reactive deload trigger (plan 2.4). */
export function shouldReactiveDeload(input: {
  stalledLifts: number;
  recentReadiness: number[]; // most recent last
  painFlaggedExercises: number;
}): { deload: boolean; reason: string | null } {
  if (input.stalledLifts >= 2) return { deload: true, reason: `${input.stalledLifts} lifts have stalled` };
  const last3 = input.recentReadiness.slice(-3);
  if (last3.length === 3 && last3.every((r) => r <= 2)) return { deload: true, reason: 'Readiness low for 3 sessions' };
  if (input.painFlaggedExercises > 1) return { deload: true, reason: 'Pain flagged on more than one exercise' };
  return { deload: false, reason: null };
}
