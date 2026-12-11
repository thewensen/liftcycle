// Cardio prescription building blocks: zones, target RPE, step ladders (one constants table per modality)
// and pure helpers that build, scale and trim session structures. Step sizes are coaching convention,
// not trial-derived: they live here so they can be tuned without touching the engine logic.
import { expandPhases, runningSecs } from '../runs';
import type { RunStructure } from '../runs';
import type { CardioModality, CardioSessionType, CardioZone, Segment } from './types';

/** Three-zone model: RPE (CR-10) range and the talk test, shown with every prescription. */
export const CARDIO_ZONES: Record<CardioZone, { name: string; rpe: [number, number]; talk: string }> = {
  1: { name: 'Easy', rpe: [2, 4], talk: 'You can talk in full sentences.' },
  2: { name: 'Steady', rpe: [5, 7], talk: 'You can speak in short phrases.' },
  3: { name: 'Hard', rpe: [8, 9], talk: 'A few words at most.' },
};

/** Run/walk (Couch to 5K) jogs: steady, you can still talk. */
export const RUNWALK_RPE = 5;
export const EASY_RPE = 4;
export const TEMPO_RPE = 6;
export const INTERVAL_RPE = 8;

export interface MinutesLadder { start: number; step: number; max: number }
export interface SplitStep { reps: number; workSecs: number; recoverSecs: number }
export interface SplitLadder { zone: CardioZone; rpe: number; warmSecs: number; steps: SplitStep[] }

/** Progression ladder for one modality. `easy` is "steady" for incline walks and rides. */
export interface Ladder {
  modality: CardioModality;
  easy: MinutesLadder;
  long: MinutesLadder;
  tempo: SplitLadder | null;
  intervals: SplitLadder;
}

const S = (reps: number, workSecs: number, recoverSecs: number): SplitStep => ({ reps, workSecs, recoverSecs });

/**
 * Default ladders [CONVENTION]. Easy +5 min a step; long +5 (run, walk) or +10 (ride) a step.
 * Tempo: total steady time 10 -> 15 -> 20 -> 25 min, then fewer splits. Intervals: reps first
 * (4 -> 6 -> 8), then rep length, then shorter recovery; one variable moves at a time.
 */
export const LADDERS: Record<CardioModality, Ladder> = {
  run: {
    modality: 'run',
    easy: { start: 20, step: 5, max: 60 },
    long: { start: 30, step: 5, max: 100 },
    tempo: { zone: 2, rpe: TEMPO_RPE, warmSecs: 600, steps: [S(2, 300, 120), S(3, 300, 120), S(4, 300, 120), S(5, 300, 120), S(3, 480, 120), S(2, 720, 120), S(1, 1500, 0)] },
    intervals: { zone: 3, rpe: INTERVAL_RPE, warmSecs: 600, steps: [S(4, 60, 120), S(6, 60, 120), S(8, 60, 120), S(8, 90, 120), S(8, 120, 120), S(8, 120, 90), S(8, 120, 60)] },
  },
  'incline-walk': {
    modality: 'incline-walk',
    easy: { start: 20, step: 5, max: 60 },
    long: { start: 40, step: 5, max: 90 },
    tempo: null,
    // Steeper or brisker blocks: steady effort, not flat out.
    intervals: { zone: 2, rpe: 7, warmSecs: 300, steps: [S(4, 120, 120), S(5, 120, 120), S(6, 120, 120), S(6, 180, 120), S(6, 180, 90), S(8, 180, 90)] },
  },
  cycle: {
    modality: 'cycle',
    easy: { start: 30, step: 5, max: 90 },
    long: { start: 45, step: 10, max: 150 },
    tempo: null,
    intervals: { zone: 3, rpe: INTERVAL_RPE, warmSecs: 600, steps: [S(4, 180, 180), S(5, 180, 180), S(6, 180, 180), S(6, 240, 180), S(6, 240, 120), S(8, 240, 120)] },
  },
};

/** Shortest easy or long session the engine prescribes (minutes), unless a cap says less. */
export const MIN_SESSION_MINS = 10;

const floorTo = (n: number, step: number) => Math.floor(n / step) * step;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The ladder for a cycle: the modality default, with easy and long starts set from the baseline weekly
 * minutes when the user gave one (easy = baseline / sessions, rounded down to 5; long = easy + 10).
 */
export function ladderFor(modality: CardioModality, baselineWeeklyMins: number | null | undefined, sessionsPerWeek: number): Ladder {
  const base = LADDERS[modality];
  const b = typeof baselineWeeklyMins === 'number' && Number.isFinite(baselineWeeklyMins) && baselineWeeklyMins > 0 ? baselineWeeklyMins : null;
  if (b === null || sessionsPerWeek < 1) return base;
  const easyStart = clamp(floorTo(b / sessionsPerWeek, 5), MIN_SESSION_MINS, base.easy.max);
  const longStart = clamp(easyStart + 10, 15, base.long.max);
  return { ...base, easy: { ...base.easy, start: easyStart }, long: { ...base.long, start: longStart } };
}

export const minutesAt = (l: MinutesLadder, step: number) => Math.min(l.max, l.start + l.step * Math.max(0, step));

/** The split ladder a session type uses on a modality (tempo falls back to intervals where there is none). */
export const splitLadder = (ladder: Ladder, type: CardioSessionType): SplitLadder | null =>
  (type === 'tempo' ? ladder.tempo ?? ladder.intervals : type === 'intervals' ? ladder.intervals : null);

/** Number of steps a type's ladder has (continuous ladders: steps until the max). */
export function ladderSteps(ladder: Ladder, type: CardioSessionType): number {
  const sl = splitLadder(ladder, type);
  if (sl) return sl.steps.length;
  const l = type === 'long' ? ladder.long : ladder.easy;
  return Math.floor((l.max - l.start) / l.step) + 1;
}

const continuous = (mins: number, zone: CardioZone, rpe: number): Segment[] => [{ kind: 'work', secs: Math.max(0, Math.round(mins * 60)), zone, rpe }];

/** Build a session at a ladder step, scaled by `factor` (recovery and taper weeks keep intensity, cut volume). */
export function buildSegments(ladder: Ladder, type: CardioSessionType, step: number, factor = 1): Segment[] {
  const f = Number.isFinite(factor) ? clamp(factor, 0, 1) : 1;
  const sl = splitLadder(ladder, type);
  if (!sl) {
    const l = type === 'long' ? ladder.long : ladder.easy;
    const mins = minutesAt(l, step);
    return continuous(f < 1 ? Math.max(MIN_SESSION_MINS, Math.floor(mins * f)) : mins, 1, EASY_RPE);
  }
  const s = sl.steps[clamp(Math.floor(step), 0, sl.steps.length - 1)];
  const reps = f < 1 ? Math.max(Math.min(2, s.reps), Math.floor(s.reps * f)) : s.reps;
  const out: Segment[] = [{ kind: 'warmup', secs: sl.warmSecs, zone: 1, rpe: 3 }];
  for (let i = 0; i < reps; i++) {
    out.push({ kind: 'work', secs: s.workSecs, zone: sl.zone, rpe: sl.rpe });
    if (i < reps - 1 && s.recoverSecs > 0) out.push({ kind: 'recover', secs: s.recoverSecs, zone: 1, rpe: 2 });
  }
  out.push({ kind: 'cooldown', secs: sl.warmSecs, zone: 1, rpe: 2 });
  return out;
}

export const segmentsSecs = (segs: Segment[]) => segs.reduce((a, s) => a + s.secs, 0);

/** The effort a session is rated against: the hardest work segment's RPE. */
export function sessionTargetRpe(segs: Segment[]): number {
  const work = segs.filter((s) => s.kind === 'work');
  return work.length ? Math.max(...work.map((s) => s.rpe ?? CARDIO_ZONES[s.zone].rpe[1])) : EASY_RPE;
}

/** The zone of the hardest work segment. */
export function sessionZone(segs: Segment[]): CardioZone {
  const work = segs.filter((s) => s.kind === 'work');
  return work.reduce<CardioZone>((z, s) => (s.zone > z ? s.zone : z), 1);
}

/** A Couch-to-5K structure as general segments: walks are easy recoveries, jogs are steady work. */
export function structureSegments(s: RunStructure): Segment[] {
  return expandPhases(s).map((p): Segment => {
    if (p.kind === 'warmup') return { kind: 'warmup', secs: p.secs, zone: 1, rpe: 2 };
    if (p.kind === 'cooldown') return { kind: 'cooldown', secs: p.secs, zone: 1, rpe: 2 };
    if (p.kind === 'walk') return { kind: 'recover', secs: p.secs, zone: 1, rpe: 2 };
    return { kind: 'work', secs: p.secs, zone: 2, rpe: RUNWALK_RPE };
  });
}

/**
 * Trim a session to at most `maxSecs`, keeping its character: first drop repeats (down to one), then
 * shorten warm-up and cool-down to 5 minutes, then scale every segment down (to 15 s steps).
 * The result never exceeds `maxSecs` and has no zero-length segments.
 */
export function fitSegments(segs: Segment[], maxSecs: number): Segment[] {
  const max = Math.max(0, Number.isFinite(maxSecs) ? maxSecs : 0);
  let out = segs.map((s) => ({ ...s }));
  if (segmentsSecs(out) <= max) return out;
  while (segmentsSecs(out) > max && out.filter((s) => s.kind === 'work').length > 1) {
    const i = out.map((s) => s.kind).lastIndexOf('work');
    const drop = i > 0 && out[i - 1].kind === 'recover' ? 2 : 1;
    out.splice(i - drop + 1, drop);
  }
  for (const s of out) if (segmentsSecs(out) > max && (s.kind === 'warmup' || s.kind === 'cooldown')) s.secs = Math.min(s.secs, 300);
  const total = segmentsSecs(out);
  if (total > max) {
    const f = max / total;
    out = out.map((s) => ({ ...s, secs: floorTo(s.secs * f, 15) }));
  }
  return out.filter((s) => s.secs > 0);
}

/** Trim a run/walk structure so its running time is at most `maxRunSecs` (jogs shortened to 15 s steps; walks kept). */
export function fitStructure(s: RunStructure, maxRunSecs: number): RunStructure {
  const run = runningSecs(s);
  const max = Math.max(0, Number.isFinite(maxRunSecs) ? maxRunSecs : 0);
  if (run <= max) return { ...s, blocks: s.blocks.map((b) => ({ ...b })) };
  const f = max / run;
  return { ...s, blocks: s.blocks.map((b) => ({ ...b, run: floorTo(b.run * f, 15) })) };
}
