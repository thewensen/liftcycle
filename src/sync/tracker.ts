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
  /** Records the cloud holds live, lift states left out (derived): the base of the mass-delete guard. */
  liveSynced: number;
  /** Tombstones that count for the guard (lift states left out). */
  guardedDeletes: number;
}

const ms = (iso: string) => Date.parse(iso);
/** A time strictly after `after`, and not before `now`. */
export function stampAfter(now: string, after: string | undefined): string {
  if (!after || Number.isNaN(ms(after))) return now;
  return ms(now) > ms(after) ? now : new Date(ms(after) + 1).toISOString();
}

/**
 * A record time more than this far ahead of the device clock is treated as wrong (the clock was ahead when it
 * was saved and has since been fixed). 5 minutes: under the server's 10-minute future check, and well over
 * ordinary clock drift between devices.
 */
export const FUTURE_MARGIN_MS = 5 * 60_000;
export const isAhead = (t: string, now: string) => ms(t) > ms(now) + FUTURE_MARGIN_MS;

/**
 * The time a far-future record gets. Its real time is unknown, so it is placed just after the cloud copy it
 * was based on: it still replaces that copy, but any real edit made since on another device wins. A record the
 * cloud never had gets the current time.
 */
export function repairedTime(now: string, e: SyncedEntry | undefined): string {
  return e ? new Date(ms(e.t) + 1).toISOString() : now;
}

/**
 * Records saved with a time far ahead of the device clock, re-timed (`repairedTime`). Applied locally before
 * a pull, so the merge compares real times. Derived lift states are left alone (replay sets their time).
 */
export function clockRepairs(records: SyncRecord[], synced: Record<string, SyncedEntry>, now: string): { kind: SyncKind; data: Record<string, unknown> }[] {
  const out: { kind: SyncKind; data: Record<string, unknown> }[] = [];
  for (const r of records) {
    if (!r.updatedAt || Number.isNaN(ms(r.updatedAt)) || !isAhead(r.updatedAt, now)) continue;
    if (r.kind === 'lift' && r.data.origin) continue;
    out.push({ kind: r.kind, data: { ...r.data, updatedAt: repairedTime(now, synced[r.key]) } });
  }
  return out;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * `deletedAt`: when each missing record was first noticed missing (see `noteDeletes`), so a delete made
 * offline keeps its own time instead of the time the device came back online.
 */
export function diffLocal(records: SyncRecord[], synced: Record<string, SyncedEntry>, now: string, v: number, deletedAt: Record<string, string> = {}): Changes {
  const out: Changes = { upserts: [], tombstones: [], skipped: [], liveSynced: 0, guardedDeletes: 0 };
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
    const ahead = valid && isAhead(t!, now);
    if (!valid || ahead || (e && ms(t!) <= ms(e.t))) {
      // A time far ahead of this clock came from a wrong device clock: it would beat every real edit forever.
      t = ahead ? repairedTime(now, e) : stampAfter(now, e?.t);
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
    const derived = key.startsWith('lift/');
    if (!derived) out.liveSynced++;
    if (seen.has(key)) continue;
    if (!derived) out.guardedDeletes++;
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
