// The device side of sync: read local data, and write merged changes atomically with the sync state.
import { DRAFT_KEY, readSnapshot, RUN_DRAFT_KEY, SETTINGS_KEY } from '../data/db';
import type { LiftCycleDB } from '../data/db';
import { PLAN_STALE_KEY } from '../data/app';
import { hashOf } from './canon';
import type { Json, LocalData, SyncKind } from './records';
import { PRE_SYNC_BACKUP_KEY, SYNC_STATE_KEY } from './state';
import type { SyncState } from './state';

export interface LocalRead {
  data: LocalData;
  /** Hash of everything read: a write is refused if local data changed since (another write path ran). */
  fingerprint: string;
}

export interface LocalWrite {
  /** Fingerprint of the read this write was computed from. */
  base: string;
  puts: { kind: SyncKind; data: Json }[];
  deletes: { kind: SyncKind; id: string }[];
  /** New settings value (kv), when it changed. */
  settings?: Json;
  /** Saved in the same transaction. */
  state?: SyncState;
  /** Saved under `preSyncBackup` in the same transaction. */
  backup?: unknown;
  /** The data now belongs to another account: drop device flags about the old plan. */
  resetPlanFlags?: boolean;
  /** Refuse the write if a session or run is in progress (pulled changes never land mid-session). */
  requireNoSession?: boolean;
}

export interface LocalStore {
  read(): Promise<LocalRead>;
  /** A lifting session draft or a run in progress exists. */
  sessionInProgress(): Promise<boolean>;
  loadState(): Promise<unknown>;
  saveState(s: SyncState): Promise<void>;
  clearState(): Promise<void>;
  /** Atomic. Resolves false (writing nothing) if local data changed since `base`, or a session started when that is refused. */
  write(w: LocalWrite): Promise<boolean>;
}

export const fingerprintOf = (d: LocalData) => hashOf(d);

const TABLE: Record<Exclude<SyncKind, 'profile' | 'settings'>, 'mesocycles' | 'logs' | 'lifts' | 'reviews' | 'runs' | 'cardioCycles' | 'customExercises' | 'locations'> = {
  mesocycle: 'mesocycles', log: 'logs', lift: 'lifts', review: 'reviews', run: 'runs', cardio_cycle: 'cardioCycles', custom_exercise: 'customExercises', location: 'locations',
};

async function readLocal(db: LiftCycleDB): Promise<LocalData> {
  const [snap, settings] = await Promise.all([readSnapshot(db), db.kv.get(SETTINGS_KEY)]);
  return {
    snapshot: { ...snap, runs: snap.runs ?? [], cardioCycles: snap.cardioCycles ?? [], customExercises: snap.customExercises ?? [], locations: snap.locations ?? [] },
    settings: (settings?.value as Json | undefined) ?? null,
  };
}

class Refused extends Error {}

/** LocalStore over the app's Dexie database. Writes only what changed (no clear-all). */
export function dexieStore(db: LiftCycleDB): LocalStore {
  const inSession = async () => !!(await db.kv.get(DRAFT_KEY)) || !!(await db.kv.get(RUN_DRAFT_KEY));
  return {
    async read() {
      const data = await readLocal(db);
      return { data, fingerprint: fingerprintOf(data) };
    },
    sessionInProgress: inSession,
    async loadState() { return (await db.kv.get(SYNC_STATE_KEY))?.value; },
    async saveState(s) { await db.kv.put({ key: SYNC_STATE_KEY, value: s }); },
    async clearState() { await db.kv.delete(SYNC_STATE_KEY); },
    async write(w) {
      try {
        await db.transaction('rw', [db.kv, db.mesocycles, db.logs, db.lifts, db.reviews, db.runs, db.cardioCycles, db.customExercises, db.locations], async () => {
          if (fingerprintOf(await readLocal(db)) !== w.base) throw new Refused();
          if (w.requireNoSession && await inSession()) throw new Refused();
          for (const p of w.puts) {
            if (p.kind === 'profile') await db.kv.put({ key: 'profile', value: p.data });
            else if (p.kind === 'settings') await db.kv.put({ key: SETTINGS_KEY, value: p.data });
            else await db.table(TABLE[p.kind]).put(p.data);
          }
          for (const d of w.deletes) {
            if (d.kind === 'profile') await db.kv.delete('profile');
            else if (d.kind === 'settings') await db.kv.delete(SETTINGS_KEY);
            else await db.table(TABLE[d.kind]).delete(d.id);
          }
          if (w.settings) await db.kv.put({ key: SETTINGS_KEY, value: w.settings });
          if (w.resetPlanFlags) await db.kv.delete(PLAN_STALE_KEY);
          if (w.state) await db.kv.put({ key: SYNC_STATE_KEY, value: w.state });
          if (w.backup !== undefined) await db.kv.put({ key: PRE_SYNC_BACKUP_KEY, value: w.backup });
        });
        return true;
      } catch (e) {
        if (e instanceof Refused) return false;
        throw e;
      }
    },
  };
}
