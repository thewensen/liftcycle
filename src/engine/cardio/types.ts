// Cardio data model (schema v6). Types only: the progression engine, scheduler and safety caps build on
// these in later steps. Cardio never feeds lifting volume, e1RM, progression, weaknesses or replay.
import type { RunCursor, RunProgramRef, RunSource, RunStructure } from '../runs';

/** What kind of cardio a log or planned session is. A log without `modality` is a run (every log before v6). */
export const CARDIO_MODALITIES = ['run', 'incline-walk', 'cycle'] as const;
export type CardioModality = (typeof CARDIO_MODALITIES)[number];

/** Session types the engine prescribes. `runwalk` is Couch-to-5K; `free` is logged without a plan. */
export const CARDIO_SESSION_TYPES = ['runwalk', 'easy', 'long', 'tempo', 'intervals', 'strides', 'free'] as const;
export type CardioSessionType = (typeof CARDIO_SESSION_TYPES)[number];

/** Intensity zone (3-zone model): 1 easy, 2 steady or tempo, 3 hard. */
export type CardioZone = 1 | 2 | 3;

/** One step of a general session structure, in seconds. */
export interface Segment {
  kind: 'work' | 'recover' | 'warmup' | 'cooldown';
  secs: number;
  zone: CardioZone;
  rpe?: number;
  paceSecsPerKm?: number;
}

/**
 * A logged cardio session. Stored in the `runs` table (the table keeps its name; `RunLog` is an alias).
 * Every field added in v6 is optional, so v5 records are valid as they are.
 */
export interface CardioLog {
  id: string;
  /** ISO date-time the session took place (start). */
  date: string;
  /** Absent means `run`. */
  modality?: CardioModality;
  /** Planned Couch-to-5K week and run, when the run followed the program. Kept after v6 so the program position still reads it. */
  planned?: RunProgramRef;
  /** The cardio cycle and planned session this log followed (set for program runs; never for imported or free sessions). */
  cycleId?: string;
  plannedSessionId?: string;
  sessionType?: CardioSessionType;
  /**
   * Interval structure, in seconds. Runs: warm-up, run/walk blocks and cool-down. Incline walks and rides
   * have no intervals yet: one continuous block of the duration (see `continuousStructure`).
   */
  structure: RunStructure;
  /** A general structure for later programs; absent means read `structure`. */
  plan?: Segment[];
  /** Time actually spent, in seconds. */
  durationSecs: number;
  distanceKm?: number;
  /** Incline walks: treadmill incline in percent. */
  inclinePct?: number;
  /** Session RPE (CR-10), 1-10: how hard the whole session felt. Session load = RPE x minutes. */
  rpe?: number;
  stoppedEarly?: boolean;
  pain?: boolean;
  avgHr?: number;
  notes?: string;
  /** Imported logs only: when the source app last changed this record, so a newer export can update it and an older one cannot. */
  sourceUpdatedAt?: string;
  /** Imported runs only: the interval breakdown is not known, so this run never counts towards the longest continuous run. */
  mixed?: boolean;
  /** timer: recorded with the run timer; manual: logged afterwards; import: from another app. */
  source: RunSource;
  updatedAt: string;
}

export const CARDIO_PROGRAMS = ['c25k', 'base', 'maintain', '5k', '10k'] as const;
export type CardioProgram = (typeof CARDIO_PROGRAMS)[number];

/** A planned session of a cardio cycle. Ids are stable: logs point at them through `plannedSessionId`. */
export interface PlannedCardioSession {
  id: string;
  week: number;
  /** Order within the week, from 1. For Couch-to-5K this is the run number. */
  slot: number;
  type: CardioSessionType;
  modality: CardioModality;
  /** Couch-to-5K run/walk structure. */
  structure?: RunStructure;
  /** General structure for other programs. */
  segments?: Segment[];
  recovery: boolean;
  taper: boolean;
}

/** Where a cycle started. Progression state is replayed from here and the logs; it is never stored. */
export interface CardioOrigin {
  /** Program position the user was placed at (Couch-to-5K), or null. */
  placedAt: RunProgramRef | null;
  /** Weekly minutes the volume ramp starts from, when known. */
  baselineWeeklyMins: number | null;
  at: string;
}

/** A cardio training block (schema v6, table `cardioCycles`). At most one is active. */
export interface CardioCycle {
  id: string;
  index: number;
  program: CardioProgram;
  goal: CardioProgram;
  weeks: number;
  sessions: PlannedCardioSession[];
  /** Sessions replaced by a rebuild, kept so logs still find what they followed. */
  retired?: PlannedCardioSession[];
  rebuilds?: number;
  origin: CardioOrigin;
  /** "Skip" or "Repeat a week": the next program run until a program run is saved after it. Moved here from `runPlan.cursor` in v6. */
  cursor?: RunCursor;
  /**
   * Weekly volume ramp the user chose, in percent (absent = the +10% default). The hard per-session cap
   * (no session over 110% of the longest in the last 30 days) is a constant, derived from the logs.
   */
  rampPct?: number;
  raceDate?: string;
  status: 'active' | 'completed' | 'archived';
  createdAt: string;
  updatedAt: string;
}
