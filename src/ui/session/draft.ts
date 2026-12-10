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

/** Planned id an exercise came from, following earlier swaps in this session (A -> B -> C keys on A). */
export function rootOf(d: Pick<Draft, 'swapsToday' | 'swapsCycle'>, id: string): string {
  const all = { ...d.swapsCycle, ...d.swapsToday };
  return Object.keys(all).find((k) => all[k] === id) ?? id;
}

/** Record a swap of `root` to `toId` in one scope only, so the log holds the final mapping (A -> C). */
export function withSwap(d: Pick<Draft, 'swapsToday' | 'swapsCycle'>, root: string, toId: string, scope: 'today' | 'cycle'): Pick<Draft, 'swapsToday' | 'swapsCycle'> {
  const today = { ...d.swapsToday };
  const cycle = { ...d.swapsCycle };
  delete today[root];
  delete cycle[root];
  if (toId === root) return { swapsToday: today, swapsCycle: cycle }; // swapped back to the plan
  if (scope === 'today') today[root] = toId;
  else cycle[root] = toId;
  return { swapsToday: today, swapsCycle: cycle };
}
