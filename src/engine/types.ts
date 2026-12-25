// Domain types for the periodisation engine. Pure data, no I/O.

export type GoalKey = 'hyp' | 'str' | 'fit' | 'fat';
/** Goal weights; normalised so they sum to 1. */
export type Goals = Record<GoalKey, number>;

export type Track = 'novice' | 'main';
export type Model = 'lp' | 'dup' | 'block';
export type BlockPhase = 'accumulation' | 'intensification' | 'realisation';
/** lp = novice linear, dp = double progression, dup/block = e1RM-driven main lifts. */
export type Scheme = 'lp' | 'dp' | 'dup' | 'block';

export type MuscleGroup =
  | 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps'
  | 'quads' | 'hamstrings' | 'glutes' | 'calves'
  /** Abs / trunk. Not volume-tracked (no weekly target, not in ALL_GROUPS). */
  | 'core';

export type Equipment =
  // Free weights and racks
  | 'barbell' | 'rack' | 'flat_bench' | 'adj_bench' | 'smith' | 'ez_bar' | 'hex_bar' | 'landmine'
  | 'dumbbell' | 'kettlebell'
  // Bodyweight stations, cables and bands
  | 'pullup_bar' | 'dip_station' | 'cable' | 'band' | 'bodyweight'
  // Specific machines (the old single "machines" item was split into these)
  | 'm_leg_press' | 'm_hack_squat' | 'm_leg_ext' | 'm_leg_curl' | 'm_calf' | 'm_seated_calf'
  | 'm_hip_thrust' | 'm_abductor' | 'm_back_ext'
  | 'm_chest_press' | 'm_incline_press' | 'm_pec_deck' | 'm_shoulder_press' | 'm_lateral'
  | 'm_lat_pulldown' | 'm_row' | 'm_curl' | 'm_triceps' | 'm_ab';
export type GymType = 'commercial' | 'home' | 'custom';
export type LoadType = 'barbell' | 'dumbbell' | 'kettlebell' | 'stack' | 'bodyweight' | 'band';
export type Pattern = 'squat' | 'hinge' | 'h_push' | 'v_push' | 'h_pull' | 'v_pull' | 'lunge' | 'isolation';

/** One plate size the lifter owns (kg). `pairs` absent = enough pairs (unlimited). */
export interface PlateStock {
  kg: number;
  pairs?: number;
}

/** Bar types that take plates. `barbell` is the profile's `barWeight`; the others live in `bars`. */
export type BarType = 'barbell' | 'ez' | 'smith' | 'trap';
export type Bars = Record<Exclude<BarType, 'barbell'>, number>;

export interface EquipmentProfile {
  gymType: GymType;
  /** 'bodyweight' is always present. */
  available: Equipment[];
  /** Main (straight) barbell in kg: Olympic 20 (default) or women's 15, editable. */
  barWeight: number;
  /** Other bars in kg, editable. Profiles from before schema v4 get `barWeight` for each (their old behaviour). */
  bars: Bars;
  /** Plate inventory: the plate sizes the lifter owns, each with an optional pair count (absent = enough pairs). */
  plates: PlateStock[];
  /** Adds 0.5 and 0.25 kg plates (enough pairs). */
  microplates: boolean;
  /** Per-dumbbell loads: `custom` (explicit list) wins over step/max. */
  dumbbells: { step: number; max: number; custom?: number[] };
  /** Kettlebell weights available (kg). Absent = DEFAULT_KETTLEBELLS. */
  kettlebells?: number[];
  /** Machine / cable stack increment, kg. */
  stackStep: number;
  stackMax?: number;
}

export interface Exercise {
  id: string;
  name: string;
  /** Any-of groups: the exercise is possible if every item of at least one group is available. */
  requires: Equipment[][];
  loadType: LoadType;
  pattern: Pattern;
  muscles: { group: MuscleGroup; weight: number }[]; // primary 1.0, secondary 0.5
  /** Nominal load step in kg (fallback; real steps come from the equipment profile). */
  increment: number;
  lower: boolean;
  /** Main (e1RM-tracked) lift vs accessory. */
  main: boolean;
  /** Lowest possible load, e.g. an empty 20 kg barbell. */
  minLoad?: number;
  /** Close variation used when the lift stalls. */
  variation?: string;
  /** Same movement on different equipment shares this key (e.g. DB / cable / machine lateral raise).
   * Substitution tries these first, before a different movement. */
  movement?: string;
}

/** Which competition results strength ranks compare with (meets are split into men and women). */
export type LiftGroup = 'men' | 'women';

/** Splits a user can pick (templates in `SPLITS`). */
export type SplitId = 'pplu';

export interface Profile {
  experienceMonths: number;
  goals: Goals;
  daysPerWeek: number; // 2..6
  /** Lifting split the user picked; absent = the app's standard one for `daysPerWeek`. */
  split?: SplitId;
  bodyweight?: number;
  /** Asked only for strength ranks. Absent = not chosen, so no ranks are shown. Never used for programming. */
  rankGroup?: LiftGroup;
  /** Legacy: health-check answers were removed. Old profiles and backups may still carry it; it is ignored. */
  healthFlag?: boolean;
  createdAt: string; // ISO date
  /** Absent = commercial-gym defaults (DEFAULT_EQUIPMENT). */
  equipment?: EquipmentProfile;
  /** Muscles the user wants to bring up (onboarding / Settings). Absent = none chosen. */
  priorities?: MuscleGroup[];
}

export interface LoggedSet {
  exerciseId: string;
  load: number; // kg
  reps: number;
  rir?: number;
  warmup?: boolean;
  pain?: boolean;
  /** Set where the user exceeded the prescription by more than the soft cap. */
  override?: boolean;
  /**
   * The user confirmed this set's numbers when the outlier guard (G2) asked ("Yes, it's right"): it counts
   * at once instead of waiting for a second session. Absent = not asked or not confirmed.
   */
  confirmed?: boolean;
}

export interface LoggedSession {
  id: string;
  mesoId: string;
  plannedSessionId: string;
  date: string; // ISO
  readiness?: number; // 1..5
  /** Session was prescribed as a light day (low readiness). Absent on older logs = false. */
  lightDay?: boolean;
  /** Days since the previous lifting session when this one was prescribed (set only at 14+, re-entry). */
  daysOff?: number;
  /** Session was run as a deload (planned, or chosen on Today). Absent = the planned session's flag. */
  deload?: boolean;
  /** Exercise swaps used in this session (planned id -> done id), incl. today-only ones, for replay. */
  swaps?: Record<string, string>;
  /** Equipment at the time of the session, for replay. Absent on older logs = current equipment. */
  equipment?: EquipmentProfile;
  /** Where the log came from when not logged in LiftCycle (e.g. 'iron-ledger'). */
  source?: string;
  /** Imported logs: when the source last changed this session (its own `updated`, else the export time). */
  sourceUpdatedAt?: string;
  /** Backfill markers (source 'backfill', no sets): the id of the imported log that did this planned session. */
  backfillOf?: string;
  /** Quick workout (ad hoc) sessions: how it was built, what it counts as and the prescription as built (replay reads it). */
  adhoc?: AdhocInfo;
  sets: LoggedSet[];
  updatedAt: string;
}

/** Ids of ad hoc (Quick workout) logs and their synthetic sessions start with this. */
export const ADHOC_PREFIX = 'adhoc:';
export const isAdhocId = (id: string) => id.startsWith(ADHOC_PREFIX);

export interface AdhocInfo {
  mode: 'build' | 'pick';
  /** 'instead': fills today's slot (the planned session slides to the next training day). 'extra': on top of the plan. */
  counts: 'instead' | 'extra';
  locationId?: string;
  /** Stored so the log reads well before (or without) its location record. */
  locationName?: string;
  focus: string;
  /** The prescription as built, so replay needs no planned session. */
  planned: PlannedExercise[];
  zones?: SessionZones;
  /** The planned session it stood in for ('instead'). */
  basis?: string;
}

/** A user-made exercise (schema v7). Accessory-only: never e1RM-tracked (`main` is always false). */
export interface CustomExercise {
  /** `x_<uuid>` */
  id: string;
  name: string;
  primary: MuscleGroup;
  secondary?: MuscleGroup[];
  loadType: LoadType;
  /** Any-of: the exercise is possible with any one of these items (bodyweight when empty). */
  equipment: Equipment[];
  pattern: Pattern;
  /** Hidden from pickers, kept for history (it is in use, so it can't be deleted). */
  archived?: boolean;
  note?: string;
  updatedAt: string;
}

/** A named equipment profile (Quick workout "Hotel gym", "Home"; schema v7). */
export interface SavedLocation {
  id: string;
  name: string;
  equipment: EquipmentProfile;
  updatedAt: string;
}

export interface PlannedExercise {
  exerciseId: string;
  scheme: Scheme;
  sets: number;
  /** Rep range: the bottom is the minimum acceptable (the load is set for it), the top is the goal. */
  repMin: number;
  repMax: number;
  /** Legacy single target. Plans always store a range now; read ranges through `repRange`. */
  reps?: number;
  targetRir: number;
  reasons: string[];
  /** Custom plans: the fields the user fixed (a Rebuild or swap keeps them). Absent = the app chose. */
  pinned?: { sets?: true; reps?: true };
}

/** One intensity intent per session (engine 1.6+): all main lifts of the day share it. */
export type SessionIntent = 'heavy' | 'moderate';
/** Rep range per exercise tier on a session (engine 1.6+). Swaps re-derive their range from these. */
export interface SessionZones {
  primary: [number, number];
  secondary: [number, number];
  isolation: [number, number];
}

export interface PlannedSession {
  id: string;
  week: number; // 1-based
  day: number; // 1-based
  deload: boolean;
  exercises: PlannedExercise[];
  /** Engine 1.6+: the day's intent, its rep zones and a one-line why. Absent on older plans (kept as they were). */
  intent?: SessionIntent;
  zones?: SessionZones;
  why?: string;
  /** Engine 1.6+: estimated minutes (R6.3), and whether it is still over the session length + 10% after trimming. */
  minutes?: number;
  overTime?: boolean;
  /** Muscles that fell under the weekly floor (about 8 sets) because sets were cut here for time. */
  lowVolume?: MuscleGroup[];
}

export interface Mesocycle {
  id: string;
  index: number;
  model: Model;
  blockPhase?: BlockPhase;
  goals: Goals;
  weeks: number;
  sessions: PlannedSession[];
  engineVersion: string;
  /** e1RM per lift when the cycle started (for retention / progress review). */
  startE1rm: Record<string, number>;
  /** Persistent program edits (swaps, added exercises) plus this cycle's extra sets. */
  adjustments: Adjustments;
  status: 'active' | 'complete' | 'archived';
  /** Equipment the cycle was generated for (absent on cycles made before equipment existed). */
  equipmentSnapshot?: EquipmentProfile;
  /** Template exercises replaced for the equipment (from -> to), and ones with no possible substitute. */
  substitutions?: Record<string, string>;
  dropped?: string[];
  /** Muscles the user chose to bring up when this cycle was generated. */
  priorities?: MuscleGroup[];
  /** Times this cycle was rebuilt from settings (Rebuild plan). */
  rebuilds?: number;
  /** Unlogged sessions replaced by a rebuild. Kept so logs made elsewhere before the rebuild still replay after a merge. */
  retired?: PlannedSession[];
  /**
   * Monday (YYYY-MM-DD, the user's local day) the plan's current week starts, when the user chose a later week.
   * Until then the calendar places no lifting day, so nothing looks missed. Absent = this week, as always.
   */
  startsOn?: string;
  /** Weeks added because a part-done week was started again. Rebuilds shift the generated weeks by it to keep the user's place. */
  repeatedWeeks?: number;
  /** Who designs the sessions. Absent = 'app'. */
  authoring?: 'app' | 'custom';
  /** The user's plan (custom plans): sessions are generated from it. */
  template?: CustomTemplate;
  /** Set on cycles created by an importer (e.g. 'iron-ledger'): imported history, not a real plan. */
  source?: string;
  createdAt: string;
  updatedAt: string;
}

export type Outcome = 'progress' | 'repeat' | 'reset';

export type SeedConfidence = 'medium' | 'low';

/** A lift the user has real data for: e1RM from their own sets, an entered baseline or imported history. */
export interface KnownLift { exerciseId: string; e1rm: number }

/**
 * Starting estimate for an exercise with no history, from the user's related lifts (`estimateFromRelated`).
 * Not a baseline: the lift still calibrates from the user's own sets (no-baseline calibration limit).
 */
export interface LiftSeed {
  /** Predicted e1RM of this exercise in kg, before the start discount. */
  e1rm: number;
  /** Fraction of the predicted working load the first session uses (0.7-0.8). */
  discount: number;
  confidence: SeedConfidence;
  /** The user's lifts it came from, with their e1RM at the time. */
  from: KnownLift[];
}

export interface LiftState {
  exerciseId: string;
  /** Starting point, so merged logs can be replayed. Absent on states created before it existed. */
  origin?: {
    track: Track;
    baseline: { load: number; reps: number; rir?: number } | null;
    at: string;
    /**
     * Estimated start from related lifts (no baseline). null = estimates were looked for and none was
     * possible (start light). Absent on states made before estimates existed: replay never adds one.
     */
    seed?: LiftSeed | null;
    /** The baseline is a starting weight the user set on the first encounter ("Set my starting weight"). */
    userSet?: boolean;
  };
  track: Track;
  /** Load used for lp/dp schemes, and last load for main lifts. */
  workingLoad: number;
  e1rm: number | null;
  e1rmHistory: { date: string; value: number }[];
  outcomes: Outcome[];
  missStreak: number;
  resets: number;
  /** Reps added on top of the rep target while the smallest load jump is too big (absent = 0). */
  extraReps?: number;
  /**
   * e1RM the load of e1RM-driven lifts (dup/block) is set from. Unlike `e1rm` (the trend of what was
   * actually lifted) it only rises when the top of the rep range is made on every set (double
   * progression), and drops on a reset. Absent = `e1rm` (states made before rep ranges).
   */
  planE1rm?: number;
  /** Prescribed load and working reps of the last session (for the reps prefill and rep progress). */
  lastSets?: { load: number; reps: number[] };
  /** Outlier guard: e1RM of a session that looked like a typo (> 1.5x), waiting for a second session to confirm. */
  pendingE1rm?: number;
  painFlag: boolean;
  graduatedAt?: string;
  updatedAt: string;
}

export interface Prescription {
  exerciseId: string;
  scheme: Scheme;
  sets: number;
  /** Minimum acceptable reps per set: the bottom of the range (raised while a capped lift holds). */
  reps: number;
  repMin: number;
  /** Top of the range: make it on every set at the target RIR and the weight goes up. */
  repMax: number;
  /** Reps to prefill the logger with: last time's reps at this load when in range, else the bottom. Absent on older drafts. */
  startReps?: number;
  /** The one rep number to go for on every set today (inside repMin..repMax); prefills the logger. Absent on older drafts. */
  aimReps?: number;
  targetRir: number;
  load: number;
  reasons: string[];
  /** Reps added on top of the range while the load holds (hold-and-add-reps). The target is then a
   * single number (reps for lp, repMax for dp), not a widened range. */
  extraReps?: number;
}

export type WeaknessType =
  | 'volume' | 'balance' | 'ratio' | 'stall' | 'retention' | 'adherence';

export interface Weakness {
  type: WeaknessType;
  target: string; // muscle group, exercise id, or ratio name
  severity: number; // 0..1
  confidence: number; // 0..1
  priority: number; // severity * confidence * goal weight
  evidence: string;
}

export interface CycleChange {
  kind: 'add_sets' | 'add_exercise' | 'swap_exercise' | 'rep_zone' | 'phase' | 'graduate' | 'note';
  target: string;
  detail: string;
  reason: string;
}

export interface Adjustments {
  swaps: Record<string, string>; // from -> to
  added: string[]; // exercise ids added to the template
  extraSets: Record<string, number>; // exercise id -> extra sets per session
  repShift: string[]; // main lifts whose heavy/moderate zones are swapped
  /** Swap targets the user chose although their equipment profile lacks something ("Use anyway"): planning keeps them. Absent = none. */
  keep?: string[];
}

/** Day type of a custom plan day (drives the muscle focus used for checks and the day title). */
export type TemplateDayType = 'full' | 'upper' | 'lower' | 'push' | 'pull' | 'legs';

export interface TemplateExercise {
  exerciseId: string;
  /** null = Auto (the app's ramp). */
  sets: number | null;
  /** null = Auto (from the day's intent and the goal). Both set or both null. */
  repMin: number | null;
  repMax: number | null;
}

/** A custom plan: the user's split and exercises; the app still sets loads, ramps and deloads. */
export interface CustomTemplate {
  v: 1;
  weeks: number;
  deload: 'auto' | 'off';
  days: { id: string; type: TemplateDayType; exercises: TemplateExercise[] }[];
  /** Warnings the user chose to keep (never blockers). */
  dismissed?: { day: string; rule: string }[];
  derivedFrom?: 'app' | 'blank';
}
