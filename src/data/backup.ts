// Backup file format and merge logic. Pure functions, no storage access.
import { BACKFILL_SOURCE, DEFAULT_EQUIPMENT, initLiftState, LEGACY_DEFAULT_EQUIPMENT, migrateLegacyEquipment, migratePlateInventory, prescribe, sanitiseEquipment, swapPlanned, updateLiftState } from '../engine';
import { RUN_SOURCES } from '../engine';
import type { RunPlan, CycleChange, EquipmentProfile, LiftState, LoggedSession, Mesocycle, PlannedSession, Profile, RunLog, Weakness } from '../engine';

/**
 * v5: run logs (`runs`, Couch-to-5K alongside lifting). Kept apart from lifting logs: they never feed volume, e1RM, progression, weaknesses or replay.
 * v4: plate inventory (`plates` as sizes with optional pair counts) and per-bar weights (`bars`).
 * v3: equipment split (specific machines, Smith, EZ/hex bar, ...) and more exercise ids. v2: profile.equipment, LoggedSession.lightDay.
 */
export const SCHEMA_VERSION = 5;

/** Equipment for a profile; older profiles without one get commercial-gym defaults. */
export function getEquipment(profile: Pick<Profile, 'equipment'> | null | undefined): EquipmentProfile {
  return profile?.equipment ?? DEFAULT_EQUIPMENT;
}
export const APP_ID = 'liftcycle';

export interface StoredProfile extends Profile {
  updatedAt: string;
  disclaimerAcceptedAt: string;
  /** Run schedule and program position (runs per week, run and lifting weekdays, skip/repeat cursor). Optional: absent means the defaults. Travels with the profile in backups, so no schema change. */
  runPlan?: RunPlan;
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
  /** Run logs (schema v5). Optional so older callers and files without runs still work; absent means none. */
  runs?: RunLog[];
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
  if (d.runs !== undefined && !isArr(d.runs)) throw new BackupError('The backup is incomplete or damaged.');
  if (!d.mesocycles!.every(hasId('id')) || !d.logs!.every(hasId('id')) || !d.reviews!.every(hasId('id')) || !d.lifts!.every(hasId('exerciseId'))
    || !(d.runs ?? []).every(isRunLog)) {
    throw new BackupError('The backup contains damaged records.');
  }
  return sanitiseBackup(upgradeBackup(d as BackupFile));
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
/** A run record has an id, a date, a duration, a known source and an interval structure. */
function isRunLog(x: unknown): x is RunLog {
  if (!hasId('id')(x)) return false;
  const r = x as Partial<RunLog>;
  const st = r.structure;
  return typeof r.date === 'string' && isNum(r.durationSecs) && typeof r.updatedAt === 'string'
    && (RUN_SOURCES as readonly string[]).includes(r.source as string)
    && !!st && isNum(st.warmup) && isNum(st.cooldown) && isArr(st.blocks);
}

/** v1 logs predate `lightDay`: a readiness of 2 or less (outside a deload) was a light day. */
export function inferLightDay<T extends Pick<LoggedSession, 'lightDay' | 'readiness'>>(log: T, deload: boolean): T {
  if (log.lightDay !== undefined || log.readiness === undefined) return log;
  return log.readiness <= 2 && !deload ? { ...log, lightDay: true } : log;
}

/** Validate every equipment profile in the file; broken ones fall back to defaults field by field. */
function sanitiseBackup(f: BackupFile): BackupFile {
  return {
    ...f,
    profile: f.profile ? { ...f.profile, equipment: sanitiseEquipment(f.profile.equipment) } : null,
    mesocycles: f.mesocycles.map((m) => (m.equipmentSnapshot ? { ...m, equipmentSnapshot: sanitiseEquipment(m.equipmentSnapshot) } : m)),
    logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: sanitiseEquipment(l.equipment) } : l)),
  };
}

/** Bring an older backup up to the current schema. v1 -> v2: default equipment (same behaviour). v2 -> v3: equipment split. v3 -> v4: plate inventory and bar weights. */
function upgradeBackup(file: BackupFile): BackupFile {
  let f = file;
  if (f.schemaVersion < 2) {
    const deloads = new Map(f.mesocycles.flatMap((m) => m.sessions.map((s) => [`${m.id}/${s.id}`, s.deload] as const)));
    f = {
      ...f, schemaVersion: 2,
      profile: f.profile ? { ...f.profile, equipment: f.profile.equipment ?? LEGACY_DEFAULT_EQUIPMENT } : null,
      logs: f.logs.map((l) => inferLightDay(l, deloads.get(`${l.mesoId}/${l.plannedSessionId}`) ?? false)),
    };
  }
  if (f.schemaVersion < 3) {
    // v2 -> v3: "machines" becomes every specific machine; a commercial gym gets all the new equipment.
    const up = (eq: EquipmentProfile) => migrateLegacyEquipment(eq);
    f = {
      ...f, schemaVersion: 3,
      profile: f.profile?.equipment ? { ...f.profile, equipment: up(f.profile.equipment) } : f.profile,
      mesocycles: f.mesocycles.map((m) => (m.equipmentSnapshot ? { ...m, equipmentSnapshot: up(m.equipmentSnapshot) } : m)),
      logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: up(l.equipment) } : l)),
    };
  }
  if (f.schemaVersion < 4) {
    // v3 -> v4: plate sizes become an inventory (derived from the old smallest plate plus defaults); other bars keep the old bar weight.
    const up = (eq: EquipmentProfile) => migratePlateInventory(eq);
    f = {
      ...f, schemaVersion: 4,
      profile: f.profile?.equipment ? { ...f.profile, equipment: up(f.profile.equipment) } : f.profile,
      mesocycles: f.mesocycles.map((m) => (m.equipmentSnapshot ? { ...m, equipmentSnapshot: up(m.equipmentSnapshot) } : m)),
      logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: up(l.equipment) } : l)),
    };
  }
  if (f.schemaVersion < 5) {
    // v4 -> v5: run logs were added; an older file has none.
    f = { ...f, schemaVersion: 5, runs: f.runs ?? [] };
  }
  return { ...f, runs: f.runs ?? [] };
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
 * After newest-wins on cycles, keep every planned session any copy of a cycle had: the union of all
 * `retired` lists plus sessions the losing copy had that the winner lacks (e.g. both devices rebuilt the
 * cycle). Replay looks sessions up there, so no device's logs are skipped. A cycle with nothing to add
 * is returned unchanged, so merging stays idempotent.
 */
function unionRetired(merged: Mesocycle[], all: Mesocycle[]): Mesocycle[] {
  return merged.map((m) => {
    const copies = all.filter((x) => x.id === m.id && x !== m);
    if (!copies.length) return m;
    const have = new Set([...m.sessions, ...(m.retired ?? [])].map((s) => s.id));
    const extra: PlannedSession[] = [];
    for (const c of copies) for (const s of [...c.sessions, ...(c.retired ?? [])]) {
      if (!have.has(s.id)) { have.add(s.id); extra.push(s); }
    }
    return extra.length ? { ...m, retired: [...(m.retired ?? []), ...extra] } : m;
  });
}

/**
 * Merge an imported backup into local data. Union by id; on duplicates the newer `updatedAt` wins.
 * Only one mesocycle may be active: the most recently created stays active, others are archived.
 * Idempotent: merging the same file twice changes nothing the second time.
 */
export function mergeSnapshots(local: Snapshot, incoming: Snapshot): { result: Snapshot; summary: MergeSummary } {
  const summary: MergeSummary = { added: 0, updated: 0, unchanged: 0, archivedPlans: 0 };
  const mesocycles = unionRetired(mergeBy(local.mesocycles, incoming.mesocycles, (m) => m.id, summary), [...local.mesocycles, ...incoming.mesocycles]);
  const logs = mergeBy(local.logs, incoming.logs, (l) => l.id, summary);
  const lifts = mergeBy(local.lifts, incoming.lifts, (l) => l.exerciseId, summary);
  const reviews = mergeBy(local.reviews, incoming.reviews, (r) => r.id, summary);
  // Runs: union by id, newest wins. They are separate from lifting logs, so replay below never sees them.
  const runs = mergeBy(local.runs ?? [], incoming.runs ?? [], (r) => r.id, summary);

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

  return { result: { profile, mesocycles: fixed, logs, lifts: replayLiftStates(lifts, logs, fixed, profile), reviews, runs }, summary };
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
  const current = getEquipment(profile);
  return lifts.map((lift) => {
    if (!lift.origin) return lift;
    // The baseline was snapped with the equipment of that time: the first log's snapshot is the best record of it.
    const atOrigin = ordered.find((l) => l.equipment && l.date >= lift.origin!.at)?.equipment ?? current;
    let s = initLiftState(lift.exerciseId, lift.origin.track, lift.origin.baseline, lift.origin.at, atOrigin);
    for (const log of ordered) {
      if (log.source === BACKFILL_SOURCE) continue; // marks a day done; its sets were already replayed from the imported log
      if (log.date < lift.origin.at) continue; // replay only from the lift's origin
      const m = mesos.get(log.mesoId);
      // A rebuilt cycle keeps the sessions it replaced in `retired`, so older logs still replay.
      const session = m?.sessions.find((x) => x.id === log.plannedSessionId) ?? m?.retired?.find((x) => x.id === log.plannedSessionId);
      if (!session) return lift;
      // Today-only (and cycle) swaps live on the log: replay what was actually done.
      const swaps = log.swaps ?? {};
      const pe = session.exercises.map((e) => (swaps[e.exerciseId] ? swapPlanned(e, swaps[e.exerciseId]) : e))
        .find((e) => e.exerciseId === lift.exerciseId);
      if (!pe) continue;
      // Replay against the equipment and deload choice of that day (older logs: current / planned).
      const eq = log.equipment ?? current;
      const deload = log.deload ?? session.deload;
      const lightDay = log.lightDay ?? (log.readiness !== undefined && log.readiness <= 2 && !deload);
      const months = profile ? profile.experienceMonths + Math.max(0, (Date.parse(log.date) - Date.parse(profile.createdAt)) / MONTH_MS) : 12;
      const rx = prescribe(pe, s, { deload, lightDay }, eq);
      s = updateLiftState(s, rx, log.sets.filter((x) => x.exerciseId === lift.exerciseId), {
        date: log.date, experienceMonths: months, deload,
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

const csvText = (s: string | undefined) => (s ? `"${s.replace(/"/g, '""')}"` : '');

/** CSV of all run logs (a separate file from the lifting sets: the columns differ). */
export function runsToCsv(runs: RunLog[]): string {
  const rows = ['date,program_week,program_run,warmup_s,intervals,cooldown_s,duration_s,distance_km,rpe,source,notes'];
  for (const r of [...runs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const intervals = r.structure.blocks.map((b) => `${b.reps}x(${b.run}s run+${b.walk}s walk)`).join(' ');
    rows.push([r.date, r.planned?.week ?? '', r.planned?.run ?? '', r.structure.warmup, intervals, r.structure.cooldown, r.durationSecs,
      r.distanceKm ?? '', r.rpe ?? '', r.source, csvText(r.notes)].join(','));
  }
  return rows.join('\n');
}
