import { reorderSession } from '../../engine';
import type { LoggedSet, MuscleGroup, Prescription } from '../../engine';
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
  /** The user said "Yes, it's right" to the outlier check: the set counts at once. */
  confirmed?: boolean;
  done: boolean;
}

/** Warm-up progress. Ramp sets that were done are logged with `warmup: true`, so they never count as work. */
export interface WarmState {
  /** Ticked general warm-up items: 'cardio' and mobility move ids. */
  general: Record<string, boolean>;
  /** Ramp-up sets acted on, keyed by `rampKey`. */
  ramp: Record<string, { exerciseId: string; load: number; reps: number; state: 'done' | 'skipped' }>;
}

export const rampKey = (exerciseId: string, i: number) => `${exerciseId}:${i}`;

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
  /** Absent in drafts saved before warm-ups existed. */
  warm?: WarmState;
  /** Supersets for today: pairs of exercise ids done back to back, resting after the second. Draft only. */
  pairs?: [string, string][];
}

/** The exercise paired with `id` in a superset today, if any. */
export function partnerOf(d: Pick<Draft, 'pairs'>, id: string): string | undefined {
  const pair = d.pairs?.find((x) => x.includes(id));
  return pair ? (pair[0] === id ? pair[1] : pair[0]) : undefined;
}

/** Pair an exercise with the next one in the list (or undo its pair). Each exercise is in at most one pair. */
export function togglePair(d: Draft, id: string): Draft {
  const pairs = d.pairs ?? [];
  if (pairs.some((x) => x.includes(id))) return { ...d, pairs: pairs.filter((x) => !x.includes(id)) };
  const i = d.prescriptions.findIndex((x) => x.exerciseId === id);
  const next = d.prescriptions[i + 1]?.exerciseId;
  if (!next || pairs.some((x) => x.includes(next))) return d;
  return { ...d, pairs: [...pairs, [id, next]] };
}

/**
 * Where to go after logging a set of `id` with `entries` updated. In a superset with sets left on the
 * partner: go to the partner, resting only after the second exercise of the pair. Otherwise: stay and rest.
 */
export function afterSet(d: Draft, id: string, entries: SetEntry[]): { current: number; rest: boolean } {
  const partner = partnerOf(d, id);
  const pIdx = partner ? d.prescriptions.findIndex((x) => x.exerciseId === partner) : -1;
  const own = d.prescriptions.findIndex((x) => x.exerciseId === id);
  if (pIdx >= 0 && entries.some((y) => y.exerciseId === partner && !y.done)) return { current: pIdx, rest: pIdx < own };
  return { current: d.current, rest: true };
}

/**
 * After a swap, put the session back in computed order (R3.8): exercises with a logged set (or stopped)
 * keep their place, the screen stays on the same exercise. Plans from before engine 1.6 are left as they are.
 */
export function reorderDraft(d: Draft, priorities: readonly MuscleGroup[] = []): Draft {
  if (!d.session.intent) return d;
  const fixed = new Set([...d.entries.filter((e) => e.done).map((e) => e.exerciseId), ...(d.stopped ?? [])]);
  const session = reorderSession(d.session, priorities, fixed);
  const pos = new Map(session.exercises.map((e, i) => [e.exerciseId, i]));
  const at = (id: string) => pos.get(id) ?? Number.MAX_SAFE_INTEGER;
  const prescriptions = d.prescriptions.map((p, i) => ({ p, i })).sort((a, b) => at(a.p.exerciseId) - at(b.p.exerciseId) || a.i - b.i).map((x) => x.p);
  const entries = d.entries.map((e, i) => ({ e, i })).sort((a, b) => at(a.e.exerciseId) - at(b.e.exerciseId) || a.i - b.i).map((x) => x.e);
  const currentId = d.prescriptions[d.current]?.exerciseId;
  const current = Math.max(0, prescriptions.findIndex((p) => p.exerciseId === currentId));
  return { ...d, session, prescriptions, entries, current };
}

export function entriesFor(p: Prescription): SetEntry[] {
  return Array.from({ length: p.sets }, () => ({
    exerciseId: p.exerciseId, target: p.load, targetReps: p.reps, load: p.load,
    // Prefill today's aim (aimReps). Drafts saved before aims have startReps, and before rep ranges neither.
    reps: p.aimReps ?? p.startReps ?? (p.scheme === 'dp' ? p.repMax : p.reps), rir: p.targetRir, done: false,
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

/** Ramp sets the user ticked as done, as log rows flagged `warmup` (skipped ones are not logged). */
export function warmupSetsToLog(d: Pick<Draft, 'warm'>): LoggedSet[] {
  return Object.values(d.warm?.ramp ?? {}).filter((r) => r.state === 'done').map((r) => ({ exerciseId: r.exerciseId, load: r.load, reps: r.reps, warmup: true }));
}

export function withGeneralTick(d: Draft, key: string, on: boolean): Draft {
  return { ...d, warm: { ramp: {}, ...d.warm, general: { ...d.warm?.general, [key]: on } } };
}

export function withRampState(d: Draft, key: string, set: { exerciseId: string; load: number; reps: number }, state: 'done' | 'skipped' | null): Draft {
  const ramp = { ...d.warm?.ramp };
  if (state === null) delete ramp[key];
  else ramp[key] = { ...set, state };
  return { ...d, warm: { general: {}, ...d.warm, ramp } };
}
