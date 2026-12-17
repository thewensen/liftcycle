// Starting loads for exercises with no history, estimated from the lifter's related lifts. Pure.
//
// EVIDENCE: there is little research on general strength ratios between exercises, and what there is
// varies a lot between people, machines and technique. The ratios below are rough coaching rules of
// thumb, in the spirit of the lift proportions used by strength-standards tools (e.g. Symmetric
// Strength's "ideal ratios", symmetricstrength.com, and the ExRx.net strength standards), rounded
// down. Nothing here is a validated prediction: every value is tagged `medium` (a widely used rule
// between close variants of one lift, e.g. front squat ~0.8 x back squat, incline ~0.8 x flat bench)
// or `low` (a guess between different movements, machines or kit). That is why the start is
// discounted (70-80% of the predicted working load), the first sessions stay RIR-led, and the user
// can set their own starting weight.
import { estimate1RM, pctOf1RM } from './e1rm';
import { getExercise, hasExercise, isCustomId } from './exercises';
import { isLoadable, snapLoad } from './equipment';
import type { EquipmentProfile, KnownLift, LiftSeed, LiftState, Pattern, SeedConfidence } from './types';

/** Lift families. Every related exercise is expressed as a fraction of one of these. */
export type Anchor = 'squat' | 'deadlift' | 'bench' | 'ohp' | 'row' | 'pulldown';

/** e1RM of the exercise ~= `ratio` x e1RM of the anchor lift. Dumbbell ratios are per dumbbell (how loads are logged). */
export interface Relation {
  anchor: Anchor;
  ratio: number;
  confidence: SeedConfidence;
}

const r = (anchor: Anchor, ratio: number, confidence: SeedConfidence = 'low'): Relation => ({ anchor, ratio, confidence });

/**
 * Every exercise in the library: its anchor and ratio, or null when no lift predicts it sensibly
 * (core work, bodyweight and band exercises: those keep today's start-light behaviour).
 * Pull-up and chin-up are only sources: their e1RM is bodyweight-based (see `knownLifts`).
 */
export const RELATIONS: Record<string, Relation | null> = {
  // ---- Squat family ----
  squat: r('squat', 1, 'medium'),
  front_squat: r('squat', 0.8, 'medium'), // the usual front:back squat rule of thumb (~80-85%)
  smith_squat: r('squat', 0.9), // Smith machines differ (counterweights, bar weight)
  leg_press: r('squat', 1.5), // sled weights and angles differ a lot between machines
  hack_squat: r('squat', 0.9),
  goblet_squat: r('squat', 0.35), // one dumbbell
  kb_goblet_squat: r('squat', 0.35),
  split_squat: r('squat', 0.2), // per dumbbell
  bulgarian_split_squat: r('squat', 0.17),
  db_lunge: r('squat', 0.2),
  db_step_up: r('squat', 0.15),
  smith_split_squat: r('squat', 0.45),
  barbell_lunge: r('squat', 0.45),
  bw_split_squat: null,
  leg_ext: r('squat', 0.45),
  cable_leg_ext: r('squat', 0.15),
  calf_raise: r('squat', 0.8),
  seated_calf_raise: r('squat', 0.45),
  leg_press_calf: r('squat', 1),
  smith_calf_raise: r('squat', 0.7),
  barbell_calf_raise: r('squat', 0.6),
  db_calf_raise: r('squat', 0.2),
  db_seated_calf_raise: r('squat', 0.2),
  bw_calf_raise: null,
  hip_abduction: r('squat', 0.45),
  cable_kickback: r('squat', 0.1),
  band_hip_abduction: null,
  // ---- Deadlift (hinge) family ----
  deadlift: r('deadlift', 1, 'medium'),
  hex_deadlift: r('deadlift', 1.05, 'medium'), // trap-bar pulls are usually a little heavier
  rdl: r('deadlift', 0.75, 'medium'), // common rule: RDL ~70-80% of the deadlift
  smith_rdl: r('deadlift', 0.7),
  db_rdl: r('deadlift', 0.3),
  sl_rdl: null,
  good_morning: r('deadlift', 0.4),
  back_extension: null,
  kb_swing: r('deadlift', 0.25),
  cable_pull_through: r('deadlift', 0.25),
  leg_curl: r('deadlift', 0.3),
  cable_leg_curl: r('deadlift', 0.12),
  db_leg_curl: r('deadlift', 0.12),
  band_leg_curl: null,
  hip_thrust: r('deadlift', 1),
  smith_hip_thrust: r('deadlift', 0.9),
  machine_hip_thrust: r('deadlift', 0.8),
  db_hip_thrust: r('deadlift', 0.3),
  db_glute_bridge: r('deadlift', 0.3),
  glute_bridge: null,
  sl_hip_thrust: null,
  db_shrug: r('deadlift', 0.3),
  barbell_shrug: r('deadlift', 0.7),
  // ---- Bench (horizontal push) family ----
  bench: r('bench', 1, 'medium'),
  cg_bench: r('bench', 0.9, 'medium'), // close grip ~90% of the competition grip
  incline_bench: r('bench', 0.8, 'medium'), // incline ~80% of flat
  smith_bench: r('bench', 0.95),
  smith_incline: r('bench', 0.75),
  db_bench: r('bench', 0.38), // per dumbbell; the common "each DB ~35-40% of the barbell" rule
  db_floor_press: r('bench', 0.35),
  incline_db: r('bench', 0.32),
  machine_chest: r('bench', 0.9),
  cable_chest_press: r('bench', 0.25),
  machine_incline: r('bench', 0.75),
  push_up: null,
  dip: null,
  cable_fly: r('bench', 0.12),
  low_high_fly: r('bench', 0.1),
  pec_deck: r('bench', 0.45),
  db_fly: r('bench', 0.15),
  pushdown: r('bench', 0.5), // cable stacks run light on the pin; a 20 kg x 30 first set at a bench e1RM near 90 showed 0.35 was too low
  machine_triceps_ext: r('bench', 0.4),
  band_pushdown: null,
  db_triceps_ext: r('bench', 0.25),
  cable_triceps_ext: r('bench', 0.4),
  skull_crusher: r('bench', 0.35),
  db_skull_crusher: r('bench', 0.12),
  bench_dip: null,
  // ---- Overhead press (vertical push) family ----
  ohp: r('ohp', 1, 'medium'),
  smith_ohp: r('ohp', 0.95),
  db_ohp: r('ohp', 0.38),
  machine_shoulder_press: r('ohp', 0.9),
  landmine_press: r('ohp', 0.7),
  kb_press: r('ohp', 0.35),
  pike_push_up: null,
  lateral_raise: r('ohp', 0.15),
  cable_lateral: r('ohp', 0.12),
  machine_lateral: r('ohp', 0.35),
  band_lateral: null,
  // ---- Row (horizontal pull) family ----
  row: r('row', 1, 'medium'),
  smith_row: r('row', 0.95),
  cable_row: r('row', 0.9),
  machine_row: r('row', 0.9),
  db_row: r('row', 0.45),
  db_bent_row: r('row', 0.35),
  cs_db_row: r('row', 0.35),
  landmine_row: r('row', 0.8),
  inverted_row: null,
  band_row: null,
  db_rear_delt_fly: r('row', 0.1),
  machine_rear_delt: r('row', 0.4),
  face_pull: r('row', 0.3),
  band_pull_apart: null,
  curl: r('row', 0.25),
  incline_db_curl: r('row', 0.2),
  cable_curl: r('row', 0.35),
  machine_curl: r('row', 0.35),
  ez_curl: r('row', 0.45),
  barbell_curl: r('row', 0.45),
  band_curl: null,
  db_hammer_curl: r('row', 0.27),
  rope_hammer_curl: r('row', 0.35),
  // ---- Pulldown (vertical pull) family ----
  pulldown: r('pulldown', 1, 'medium'),
  neutral_pulldown: r('pulldown', 1),
  straight_arm_pulldown: r('pulldown', 0.35),
  // Bodyweight: e1RM is of the whole body (bodyweight x reps), so a pulldown ~85% of it.
  pull_up: r('pulldown', 1 / 0.85),
  chin_up: r('pulldown', 1 / 0.85),
  band_pulldown: null,
  // ---- Core: no lift predicts these sensibly ----
  cable_crunch: null,
  machine_crunch: null,
  weighted_crunch: null,
  crunch: null,
  hanging_leg_raise: null,
  lying_leg_raise: null,
  db_side_bend: null,
  landmine_twist: null,
};

/**
 * Anchor to anchor (one hop only): e1RM of `to` ~= ratio x e1RM of `from`. Upper and lower body are
 * not linked (bench says little about squat), except the deadlift for the row (both load the back).
 */
export const ANCHOR_LINKS: { from: Anchor; to: Anchor; ratio: number; confidence: SeedConfidence }[] = [
  { from: 'squat', to: 'deadlift', ratio: 1.2, confidence: 'medium' },
  { from: 'deadlift', to: 'squat', ratio: 0.8, confidence: 'medium' },
  { from: 'bench', to: 'ohp', ratio: 0.65, confidence: 'medium' },
  { from: 'ohp', to: 'bench', ratio: 1.5, confidence: 'medium' },
  { from: 'bench', to: 'row', ratio: 0.75, confidence: 'low' },
  { from: 'deadlift', to: 'row', ratio: 0.5, confidence: 'low' },
  { from: 'row', to: 'bench', ratio: 1.2, confidence: 'low' },
  { from: 'row', to: 'pulldown', ratio: 0.9, confidence: 'low' },
  { from: 'pulldown', to: 'row', ratio: 1, confidence: 'low' },
  // Composites of the links above (bench or deadlift -> row -> pulldown), so a pulldown has an estimate without a row.
  { from: 'bench', to: 'pulldown', ratio: 0.7, confidence: 'low' },
  { from: 'deadlift', to: 'pulldown', ratio: 0.45, confidence: 'low' },
];

/** Fraction of the predicted working load to start at: technique and skill on a new exercise come first. */
/** Medium-confidence estimates start at 80%, other same-family or reliable-link ones at 75%, the rest at 70%. */
export const SEED_DISCOUNT = { sameFamilyMedium: 0.8, sameFamilyLow: 0.75, otherFamily: 0.7, isolation: 0.9 } as const;

/** Relation of an exercise (from the table; unknown ids or unloadable targets: null). */
export function relationFor(id: string): Relation | null {
  if (!hasExercise(id)) return null;
  if (isCustomId(id)) return customRelation(id);
  return RELATIONS[id] ?? null;
}

/**
 * A custom exercise has no table entry: a conservative low-confidence relation from its pattern and load type
 * (compounds only; isolation, bodyweight and band ones start light or from "Set my starting weight").
 */
const CUSTOM_RELATION: Partial<Record<Pattern, [Anchor, number]>> = {
  squat: ['squat', 0.6], hinge: ['deadlift', 0.5], lunge: ['squat', 0.35], h_push: ['bench', 0.6], v_push: ['ohp', 0.6], h_pull: ['row', 0.6], v_pull: ['pulldown', 0.7],
};
function customRelation(id: string): Relation | null {
  const ex = getExercise(id);
  const base = CUSTOM_RELATION[ex.pattern];
  if (!base) return null;
  const per = ex.loadType === 'dumbbell' || ex.loadType === 'kettlebell' ? 0.45 : ex.loadType === 'barbell' || ex.loadType === 'stack' ? 1 : 0;
  return per ? r(base[0], Math.round(base[1] * per * 100) / 100) : null;
}

const BW_SOURCES = ['pull_up', 'chin_up'];

/**
 * The user's lifts with usable strength data: an e1RM from their own sets or an entered baseline (seeded
 * estimates have none, so estimates never feed estimates), not pain-flagged. Pull-ups and chin-ups count
 * through bodyweight x last reps when the bodyweight is known.
 */
export function knownLifts(states: LiftState[], opts: { bodyweight?: number } = {}): KnownLift[] {
  const out: KnownLift[] = [];
  for (const s of states) {
    if (s.painFlag || !hasExercise(s.exerciseId) || !relationFor(s.exerciseId)) continue;
    if (isLoadable(s.exerciseId)) {
      if (s.e1rm !== null && s.e1rm > 0 && Number.isFinite(s.e1rm)) out.push({ exerciseId: s.exerciseId, e1rm: s.e1rm });
    } else if (BW_SOURCES.includes(s.exerciseId) && opts.bodyweight && opts.bodyweight > 0 && s.lastSets?.reps.length) {
      // Reps to failure capped at the e1RM limit (12): a lifter doing 15 pull-ups is counted as doing 10 + 2 left.
      const reps = Math.min(...s.lastSets.reps);
      const e = reps > 0 ? estimate1RM(opts.bodyweight, Math.min(reps, 10), 2) : null;
      if (e !== null) out.push({ exerciseId: s.exerciseId, e1rm: e });
    }
  }
  return out;
}

/**
 * Estimate a starting e1RM for `exerciseId` from the user's related lifts, or null (no relation, not
 * loadable, or no related data: the caller keeps today's start-light behaviour). Small isolation lifts
 * only predict their own movement (a leg curl says little about a deadlift). The most reliable tier
 * with data wins and the estimates within it are averaged:
 * (0) the same family from a reliable source: the anchor lift or a close variant (incline DB press from
 *     bench, RDL from deadlift);
 * (1) a reliable link from a reliable source (deadlift from squat, overhead press from bench);
 * (2) the same family from a rougher source (one-arm DB row from cable row);
 * (3) any other link (barbell row from bench and deadlift, curls from bench via the row).
 */
export function estimateFromRelated(exerciseId: string, known: KnownLift[]): LiftSeed | null {
  const target = relationFor(exerciseId);
  if (!target || !isLoadable(exerciseId)) return null;
  const movement = getExercise(exerciseId).movement;
  const tiers: { k: KnownLift; value: number }[][] = [[], [], [], []];
  for (const k of known) {
    if (k.exerciseId === exerciseId) continue;
    const rel = relationFor(k.exerciseId);
    if (!rel || !(k.e1rm > 0) || !Number.isFinite(k.e1rm)) continue;
    const src = getExercise(k.exerciseId);
    const sameMovement = !!movement && src.movement === movement;
    if (src.pattern === 'isolation' && !sameMovement) continue;
    const anchorE1rm = k.e1rm / rel.ratio;
    const reliable = rel.confidence === 'medium';
    if (rel.anchor === target.anchor) {
      tiers[reliable ? 0 : 2].push({ k, value: anchorE1rm * target.ratio });
      continue;
    }
    const link = ANCHOR_LINKS.find((l) => l.from === rel.anchor && l.to === target.anchor);
    if (link) tiers[reliable && link.confidence === 'medium' ? 1 : 3].push({ k, value: anchorE1rm * link.ratio * target.ratio });
  }
  const tier = tiers.findIndex((t) => t.length > 0);
  if (tier < 0) return null;
  const xs = tiers[tier];
  const e1rm = xs.reduce((a, x) => a + x.value, 0) / xs.length;
  if (!(e1rm > 0) || !Number.isFinite(e1rm)) return null;
  const confidence: SeedConfidence = tier === 0 && target.confidence === 'medium' ? 'medium' : 'low';
  const isolationTarget = getExercise(exerciseId).pattern === 'isolation' && tier !== 3;
  const discount = isolationTarget ? SEED_DISCOUNT.isolation : tier === 3 ? SEED_DISCOUNT.otherFamily : confidence === 'medium' ? SEED_DISCOUNT.sameFamilyMedium : SEED_DISCOUNT.sameFamilyLow;
  return {
    e1rm: round2(e1rm), discount, confidence,
    from: [...xs].sort((x, y) => y.k.e1rm - x.k.e1rm).map((x) => ({ exerciseId: x.k.exerciseId, e1rm: round2(x.k.e1rm) })),
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Target load (before snapping) for a range bottom of `reps` at `rir` from a seed: discounted predicted working load. */
export function seedLoad(seed: LiftSeed, reps: number, rir: number): number {
  return seed.e1rm * pctOf1RM(reps, rir) * seed.discount;
}

/** Engine reason for a seeded start, e.g. "Estimated from related lifts: Bench Press e1RM 65.8 kg" (the UI words it). */
export function seedReason(seed: LiftSeed): string {
  return `Estimated from related lifts: ${seed.from.map((f) => `${getExercise(f.exerciseId).name} e1RM ${Number(f.e1rm.toFixed(1))} kg`).join('; ')}`;
}

/** Engine reason with the estimate's confidence. */
export function seedConfidenceReason(seed: LiftSeed): string {
  return `Estimate confidence: ${seed.confidence}`;
}

/** The lift has data of its own: a baseline, an e1RM or a logged session. Seeds only apply before that. */
export function hasOwnData(state: LiftState): boolean {
  return !!state.origin?.baseline || state.e1rm !== null || state.outcomes.length > 0 || !!state.lastSets;
}

/**
 * Attach (or refresh) the estimate on a lift state with no data of its own, so its first load comes from
 * the user's related lifts as they are now (`seed` null: none possible, start light as before). States
 * with data, or without an origin (older records, which replay keeps as stored), are returned unchanged.
 */
export function seedLiftState(state: LiftState, seed: LiftSeed | null, eq: EquipmentProfile): LiftState {
  if (!state.origin || hasOwnData(state)) return state;
  const ex = getExercise(state.exerciseId);
  return {
    ...state,
    origin: { ...state.origin, seed: seed ? { ...seed, from: seed.from.map((f) => ({ ...f })) } : null },
    workingLoad: snapLoad(ex, eq, seed ? seedLoad(seed, 8, 2) : ex.increment * 4, 'floor'),
  };
}

// ---- Sanity bounds for a starting weight the user types in ("Set my starting weight") ----

/** No starting weight above this is accepted, whatever the exercise (kg; above every raw world record). */
export const MAX_START_LOAD = 500;

/**
 * Body-size-agnostic ceiling on the e1RM of each anchor lift (kg): about raw world-record level, so no
 * real lifter is refused, while a typo (1000 kg) is.
 */
export const ANCHOR_MAX_E1RM: Record<Anchor, number> = { squat: 500, deadlift: 500, bench: 360, ohp: 230, row: 300, pulldown: 250 };

/** Ceiling by movement pattern for exercises with no relation (core work); dumbbells per dumbbell. */
const PATTERN_MAX_E1RM: Record<string, number> = { squat: 500, hinge: 500, h_push: 360, v_push: 230, h_pull: 300, v_pull: 250, lunge: 250, isolation: 150 };

/** Plausible e1RM ceiling for an exercise: its ratio of the anchor's ceiling, else the pattern's (x0.4 per dumbbell). */
export function maxPlausibleE1rm(exerciseId: string): number {
  const rel = relationFor(exerciseId);
  if (rel) return ANCHOR_MAX_E1RM[rel.anchor] * rel.ratio;
  const ex = getExercise(exerciseId);
  const base = PATTERN_MAX_E1RM[ex.pattern] ?? 150;
  return ex.loadType === 'dumbbell' || ex.loadType === 'kettlebell' ? base * 0.4 : base;
}

/** With a related-lift estimate: confirm above 1.5x it, refuse above 2.5x. */
export const START_CONFIRM_FACTOR = 1.5;
export const START_REJECT_FACTOR = 2.5;
/** Without one: confirm above half the plausible ceiling, refuse above it. */
export const START_CONFIRM_OF_MAX = 0.5;

export type StartCheck = { status: 'ok' } | { status: 'confirm' | 'reject'; message: string };

/**
 * Sanity check for a typed starting weight (weight x reps, treated as a hard set like an onboarding
 * baseline). Refuses non-finite, zero, negative or absurd values, reps outside 1-12 and loads above the
 * equipment; compares the implied e1RM with the related-lift estimate when there is one, else with a
 * plausible ceiling for the exercise. `confirm` means "ask the user"; `reject` is final.
 */
export function checkStartingWeight(
  exerciseId: string, set: { load: number; reps: number }, ctx: { seed: LiftSeed | null; maxLoad?: number },
): StartCheck {
  const { load, reps } = set;
  if (!isLoadable(exerciseId)) return { status: 'reject', message: 'This exercise has no added weight to set.' };
  if (typeof load !== 'number' || !Number.isFinite(load) || load <= 0) return { status: 'reject', message: 'Enter a weight above 0 kg.' };
  if (!Number.isInteger(reps) || reps < 1 || reps > 12) return { status: 'reject', message: 'Enter 1 to 12 reps.' };
  if (load > MAX_START_LOAD) return { status: 'reject', message: `That's more than ${MAX_START_LOAD} kg. Check the weight.` };
  if (ctx.maxLoad !== undefined && load > ctx.maxLoad + 1e-6) {
    return { status: 'reject', message: `That's more than your equipment can load (${Number(ctx.maxLoad.toFixed(2))} kg).` };
  }
  const e1rm = estimate1RM(load, reps, 0)!;
  const name = getExercise(exerciseId).name;
  if (ctx.seed && ctx.seed.e1rm > 0) {
    const x = e1rm / ctx.seed.e1rm;
    if (x > START_REJECT_FACTOR) {
      return { status: 'reject', message: `That's far above what your other lifts suggest for ${name} (about ${Math.round(ctx.seed.e1rm)} kg max). Check the weight and reps.` };
    }
    if (x > START_CONFIRM_FACTOR) {
      return { status: 'confirm', message: `That's well above what your other lifts suggest for ${name} (about ${Math.round(ctx.seed.e1rm)} kg max). Use it anyway?` };
    }
    return { status: 'ok' };
  }
  const max = maxPlausibleE1rm(exerciseId);
  if (e1rm > max) return { status: 'reject', message: `That's beyond what anyone lifts on ${name}. Check the weight and reps.` };
  if (e1rm > max * START_CONFIRM_OF_MAX) return { status: 'confirm', message: `That's a very heavy ${name}. Use it anyway?` };
  return { status: 'ok' };
}
