import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import backupV6 from '../data/fixtures/backup-v6.json?raw';
import { parseBackup } from '../data/backup';
import { LiftCycleDB, writeSnapshot } from '../data/db';
import { SyncEngine } from './engine';
import { FakeServer } from './fakeServer';
import { dexieStore } from './store';
import { classify, createSupabaseTransport } from './supabaseTransport';
import { Clock } from './testkit';
import { TransportError } from './transport';
import type { PushRow } from './transport';

/** A stand-in for supabase-js over the in-memory server: same shapes as the SDK returns, errors as PostgREST codes. */
function fakeSdk(server: FakeServer, user: string, opts: { session?: boolean; netDown?: () => boolean } = {}) {
  const wrap = <T>(fn: () => T) => {
    if (opts.netDown?.()) return { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 };
    try { return { data: fn(), error: null, status: 200 }; } catch (e) {
      const m = e instanceof TransportError ? e.message : '';
      const code = e instanceof TransportError ? e.code : 'retry';
      if (code === 'auth') return { data: null, error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 };
      if (code === 'retry') return { data: null, error: { message: 'unavailable', code: '' }, status: 503 };
      if (m === 'records_kind_check') return { data: null, error: { message: 'new row for relation "records" violates check constraint "records_kind_check"', code: '23514' }, status: 400 };
      return { data: null, error: { message: m, code: '23514' }, status: 400 };
    }
  };
  const calls = { rpc: 0, select: 0 };
  const client = {
    auth: { getSession: async () => ({ data: { session: opts.session === false ? null : { user: { id: user } } }, error: null }) },
    rpc: async (name: string, args: { rows: PushRow[] }) => { calls.rpc++; expect(name).toBe('push_records'); return wrap(() => server.push(user, args.rows)); },
    from: (table: string) => {
      expect(table).toBe('records');
      const q: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        eq: (col: string, v: unknown) => { expect(col).toBe('user_id'); expect(v).toBe(user); return chain; },
        gt: (col: string, v: number) => { expect(col).toBe('seq'); q.gt = v; return chain; },
        order: (col: string, o: { ascending: boolean }) => { expect(col).toBe('seq'); expect(o.ascending).toBe(true); return chain; },
        limit: (n: number) => { q.limit = n; calls.select++; return Promise.resolve(wrap(() => server.pullSince(user, q.gt as number, n))); },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

let n = 0;
function device(server: FakeServer, user: string, clock: Clock, sdk = fakeSdk(server, user)) {
  const db = new LiftCycleDB(`transport-${++n}`);
  const store = dexieStore(db);
  const transport = createSupabaseTransport(async () => sdk.client, user);
  const engine = new SyncEngine({ store, transport, userId: user, now: clock.now, config: { minIntervalMs: 0 }, sleep: async () => {}, random: () => 0.5 });
  return { db, store, transport, engine, sdk };
}
const load = async (d: { db: LiftCycleDB }) => {
  const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(backupV6);
  await writeSnapshot(d.db, snap);
};

describe('classify', () => {
  it('maps failures to transport codes', () => {
    expect(classify({ status: 401 }, true).code).toBe('auth');
    expect(classify({ status: 400, code: 'PGRST301' }, true).code).toBe('auth');
    expect(classify({ status: 0 }, false).code).toBe('offline');
    expect(classify({ status: 0 }, true).code).toBe('retry');
    expect(classify({ status: 429 }, true).code).toBe('retry');
    expect(classify({ status: 503 }, true).code).toBe('retry');
    expect(classify({ status: 400, code: '22023' }, true).code).toBe('rejected');
    expect(classify({ status: 400, code: '23514', message: 'violates check constraint "records_kind_check"' }, true)).toEqual({ code: 'rejected', problem: 'migration' });
    expect(classify({ status: 404, code: 'PGRST202' }, true)).toEqual({ code: 'retry', problem: 'setup' });
  });
});

describe('supabase transport over a server-backed SDK', () => {
  it('uploads from one device and downloads on another', async () => {
    const clock = new Clock();
    const server = new FakeServer(clock.now);
    const a = device(server, 'u1', clock);
    await load(a);
    const pa = await a.engine.previewFirstSync();
    expect(pa.mode).toBe('upload');
    expect((await a.engine.applyFirstSync(pa)).status).toBe('synced');
    expect(server.rowsOf('u1').length).toBeGreaterThan(5);
    const b = device(server, 'u1', clock);
    const pb = await b.engine.previewFirstSync();
    expect(pb.mode).toBe('download');
    expect((await b.engine.applyFirstSync(pb)).status).toBe('synced');
    expect(await b.engine.pending()).toEqual({ upserts: 0, tombstones: 0 });
    expect((await b.store.read()).data.snapshot.logs.length).toBe((await a.store.read()).data.snapshot.logs.length);
  });

  it('pages through pull results in seq order', async () => {
    const clock = new Clock();
    const server = new FakeServer(clock.now);
    const a = device(server, 'u1', clock);
    await load(a);
    await a.engine.applyFirstSync(await a.engine.previewFirstSync());
    const rows = await a.transport.pullSince(0, 3);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.seq)).toEqual([...rows.map((r) => r.seq)].sort((x, y) => x - y));
  });

  it('a missing session is an auth error; offline is offline; a 5xx is retry', async () => {
    const server = new FakeServer();
    const noSession = createSupabaseTransport(async () => fakeSdk(server, 'u1', { session: false }).client, 'u1');
    await expect(noSession.pullSince(0, 10)).rejects.toMatchObject({ code: 'auth' });
    const other = createSupabaseTransport(async () => fakeSdk(server, 'u2').client, 'u1');
    await expect(other.push([])).rejects.toMatchObject({ code: 'auth' });
    const down = createSupabaseTransport(async () => fakeSdk(server, 'u1', { netDown: () => true }).client, 'u1');
    await expect(down.pullSince(0, 10)).rejects.toMatchObject({ code: 'retry' });
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    try { await expect(down.pullSince(0, 10)).rejects.toMatchObject({ code: 'offline' }); } finally { Reflect.deleteProperty(globalThis, 'navigator'); }
    server.faults.push({ on: 'pull', error: new TransportError('retry') });
    const t = createSupabaseTransport(async () => fakeSdk(server, 'u1').client, 'u1');
    await expect(t.pullSince(0, 10)).rejects.toMatchObject({ code: 'retry' });
  });

  it('an unknown kind (0002 not run): flags the migration, syncs everything else, and does not loop', async () => {
    const clock = new Clock();
    const server = new FakeServer(clock.now);
    server.kinds = server.kinds.filter((k) => k !== 'cardio_cycle');
    const a = device(server, 'u1', clock);
    await load(a);
    await a.db.cardioCycles.put({ id: 'cc1', updatedAt: '2027-02-01T00:00:00.000Z' } as never);
    const rep = await a.engine.applyFirstSync(await a.engine.previewFirstSync());
    expect(a.transport.problem).toBe('migration');
    expect(rep.status).toBe('pending');
    expect(rep.issues.map((i) => i.kind)).toContain('invalid');
    expect(server.rowsOf('u1').some((r) => r.kind === 'cardio_cycle')).toBe(false);
    expect(server.rowsOf('u1').some((r) => r.kind === 'log')).toBe(true);
    const before = a.sdk.calls.rpc;
    const again = await a.engine.sync();
    expect(again.status).toBe('pending');
    expect(a.sdk.calls.rpc).toBe(before); // the refused row is held back without another request
    // After the migration is run, "Sync now" clears the flag and the row goes up.
    server.kinds.push('cardio_cycle');
    a.transport.problem = null;
    expect((await a.engine.sync()).status).toBe('synced');
    expect(server.rowsOf('u1').some((r) => r.kind === 'cardio_cycle')).toBe(true);
  });
});
