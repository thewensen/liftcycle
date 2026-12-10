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
  | 'quads' | 'hamstrings' | 'glutes' | 'calves';

export interface Exercise {
  id: string;
  name: string;
  muscles: { group: MuscleGroup; weight: number }[]; // primary 1.0, secondary 0.5
  /** Smallest practical load step in kg. */
  increment: number;
  lower: boolean;
  /** Main (e1RM-tracked) lift vs accessory. */
  main: boolean;
  /** Lowest possible load, e.g. an empty 20 kg barbell. */
  minLoad?: number;
  /** Close variation used when the lift stalls. */
  variation?: string;
}

export interface Profile {
  experienceMonths: number;
  goals: Goals;
  daysPerWeek: number; // 2..6
  bodyweight?: number;
  /** Red flag on the pre-exercise screen and not yet cleared. */
  healthFlag: boolean;
  createdAt: string; // ISO date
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
}

export interface LoggedSession {
  id: string;
  mesoId: string;
  plannedSessionId: string;
  date: string; // ISO
  readiness?: number; // 1..5
  sets: LoggedSet[];
  updatedAt: string;
}

export interface PlannedExercise {
  exerciseId: string;
  scheme: Scheme;
  sets: number;
  repMin: number;
  repMax: number;
  targetRir: number;
  reasons: string[];
}

export interface PlannedSession {
  id: string;
  week: number; // 1-based
  day: number; // 1-based
  deload: boolean;
  exercises: PlannedExercise[];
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
  createdAt: string;
  updatedAt: string;
}

export type Outcome = 'progress' | 'repeat' | 'reset';

export interface LiftState {
  exerciseId: string;
  /** Starting point, so merged logs can be replayed. Absent on states created before it existed. */
  origin?: { track: Track; baseline: { load: number; reps: number; rir?: number } | null; at: string };
  track: Track;
  /** Load used for lp/dp schemes, and last load for main lifts. */
  workingLoad: number;
  e1rm: number | null;
  e1rmHistory: { date: string; value: number }[];
  outcomes: Outcome[];
  missStreak: number;
  resets: number;
  painFlag: boolean;
  graduatedAt?: string;
  updatedAt: string;
}

export interface Prescription {
  exerciseId: string;
  scheme: Scheme;
  sets: number;
  reps: number; // target reps per set
  repMin: number;
  repMax: number;
  targetRir: number;
  load: number;
  reasons: string[];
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
}
