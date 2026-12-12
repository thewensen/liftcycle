// The wire contract between the sync engine and the cloud. Part B implements it with supabase-js
// (`rpc('push_records', { rows })` and a plain RLS select); tests use `FakeServer` (fakeServer.ts).

/** One row of `public.records` as the client sends it to `push_records` (see supabase/migrations). */
export interface PushRow {
  kind: string;
  id: string;
  /** The record exactly as stored locally (null for a tombstone). */
  data: Record<string, unknown> | null;
  deleted: boolean;
  /** ISO time: the record's own `updatedAt`, a sync stamp, or the deletion time for a tombstone. */
  updated_at: string;
  /** Backup `SCHEMA_VERSION` the record was written under. */
  v: number;
}

/** A row read back with `select kind,id,data,deleted,updated_at,v,seq ... where seq > :cursor order by seq`. */
export interface PulledRow extends PushRow {
  seq: number;
}

/** Why `push_records` did not write a row (one entry per row not written). */
export type RejectReason = 'stale' | 'older_version' | 'future' | 'quota' | 'invalid';

export interface Rejection {
  kind: string;
  id: string;
  reason: RejectReason;
}

export interface SyncTransport {
  /** Call `push_records(rows)`, at most 500 rows. Resolves with the rows NOT written. Throws `TransportError`. */
  push(rows: PushRow[]): Promise<Rejection[]>;
  /** The caller's rows with `seq > seq`, ordered by seq, at most `limit`. Throws `TransportError`. */
  pullSince(seq: number, limit: number): Promise<PulledRow[]>;
}

/**
 * offline: no network (wait for `online`; not retried in this run).
 * auth: missing or expired session (sign in again).
 * retry: 429, 5xx or a timeout: retried with backoff.
 * rejected: the server refused the whole call (a constraint, a bad row): the batch is split to find the bad row.
 */
export type TransportErrorCode = 'offline' | 'auth' | 'retry' | 'rejected';

export class TransportError extends Error {
  constructor(public code: TransportErrorCode, message: string = code) {
    super(message);
  }
}
