import type { CardioLog } from './cardio/types';

// Runs (Couch-to-5K alongside lifting). Pure: no DOM, clock or storage; time is passed in.
// Runs are a separate record type (`RunLog`) in their own table. Nothing here touches lifting state:
// they never feed volume, e1RM, progression, weakness detection or lift replay.

export type RunPhaseKind = 'warmup' | 'run' | 'walk' | 'cooldown';

/** One repeated block: `reps` x (run, then walk). A walk of 0 means continuous running. Seconds. */
export interface RunBlock { run: number; walk: number; reps: number }

/** Interval structure of a run, in seconds. */
export interface RunStructure { warmup: number; blocks: RunBlock[]; cooldown: number }

export interface RunProgramRef { program: 'c25k'; week: number; run: number }

export const RUN_SOURCES = ['timer', 'manual', 'import'] as const;
export type RunSource = (typeof RUN_SOURCES)[number];

/** A logged run: since v6 a cardio log of any modality (`CardioLog` in `cardio/types.ts`). Stored in its own table; never part of `LoggedSession`. */
export type RunLog = CardioLog;

const MIN = 60;

/**
 * Couch-to-5K, 9 weeks x 3 runs. Every run starts with a 5-minute warm-up walk and ends with a
 * 5-minute cool-down walk. Source: the NHS Couch to 5K running plan,
 * https://www.nhs.uk/better-health/get-active/get-running-with-couch-to-5k/couch-to-5k-running-plan/
 * (also https://www.nhs.uk/live-well/exercise/running-and-aerobic-exercises/get-running-with-couch-to-5k/).
 *
 * HOW IT WAS CHECKED (be honest about it): nhs.uk could not be fetched directly from the build
 * environment, so the intervals were checked against search-engine summaries of the NHS pages, and
 * the run totals the NHS lists (week 1 28'30", week 2 29', week 3 25', week 4 31'30", week 5 run 1 31',
 * week 9 40' with warm-up and cool-down) were recomputed from the intervals below.
 *   - Weeks 2, 3, 4 and 9: matched the NHS summaries. `verified: true`.
 *   - Week 5: runs 1 and 2 matched; run 3 (20' continuous) is from the common plan. `verified: false`.
 *   - Weeks 6, 7 and 8: 5'/8'/5', 10'/10', 25' continuous, then 25' and 28' x3, matched one summary and
 *     the commonly published plan, but not a page I could read. `verified: false`; the UI says
 *     "check against your program".
 *   - Week 1: THE USER'S OWN VARIANT, 4 x (5' run + 2' walk). It is far harder than the NHS week 1
 *     (7 x (1' jog + 1'30" walk) + 1' jog, kept as `C25K_STANDARD_WEEK1`), so NHS weeks 2-4 are
 *     easier than the user's week 1. The user can edit any interval.
 */
export interface ProgramWeek {
  week: number;
  /** user-example: the user's own week 1. nhs: the NHS plan. */
  source: 'user-example' | 'nhs';
  /** Checked against an NHS page summary (see above). False shows "check against your program". */
  verified: boolean;
  runs: [RunStructure, RunStructure, RunStructure];
}

const wrap = (blocks: RunBlock[]): RunStructure => ({ warmup: 5 * MIN, blocks, cooldown: 5 * MIN });
const same = (s: RunStructure): [RunStructure, RunStructure, RunStructure] => [s, s, s];
const continuous = (mins: number) => wrap([{ run: mins * MIN, walk: 0, reps: 1 }]);
/** A run, walk, run, ... sequence ending on a run: runs[i] then walks[i] between them. */
const ladder = (runs: number[], walks: number[]): RunBlock[] => runs.map((r, i) => ({ run: r * 60, walk: i < walks.length ? walks[i] * 60 : 0, reps: 1 }));

/** The user's week-1 run: 5' warm-up walk, 4 x (5' run + 2' walk), 5' cool-down walk. 38 minutes. */
export const USER_WEEK1: RunStructure = wrap([{ run: 5 * MIN, walk: 2 * MIN, reps: 4 }]);

/** NHS week 1: 7 x (1' jog + 1'30" walk), then a final 1' jog, between the warm-up and cool-down walks (28'30"). */
export const C25K_STANDARD_WEEK1: RunStructure = wrap([{ run: 60, walk: 90, reps: 7 }, { run: 60, walk: 0, reps: 1 }]);

export const C25K: ProgramWeek[] = [
  { week: 1, source: 'user-example', verified: true, runs: same(USER_WEEK1) },
  // NHS week 2: 5 x (1'30" jog + 2' walk), then 1'30" jog (29').
  { week: 2, source: 'nhs', verified: true, runs: same(wrap([{ run: 90, walk: 120, reps: 5 }, { run: 90, walk: 0, reps: 1 }])) },
  // NHS week 3: 1'30" jog, 1'30" walk, 3' jog, 3' walk, 1'30" jog, 1'30" walk, 3' jog (25').
  { week: 3, source: 'nhs', verified: true, runs: same(wrap(ladder([1.5, 3, 1.5, 3], [1.5, 3, 1.5]))) },
  // NHS week 4: 3' jog, 1'30" walk, 5' jog, 2'30" walk, 3' jog, 1'30" walk, 5' jog (31'30").
  { week: 4, source: 'nhs', verified: true, runs: same(wrap(ladder([3, 5, 3, 5], [1.5, 2.5, 1.5]))) },
  // NHS week 5: run 1 is 5' / 5' / 5' with 3' walks (31'), run 2 is 8' + 8' with a 5' walk (31'), run 3 is 20' continuous (30').
  { week: 5, source: 'nhs', verified: false, runs: [wrap(ladder([5, 5, 5], [3, 3])), wrap(ladder([8, 8], [5])), continuous(20)] },
  // NHS week 6: run 1 is 5' / 8' / 5' with 3' walks (34'), run 2 is 10' + 10' with a 3' walk (33'), run 3 is 25' continuous (35').
  { week: 6, source: 'nhs', verified: false, runs: [wrap(ladder([5, 8, 5], [3, 3])), wrap(ladder([10, 10], [3])), continuous(25)] },
  { week: 7, source: 'nhs', verified: false, runs: same(continuous(25)) },
  { week: 8, source: 'nhs', verified: false, runs: same(continuous(28)) },
  { week: 9, source: 'nhs', verified: true, runs: same(continuous(30)) },
];

export const RUNS_PER_WEEK = 3;
export const PROGRAM_WEEKS = C25K.length;

/** The template for a program week and run (clamped to the program). */
export function programRun(week: number, run: number): RunStructure {
  const w = C25K[Math.min(Math.max(1, week), PROGRAM_WEEKS) - 1];
  return cloneStructure(w.runs[Math.min(Math.max(1, run), RUNS_PER_WEEK) - 1]);
}

export const cloneStructure = (s: RunStructure): RunStructure => ({ ...s, blocks: s.blocks.map((b) => ({ ...b })) });

/** Set by "Skip" or "Repeat a week": the next program run, until a program run is saved after `at` (ISO). */
export interface RunCursor { ref: RunProgramRef; at: string }

type PositionRun = Pick<RunLog, 'date' | 'planned' | 'id'> & { updatedAt?: string };

/** The program run that follows `ref`; stays on the last run once the program is done. */
export function advanceRun(ref: RunProgramRef, perWeek: number = RUNS_PER_WEEK): RunProgramRef {
  if (ref.run < perWeek) return { program: 'c25k', week: ref.week, run: ref.run + 1 };
  if (ref.week < PROGRAM_WEEKS) return { program: 'c25k', week: ref.week + 1, run: 1 };
  return { ...ref };
}

const refIndex = (r: RunProgramRef) => (r.week - 1) * RUNS_PER_WEEK + (r.run - 1);
const refAt = (i: number): RunProgramRef => ({ program: 'c25k', week: Math.floor(i / RUNS_PER_WEEK) + 1, run: (i % RUNS_PER_WEEK) + 1 });
const validRef = (r?: RunProgramRef): r is RunProgramRef => !!r && Number.isInteger(r.week) && Number.isInteger(r.run) && r.week >= 1 && r.week <= PROGRAM_WEEKS && r.run >= 1 && r.run <= RUNS_PER_WEEK;
/** Every program run in order, week 1 run 1 to the last. */
export const allProgramRuns = (): RunProgramRef[] => Array.from({ length: PROGRAM_WEEKS * RUNS_PER_WEEK }, (_, i) => refAt(i));

/**
 * Which program runs count as done, and where to look from. Pure function of the logs and the cursor, so two
 * devices holding the same records agree. A skip/repeat `cursor` sets the starting point and only logs saved after
 * it count (a repeated week is done again); with no cursor every linked log counts from week 1 run 1.
 */
export function programProgress(runs: PositionRun[], cursor?: RunCursor | null): { start: number; done: Set<number> } {
  const usable = cursor && validRef(cursor.ref) ? cursor : null;
  const done = new Set<number>();
  for (const r of runs) {
    if (!validRef(r.planned)) continue;
    if (usable && !((r.updatedAt ?? '') > usable.at)) continue;
    done.add(refIndex(r.planned));
  }
  return { start: usable ? refIndex(usable.ref) : 0, done };
}

/**
 * The next program run: the first one, in order from the start (week 1 run 1, or the skip/repeat cursor), that has
 * no linked log. The logs decide, so linking a log to its program run moves this. Stays at the last run once the program is done.
 */
export function nextProgramRun(runs: PositionRun[], cursor?: RunCursor | null): RunProgramRef {
  const { start, done } = programProgress(runs, cursor);
  for (let i = start; i < PROGRAM_WEEKS * RUNS_PER_WEEK; i++) if (!done.has(i)) return refAt(i);
  return refAt(PROGRAM_WEEKS * RUNS_PER_WEEK - 1);
}

/** "Repeat a week": run 1 of the week just finished (at run 1 of a week) or of the week in progress. */
export function repeatWeekRef(next: RunProgramRef): RunProgramRef {
  return { program: 'c25k', week: next.run === 1 && next.week > 1 ? next.week - 1 : next.week, run: 1 };
}

/** Which program weeks have all their runs logged. */
export function weeksDone(runs: Pick<RunLog, 'planned'>[]): boolean[] {
  return Array.from({ length: PROGRAM_WEEKS }, (_, i) => Array.from({ length: RUNS_PER_WEEK }, (_, r) => r + 1)
    .every((r) => runs.some((x) => x.planned?.week === i + 1 && x.planned.run === r)));
}

export interface RunPhase { kind: RunPhaseKind; secs: number; /** Offset from the start of the run, seconds. */ start: number }

/** Expand a structure into its phases in order. Zero-length phases are dropped. */
export function expandPhases(s: RunStructure): RunPhase[] {
  const out: RunPhase[] = [];
  let t = 0;
  const add = (kind: RunPhaseKind, secs: number) => { if (secs > 0) { out.push({ kind, secs, start: t }); t += secs; } };
  add('warmup', s.warmup);
  for (const b of s.blocks) for (let i = 0; i < b.reps; i++) { add('run', b.run); add('walk', b.walk); }
  add('cooldown', s.cooldown);
  return out;
}

export const totalSecs = (s: RunStructure) => expandPhases(s).reduce((a, p) => a + p.secs, 0);
export const runningSecs = (s: RunStructure) => expandPhases(s).filter((p) => p.kind === 'run').reduce((a, p) => a + p.secs, 0);

/** Validate an edited structure: whole seconds, sane bounds, at least one run phase. Returns a message or null. */
export function structureError(s: RunStructure): string | null {
  const ok = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  if (!ok(s.warmup, 60 * MIN) || !ok(s.cooldown, 60 * MIN)) return 'Warm-up and cool-down must be between 0 and 60 minutes.';
  if (!s.blocks.length) return 'Add at least one run interval.';
  for (const b of s.blocks) {
    if (!ok(b.run, 180 * MIN) || !ok(b.walk, 60 * MIN) || !Number.isInteger(b.reps) || b.reps < 1 || b.reps > 30) return 'Check the interval times and repeats.';
  }
  if (runningSecs(s) <= 0) return 'Add at least one run interval.';
  return null;
}

/**
 * Timer clock, timestamp based so it stays right when the screen locks or the tab is throttled:
 * elapsed = (now or pausedAt) - startedAt - pausedMs. Nothing counts ticks.
 */
export interface RunClock { startedAt: number; pausedMs: number; pausedAt: number | null }

export const startClock = (now: number): RunClock => ({ startedAt: now, pausedMs: 0, pausedAt: null });
export const pauseClock = (c: RunClock, now: number): RunClock => (c.pausedAt !== null ? c : { ...c, pausedAt: now });
export const resumeClock = (c: RunClock, now: number): RunClock =>
  (c.pausedAt === null ? c : { ...c, pausedMs: c.pausedMs + Math.max(0, now - c.pausedAt), pausedAt: null });
export const elapsedMs = (c: RunClock, now: number) => Math.max(0, (c.pausedAt ?? now) - c.startedAt - c.pausedMs);

export interface PhaseState {
  /** Index of the current phase; `phases.length` once finished. */
  index: number;
  phase: RunPhase | null;
  /** Seconds left in the current phase (fractional). */
  left: number;
  elapsed: number;
  total: number;
  done: boolean;
}

/** Where a run is after `elapsedSecs`. */
export function phaseAt(phases: RunPhase[], elapsedSecs: number): PhaseState {
  const total = phases.reduce((a, p) => a + p.secs, 0);
  const e = Math.max(0, elapsedSecs);
  const index = phases.findIndex((p) => e < p.start + p.secs);
  if (index < 0) return { index: phases.length, phase: null, left: 0, elapsed: Math.min(e, total), total, done: true };
  const phase = phases[index];
  return { index, phase, left: phase.start + phase.secs - e, elapsed: e, total, done: false };
}

/** Whole seconds to show for a countdown (5.2 s left shows 6, 0.1 s shows 1). */
export const ceilSecs = (left: number) => Math.max(0, Math.ceil(left - 1e-9));

/** Short human description, e.g. "4 × (5' run + 2' walk)" or "20' run". */
export function describeBlocks(s: RunStructure): string {
  const m = (secs: number) => (secs % 60 === 0 ? `${secs / 60}'` : secs < 60 ? `${secs}"` : `${Math.floor(secs / 60)}'${String(secs % 60).padStart(2, '0')}"`);
  return s.blocks.map((b) => {
    const inner = b.walk > 0 ? `${m(b.run)} run + ${m(b.walk)} walk` : `${m(b.run)} run`;
    return b.reps > 1 ? `${b.reps} × (${inner})` : inner;
  }).join(', ');
}
