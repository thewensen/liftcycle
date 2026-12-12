// Change tracking by diff: compare local records with the last-synced snapshot. Pure.
//
// Catches every write path (inserts, edits, hard deletes, undo) without hooks in app.ts. A record that
// changed while offline stays different from its synced entry until a push is confirmed, so nothing is lost.
import { canonical } from './canon';
import { hasOwnTime, makeRecord, MAX_ID_LENGTH, MAX_RECORD_BYTES } from './records';
import type { SyncKind, SyncRecord } from './records';
import type { SyncedEntry } from './state';
import type { PushRow } from './transport';

export interface Change {
  key: string;
  kind: SyncKind;
  id: string;
  row: PushRow;
  /** trackHash of what is pushed ('' for a tombstone): becomes the synced entry once the server confirms. */
  hash: string;
  /**
   * The record needed a newer timestamp (it changed without a newer `updatedAt`, e.g. a merge archived a
   * cycle, an undo restored a deleted log, or an old-format record was upgraded): this is the record with
   * the new `updatedAt`, to save locally before pushing.
   */
  stamped?: Record<string, unknown>;
}

export interface Changes {
  upserts: Change[];
  tombstones: Change[];
  /** Records that cannot be pushed: over the size limit or with a bad id. */
  skipped: { key: string; reason: 'too-large' | 'bad-id' }[];
  /** Records the cloud holds live (the base of the mass-delete guard). */
  liveSynced: number;
}

const ms = (iso: string) => Date.parse(iso);
/** A time strictly after `after`, and not before `now`. */
export function stampAfter(now: string, after: string | undefined): string {
  if (!after || Number.isNaN(ms(after))) return now;
  return ms(now) > ms(after) ? now : new Date(ms(after) + 1).toISOString();
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * `deletedAt`: when each missing record was first noticed missing (see `noteDeletes`), so a delete made
 * offline keeps its own time instead of the time the device came back online.
 */
export function diffLocal(records: SyncRecord[], synced: Record<string, SyncedEntry>, now: string, v: number, deletedAt: Record<string, string> = {}): Changes {
  const out: Changes = { upserts: [], tombstones: [], skipped: [], liveSynced: 0 };
  const seen = new Set<string>();
  for (const rec of records) {
    seen.add(rec.key);
    const e = synced[rec.key];
    // Unchanged, and the cloud copy is not of an older schema version (those are pushed back upgraded).
    if (e && !e.d && e.h === rec.hash && e.v >= v) continue;
    if (!rec.id || rec.id.length > MAX_ID_LENGTH) { out.skipped.push({ key: rec.key, reason: 'bad-id' }); continue; }
    let data = rec.data;
    let hash = rec.hash;
    let stamped: Record<string, unknown> | undefined;
    let t = rec.updatedAt;
    // Last write wins on `updated_at`, strictly newer. A change that is not newer than what the cloud
    // holds would be refused as stale forever, so it gets a fresh time (and the record keeps it locally).
    const valid = t !== null && !Number.isNaN(ms(t));
    if (!valid || (e && ms(t!) <= ms(e.t))) {
      t = stampAfter(now, e?.t);
      if (rec.kind === 'lift' && rec.data.origin) {
        // A replayable lift state is derived: push it with the new time but leave the local copy to replay.
        data = { ...rec.data, updatedAt: t };
      } else if (hasOwnTime(rec.kind)) {
        stamped = { ...rec.data, updatedAt: t };
        data = stamped;
        hash = makeRecord(rec.kind, stamped).hash;
      }
    } else {
      t = new Date(ms(t!)).toISOString();
    }
    if (bytes(canonical(data)) > MAX_RECORD_BYTES) { out.skipped.push({ key: rec.key, reason: 'too-large' }); continue; }
    out.upserts.push({ key: rec.key, kind: rec.kind, id: rec.id, hash, stamped, row: { kind: rec.kind, id: rec.id, data, deleted: false, updated_at: t!, v } });
  }
  for (const [key, e] of Object.entries(synced)) {
    if (e.d) continue;
    out.liveSynced++;
    if (seen.has(key)) continue;
    const slash = key.indexOf('/');
    const kind = key.slice(0, slash) as SyncKind;
    const id = key.slice(slash + 1);
    out.tombstones.push({ key, kind, id, hash: '', row: { kind, id, data: null, deleted: true, updated_at: stampAfter(deletedAt[key] ?? now, e.t), v } });
  }
  return out;
}

/**
 * Note when records the cloud holds went missing locally (hard deletes), without any network. Returns the
 * updated map, or null when nothing changed. Keys that came back (undo) are dropped.
 */
export function noteDeletes(records: SyncRecord[], synced: Record<string, SyncedEntry>, deletedAt: Record<string, string>, now: string): Record<string, string> | null {
  const here = new Set(records.map((r) => r.key));
  const next: Record<string, string> = {};
  for (const [key, e] of Object.entries(synced)) {
    if (e.d || here.has(key)) continue;
    next[key] = deletedAt[key] ?? now;
  }
  const same = Object.keys(next).length === Object.keys(deletedAt).length && Object.entries(next).every(([k, t]) => deletedAt[k] === t);
  return same ? null : next;
}

export interface DeleteGuard {
  /** Ask before tombstoning more than this share of the records the cloud holds... */
  fraction: number;
  /** ...when at least this many are deleted (deleting a couple of logs never asks)... */
  minCount: number;
  /** ...and always when more than this many are deleted. */
  maxCount: number;
}

export const DEFAULT_DELETE_GUARD: DeleteGuard = { fraction: 0.2, minCount: 5, maxCount: 50 };

export function deleteGuardTrips(deletes: number, live: number, g: DeleteGuard = DEFAULT_DELETE_GUARD): boolean {
  if (deletes > g.maxCount) return true;
  return deletes >= g.minCount && deletes > g.fraction * live;
}
