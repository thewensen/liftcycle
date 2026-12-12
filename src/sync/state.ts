// Device-local sync bookkeeping, stored in kv under `syncState` (never synced, never in backups).

export const SYNC_STATE_KEY = 'syncState';
/** Snapshot of local data taken just before the first merge with the cloud, for undo. */
export const PRE_SYNC_BACKUP_KEY = 'preSyncBackup';
/** Format of the stored SyncState. Bump with an upgrade in `parseState` when the shape changes. */
export const SYNC_STATE_FORMAT = 1;

/** What the cloud held for a record when this device last agreed with it (pushed or pulled). */
export interface SyncedEntry {
  /** trackHash of the data ('' for a tombstone). */
  h: string;
  /** Row `updated_at`. */
  t: string;
  /** Tombstone. */
  d?: 1;
  v: number;
}

export interface SyncState {
  format: typeof SYNC_STATE_FORMAT;
  /** The account this device syncs with. A different account never syncs automatically. */
  userId: string;
  /** Highest `seq` applied. */
  cursor: number;
  /** Last-synced snapshot, by record key (`kind/id`). */
  synced: Record<string, SyncedEntry>;
  /** The cloud holds data from a newer app (schema version); sync stays paused until the app is at least this version. */
  pausedForVersion?: number;
  /** When each local hard delete was first noticed (record key -> ISO time); the tombstone keeps that time. */
  deletedAt?: Record<string, string>;
  firstSyncAt: string;
  lastSyncAt?: string;
}

export type StateRead = { state: SyncState } | { state: null } | { futureFormat: number };

/** Read the stored state. Unknown or damaged values read as "no state" (the first-sync merge, which never deletes). */
export function parseState(raw: unknown): StateRead {
  if (!raw || typeof raw !== 'object') return { state: null };
  const s = raw as Partial<SyncState>;
  if (typeof s.format === 'number' && s.format > SYNC_STATE_FORMAT) return { futureFormat: s.format };
  if (s.format !== SYNC_STATE_FORMAT || typeof s.userId !== 'string' || typeof s.cursor !== 'number'
    || !s.synced || typeof s.synced !== 'object' || typeof s.firstSyncAt !== 'string') return { state: null };
  return { state: s as SyncState };
}

export function newState(userId: string, now: string): SyncState {
  return { format: SYNC_STATE_FORMAT, userId, cursor: 0, synced: {}, firstSyncAt: now };
}
