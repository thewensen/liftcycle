import type { LoggedSet } from './types';

/** Sets with more reps-to-failure than this are ignored for e1RM (LeSuer 1997; Reynolds 2006). */
export const MAX_REPS_FOR_E1RM = 12;

/** Epley with RIR: reps-to-failure = reps + RIR. Returns null when the set is not usable. */
export function estimate1RM(load: number, reps: number, rir = 0): number | null {
  if (load <= 0 || reps <= 0) return null;
  const rtf = reps + Math.max(0, rir);
  if (rtf > MAX_REPS_FOR_E1RM) return null;
  return load * (1 + rtf / 30);
}

/** Fraction of e1RM for a target of `reps` at `rir` (inverse Epley). */
export function pctOf1RM(reps: number, rir: number): number {
  return 1 / (1 + (reps + rir) / 30);
}

/**
 * Confidence of a set as e1RM evidence. RIR reports are less accurate further
 * from failure and in novices (Zourdos 2016; Halperin 2022).
 */
export function setConfidence(rir: number | undefined, experienceMonths: number): number {
  let c = rir === undefined ? 0.6 : rir <= 1 ? 1 : rir <= 3 ? 0.8 : 0.5;
  if (experienceMonths < 12) c *= 0.7;
  return c;
}

/** Confidence-weighted e1RM for one session's working sets, or null. */
export function sessionE1RM(sets: LoggedSet[], experienceMonths: number): number | null {
  let num = 0;
  let den = 0;
  let best = 0;
  for (const s of sets) {
    if (s.warmup) continue;
    const e = estimate1RM(s.load, s.reps, s.rir ?? 2);
    if (e === null) continue;
    best = Math.max(best, e);
    const w = setConfidence(s.rir, experienceMonths);
    num += e * w;
    den += w;
  }
  if (den === 0) return null;
  // Blend the weighted mean with the best set so one strong top set counts.
  return 0.5 * (num / den) + 0.5 * best;
}

/** EWMA with a half-life measured in sessions. */
export function ewma(prev: number | null, next: number, halfLife = 3): number {
  if (prev === null) return next;
  const alpha = 1 - Math.pow(0.5, 1 / halfLife);
  return prev + alpha * (next - prev);
}

/** Max per-session e1RM trend increase (hard cap; dampens sandbagged RIR). */
export function e1rmCap(lower: boolean): number {
  return lower ? 0.04 : 0.025;
}

export function updateTrend(prev: number | null, sessionValue: number, lower: boolean): number {
  const next = ewma(prev, sessionValue);
  if (prev === null) return next;
  return Math.min(next, prev * (1 + e1rmCap(lower)));
}

/** Round to a loadable weight. Never returns below one increment. */
export function roundLoad(load: number, increment: number): number {
  if (increment <= 0) return load;
  const r = Math.round(load / increment) * increment;
  return Math.max(increment, Number(r.toFixed(2)));
}

/** Round down to a loadable weight. */
export function floorLoad(load: number, increment: number): number {
  if (increment <= 0) return load;
  const r = Math.floor(load / increment + 1e-9) * increment;
  return Math.max(increment, Number(r.toFixed(2)));
}
