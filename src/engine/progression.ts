import { estimate1RM, pctOf1RM, sessionE1RM, updateTrend } from './e1rm';
import { MIN_RANGE_WIDTH } from './goals';
import { DEFAULT_EQUIPMENT, isLoadable, nextLoad, smallestJump, snapLoad } from './equipment';
import { getExercise } from './exercises';
import { hasOwnData, seedConfidenceReason, seedLoad, seedReason } from './related';
import type { EquipmentProfile, Exercise, LiftSeed, LiftState, LoggedSet, Outcome, PlannedExercise, Prescription, Track } from './types';

/**
 * Outlier guard (G2, data hygiene, not a strength limit): a session whose e1RM is more than this factor
 * of the lift's current e1RM, or a load over `OUTLIER_LOAD_FACTOR` x the plan, does not move the lift
 * until a second session confirms it, or the user confirms the set when asked (`LoggedSet.confirmed`).
 */
export const OUTLIER_E1RM_FACTOR = 1.5;
export const OUTLIER_LOAD_FACTOR = 2;
/** A second session within this fraction of the pending estimate confirms it. */
const OUTLIER_CONFIRM_TOLERANCE = 0.1;

/**
 * Would this set trip the outlier guard (G2)? Its Epley capacity is over 1.5x the lift's e1RM, or its load is
 * over 2x the plan. Only once the lift has an e1RM of its own. The session screen uses this to ask
 * "Is that right?" straight away; a confirmed set (`LoggedSet.confirmed`) counts at once.
 */
export function isOutlierSet(e1rm: number | null, plan: Pick<Prescription, 'load' | 'targetRir'>, set: Pick<LoggedSet, 'load' | 'reps' | 'rir' | 'warmup' | 'override'>): boolean {
  if (e1rm === null || set.warmup || set.override) return false;
  const typoLoad = plan.load > 0 && set.load > plan.load * OUTLIER_LOAD_FACTOR;
  return typoLoad || setCapacity(set as LoggedSet, plan.targetRir) > e1rm * OUTLIER_E1RM_FACTOR;
}

/** Reps above the range after which the "outgrown" advice shows (advice only, never a ceiling). */
export const OUTGROWN_ADVICE_REPS = 5;

const EPS = 1e-6;

/** Epley capacity of a set: the e1RM it implies counting the reps left (missing RIR counts as the target). */
function setCapacity(s: LoggedSet, targetRir: number): number {
  return s.load * (1 + (s.reps + Math.max(0, s.rir ?? targetRir)) / 30);
}

/** Reps Epley predicts at `load` with `rir` left, from a capacity (e1RM). */
export function predictedReps(capacity: number, load: number, rir: number): number {
  if (!(load > 0)) return Infinity;
  return Math.floor(30 * (capacity / load - 1) + EPS) - rir;
}

/**
 * Performance-led step (evidence: ACSM 2009 double progression; RIR autoregulation, Helms 2018): after
 * every set made the top of the range at or above the target RIR, the heaviest load the equipment offers
 * that the most conservative set predicts for the bottom of the range at the target RIR. At least one
 * equipment step; null when even the smallest step predicts fewer reps than the bottom (hold, add reps).
 * No % cap: the user's own reps and RIR are the evidence.
 */
export function performanceLoad(ex: Exercise, eq: EquipmentProfile, load: number, work: LoggedSet[], bottom: number, rir: number): number | null {
  if (!isLoadable(ex) || !(load > 0) || !work.length) return null;
  const capacity = Math.min(...work.map((s) => setCapacity(s, rir)));
  if (!Number.isFinite(capacity) || capacity <= 0) return null;
  let up = snapLoad(ex, eq, capacity * pctOf1RM(bottom, rir), 'floor');
  if (up <= load + EPS) up = nextLoad(ex, eq, load, 1);
  if (!(up > load + EPS)) return null;
  // Epley to the nearest rep: a step that predicts 9.95 reps for a bottom of 10 is the classic double-progression step.
  if (30 * (capacity / up - 1) - rir >= bottom - 0.5) return up;
  // A pass always earns at least the smallest equipment step (classic double progression; signed off 2026-12-21).
  const step = nextLoad(ex, eq, load, 1);
  return step > load + EPS ? step : null;
}

/** Novice linear step for lp: the classic novice jump (5 kg lower / 2.5 kg upper, halved after a reset), snapped to the kit. */
export function noviceLoad(ex: Exercise, eq: EquipmentProfile, load: number, resets: number): number | null {
  if (!isLoadable(ex)) return null;
  let up = snapLoad(ex, eq, load + noviceStep(ex.lower, resets), 'round');
  if (up <= load + EPS) up = nextLoad(ex, eq, load, 1);
  return up > load + EPS ? up : null;
}

/** Reason (and UI hint trigger) when a lift has added many reps because the next equipment step is too big. */
export const OUTGROWN_REASON = 'Held: reps well past the range and the next weight is too big a jump';

/** Reason on an e1RM-driven lift that starts from an estimate (its first sessions are RIR-led). */
export const SEED_CALIBRATION_REASON = 'Calibration: estimated start; enter honest RIR so the app can learn your level';

/** Reason shown when the load holds and reps go up instead. */
export function repsFirstReason(ex: Exercise, eq: EquipmentProfile, load: number): string {
  if (!isLoadable(ex)) return 'No added weight on this exercise: progress by adding reps.';
  const j = smallestJump(ex, eq, load);
  if (j === null) return 'This is the heaviest weight your equipment allows: adding reps.';
  return `Next weight (${Number((load + j).toFixed(2))} kg) is too big a jump for your reps yet: adding reps first.`;
}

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
  eq: EquipmentProfile = DEFAULT_EQUIPMENT,
  extra: { seed?: LiftSeed | null; userSet?: boolean } = {},
): LiftState {
  const ex = getExercise(exerciseId);
  let e1rm: number | null = null;
  let workingLoad = snapLoad(ex, eq, ex.increment * 4); // conservative default; calibrated by the first sessions
  const hasSet = !!baseline && baseline.load > 0 && baseline.reps > 0;
  // An estimate from related lifts only sets the first load (no e1RM, not a baseline): the lift still
  // calibrates from the user's own sets. `prescribe` sets the first load for the plan's rep range.
  const seed = !baseline && extra.seed && extra.seed.e1rm > 0 ? extra.seed : null;
  if (seed) workingLoad = snapLoad(ex, eq, seedLoad(seed, 8, 2), 'floor');
  if (baseline && hasSet) {
    e1rm = estimate1RM(baseline.load, baseline.reps, baseline.rir ?? 0);
    if (track === 'novice' || !ex.main) {
      // Start novices and accessories well below the tested set so technique comes first.
      workingLoad = snapLoad(ex, eq, baseline.load * 0.8, 'floor');
    } else {
      workingLoad = snapLoad(ex, eq, baseline.load, 'floor');
    }
  }
  return {
    exerciseId,
    origin: {
      track, baseline: baseline ? { ...baseline } : null, at: now,
      ...(!baseline && extra.seed !== undefined ? { seed: seed ? { ...seed, from: seed.from.map((f) => ({ ...f })) } : null } : {}),
      ...(baseline && extra.userSet ? { userSet: true } : {}),
    },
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

/**
 * The estimate this lift starts from while it has no data of its own (no e1RM, no session logged, no
 * baseline), else null. Once the user logs a set the lift calibrates from their sets as before.
 */
export function seededStart(state: LiftState): LiftSeed | null {
  const seed = state.origin?.seed;
  if (!seed || hasOwnData(state)) return null;
  return seed.e1rm > 0 ? seed : null;
}

/** The user entered or confirmed a starting set for this lift (onboarding or imported history). */
export function hasBaseline(state: LiftState): boolean {
  return !!state.origin?.baseline;
}

/** Fewer than 3 e1RM data points: estimates are still settling. */
export function isCalibrating(state: LiftState): boolean {
  return state.e1rmHistory.length < 3;
}

/**
 * Rep range of a planned exercise or prescription as [bottom, top]. Plans store `repMin`/`repMax`;
 * a legacy single target (`reps` only, or a zero-width range such as novice 5–5) reads as
 * [target - 2, target], so older plans get a range without a schema change.
 */
export function repRange(p: { repMin?: number; repMax?: number; reps?: number }): [number, number] {
  const top = Math.max(1, Math.round(p.repMax ?? p.reps ?? p.repMin ?? 1));
  let lo = Math.round(p.repMin ?? top - MIN_RANGE_WIDTH);
  if (top - lo < MIN_RANGE_WIDTH) lo = top - MIN_RANGE_WIDTH;
  lo = Math.max(1, lo);
  return [lo, Math.max(top, lo + MIN_RANGE_WIDTH)];
}

/** Reps to prefill the logger with: last time's (lowest set) at the same load if inside the range, else the bottom. */
function startRepsFor(state: LiftState, load: number, lo: number, hi: number): number {
  const last = state.lastSets;
  if (!last || !last.reps.length || Math.abs(last.load - load) > EPS) return lo;
  const r = Math.min(...last.reps);
  return r >= lo && r <= hi ? r : lo;
}

/**
 * Today's aim: the one rep number shown on every set and prefilled in the logger. The range still
 * decides what counts (anything from the bottom up is on plan); the aim says what to go for.
 * - Load just went up, new lift, after a reset, calibrating, deload or light day: the bottom.
 * - e1RM schemes: what the estimated max predicts at the target RIR (Epley inverse), inside the range.
 * - Same load as last time: the weakest set plus one, never above the top.
 */
function aimRepsFor(state: LiftState, load: number, lo: number, hi: number, rir: number, byE1rm: boolean): number {
  if (byE1rm && state.e1rm !== null && load > 0) {
    const predicted = Math.floor(30 * (state.e1rm / load - 1) + EPS) - rir;
    return Math.max(lo, Math.min(hi, predicted));
  }
  const last = state.lastSets;
  if (!last || !last.reps.length || Math.abs(last.load - load) > EPS) return lo;
  const weakest = Math.min(...last.reps);
  return weakest < lo ? lo : Math.min(hi, weakest + 1);
}

/**
 * Coming back after a break (detraining): the share of the usual load to use on the first session back.
 * Under 14 days off nothing changes; 2-3 weeks -10%, 3-6 weeks -15%, 6+ weeks -20%. Rough, conservative
 * coaching rules of thumb (strength holds for about 2-3 weeks, then fades slowly), not a measured curve.
 */
export function reentryFactor(daysOff: number | undefined): number {
  if (daysOff === undefined || !Number.isFinite(daysOff) || daysOff < 14) return 1;
  if (daysOff < 21) return 0.9;
  if (daysOff < 42) return 0.85;
  return 0.8;
}

/** Build today's prescription for one planned exercise. */
export function prescribe(
  plan: PlannedExercise,
  state: LiftState,
  opts: { deload?: boolean; lightDay?: boolean; daysOff?: number } = {},
  eq: EquipmentProfile = DEFAULT_EQUIPMENT,
): Prescription {
  const ex = getExercise(plan.exerciseId);
  const reasons = [...plan.reasons];
  const [repMin, top] = repRange(plan);
  let sets = plan.sets;
  // Every scheme prescribes a range. The load is set so the BOTTOM is achievable at the target RIR;
  // making the TOP on every set earns the next load (double progression).
  let reps = repMin;
  let repMax = top;
  let rir = plan.targetRir;
  let load: number;
  let byE1rm = false;
  const extra = Math.max(0, state.extraReps ?? 0);
  const basis = state.planE1rm ?? state.e1rm;

  if ((plan.scheme === 'dup' || plan.scheme === 'block') && state.e1rm !== null && basis !== null) {
    byE1rm = true;
    // The load the estimate predicts for the bottom of the range at the target RIR (no % cap).
    load = snapLoad(ex, eq, basis * pctOf1RM(repMin, rir));
    // Never lower than the last session's load unless a reset (two misses) just happened: a completed
    // session must not drop the weight because a logged RIR or the plate rounding nudged the estimate.
    const last = state.outcomes[state.outcomes.length - 1];
    if (last !== undefined && last !== 'reset' && state.workingLoad > 0) load = Math.max(load, snapLoad(ex, eq, state.workingLoad, 'floor'));
    reasons.push(`From e1RM ${basis.toFixed(1)} kg: ${repMin} reps @ RIR ${rir}`);
    reasons.push(`Double progression: reach ${repMax} reps on all sets, then add weight`);
  } else {
    // Re-snap in case the equipment changed since the load was set. With no data of its own yet, an
    // estimate from related lifts sets the first load: a discounted share of the predicted working load
    // for the bottom of this range (never below the empty bar or the lightest load; snapped to the kit).
    const seed = seededStart(state);
    load = snapLoad(ex, eq, seed ? seedLoad(seed, repMin, rir) : state.workingLoad, 'floor');
    if (plan.scheme === 'lp' || plan.scheme === 'dp') {
      // Hold-and-add-reps: while the next jump is too big the top of the range rises by the extra reps.
      repMax += extra;
      reasons.push(`Double progression: reach ${repMax} reps on all sets, then add weight`);
    } else if (seed) reasons.push(SEED_CALIBRATION_REASON);
    else reasons.push('Calibration: start light; enter honest RIR so the app can learn your level');
    if (seed) reasons.push(seedReason(seed), seedConfidenceReason(seed));
    if (extra > 0) reasons.push(repsFirstReason(ex, eq, load));
    // Advice only: many reps past the range means the next equipment step is a big jump for this lift.
    if (extra >= OUTGROWN_ADVICE_REPS && isLoadable(ex)) reasons.push(OUTGROWN_REASON);
  }

  if (state.origin?.userSet && state.origin.baseline && state.outcomes.length === 0) {
    const b = state.origin.baseline;
    reasons.push(`Starting weight you set: ${Number(b.load.toFixed(2))} kg x ${b.reps}`);
  }

  if (state.painFlag) {
    load = Math.min(load, state.workingLoad);
    reasons.push('Pain flagged last time: no progression');
  }
  if (opts.deload) {
    sets = Math.max(1, Math.ceil(sets / 2));
    load = snapLoad(ex, eq, load * 0.875, 'floor');
    rir = Math.max(rir, 4);
    reasons.push('Deload: half the sets, lighter load');
  } else if (opts.lightDay) {
    sets = Math.max(1, sets - 1);
    rir = rir + 1;
    reasons.push('Lighter day (low readiness): -1 set, +1 RIR');
  }
  const back = opts.deload ? 1 : reentryFactor(opts.daysOff);
  if (back < 1 && state.workingLoad > 0) {
    load = snapLoad(ex, eq, load * back, 'floor');
    reasons.push(`Back after ${opts.daysOff} days off: ${Math.round((1 - back) * 100)}% lighter for one session`);
  }

  load = snapLoad(ex, eq, load, 'floor');
  const calibrating = reasons.some((r) => /^Calibration/.test(r));
  const aimReps = opts.deload || opts.lightDay || back < 1 || calibrating ? reps : Math.max(reps, aimRepsFor(state, load, reps, repMax, rir, byE1rm));

  return {
    exerciseId: plan.exerciseId,
    scheme: plan.scheme,
    sets,
    reps,
    repMin,
    repMax,
    startReps: startRepsFor(state, load, reps, repMax),
    aimReps,
    targetRir: rir,
    load,
    reasons,
    ...(extra > 0 && (plan.scheme === 'lp' || plan.scheme === 'dp') ? { extraReps: extra } : {}),
  };
}

/** Within-session autoregulation after a completed set (plan 2.4). */
export function autoregulate(
  target: { load: number; reps: number; targetRir: number; exerciseId: string },
  done: { reps: number; rir?: number },
  eq: EquipmentProfile = DEFAULT_EQUIPMENT,
): { load: number; message: string | null; kind: 'down' | 'offer_up' | 'none' } {
  const ex = getExercise(target.exerciseId);
  if (done.reps < target.reps || (done.rir !== undefined && done.rir < target.targetRir - 1)) {
    if (!isLoadable(ex)) {
      return { load: target.load, message: 'Harder than planned: stop a rep earlier on the remaining sets', kind: 'down' };
    }
    return {
      load: snapLoad(ex, eq, target.load * 0.95, 'floor'),
      message: 'Harder than planned: remaining sets reduced about 5%',
      kind: 'down',
    };
  }
  if (done.rir !== undefined && done.rir > target.targetRir + 2 && isLoadable(ex)) {
    const up = snapLoad(ex, eq, target.load * 1.025);
    if (up > target.load + EPS) {
      return { load: up, message: 'Easier than planned: you can add a little weight to the remaining sets', kind: 'offer_up' };
    }
  }
  return { load: target.load, message: null, kind: 'none' };
}

export type OverrideStatus = 'ok' | 'confirm' | 'blocked';

/** Typo guard on a user-entered load: confirm above +20% or below -30% of the plan. */
export const OVERRIDE_CONFIRM_UP = 0.2;
export const OVERRIDE_CONFIRM_DOWN = 0.3;

/**
 * Override policy for a user-entered load. Never blocks a heavier load except on a pain-flagged lift;
 * a large deviation asks for a confirm (catches typos). `ctx.novice`/`weeksInApp` are kept for callers.
 */
export function checkOverride(
  prescribed: number,
  entered: number,
  ctx: { novice?: boolean; weeksInApp?: number; painFlag: boolean },
): { status: OverrideStatus; pct: number; message: string | null } {
  if (prescribed <= 0) return { status: 'ok', pct: 0, message: null };
  const pct = (entered - prescribed) / prescribed;
  if (ctx.painFlag && entered > prescribed) {
    return { status: 'blocked', pct, message: 'This exercise is pain-flagged. Clear the flag before going heavier.' };
  }
  if (pct > OVERRIDE_CONFIRM_UP || pct < -OVERRIDE_CONFIRM_DOWN) {
    return { status: 'confirm', pct, message: `This is ${Math.round(Math.abs(pct) * 100)}% ${pct > 0 ? 'above' : 'below'} your plan. Is that right?` };
  }
  return { status: 'ok', pct, message: null };
}

/** Did every working set meet the target? */
/** Stalled sessions in a row (no more load, no more total reps) before the load drops. */
export const STALL_LIMIT = 3;

/** Average logged RIR of the working sets, or null when none was logged. */
function avgRir(work: LoggedSet[]): number | null {
  const r = work.filter((s) => s.rir !== undefined).map((s) => s.rir as number);
  return r.length ? r.reduce((a, x) => a + x, 0) / r.length : null;
}

/** Iron Ledger jump size: avg RIR >= 3 two steps, < 1 the smallest step, else the normal step. */
export function sizedJump(ex: Exercise, eq: EquipmentProfile, load: number, normal: number | null, work: LoggedSet[]): number | null {
  const rir = avgRir(work);
  const one = nextLoad(ex, eq, load, 1);
  const step1 = one > load + EPS ? one : null;
  if (rir !== null && rir < 1) return step1;
  if (rir !== null && rir >= 3 && step1 !== null) {
    const two = nextLoad(ex, eq, step1, 1);
    return Math.max(normal ?? 0, two > step1 + EPS ? two : step1);
  }
  return normal ?? step1;
}

function allSetsMet(sets: LoggedSet[], reps: number, minRir: number, count: number): boolean {
  const work = sets.filter((s) => !s.warmup);
  if (work.length < count) return false;
  // Top reps alone earn the load (Iron Ledger rule, signed off 2026-12-21): logged effort sizes the jump instead.
  void minRir;
  return work.every((s) => s.reps >= reps);
}

/** A set under this share of the planned load is a lighter session: it neither earns a rise nor counts as a stall. */
export const LIGHT_FACTOR = 0.95;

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
  eq: EquipmentProfile = DEFAULT_EQUIPMENT,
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
  // Outlier guard (G2): a session implying > 1.5x the current e1RM, or a load > 2x the plan, is held as
  // pending until a second consistent session confirms it; meanwhile it moves nothing.
  // Only once the lift has data of its own: from a conservative guess, a much heavier first set is the calibration.
  const typoLoad = state.e1rm !== null && plan.load > 0 && eligible.some((s) => s.load > plan.load * OUTLIER_LOAD_FACTOR);
  // Epley on every set (high-rep sets too, which the e1RM trend ignores), so a mistyped 40-rep set is caught.
  const implied = eligible.length ? Math.max(...eligible.map((x) => setCapacity(x, plan.targetRir))) : null;
  const spike = implied !== null && state.e1rm !== null && implied > state.e1rm * OUTLIER_E1RM_FACTOR;
  if (typoLoad || spike) {
    // The user confirmed every outlying set on the spot ("Yes, it's right"): no second session needed.
    const userConfirmed = eligible.filter((x) => isOutlierSet(state.e1rm, plan, x)).every((x) => x.confirmed);
    const confirmed = userConfirmed || (implied !== null && state.pendingE1rm !== undefined && Math.abs(implied - state.pendingE1rm) <= state.pendingE1rm * OUTLIER_CONFIRM_TOLERANCE);
    if (!confirmed) {
      if (implied !== null) next.pendingE1rm = implied; else delete next.pendingE1rm;
      next.outcomes = pushOutcome(next.outcomes, 'repeat');
      return next;
    }
  }
  delete next.pendingE1rm;
  if (se !== null) {
    // While calibrating, take the higher estimate so a lifter who started light reaches realistic loads
    // quickly (the outlier guard above stops a single bad entry); then the smoothed trend.
    const trend = isCalibrating(state)
      ? (state.e1rm === null ? se : Math.max(state.e1rm, se))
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

  // Lighter than planned (over 5% under): reps done at a lower load say nothing about the planned load, so they never
  // earn a rise (or count as a stall). The plan holds. E.g. sessions logged light before an import
  // raised the plan must not be credited as top-of-range at the imported load.
  if (isLoadable(ex) && plan.load > 0 && work.some((s) => s.load < plan.load * LIGHT_FACTOR - EPS)) {
    if (plan.scheme === 'lp' || plan.scheme === 'dp') next.workingLoad = plan.load;
    else {
      next.workingLoad = lastLoad;
      const basis = state.planE1rm ?? state.e1rm;
      if (isCalibrating(state) || basis === null) { if (next.e1rm !== null) next.planE1rm = next.e1rm; } else next.planE1rm = basis;
    }
    next.outcomes = pushOutcome(next.outcomes, 'repeat');
    return next;
  }

  // Double progression for every scheme. `plan.reps` is the bottom of the range (raised while a capped
  // main lift holds); `plan.repMax` the top (raised by extra reps while the load holds).
  const [, top] = repRange(plan);
  const bottom = Math.max(repRange(plan)[0], plan.reps ?? 0);
  const topHit = allSetsMet(work, top, plan.targetRir, plan.sets);
  const repsNow = work.reduce((a, s) => a + s.reps, 0);
  const prev = state.lastSets;
  const moreReps = !!prev && Math.abs(prev.load - plan.load) <= EPS && repsNow > prev.reps.reduce((a, r) => a + r, 0);
  // Stall (Iron Ledger): same load as last time and no more total reps. Only stalls count towards a drop.
  const stalled = !topHit && !!prev && Math.abs(prev.load - plan.load) <= EPS && !moreReps;
  const dropFactor = bottom <= 6 ? 0.95 : 0.9;

  next.lastSets = { load: plan.load, reps: work.map((s) => s.reps) };

  if (plan.scheme === 'lp' || plan.scheme === 'dp') {
    const lp = plan.scheme === 'lp';
    if (topHit) {
      // Top of the range on every set at the target RIR: the novice step (lp) or the heaviest load the
      // sets predict for the bottom of the range (dp), reps back to the bottom; else hold and add reps.
      const normal = lp ? noviceLoad(ex, eq, plan.load, state.resets) : performanceLoad(ex, eq, plan.load, work, bottom, plan.targetRir);
      const up = isLoadable(ex) ? sizedJump(ex, eq, plan.load, normal, work) : normal;
      progressOrAddReps(next, plan.load, up);
      next.missStreak = 0;
    } else if (stalled) {
      next.missStreak = state.missStreak + 1;
      if (next.missStreak >= STALL_LIMIT) {
        resetDown(next, ex, eq, plan.load, dropFactor);
        next.resets = state.resets + 1;
        next.missStreak = 0;
        next.outcomes = pushOutcome(next.outcomes, 'reset');
      } else {
        next.workingLoad = plan.load;
        next.outcomes = pushOutcome(next.outcomes, 'repeat');
      }
    } else {
      // Not stalled (more reps, or a new load): hold the load and add reps.
      next.workingLoad = plan.load;
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, moreReps ? 'progress' : 'repeat');
    }
    return lp ? maybeGraduate(next, ctx.date) : next;
  }

  // e1RM-driven schemes (dup, block). The trend (`e1rm`) always follows the reps actually done; the
  // load basis (`planE1rm`) holds until the top of the range is made, so the load holds while reps grow.
  next.workingLoad = lastLoad;
  const basis = state.planE1rm ?? state.e1rm;
  if (stalled) {
    next.missStreak = state.missStreak + 1;
    if (next.missStreak >= STALL_LIMIT && next.e1rm !== null) {
      next.e1rm = next.e1rm * dropFactor;
      next.planE1rm = (basis ?? next.e1rm / dropFactor) * dropFactor;
      next.resets = state.resets + 1;
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'reset');
    } else {
      if (basis !== null) next.planE1rm = basis;
      next.outcomes = pushOutcome(next.outcomes, 'repeat');
    }
  } else {
    next.missStreak = 0;
    const improved = state.e1rm === null || (next.e1rm ?? 0) > state.e1rm;
    if (isCalibrating(state) || basis === null) {
      // First sessions are RIR-led: the basis follows the estimate; the range only guides.
      if (next.e1rm !== null) next.planE1rm = next.e1rm;
    } else if (topHit) {
      // Earned: raise the basis to the load the sets predict for the bottom of the range (at least one
      // equipment step when the sets support it; else the lift holds and the aim adds reps).
      const normal = performanceLoad(ex, eq, plan.load, work, repRange(plan)[0], plan.targetRir);
      const up = isLoadable(ex) ? sizedJump(ex, eq, plan.load, normal, work) : normal;
      const need = up === null ? 0 : up / pctOf1RM(repRange(plan)[0], plan.targetRir);
      next.planE1rm = Math.max(basis, next.e1rm ?? 0, need);
    } else {
      next.planE1rm = basis;
    }
    next.outcomes = pushOutcome(next.outcomes, topHit || improved || moreReps ? 'progress' : 'repeat');
  }
  return next;
}

/** Successful session: take the earned load, or hold and add a rep above the range (no ceiling). */
function progressOrAddReps(next: LiftState, load: number, up: number | null) {
  next.outcomes = pushOutcome(next.outcomes, 'progress');
  if (up !== null) {
    next.workingLoad = up;
    next.extraReps = 0;
  } else {
    next.workingLoad = load;
    next.extraReps = (next.extraReps ?? 0) + 1;
  }
}

/** Reset after repeated misses: drop the added reps first, else the load by `factor` (loadable). */
function resetDown(next: LiftState, ex: Exercise, eq: EquipmentProfile, load: number, factor: number) {
  if ((next.extraReps ?? 0) > 0) {
    next.extraReps = 0;
    next.workingLoad = load;
    return;
  }
  const down = snapLoad(ex, eq, load * factor, 'floor');
  next.workingLoad = down < load - EPS ? down : nextLoad(ex, eq, load, -1);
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

export type NextStepKind = 'load_up' | 'add_reps' | 'reps_first' | 'repeat' | 'reset' | 'hold_pain' | 'deload';

/** What to do next time with one exercise, read off the state transition. */
export interface NextStep {
  exerciseId: string;
  kind: NextStepKind;
  /** Load for next time (0 for bodyweight). */
  load: number;
  /** Rep number to go for, or null when the range alone is the target (a new, heavier load). */
  aim: number | null;
  repMin: number;
  repMax: number;
  /** This session's work-set reps, for "beat 8·7·6". */
  last: number[];
  reason: string;
}

/**
 * The single next step for an exercise after a session: a pure function of the state transition and
 * what was prescribed (no new state). Next time's load and aim come from `prescribe` on the new state,
 * so the safety caps apply exactly as they will on the day. Null when nothing was logged.
 */
export function nextStep(prev: LiftState, next: LiftState, plan: Prescription, eq: EquipmentProfile = DEFAULT_EQUIPMENT): NextStep | null {
  const deload = plan.reasons.some((r) => /^Deload/.test(r));
  if (next.outcomes.length === prev.outcomes.length && !next.painFlag && !deload) return null;
  const extraNow = plan.extraReps ?? 0;
  const planned: PlannedExercise = {
    exerciseId: plan.exerciseId, scheme: plan.scheme, sets: plan.sets, repMin: plan.repMin, repMax: plan.repMax - extraNow,
    targetRir: plan.targetRir, reasons: [],
  };
  const rx = prescribe(planned, next, {}, eq);
  const base = { exerciseId: plan.exerciseId, load: rx.load, repMin: rx.reps, repMax: rx.repMax, last: next.lastSets?.reps ?? [] };
  const step = (kind: NextStepKind, aim: number | null, reason: string): NextStep => ({ ...base, kind, aim, reason });
  if (deload) return step('deload', rx.aimReps ?? null, 'Deload week: no change to your weights');
  if (next.painFlag) return step('hold_pain', rx.aimReps ?? null, 'no increase while the pain flag is on');
  const outcome = next.outcomes[next.outcomes.length - 1];
  if (outcome === 'reset') return step('reset', null, 'three sessions in a row with no progress, a short step back');
  const same = Math.abs(rx.load - plan.load) <= EPS;
  if (!same && rx.load > plan.load) return step('load_up', null, loadUpReason(next, plan, rx));
  if (!same) return step('reset', null, 'a short step back while the plan settles');
  if (next.missStreak > prev.missStreak) return step('repeat', rx.aimReps ?? null, 'no more reps than last time');
  const heldAtCap = (next.extraReps ?? 0) > (prev.extraReps ?? 0) || (rx.reps > plan.reps && outcome === 'progress');
  if (heldAtCap) return step('reps_first', rx.aimReps ?? null, 'the next weight is too big a jump for your reps yet');
  return step('add_reps', rx.aimReps ?? null, `aim ${rx.aimReps} on every set`);
}

/** "You did 3x10 with 4 reps left; this weight should give 6+ reps at 2 left." */
function loadUpReason(next: LiftState, plan: Prescription, rx: Prescription): string {
  const reps = next.lastSets?.reps ?? [];
  const did = reps.length ? `${reps.length}x${Math.min(...reps)}` : `${plan.repMax} on every set`;
  return `you did ${did} at the target effort; this weight should give ${rx.reps}+ reps with ${rx.targetRir} left`;
}
