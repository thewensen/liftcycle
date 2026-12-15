// Mapping between local data (Dexie tables and kv rows) and cloud `records` documents. Pure.
//
// Every record travels as-is in `data` (unknown fields included), so a round trip is lossless. The
// cloud id per kind is the record's own stable id: `id` for cycles, logs, reviews, runs and cardio
// cycles, `exerciseId` for lift states, and the fixed ids `profile` and `settings`.
import { APP_ID, parseBackup, SCHEMA_VERSION } from '../data/backup';
import type { Review, Snapshot, StoredProfile } from '../data/backup';
import { dropBadPending, dropBadTemplate } from '../engine';
import type { CardioCycle, CustomExercise, SavedLocation, LiftState, LoggedSession, Mesocycle, RunLog } from '../engine';
import { hashOf } from './canon';
import type { PulledRow } from './transport';

/** Kinds allowed by the `records.kind` check (0001_init.sql, 0002_cardio_cycle_kind.sql, 0003_custom_exercise_location_kinds.sql). */
export const SYNC_KINDS = ['profile', 'settings', 'mesocycle', 'log', 'lift', 'review', 'run', 'cardio_cycle', 'custom_exercise', 'location'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];
export const isSyncKind = (k: unknown): k is SyncKind => (SYNC_KINDS as readonly unknown[]).includes(k);

export const PROFILE_ID = 'profile';
export const SETTINGS_ID = 'settings';

/**
 * Settings that belong to the device and never sync (plan decision D5, recommended option): theme, rest-timer
 * sound and run cues. Units, rest defaults, session length and the general warm-up sync.
 */
export const DEVICE_LOCAL_SETTINGS = ['theme', 'sound', 'runBeep', 'runVibrate'] as const;

/** The server refuses `data` of 256 KB or more (jsonb size); stay well under it. */
export const MAX_RECORD_BYTES = 200_000;
export const MAX_ID_LENGTH = 200;

export type Json = Record<string, unknown>;

/** Everything that syncs, as stored on this device. Settings are the raw kv value (may be partial or absent). */
export interface LocalData {
  snapshot: Required<Snapshot>;
  settings: Json | null;
}

export interface SyncRecord {
  kind: SyncKind;
  id: string;
  key: string;
  /** What is stored in the cloud row's `data`. */
  data: Json;
  /** The record's own `updatedAt`; null for settings (they have none: the sync stamps a time). */
  updatedAt: string | null;
  /** Change-tracking hash (`trackHash`). */
  hash: string;
}

export const keyOf = (kind: string, id: string) => `${kind}/${id}`;

/** Kinds whose records carry their own `updatedAt` (all but settings). */
export const hasOwnTime = (kind: SyncKind) => kind !== 'settings';

export function idOf(kind: SyncKind, data: Json): string | undefined {
  if (kind === 'profile') return PROFILE_ID;
  if (kind === 'settings') return SETTINGS_ID;
  const id = kind === 'lift' ? data.exerciseId : data.id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * The part of a record whose change is a real edit. A lift state with an `origin` is derived: every device
 * recomputes it by replaying the logs from its origin, so only the origin is tracked (replay never pushes).
 * Legacy lifts without an origin cannot be replayed and are tracked whole.
 */
export function trackHash(kind: SyncKind, data: Json): string {
  if (kind === 'lift' && data.origin) return hashOf({ exerciseId: data.exerciseId, origin: data.origin });
  return hashOf(data);
}

export function syncedSettings(settings: Json): Json {
  const out: Json = { ...settings };
  for (const k of DEVICE_LOCAL_SETTINGS) delete out[k];
  return out;
}

export function deviceSettings(settings: Json | null): Json {
  const out: Json = {};
  if (!settings) return out;
  for (const k of DEVICE_LOCAL_SETTINGS) if (settings[k] !== undefined) out[k] = settings[k];
  return out;
}

export function makeRecord(kind: SyncKind, data: Json): SyncRecord {
  const id = idOf(kind, data) ?? '';
  const updatedAt = hasOwnTime(kind) && typeof data.updatedAt === 'string' ? data.updatedAt : null;
  return { kind, id, key: keyOf(kind, id), data, updatedAt, hash: trackHash(kind, data) };
}

const TABLE_KINDS = [
  ['mesocycle', 'mesocycles'], ['log', 'logs'], ['lift', 'lifts'], ['review', 'reviews'], ['run', 'runs'], ['cardio_cycle', 'cardioCycles'], ['custom_exercise', 'customExercises'], ['location', 'locations'],
] as const satisfies readonly (readonly [SyncKind, keyof Snapshot])[];

/** Local data as records, one per syncable record. */
export function toRecords(d: LocalData): SyncRecord[] {
  const out: SyncRecord[] = [];
  if (d.snapshot.profile) out.push(makeRecord('profile', d.snapshot.profile as unknown as Json));
  if (d.settings) out.push(makeRecord('settings', syncedSettings(d.settings)));
  for (const [kind, table] of TABLE_KINDS) {
    for (const x of d.snapshot[table] as unknown as Json[]) out.push(makeRecord(kind, x));
  }
  return out;
}

export const emptySnapshot = (): Required<Snapshot> => ({ profile: null, mesocycles: [], logs: [], lifts: [], reviews: [], runs: [], cardioCycles: [], customExercises: [], locations: [] });

/**
 * Records back to local data. Settings get this device's own device-local fields back (`device`). The
 * order within each table follows the input.
 */
export function fromRecords(recs: readonly { kind: SyncKind; data: Json }[], device: Json | null = null): LocalData {
  const snapshot = emptySnapshot();
  let settings: Json | null = null;
  for (const r of recs) {
    switch (r.kind) {
      case 'profile': snapshot.profile = r.data as unknown as StoredProfile; break;
      case 'settings': settings = { ...r.data, ...deviceSettings(device) }; break;
      case 'mesocycle': snapshot.mesocycles.push(r.data as unknown as Mesocycle); break;
      case 'log': snapshot.logs.push(r.data as unknown as LoggedSession); break;
      case 'lift': snapshot.lifts.push(r.data as unknown as LiftState); break;
      case 'review': snapshot.reviews.push(r.data as unknown as Review); break;
      case 'run': snapshot.runs.push(r.data as unknown as RunLog); break;
      case 'cardio_cycle': snapshot.cardioCycles.push(r.data as unknown as CardioCycle); break;
      case 'custom_exercise': snapshot.customExercises.push(r.data as unknown as CustomExercise); break;
      case 'location': snapshot.locations.push(r.data as unknown as SavedLocation); break;
    }
  }
  return { snapshot, settings };
}

/** Normalise a Postgres or JS timestamp to a JS ISO string (ms precision, UTC). Null when unparseable. */
export function isoOf(t: unknown): string | null {
  if (typeof t !== 'string') return null;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export interface DecodedRow {
  kind: SyncKind;
  id: string;
  key: string;
  deleted: boolean;
  /** Live rows: the record; tombstones: null. */
  data: Json | null;
  /** Row `updated_at`, normalised. */
  updatedAt: string;
  v: number;
  seq: number;
  /** trackHash of `data` as the server holds it (before any upgrade), '' for a tombstone. */
  hash: string;
}

export type DecodeResult = { ok: true; row: DecodedRow } | { ok: false; kind: string; id: string; reason: string };

const str = (x: unknown) => typeof x === 'string';
const arr = (x: unknown) => Array.isArray(x);
/** The fields merge and replay read without checking: a record without them would break every sync after it. */
function hasShape(kind: SyncKind, d: Json): boolean {
  switch (kind) {
    case 'profile': return str(d.createdAt);
    case 'mesocycle': return arr(d.sessions) && str(d.status) && str(d.createdAt);
    case 'cardio_cycle': return arr(d.sessions) && str(d.status) && str(d.createdAt);
    case 'log': return arr(d.sets) && str(d.date) && str(d.mesoId) && str(d.plannedSessionId);
    case 'lift': return str(d.track);
    case 'run': return str(d.date) && !!d.structure && typeof d.structure === 'object';
    case 'custom_exercise': return str(d.name) && str(d.primary) && arr(d.equipment);
    case 'location': return str(d.name) && !!d.equipment && typeof d.equipment === 'object';
    default: return true;
  }
}

/** Validate one pulled row. Never throws. */
export function decodeRow(r: PulledRow): DecodeResult {
  const bad = (reason: string): DecodeResult => ({ ok: false, kind: String(r?.kind), id: String(r?.id), reason });
  if (!r || typeof r !== 'object') return bad('not a row');
  if (!isSyncKind(r.kind)) return bad('unknown kind');
  if (typeof r.id !== 'string' || r.id.length < 1 || r.id.length > MAX_ID_LENGTH) return bad('bad id');
  const updatedAt = isoOf(r.updated_at);
  if (!updatedAt) return bad('bad updated_at');
  if (!Number.isInteger(r.v) || r.v < 1) return bad('bad version');
  if (!Number.isFinite(r.seq)) return bad('bad seq');
  const deleted = r.deleted === true;
  if (deleted) return { ok: true, row: { kind: r.kind, id: r.id, key: keyOf(r.kind, r.id), deleted, data: null, updatedAt, v: r.v, seq: r.seq, hash: '' } };
  const data = r.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return bad('no data');
  if (idOf(r.kind, data) !== r.id) return bad('id does not match its data');
  if (hasOwnTime(r.kind) && typeof data.updatedAt !== 'string') return bad('no updatedAt');
  if (!hasShape(r.kind, data)) return bad('bad shape');
  // The row's updated_at passed the server's future-time check; a later time inside `data` did not, so it
  // must not decide newest-wins on other devices.
  const clean = r.kind === 'mesocycle' ? dropBadTemplate(data) : r.kind === 'profile' ? dropBadPending(data) : data;
  const fixed = hasOwnTime(r.kind) && isoOf(data.updatedAt) !== null && Date.parse(data.updatedAt as string) > Date.parse(updatedAt) + 5 * 60_000
    ? { ...clean, updatedAt } : clean;
  return { ok: true, row: { kind: r.kind, id: r.id, key: keyOf(r.kind, r.id), deleted, data: fixed, updatedAt, v: r.v, seq: r.seq, hash: trackHash(r.kind, fixed) } };
}

/**
 * Bring live rows written under an older schema up to `SCHEMA_VERSION`, with the backup-file upgraders
 * (`parseBackup`): rows of each older version are read as one backup file of that version. Rows the
 * upgrade rejects come back in `failed`. Records the upgrade would add (none for current data) are not
 * invented here. Rows of the current version, settings and tombstones pass through unchanged.
 */
export function upgradeRows(rows: DecodedRow[]): { rows: DecodedRow[]; failed: DecodedRow[] } {
  const old = new Map<number, DecodedRow[]>();
  for (const r of rows) if (r.v < SCHEMA_VERSION && !r.deleted && r.kind !== 'settings') old.set(r.v, [...(old.get(r.v) ?? []), r]);
  if (!old.size) return { rows, failed: [] };
  const replaced = new Map<string, Json>();
  const failed: DecodedRow[] = [];
  for (const [v, group] of old) {
    const { snapshot } = fromRecords(group.map((r) => ({ kind: r.kind, data: r.data! })));
    try {
      const file = parseBackup(JSON.stringify({ app: APP_ID, schemaVersion: v, exportedAt: group[0].updatedAt, ...snapshot }));
      const up = toRecords({ snapshot: { ...emptySnapshot(), ...file }, settings: null });
      const byKey = new Map(up.map((x) => [x.key, x.data]));
      for (const r of group) {
        const d = byKey.get(r.key);
        if (d) replaced.set(r.key, d); else failed.push(r);
      }
    } catch {
      failed.push(...group);
    }
  }
  const failedKeys = new Set(failed.map((r) => r.key));
  return {
    // `v` and `hash` stay the cloud copy's, so the upgraded record is pushed back under the current version.
    rows: rows.filter((r) => !failedKeys.has(r.key)).map((r) => (replaced.has(r.key) ? { ...r, data: replaced.get(r.key)! } : r)),
    failed,
  };
}
