import type { Prescription } from '../../engine';
import type { SessionDraftRef } from '../../data/app';

export interface SetEntry {
  exerciseId: string;
  /** Prescribed load for this set (after autoregulation). */
  target: number;
  /** Prescribed reps (autoregulation compares against this). */
  targetReps: number;
  load: number;
  reps: number;
  rir?: number;
  pain?: boolean;
  override?: boolean;
  done: boolean;
}

export interface Draft extends SessionDraftRef {
  entries: SetEntry[];
  startedAt: string;
  /** Index into prescriptions of the exercise on screen. */
  current: number;
  /** Rest timer end, so it survives backgrounding and tab kill (spec 6.4). */
  restEndsAt?: string;
  restTotal?: number;
  /** Exercise swaps made for today only (from -> to). */
  swapsToday?: Record<string, string>;
  /** Exercises stopped for today (pain). */
  stopped?: string[];
}

export function entriesFor(p: Prescription): SetEntry[] {
  return Array.from({ length: p.sets }, () => ({
    exerciseId: p.exerciseId, target: p.load, targetReps: p.reps, load: p.load,
    reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: p.targetRir, done: false,
  }));
}

export function newDraft(ref: SessionDraftRef, now: string): Draft {
  return { ...ref, entries: ref.prescriptions.flatMap(entriesFor), startedAt: now, current: 0 };
}

type LegacyEntry = { exerciseId: string; target: number; reps: number; load: string; repsDone: string; rir: string; pain: boolean; done: boolean; override?: boolean };

/** Accept drafts saved by the 1.0 session screen (string inputs) and fill new fields. */
export function normaliseDraft(d: Draft): Draft {
  const entries = d.entries.length
    ? d.entries.map((e) => {
      const l = e as unknown as LegacyEntry;
      if (typeof l.repsDone !== 'string') return e;
      return {
        exerciseId: l.exerciseId, target: l.target, targetReps: l.reps, load: Number(l.load) || l.target,
        reps: Number(l.repsDone) || l.reps, rir: l.rir === '' ? undefined : Number(l.rir), pain: l.pain || undefined,
        override: l.override, done: l.done,
      };
    })
    : d.prescriptions.flatMap(entriesFor);
  return { ...d, entries, startedAt: d.startedAt ?? new Date().toISOString(), current: d.current ?? 0 };
}

export function exerciseDone(d: Draft, id: string): boolean {
  return d.stopped?.includes(id) || d.entries.filter((e) => e.exerciseId === id).every((e) => e.done);
}
