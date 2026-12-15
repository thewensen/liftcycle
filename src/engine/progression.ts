import { estimate1RM, pctOf1RM, sessionE1RM, updateTrend } from './e1rm';
import { MIN_RANGE_WIDTH } from './goals';
import { DEFAULT_EQUIPMENT, isLoadable, nextLoad, smallestJump, snapLoad } from './equipment';
import { getExercise } from './exercises';
import { hasOwnData, seedConfidenceReason, seedLoad, seedReason } from './related';
import type { EquipmentProfile, Exercise, LiftSeed, LiftState, LoggedSet, Outcome, PlannedExercise, Prescription, Track } from './types';

/** Hard cap on engine-prescribed load increase per session (plan 2.5). */
export function loadJumpCap(lower: boolean): number {
  return lower ? 0.075 : 0.05;
}

/** While calibrating, e1RM may grow at most this factor per session (guards fat-fingered loads). */
export const CALIBRATION_E1RM_GROWTH = 1.5;
/** While calibrating, prescribed load may be at most this factor of the last working load. */
export const CALIBRATION_LOAD_CAP = 1.5;

/** Reps that may be added on top of the target while the next load jump is too big. */
export const MAX_EXTRA_REPS = 5;

const EPS = 1e-6;

/**
 * Next load after a successful session, or null when the lifter should add reps instead.
 * STRICT safety rule (user decision, PR #2): the jump never exceeds the per-session load cap
 * (+5% upper / +7.5% lower), not even for the scheme's nominal step. When the smallest jump the
 * equipment offers is bigger than the cap, the load holds and reps go up instead.
 */
export function progressedLoad(ex: Exercise, eq: EquipmentProfile, load: number, nominal: number): number | null {
  if (!isLoadable(ex)) return null;
  const allowed = load * loadJumpCap(ex.lower);
  const near = snapLoad(ex, eq, load + nominal, 'round');
  if (near > load + EPS && near - load <= allowed + EPS) return near;
  const up = nextLoad(ex, eq, load, 1);
  if (up > load + EPS && up - load <= allowed + EPS) return up;
  return null;
}

/**
 * Small single-joint accessories on dumbbells or a cable/machine stack (curls, raises, flyes,
 * extensions, pushdowns, face pulls, leg curls/extensions, calf raises). Once the hold-and-add-reps
 * path has maxed out, these may take the smallest available step even past the % cap (user decision).
 * Barbell lifts, main lifts and compound patterns (squat, hinge, presses, rows, pulls, lunges) never do.
 */
export function takesSmallestStep(ex: Exercise): boolean {
  return !ex.main && ex.pattern === 'isolation' && (ex.loadType === 'dumbbell' || ex.loadType === 'stack');
}

/** Largest jump the accessory exception may take: max(25% of the current load, 2.5 kg). */
export function accessoryStepLimit(load: number): number {
  return Math.max(0.25 * load, 2.5);
}

/**
 * The load a small accessory steps up to once its extra reps are used up, or null when it must hold:
 * not a small accessory, nothing heavier available, or the smallest step is over the accessory limit.
 */
export function accessoryStep(ex: Exercise, eq: EquipmentProfile, load: number): number | null {
  if (!takesSmallestStep(ex)) return null;
  const up = nextLoad(ex, eq, load, 1);
  return up > load + EPS && up - load <= accessoryStepLimit(load) + EPS ? up : null;
}

/** Sessions (e1RM points or logged sessions) a small accessory may catch up for, from an estimated start. */
export const CATCH_UP_SESSIONS = 3;
/** Sets count as easy for catching up when every one makes the top of the range with this many reps left over the target. */
export const CATCH_UP_RIR_MARGIN = 2;
/** Most reps left the logger can record ("4+"). */
export const RIR_REPORT_MAX = 4;

/** Reps left every set needs for a catch-up: target + 2, or "4+" when that is above what the logger records. */
export function catchUpRir(targetRir: number): number {
  return Math.min(targetRir + CATCH_UP_RIR_MARGIN, RIR_REPORT_MAX);
}

/** Reason on a small accessory whose load rose faster because its first sets were easy. */
export const CATCH_UP_REASON = 'Catching up: your first sets were easy';

/**
 * A small accessory that may catch up faster (user decision): `takesSmallestStep`, started from an
 * estimate (related-lift seed or the conservative default) with no baseline at all (a baseline the user
 * set, entered or imported keeps the strict rules), and still calibrating: fewer than 3 e1RM points and
 * fewer than 3 logged sessions (high-rep easy sets give no e1RM, so logged sessions end it too).
 * Older states without an origin stay strict.
 */
export function canCatchUp(state: LiftState): boolean {
  const ex = getExercise(state.exerciseId);
  return takesSmallestStep(ex) && !!state.origin && !state.origin.baseline
    && state.e1rmHistory.length < CATCH_UP_SESSIONS && state.outcomes.length < CATCH_UP_SESSIONS;
}

/** Most a catch-up may raise the load in one session: the calibration limit (1.5x) and the accessory step limit. */
export function catchUpLimit(load: number): number {
  return Math.min(load * CALIBRATION_LOAD_CAP, load + accessoryStepLimit(load));
}

/**
 * Load a small accessory catches up to after easy sets (every set at the top of the range with at least
 * `catchUpRir` reps left reported), or null to use the normal rules. The target is the load for the bottom
 * of the range at the target RIR, from the most conservative set (Epley on reps + reps left), floored to a
 * load the equipment offers, and at least the smallest available step; never over `catchUpLimit`. Null
 * when nothing heavier fits the limit.
 */
export function catchUpLoad(ex: Exercise, eq: EquipmentProfile, load: number, work: LoggedSet[], bottom: number, rir: number): number | null {
  if (!isLoadable(ex) || load <= 0 || !work.length) return null;
  const capacity = Math.min(...work.map((s) => s.load * (1 + (s.reps + Math.max(0, s.rir ?? 0)) / 30)));
  const limit = catchUpLimit(load);
  const want = Math.min(limit, capacity * pctOf1RM(bottom, rir));
  if (!Number.isFinite(want)) return null;
  let up = snapLoad(ex, eq, want, 'floor');
  // Clearly easy sets earn at least the smallest available step (as the accessory exception does once reps max out).
  if (up <= load + EPS) up = nextLoad(ex, eq, load, 1);
  return up > load + EPS && up <= limit + EPS ? up : null;
}

/** Reason (and UI hint trigger) when a lift is held at the cap with its reps maxed out. */
export const OUTGROWN_REASON = 'Held: reps maxed and the next jump is over the safety cap';

/** Reason on an e1RM-driven lift that starts from an estimate (its first sessions are RIR-led). */
export const SEED_CALIBRATION_REASON = 'Calibration: estimated start; enter honest RIR so the app can learn your level';

/** Reason shown when the load holds and reps go up instead. */
export function repsFirstReason(ex: Exercise, eq: EquipmentProfile, load: number): string {
  if (!isLoadable(ex)) return 'No added weight on this exercise: progress by adding reps.';
  const j = smallestJump(ex, eq, load);
  if (j === null) return 'This is the heaviest weight your equipment allows: adding reps.';
  return `Your smallest jump is ${Number(j.toFixed(2))} kg; adding reps first.`;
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

/** Build today's prescription for one planned exercise. */
export function prescribe(
  plan: PlannedExercise,
  state: LiftState,
  opts: { deload?: boolean; lightDay?: boolean } = {},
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
  const extra = Math.min(MAX_EXTRA_REPS, state.extraReps ?? 0);
  const basis = state.planE1rm ?? state.e1rm;

  if ((plan.scheme === 'dup' || plan.scheme === 'block') && state.e1rm !== null && basis !== null) {
    byE1rm = true;
    load = snapLoad(ex, eq, basis * pctOf1RM(repMin, rir));
    const working = snapLoad(ex, eq, state.workingLoad, 'floor');
    const cap = snapLoad(ex, eq, working * (1 + loadJumpCap(ex.lower)), 'floor');
    const calCap = snapLoad(ex, eq, working * CALIBRATION_LOAD_CAP, 'floor');
    // Strict cap applies while calibrating too, unless the lift has no baseline at all: then the first
    // estimates come only from the user's own logged sets and the looser calibration limit is used.
    const strict = !isCalibrating(state) || hasBaseline(state);
    if (strict && load > cap) {
      load = cap;
      reasons.push('Capped: max load jump per session');
      if (cap <= working + EPS && isLoadable(ex)) {
        // The smallest jump is bigger than the cap: hold the load and earn it with reps (up to the range top).
        const repsAtLoad = Math.floor(30 * (state.e1rm / working - 1) - rir + EPS);
        const r = Math.min(repMax, repsAtLoad);
        if (r > reps) {
          reps = r;
          reasons.push(repsFirstReason(ex, eq, working));
        }
        if (reps >= repMax) reasons.push(OUTGROWN_REASON);
      }
    } else if (!strict && load > calCap) {
      load = calCap;
      reasons.push('Capped: calibration load sanity limit');
    }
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
    // Outgrown hint for every lift that will hold: strictly capped lifts, and small accessories whose
    // smallest step is over the accessory limit (they need smaller dumbbells or plates).
    if (extra >= MAX_EXTRA_REPS && isLoadable(ex) && accessoryStep(ex, eq, load) === null) reasons.push(OUTGROWN_REASON);
  }

  if (state.catchUp && !state.painFlag && !opts.deload) reasons.push(CATCH_UP_REASON);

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

  load = snapLoad(ex, eq, load, 'floor');
  const calibrating = reasons.some((r) => /^Calibration/.test(r));
  const aimReps = opts.deload || opts.lightDay || calibrating ? reps : Math.max(reps, aimRepsFor(state, load, reps, repMax, rir, byE1rm));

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
    if (up > target.load + EPS && up <= target.load * (1 + loadJumpCap(ex.lower)) + EPS) {
      return { load: up, message: 'Easier than planned: you can add a little weight to the remaining sets', kind: 'offer_up' };
    }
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
  eq: EquipmentProfile = DEFAULT_EQUIPMENT,
): LiftState {
  const ex = getExercise(state.exerciseId);
  const work = sets.filter((s) => !s.warmup);
  const next: LiftState = { ...state, outcomes: [...state.outcomes], e1rmHistory: [...state.e1rmHistory], updatedAt: ctx.date };
  if (work.length === 0) return next; // skipped: no change
  delete next.catchUp; // set again below only when this session's easy sets earn a catch-up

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

  // Double progression for every scheme. `plan.reps` is the bottom of the range (raised while a capped
  // main lift holds); `plan.repMax` the top (raised by extra reps while the load holds).
  const [, top] = repRange(plan);
  const bottom = Math.max(repRange(plan)[0], plan.reps ?? 0);
  const topHit = allSetsMet(work, top, plan.targetRir, plan.sets);
  const belowRange = work.some((s) => s.reps < bottom);
  const repsNow = work.reduce((a, s) => a + s.reps, 0);
  const prev = state.lastSets;
  const moreReps = !!prev && Math.abs(prev.load - plan.load) <= EPS && repsNow > prev.reps.reduce((a, r) => a + r, 0);
  next.lastSets = { load: plan.load, reps: work.map((s) => s.reps) };

  if (plan.scheme === 'lp' || plan.scheme === 'dp') {
    const lp = plan.scheme === 'lp';
    // Small accessory from an estimated start with clearly easy sets: catch up faster (user decision),
    // within the calibration limit and the accessory step limit. Pain and deload sessions returned above.
    const easy = !lp && topHit && canCatchUp(state) && work.every((s) => s.rir !== undefined && s.rir >= catchUpRir(plan.targetRir));
    const caught = easy ? catchUpLoad(ex, eq, plan.load, work, bottom, plan.targetRir) : null;
    const normal = caught === null ? null : progressedLoad(ex, eq, plan.load, ex.increment);
    if (caught !== null && (normal === null || caught > normal + EPS)) {
      next.workingLoad = caught;
      next.extraReps = 0;
      next.catchUp = true;
      next.missStreak = 0;
      next.outcomes = pushOutcome(next.outcomes, 'progress');
    } else if (topHit) {
      // Top of the range on every set: more load (within the caps), reps back to the bottom.
      progressOrAddReps(next, ex, eq, plan.load, lp ? noviceStep(ex.lower, state.resets) : ex.increment);
      next.missStreak = 0;
    } else if (belowRange) {
      next.missStreak = state.missStreak + 1;
      if (next.missStreak >= 2) {
        resetDown(next, ex, eq, plan.load, lp ? 0.9 : 0.95);
        next.resets = state.resets + 1;
        next.missStreak = 0;
        next.outcomes = pushOutcome(next.outcomes, 'reset');
      } else {
        next.workingLoad = plan.load;
        next.outcomes = pushOutcome(next.outcomes, 'repeat');
      }
    } else {
      // Inside the range: hold the load and add reps. More reps than last time at this load is progress.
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
  if (belowRange) {
    next.missStreak = state.missStreak + 1;
    if (next.missStreak >= 2 && next.e1rm !== null) {
      next.e1rm = next.e1rm * 0.93;
      next.planE1rm = (basis ?? next.e1rm / 0.93) * 0.93;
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
      // Earned: raise the basis so the same range gives at least the next allowed load (the strict cap
      // still applies in prescribe; when no jump fits the cap the lift holds and adds reps).
      const up = progressedLoad(ex, eq, plan.load, ex.increment);
      const need = up === null ? 0 : up / pctOf1RM(repRange(plan)[0], plan.targetRir);
      next.planE1rm = Math.max(basis, next.e1rm ?? 0, need);
    } else {
      next.planE1rm = basis;
    }
    next.outcomes = pushOutcome(next.outcomes, topHit || improved || moreReps ? 'progress' : 'repeat');
  }
  return next;
}

/** Successful session: add load if the equipment allows a safe jump, else add a rep. */
function progressOrAddReps(next: LiftState, ex: Exercise, eq: EquipmentProfile, load: number, nominal: number) {
  const up = progressedLoad(ex, eq, load, nominal);
  const extra = next.extraReps ?? 0;
  if (up !== null) {
    next.workingLoad = up;
    next.extraReps = 0;
    next.outcomes = pushOutcome(next.outcomes, 'progress');
  } else if (extra < MAX_EXTRA_REPS) {
    next.workingLoad = load;
    next.extraReps = extra + 1;
    next.outcomes = pushOutcome(next.outcomes, 'progress');
  } else if (accessoryStep(ex, eq, load) !== null) {
    // Small accessory with reps maxed (user decision): take the smallest available step even past
    // the % cap (within the accessory step limit), and start again at the bottom of the rep range.
    next.workingLoad = accessoryStep(ex, eq, load)!;
    next.extraReps = 0;
    next.outcomes = pushOutcome(next.outcomes, 'progress');
  } else {
    // Load cannot rise within the cap and reps are maxed: hold (the review can suggest a variation).
    next.workingLoad = load;
    next.outcomes = pushOutcome(next.outcomes, 'repeat');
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
  if (outcome === 'reset') return step('reset', null, 'two tough sessions in a row, a short step back');
  const same = Math.abs(rx.load - plan.load) <= EPS;
  if (!same && rx.load > plan.load) return step('load_up', null, `you hit ${plan.repMax - extraNow} on every set`);
  if (!same) return step('reset', null, 'a short step back while the plan settles');
  if (next.missStreak > prev.missStreak) return step('repeat', rx.aimReps ?? null, `a set fell below ${plan.reps}`);
  const heldAtCap = (next.extraReps ?? 0) > (prev.extraReps ?? 0) || (rx.reps > plan.reps && outcome === 'progress');
  if (heldAtCap) return step('reps_first', rx.aimReps ?? null, 'your smallest jump is over the safety cap');
  return step('add_reps', rx.aimReps ?? null, `aim ${rx.aimReps} on every set`);
}
