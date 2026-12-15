// The real cloud transport: `push_records` RPC and an RLS-protected select on `records`, over the lazily loaded
// Supabase client (src/account/client.ts). Maps every failure to a `TransportError`. Imported only after sign-in.
import type { SupabaseClient } from '@supabase/supabase-js';
import { TransportError } from './transport';
import type { PulledRow, PushRow, Rejection, SyncTransport } from './transport';

/** Kinds added after 0001_init.sql (0002 and 0003 widened the `records.kind` check). */
const KINDS_NEEDING_0002 = ['cardio_cycle', 'custom_exercise', 'location'];

export type CloudProblem = 'migration' | 'setup';

export interface SupabaseTransport extends SyncTransport {
  /** Set when the server refused a row kind (0002 not run) or is missing the table or function (0001 not run). */
  problem: CloudProblem | null;
}

interface Failure { code?: string; message?: string; status?: number }

/** Map a PostgREST / fetch failure to a transport code. Pure. */
export function classify(f: Failure, online: boolean): { code: TransportError['code']; problem?: CloudProblem } {
  const status = f.status ?? 0;
  const code = f.code ?? '';
  if (status === 401 || status === 403 || code === 'PGRST301' || code === 'PGRST303' || code === '42501') return { code: 'auth' };
  // Check violation on `kind`: the migration that allows this kind has not been run on the server.
  if (code === '23514' && /records_kind_check|kind/i.test(f.message ?? '')) return { code: 'rejected', problem: 'migration' };
  // The table or function is missing: not a bad row, so splitting the batch would only loop.
  if (code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01') return { code: 'retry', problem: 'setup' };
  if (status === 0) return { code: online ? 'retry' : 'offline' };
  if (status === 408 || status === 425 || status === 429 || status >= 500) return { code: 'retry' };
  return { code: 'rejected' };
}

export function createSupabaseTransport(getClient: () => Promise<SupabaseClient>, userId: string): SupabaseTransport {
  const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
  const t: SupabaseTransport = {
    problem: null,
    async push(rows: PushRow[]): Promise<Rejection[]> {
      // Once the server has refused a kind, rows of it are not sent again (the engine splits the batch locally).
      if (t.problem === 'migration' && rows.some((r) => KINDS_NEEDING_0002.includes(r.kind))) throw new TransportError('rejected', 'migration');
      const c = await client();
      const { data, error, status } = await c.rpc('push_records', { rows });
      if (error) throw fail(error, status);
      return ((data ?? []) as Rejection[]).map((r) => ({ kind: r.kind, id: r.id, reason: r.reason }));
    },
    async pullSince(seq: number, limit: number): Promise<PulledRow[]> {
      const c = await client();
      const { data, error, status } = await c.from('records').select('kind,id,data,deleted,updated_at,v,seq').eq('user_id', userId)
        .gt('seq', seq).order('seq', { ascending: true }).limit(limit);
      if (error) throw fail(error, status);
      return (data ?? []) as PulledRow[];
    },
  };

  async function client(): Promise<SupabaseClient> {
    if (!online()) throw new TransportError('offline');
    let c: SupabaseClient;
    try { c = await getClient(); } catch { throw new TransportError(online() ? 'retry' : 'offline', 'sdk'); }
    const { data } = await c.auth.getSession();
    if (!data.session || data.session.user.id !== userId) throw new TransportError('auth');
    return c;
  }

  function fail(error: Failure, status?: number): TransportError {
    const f = classify({ code: error.code, message: error.message, status: status ?? error.status }, online());
    if (f.problem) t.problem = f.problem;
    return new TransportError(f.code, f.problem ?? f.code);
  }
  return t;
}
