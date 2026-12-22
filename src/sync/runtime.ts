// The real engine side of sync, loaded on demand after sign-in: the Dexie store, the Supabase transport, the
// engine, and the write watcher. Never imported for signed-out or local-only users.
import { getClient } from '../account/client';
import { SCHEMA_VERSION } from '../data/backup';
import { DRAFT_KEY, RUN_DRAFT_KEY, SETTINGS_KEY } from '../data/db';
import { db } from '../data/instance';
import type { Runtime } from './controller';
import { SyncEngine, forgetSyncState } from './engine';
import { toRecords } from './records';
import { parseState } from './state';
import { dexieStore } from './store';
import { createSupabaseTransport } from './supabaseTransport';
import { diffLocal } from './tracker';
import { browserLocks, guardedSync, LOCK_NAME } from './guard';

const TABLES = ['mesocycles', 'logs', 'lifts', 'reviews', 'runs', 'cardioCycles', 'customExercises', 'locations'] as const;
const SYNCED_KV = new Set(['profile', SETTINGS_KEY]);

/** Forget the sync state on this device. Local data is kept. */
export async function forgetLocal(): Promise<void> {
  await browserLocks().request(LOCK_NAME, () => forgetSyncState(dexieStore(db)));
}

/** Null when there is no session. */
export async function openRuntime(): Promise<Runtime | null> {
  const c = await getClient();
  const { data } = await c.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return null;
  const store = dexieStore(db);
  const transport = createSupabaseTransport(getClient, userId);
  const engine = new SyncEngine({ store, transport, userId, now: () => new Date().toISOString() });
  const g = guardedSync(engine, store, userId);
  return {
    userId,
    forgetState: () => g.forget(),
    sync: (o) => g.sync(o),
    async pending() { const p = await engine.pending(); return p.upserts + p.tombstones; },
    previewFirstSync: () => engine.previewFirstSync(),
    applyFirstSync: (p, o) => g.applyFirstSync(p, o),
    restoreDeleted: () => g.restoreDeleted(),
    sessionInProgress: () => store.sessionInProgress(),
    async lastSyncAt() {
      const r = parseState(await store.loadState());
      return 'state' in r && r.state?.userId === userId ? r.state.lastSyncAt ?? null : null;
    },
    async deleteSummary() {
      const r = parseState(await store.loadState());
      if (!('state' in r) || !r.state) return {};
      const { data: local } = await store.read();
      const ch = diffLocal(toRecords(local), r.state.synced, new Date().toISOString(), SCHEMA_VERSION, r.state.deletedAt);
      const out: Record<string, number> = {};
      for (const t of ch.tombstones) out[t.kind] = (out[t.kind] ?? 0) + 1;
      return out;
    },
    problem: () => transport.problem,
    clearProblem: () => { transport.problem = null; },
    watch(fn) {
      // Hooks run inside the write's transaction: do nothing that can throw, and ignore the engine's own bookkeeping.
      const safe = () => { try { fn(); } catch { /* never abort a write */ } };
      const onKv = (key: unknown, deleting: boolean) => {
        if (SYNCED_KV.has(key as string) || (deleting && (key === DRAFT_KEY || key === RUN_DRAFT_KEY))) safe();
      };
      const subs: (() => void)[] = [];
      for (const name of TABLES) {
        const t = db[name];
        const a = () => { safe(); };
        t.hook('creating', a); t.hook('updating', a); t.hook('deleting', a);
        subs.push(() => { t.hook('creating').unsubscribe(a); t.hook('updating').unsubscribe(a); t.hook('deleting').unsubscribe(a); });
      }
      const c = (key: unknown) => { onKv(key, false); };
      const u = (_m: unknown, key: unknown) => { onKv(key, false); };
      const d = (key: unknown) => { onKv(key, true); };
      db.kv.hook('creating', c); db.kv.hook('updating', u); db.kv.hook('deleting', d);
      subs.push(() => { db.kv.hook('creating').unsubscribe(c); db.kv.hook('updating').unsubscribe(u); db.kv.hook('deleting').unsubscribe(d); });
      return () => subs.forEach((s) => s());
    },
  };
}
