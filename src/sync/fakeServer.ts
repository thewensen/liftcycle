// In-memory stand-in for the Supabase `records` table and `push_records()`, implementing the same rules as
// supabase/migrations (0001_init.sql, 0002_cardio_cycle_kind.sql, 0003_custom_exercise_location_kinds.sql). For tests only; the app never imports it.
import { jsonCopy } from './canon';
import { TransportError } from './transport';
import type { PulledRow, PushRow, Rejection, SyncTransport } from './transport';

/** The SQL `records.kind` check. */
export const SERVER_KINDS = ['profile', 'settings', 'mesocycle', 'log', 'lift', 'review', 'run', 'cardio_cycle', 'custom_exercise', 'location'];
const FUTURE_MS = 10 * 60 * 1000;
const MAX_DATA_BYTES = 262144;

interface StoredRow extends PulledRow {
  user: string;
}

export interface Fault {
  /** Which call fails: 'push' or 'pull'. */
  on: 'push' | 'pull';
  error: TransportError;
  /** Push only: write the batch first, then fail (the response is lost). */
  afterCommit?: boolean;
  /** Let this many matching calls succeed first. */
  after?: number;
}

export class FakeServer {
  private rows = new Map<string, StoredRow>();
  private seq = 0;
  maxRowsPerUser = 50000;
  /** The kinds the `records.kind` check allows (drop one to play a server where 0002 has not been run). */
  kinds: string[] = [...SERVER_KINDS];
  faults: Fault[] = [];
  calls = { push: 0, pull: 0 };

  /** The server clock (Postgres now()). */
  constructor(public now: () => string = () => '2027-01-01T00:00:00.000Z') {}

  /** A transport authenticated as `user` (RLS: it only ever sees and writes that user's rows). */
  transportFor(user: string): SyncTransport & { online: boolean } {
    const server = this;
    return {
      online: true,
      async push(rows) {
        if (!this.online) throw new TransportError('offline');
        server.calls.push++;
        return server.push(user, rows);
      },
      async pullSince(seq, limit) {
        if (!this.online) throw new TransportError('offline');
        server.calls.pull++;
        return server.pullSince(user, seq, limit);
      },
    };
  }

  private takeFault(on: 'push' | 'pull'): Fault | undefined {
    const i = this.faults.findIndex((f) => f.on === on);
    if (i < 0) return undefined;
    const f = this.faults[i];
    if (f.after) { f.after--; return undefined; }
    return this.faults.splice(i, 1)[0];
  }

  /** All rows of a user (tests). */
  rowsOf(user: string): PulledRow[] {
    return [...this.rows.values()].filter((r) => r.user === user).map(({ user: _u, ...r }) => jsonCopy(r)).sort((a, b) => a.seq - b.seq);
  }

  /** Delete account: every row of the user goes (cascade from auth.users). */
  deleteUser(user: string): void {
    for (const [k, r] of this.rows) if (r.user === user) this.rows.delete(k);
  }

  /** push_records(rows), as the SQL does it. */
  push(user: string, input: PushRow[]): Rejection[] {
    const fault = this.takeFault('push');
    if (fault && !fault.afterCommit) throw fault.error;
    if (!Array.isArray(input)) throw new TransportError('rejected', 'rows must be a json array');
    if (input.length > 500) throw new TransportError('rejected', 'at most 500 rows per call');
    const wire = jsonCopy(input);
    const now = Date.parse(this.now());
    const out: Rejection[] = [];
    const parsed = wire.map((r) => ({ ...r, deleted: r.deleted === true, t: r.updated_at == null ? NaN : Date.parse(r.updated_at) }));
    // Duplicates of the same (kind, id) inside one batch keep only the newest.
    const incoming = new Map<string, (typeof parsed)[number]>();
    for (const r of parsed) {
      if (Number.isNaN(r.t)) { out.push({ kind: r.kind, id: r.id, reason: 'invalid' }); continue; }
      const k = `${r.kind}/${r.id}`;
      const cur = incoming.get(k);
      if (!cur || r.t > cur.t) incoming.set(k, r);
    }
    const key = (r: { kind: string; id: string }) => `${user}|${r.kind}|${r.id}`;
    // Table constraints: a violation aborts the whole statement (nothing written).
    for (const r of incoming.values()) {
      if (!this.kinds.includes(r.kind)) throw new TransportError('rejected', 'records_kind_check');
      if (typeof r.id !== 'string' || r.id.length < 1 || r.id.length > 200) throw new TransportError('rejected', 'records_id_check');
      if (!Number.isInteger(r.v)) throw new TransportError('rejected', 'v not null');
      if (!r.deleted && (r.data === null || r.data === undefined)) throw new TransportError('rejected', 'records_check');
      if (!r.deleted && JSON.stringify(r.data).length >= MAX_DATA_BYTES) throw new TransportError('rejected', 'records_data_check');
    }
    const count = [...this.rows.values()].filter((r) => r.user === user).length;
    const room = Math.max(this.maxRowsPerUser - count, 0);
    const okTime = [...incoming.values()].filter((r) => {
      if (r.t > now + FUTURE_MS) { out.push({ kind: r.kind, id: r.id, reason: 'future' }); return false; }
      return true;
    });
    const fresh = okTime.filter((r) => !this.rows.has(key(r)))
      .sort((a, b) => a.t - b.t || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const overQuota = new Set(fresh.slice(room).map(key));
    for (const r of okTime) {
      if (overQuota.has(key(r))) { out.push({ kind: r.kind, id: r.id, reason: 'quota' }); continue; }
      const cur = this.rows.get(key(r));
      if (cur && !(r.t > Date.parse(cur.updated_at) && r.v >= cur.v)) {
        out.push({ kind: r.kind, id: r.id, reason: cur.v > r.v ? 'older_version' : 'stale' });
        continue;
      }
      this.rows.set(key(r), {
        user, kind: r.kind, id: r.id, data: r.deleted ? null : r.data, deleted: r.deleted,
        updated_at: new Date(r.t).toISOString(), v: r.v, seq: ++this.seq,
      });
    }
    if (fault) throw fault.error;
    return out;
  }

  /** select ... where user_id = me and seq > :seq order by seq limit :limit */
  pullSince(user: string, seq: number, limit: number): PulledRow[] {
    const fault = this.takeFault('pull');
    if (fault) throw fault.error;
    return this.rowsOf(user).filter((r) => r.seq > seq).slice(0, limit);
  }
}
