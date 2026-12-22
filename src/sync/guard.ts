// Cross-tab safety for sync. Two tabs of the app share one IndexedDB, so two syncs must never interleave: a stale
// cursor or `synced` map saved over a newer one would bring back false local deletions and a false "confirm deletes".
// Every call that reads or writes sync state runs under one lock (`navigator.locks` where available, else an
// in-memory queue, which still covers one tab). Inside the lock the saved state is re-read, so a preview made
// before another tab finished the first sync cannot reset it.
import type { SyncEngine, FirstSyncPreview, SyncReport } from './index';
import { forgetSyncState } from './engine';
import { parseState } from './state';
import type { LocalStore } from './store';

export const LOCK_NAME = 'liftcycle-sync';

export interface LockApi { request<T>(name: string, fn: () => Promise<T>): Promise<T> }

let chain: Promise<unknown> = Promise.resolve();
const memoryLocks: LockApi = {
  request<T>(_name: string, fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  },
};

export function browserLocks(): LockApi {
  const l = typeof navigator !== 'undefined' ? (navigator as { locks?: { request: (n: string, f: () => Promise<unknown>) => Promise<unknown> } }).locks : undefined;
  return l ? { request: <T>(n: string, f: () => Promise<T>) => l.request(n, f) as Promise<T> } : memoryLocks;
}

export function guardedSync(engine: SyncEngine, store: LocalStore, userId: string, locks: LockApi = browserLocks()) {
  const hasState = async () => {
    const r = parseState(await store.loadState());
    return 'state' in r && !!r.state && r.state.userId === userId;
  };
  return {
    sync: (o: { force?: boolean; confirmDeletes?: boolean } = {}): Promise<SyncReport> => locks.request(LOCK_NAME, () => engine.sync(o)),
    applyFirstSync: (p: FirstSyncPreview, o: { replaceLocal?: boolean } = {}): Promise<SyncReport> => locks.request(LOCK_NAME, async () => {
      // Another tab already finished the first sync since this preview was read: do a normal sync, never reset state.
      if (await hasState()) return engine.sync({ force: true });
      return engine.applyFirstSync(p, o);
    }),
    restoreDeleted: (): Promise<SyncReport> => locks.request(LOCK_NAME, () => engine.restoreDeleted()),
    forget: (): Promise<void> => locks.request(LOCK_NAME, () => forgetSyncState(store)),
  };
}
