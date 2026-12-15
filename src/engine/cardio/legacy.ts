// The v5 -> v6 cardio migration, pure and deterministic: Couch-to-5K state (program run logs and the
// skip/repeat cursor) moves into one cardio cycle with a fixed id. The same inputs always give the same
// records, with no clock, so two devices that migrate apart merge cleanly. Lifting data is never read or written.
import { C25K, cloneStructure, RUNS_PER_WEEK, runningSecs } from '../runs';
import type { RunCursor, RunProgramRef, RunStructure } from '../runs';
import type { CardioCycle, CardioLog, CardioModality, PlannedCardioSession } from './types';

export const LEGACY_C25K_CYCLE_ID = 'c25k-legacy';
/** Stamp for a legacy cycle with no dated input at all. */
const EPOCH = '1970-01-01T00:00:00.000Z';

export const modalityOf = (r: Pick<CardioLog, 'modality'>): CardioModality => r.modality ?? 'run';
export const isRunLog = (r: Pick<CardioLog, 'modality'>) => modalityOf(r) === 'run';

/** Incline walks and rides have no intervals yet: one continuous block of the whole duration. */
export const continuousStructure = (secs: number): RunStructure => ({ warmup: 0, blocks: [{ run: Math.round(secs), walk: 0, reps: 1 }], cooldown: 0 });

export const c25kSessionId = (cycleId: string, week: number, run: number) => `${cycleId}-w${week}r${run}`;

/** The Couch-to-5K cycle: 9 weeks x 3 run/walk sessions, a snapshot of the `C25K` table. */
export function buildC25kCycle(a: { id?: string; at: string; updatedAt?: string; cursor?: RunCursor }): CardioCycle {
  const id = a.id ?? LEGACY_C25K_CYCLE_ID;
  const sessions: PlannedCardioSession[] = C25K.flatMap((w) => w.runs.map((s, i) => ({
    id: c25kSessionId(id, w.week, i + 1), week: w.week, slot: i + 1, type: 'runwalk' as const, modality: 'run' as const,
    structure: cloneStructure(s), recovery: false, taper: false,
  })));
  return {
    id, index: 1, program: 'c25k', goal: 'c25k', weeks: C25K.length, sessions,
    origin: { placedAt: { program: 'c25k', week: 1, run: 1 }, baselineWeeklyMins: null, at: a.at },
    ...(a.cursor ? { cursor: { ref: { ...a.cursor.ref }, at: a.cursor.at } } : {}),
    status: 'active', createdAt: a.at, updatedAt: a.updatedAt ?? a.at,
  };
}

/** The planned session a program run followed, when the cycle has it (by slot in the week first, then by id, retired included). */
export function sessionFor(cycle: Pick<CardioCycle, 'id' | 'sessions' | 'retired'>, ref: RunProgramRef): PlannedCardioSession | undefined {
  if (!Number.isInteger(ref.week) || !Number.isInteger(ref.run) || ref.run < 1 || ref.run > RUNS_PER_WEEK) return undefined;
  const bySlot = cycle.sessions.find((s) => s.week === ref.week && s.slot === ref.run);
  if (bySlot) return bySlot;
  const id = c25kSessionId(cycle.id, ref.week, ref.run);
  return cycle.sessions.find((s) => s.id === id) ?? cycle.retired?.find((s) => s.id === id);
}

/**
 * Couch to 5K as the user's runs a week shape it (a view; the stored cycle keeps the full 9 x 3 table, so nothing
 * is migrated and changing runs a week re-plans from the current position). Week N holds `perWeek` sessions of the
 * program's week N, renumbered slot 1..perWeek: the first and the hardest (most running time, the later one on a tie);
 * with one a week, the hardest. The sessions left out move to `retired`, so old logs keep resolving. 3 or more: unchanged.
 */
export function c25kView(cycle: CardioCycle, perWeek: number): CardioCycle {
  const n = Math.min(RUNS_PER_WEEK, Math.max(1, Math.round(Number.isFinite(perWeek) ? perWeek : RUNS_PER_WEEK)));
  if (cycle.program !== 'c25k' || n >= RUNS_PER_WEEK) return cycle;
  const hardness = (s: PlannedCardioSession) => (s.structure ? runningSecs(s.structure) : 0);
  const sessions: PlannedCardioSession[] = [];
  const dropped: PlannedCardioSession[] = [];
  for (let w = 1; w <= cycle.weeks; w++) {
    const all = cycle.sessions.filter((s) => s.week === w).sort((a, b) => a.slot - b.slot);
    if (!all.length) continue;
    const hardest = (from: PlannedCardioSession[]) => from.reduce((best, s) => (hardness(s) >= hardness(best) ? s : best), from[0]);
    const keep = n === 1 ? [hardest(all)] : [all[0], hardest(all.slice(1).length ? all.slice(1) : all)].filter((s, i, a) => a.indexOf(s) === i);
    keep.sort((a, b) => a.slot - b.slot).forEach((s, i) => sessions.push({ ...s, slot: i + 1 }));
    dropped.push(...all.filter((s) => !keep.includes(s)));
  }
  const known = new Set(sessions.map((s) => s.id));
  return { ...cycle, sessions, retired: [...(cycle.retired ?? []).filter((s) => !known.has(s.id)), ...dropped] };
}

/**
 * Point a program run at its cycle session; a log without a program run (free, imported, other modality)
 * loses any link. Returns the same object when nothing changes. Never touches `updatedAt`.
 */
export function linkToCycle<T extends CardioLog>(log: T, cycle: Pick<CardioCycle, 'id' | 'sessions' | 'retired'> | null): T {
  const s = log.planned && isRunLog(log) && cycle ? sessionFor(cycle, log.planned) : undefined;
  if (s) {
    if (log.cycleId === cycle!.id && log.plannedSessionId === s.id) return log;
    return { ...log, cycleId: cycle!.id, plannedSessionId: s.id };
  }
  if (log.cycleId === undefined && log.plannedSessionId === undefined) return log;
  const { cycleId: _c, plannedSessionId: _p, ...rest } = log;
  return rest as T;
}

/**
 * v5 -> v6. When there is Couch-to-5K state (a run plan or any program run), create the fixed-id cycle
 * (unless it already exists) and link the program runs to it. The program position is derived from the
 * logs and the cursor exactly as before, so the user stays at their current week. Stamps come from the data:
 * createdAt = the first program run (else the profile's creation), updatedAt = the later of that and the cursor.
 * Idempotent: running it on its own output changes nothing.
 */
export function migrateLegacyCardio(a: {
  runs: CardioLog[];
  cardioCycles: CardioCycle[];
  runPlan?: { cursor?: RunCursor } | null;
  profileCreatedAt?: string | null;
}): { runs: CardioLog[]; cardioCycles: CardioCycle[] } {
  let legacy = a.cardioCycles.find((c) => c.id === LEGACY_C25K_CYCLE_ID) ?? null;
  const program = a.runs.filter((r) => r.planned && isRunLog(r));
  if (!legacy && !a.runPlan && !program.length) return { runs: a.runs, cardioCycles: a.cardioCycles };
  let cardioCycles = a.cardioCycles;
  if (!legacy) {
    const first = program.map((r) => r.date).sort()[0];
    const at = first ?? a.profileCreatedAt ?? EPOCH;
    const cursor = a.runPlan?.cursor;
    legacy = buildC25kCycle({ at, updatedAt: cursor && cursor.at > at ? cursor.at : at, cursor });
    cardioCycles = [...a.cardioCycles, legacy];
  }
  const cycle = legacy;
  return { runs: a.runs.map((r) => (r.planned && isRunLog(r) && !r.cycleId ? linkToCycle(r, cycle) : r)), cardioCycles };
}
