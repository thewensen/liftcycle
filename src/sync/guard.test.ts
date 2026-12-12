import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import backupV6 from '../data/fixtures/backup-v6.json?raw';
import { parseBackup } from '../data/backup';
import { LiftCycleDB, writeSnapshot } from '../data/db';
import { SyncEngine } from './engine';
import { FakeServer } from './fakeServer';
import { guardedSync } from './guard';
import type { LockApi } from './guard';
import { parseState, PRE_SYNC_BACKUP_KEY } from './state';
import { dexieStore } from './store';
import { Clock } from './testkit';
import type { SyncTransport } from './transport';

let n = 0;
/** Two "tabs": two engines over one IndexedDB and one server. */
function tabs(locks?: LockApi) {
  const clock = new Clock();
  const server = new FakeServer(clock.now);
  const db = new LiftCycleDB(`guard-${++n}`);
  const store = dexieStore(db);
  const inFlight = { now: 0, max: 0 };
  const make = () => {
    const base = server.transportFor('u1');
    const slow: SyncTransport = {
      push: async (r) => { inFlight.now++; inFlight.max = Math.max(inFlight.max, inFlight.now); await new Promise((x) => setTimeout(x, 5)); try { return await base.push(r); } finally { inFlight.now--; } },
      pullSince: async (s, l) => { inFlight.now++; inFlight.max = Math.max(inFlight.max, inFlight.now); await new Promise((x) => setTimeout(x, 5)); try { return await base.pullSince(s, l); } finally { inFlight.now--; } },
    };
    const engine = new SyncEngine({ store, transport: slow, userId: 'u1', now: clock.now, config: { minIntervalMs: 0 }, sleep: async () => {} });
    return { engine, g: guardedSync(engine, store, 'u1', locks) };
  };
  return { db, store, server, a: make(), b: make(), inFlight };
}
const stateOf = async (store: ReturnType<typeof dexieStore>) => { const r = parseState(await store.loadState()); if (!('state' in r) || !r.state) throw new Error('no state'); return r.state; };
const load = async (db: LiftCycleDB) => { const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(backupV6); await writeSnapshot(db, snap); };

describe('cross-tab guard', () => {
  it('two tabs syncing at once never overlap', async () => {
    const t = tabs();
    await load(t.db);
    await t.a.g.applyFirstSync(await t.a.engine.previewFirstSync());
    t.inFlight.max = 0;
    await Promise.all([t.a.g.sync({ force: true }), t.b.g.sync({ force: true }), t.a.g.sync({ force: true })]);
    expect(t.inFlight.max).toBe(1);
  });

  it('uses navigator.locks when present, by name', async () => {
    const seen: string[] = [];
    const locks: LockApi = { request: async (name, fn) => { seen.push(name); return fn(); } };
    const t = tabs(locks);
    await load(t.db);
    await t.a.g.sync();
    await t.a.g.forget();
    expect(seen).toEqual(['liftcycle-sync', 'liftcycle-sync']);
  });

  it('a stale first-sync preview from the second tab does not reset the saved state', async () => {
    const t = tabs();
    await load(t.db);
    const pa = await t.a.engine.previewFirstSync();
    const pb = await t.b.engine.previewFirstSync(); // read before tab A finished
    await t.a.g.applyFirstSync(pa);
    const first = await stateOf(t.store);
    const backup = (await t.db.kv.get(PRE_SYNC_BACKUP_KEY))?.value;
    // Local change and a sync move the cursor and synced map on.
    await t.a.g.sync({ force: true });
    const midState = await stateOf(t.store);
    const rep = await t.b.g.applyFirstSync(pb);
    expect(rep.status).toBe('synced');
    const endState = await stateOf(t.store);
    expect(endState.firstSyncAt).toBe(first.firstSyncAt);
    expect(endState.cursor).toBeGreaterThanOrEqual(midState.cursor);
    expect(Object.keys(endState.synced).length).toBeGreaterThanOrEqual(Object.keys(midState.synced).length);
    expect((await t.db.kv.get(PRE_SYNC_BACKUP_KEY))?.value).toEqual(backup);
  });
});
