// Backup file format and merge logic. Pure functions, no storage access.
import { DEFAULT_EQUIPMENT, initLiftState, prescribe, updateLiftState } from '../engine';
import type { CycleChange, EquipmentProfile, LiftState, LoggedSession, Mesocycle, Profile, Weakness } from '../engine';

/** v2: profile.equipment, new exercise ids, LoggedSession.lightDay. */
export const SCHEMA_VERSION = 2;

/** Equipment for a profile; older profiles without one get commercial-gym defaults. */
export function getEquipment(profile: Pick<Profile, 'equipment'> | null | undefined): EquipmentProfile {
  return profile?.equipment ?? DEFAULT_EQUIPMENT;
}
export const APP_ID = 'liftcycle';

export interface StoredProfile extends Profile {
  updatedAt: string;
  disclaimerAcceptedAt: string;
}

export interface Review {
  id: string;
  mesoId: string;
  weaknesses: Weakness[];
  changes: CycleChange[];
  nextMesoId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Snapshot {
  profile: StoredProfile | null;
  mesocycles: Mesocycle[];
  logs: LoggedSession[];
  lifts: LiftState[];
  reviews: Review[];
}

export interface BackupFile extends Snapshot {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
}

export function toBackup(s: Snapshot, now: string): BackupFile {
  return { app: APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt: now, ...s };
}

export class BackupError extends Error {}

const isArr = (x: unknown) => Array.isArray(x);
const hasId = (key: string) => (x: unknown) =>
  typeof x === 'object' && x !== null && typeof (x as Record<string, unknown>)[key] === 'string';

/** Parse and validate a backup file. Throws BackupError with a user-facing message. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError('This file is not valid JSON.');
  }
  const d = data as Partial<BackupFile>;
  if (!d || d.app !== APP_ID) throw new BackupError('This is not a LiftCycle backup file.');
  if (typeof d.schemaVersion !== 'number') throw new BackupError('The backup has no version.');
  if (d.schemaVersion > SCHEMA_VERSION) throw new BackupError('This backup is from a newer version of the app. Update the app first.');
  if (!isArr(d.mesocycles) || !isArr(d.logs) || !isArr(d.lifts) || !isArr(d.reviews)) {
    throw new BackupError('The backup is incomplete or damaged.');
  }
  if (!d.mesocycles!.every(hasId('id')) || !d.logs!.every(hasId('id')) || !d.reviews!.every(hasId('id')) || !d.lifts!.every(hasId('exerciseId'))) {
    throw new BackupError('The backup contains damaged records.');
  }
  return upgradeBackup(d as BackupFile);
}

/** Bring an older backup up to the current schema. v1 -> v2: default equipment (same behaviour). */
function upgradeBackup(file: BackupFile): BackupFile {
  let f = file;
  if (f.schemaVersion < 2) {
    f = { ...f, schemaVersion: 2, profile: f.profile ? { ...f.profile, equipment: f.profile.equipment ?? DEFAULT_EQUIPMENT } : null };
  }
  return f;
}

export interface MergeSummary {
  added: number;
  updated: number;
  unchanged: number;
  archivedPlans: number;
}

function mergeBy<T extends { updatedAt: string }>(local: T[], incoming: T[], key: (x: T) => string, sum: MergeSummary): T[] {
  const map = new Map(local.map((x) => [key(x), x]));
  for (const inc of incoming) {
    const cur = map.get(key(inc));
    if (!cur) {
      map.set(key(inc), inc);
      sum.added++;
    } else if (inc.updatedAt > cur.updatedAt) {
      map.set(key(inc), inc);
      sum.updated++;
    } else {
      sum.unchanged++;
    }
  }
  return [...map.values()];
}

/**
 * Merge an imported backup into local data. Union by id; on duplicates the newer `updatedAt` wins.
 * Only one mesocycle may be active: the most recently created stays active, others are archived.
 * Idempotent: merging the same file twice changes nothing the second time.
 */
export function mergeSnapshots(local: Snapshot, incoming: Snapshot): { result: Snapshot; summary: MergeSummary } {
  const summary: MergeSummary = { added: 0, updated: 0, unchanged: 0, archivedPlans: 0 };
  const mesocycles = mergeBy(local.mesocycles, incoming.mesocycles, (m) => m.id, summary);
  const logs = mergeBy(local.logs, incoming.logs, (l) => l.id, summary);
  const lifts = mergeBy(local.lifts, incoming.lifts, (l) => l.exerciseId, summary);
  const reviews = mergeBy(local.reviews, incoming.reviews, (r) => r.id, summary);

  const active = mesocycles.filter((m) => m.status === 'active').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const fixed = mesocycles.map((m) => {
    if (m.status === 'active' && active.length > 1 && m.id !== active[0].id) {
      summary.archivedPlans++;
      return { ...m, status: 'archived' as const };
    }
    return m;
  });

  let profile = local.profile;
  if (incoming.profile && (!profile || incoming.profile.updatedAt > profile.updatedAt)) profile = incoming.profile;

  return { result: { profile, mesocycles: fixed, logs, lifts: replayLiftStates(lifts, logs, fixed, profile), reviews }, summary };
}

const MONTH_MS = 30.44 * 24 * 3600 * 1000;

/**
 * Recompute each lift's state by replaying `updateLiftState` over the logs in chronological order,
 * starting from the lift's recorded origin (baseline). Lifts without an origin (older records), or
 * whose logs reference a cycle or session that is missing, keep the newest-wins state.
 */
export function replayLiftStates(lifts: LiftState[], logs: LoggedSession[], mesocycles: Mesocycle[], profile: StoredProfile | null): LiftState[] {
  const mesos = new Map(mesocycles.map((m) => [m.id, m]));
  const ordered = [...logs].sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
  const eq = getEquipment(profile);
  return lifts.map((lift) => {
    if (!lift.origin) return lift;
    let s = initLiftState(lift.exerciseId, lift.origin.track, lift.origin.baseline, lift.origin.at, eq);
    for (const log of ordered) {
      const session = mesos.get(log.mesoId)?.sessions.find((x) => x.id === log.plannedSessionId);
      if (!session) return lift;
      const pe = session.exercises.find((e) => e.exerciseId === lift.exerciseId);
      if (!pe) continue;
      const months = profile ? profile.experienceMonths + Math.max(0, (Date.parse(log.date) - Date.parse(profile.createdAt)) / MONTH_MS) : 12;
      const rx = prescribe(pe, s, { deload: session.deload, lightDay: log.lightDay }, eq);
      s = updateLiftState(s, rx, log.sets.filter((x) => x.exerciseId === lift.exerciseId), {
        date: log.date, experienceMonths: months, deload: session.deload,
      }, eq);
    }
    return s;
  });
}

/** CSV of all logged working and warm-up sets. */
export function logsToCsv(logs: LoggedSession[]): string {
  const rows = ['date,session,exercise,load_kg,reps,rir,warmup,pain'];
  const sorted = [...logs].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const l of sorted) {
    for (const s of l.sets) {
      rows.push([l.date, l.plannedSessionId, s.exerciseId, s.load, s.reps, s.rir ?? '', s.warmup ? 1 : 0, s.pain ? 1 : 0].join(','));
    }
  }
  return rows.join('\n');
}
