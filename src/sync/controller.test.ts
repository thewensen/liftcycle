import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSyncController } from './controller';
import type { Env, Runtime } from './controller';
import type { FirstSyncPreview, SyncReport, SyncStatus } from './index';

const rep = (status: SyncStatus, extra: Partial<SyncReport> = {}): SyncReport => ({ status, pushed: 0, pulled: 0, issues: [], ...extra });
const counts = () => ({ added: 0, updated: 0, unchanged: 0, byKind: {} });
const preview = (mode: FirstSyncPreview['mode']): FirstSyncPreview => ({ userId: 'u', mode, toCloud: { ...counts(), added: 3 }, toDevice: counts(), archivedPlans: 0, rows: [], cursor: 0 });

function world(opts: { online?: boolean } = {}) {
  const handlers: Record<string, (() => void)[]> = { online: [], offline: [], visible: [], hidden: [] };
  const env: Env & { isOnline: boolean } = {
    isOnline: opts.online ?? true,
    online() { return this.isOnline; },
    visible: () => true,
    on: (e, fn) => { handlers[e].push(fn); return () => { handlers[e] = handlers[e].filter((h) => h !== fn); }; },
  };
  let write: () => void = () => {};
  const rt = {
    userId: 'u',
    results: [] as SyncReport[],
    inSession: false,
    problem: null as 'migration' | 'setup' | null,
    sync: vi.fn(async () => rt.results.shift() ?? rep('synced')),
    forgetState: vi.fn(async () => {}),
    pending: vi.fn(async () => 0),
    previewFirstSync: vi.fn(async () => preview('upload')),
    applyFirstSync: vi.fn(async (_p: FirstSyncPreview, _o?: { replaceLocal?: boolean }) => rep('synced')),
    restoreDeleted: vi.fn(async () => rep('synced')),
    sessionInProgress: vi.fn(async () => rt.inSession),
    lastSyncAt: vi.fn(async () => null),
    deleteSummary: vi.fn(async () => ({ log: 6 })),
    problemOf: () => rt.problem,
    clearProblem: vi.fn(() => { rt.problem = null; }),
    watch: vi.fn((fn: () => void) => { write = fn; return () => { write = () => {}; }; }),
  };
  const runtime: Runtime = { ...rt, problem: () => rt.problem } as unknown as Runtime;
  const open = vi.fn<() => Promise<Runtime | null>>(async () => runtime);
  const forget = vi.fn(async () => {});
  const c = createSyncController({ open, forget, env });
  const fire = (e: string) => handlers[e].forEach((h) => h());
  return { c, rt, open, forget, env, fire, write: () => write(), handlers };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2027-03-01T00:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('sync controller', () => {
  it('does nothing until started: no engine, no listeners, no timers', async () => {
    const w = world();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(w.open).not.toHaveBeenCalled();
    expect(w.c.getState().active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    w.c.stop();
    expect(w.open).not.toHaveBeenCalled();
  });

  it('syncs on start, then stop clears everything', async () => {
    const w = world();
    await w.c.start();
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    expect(w.c.getState().status).toBe('synced');
    expect(w.c.getState().lastSyncAt).not.toBeNull();
    w.c.stop();
    expect(w.c.getState().active).toBe(false);
    expect(w.handlers.online).toHaveLength(0);
    w.write();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
  });

  it('local changes sync after a quiet moment, at most once every 30 seconds', async () => {
    const w = world();
    await w.c.start();
    w.rt.sync.mockClear();
    w.write(); w.write();
    await vi.advanceTimersByTimeAsync(4000);
    expect(w.rt.sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.rt.sync).not.toHaveBeenCalled(); // the start-up sync was only a moment ago: wait out the 30 s gap
    await vi.advanceTimersByTimeAsync(25_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    w.write();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
  });

  it('never syncs while a lifting session or run is in progress, then catches up', async () => {
    const w = world();
    w.rt.inSession = true;
    await w.c.start();
    expect(w.rt.sync).not.toHaveBeenCalled();
    expect(w.c.getState().inSession).toBe(true);
    await w.c.syncNow();
    expect(w.rt.sync).not.toHaveBeenCalled();
    w.rt.inSession = false;
    w.write();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    expect(w.c.getState().inSession).toBe(false);
  });

  it('offline: no attempts; reconnecting syncs once', async () => {
    const w = world({ online: false });
    await w.c.start();
    w.write();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.rt.sync).not.toHaveBeenCalled();
    w.env.isOnline = true;
    w.fire('online');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
  });

  it('an offline answer waits for the browser to come back; no retry timer', async () => {
    const w = world();
    w.rt.results.push(rep('offline'));
    await w.c.start();
    expect(w.c.getState().status).toBe('offline');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
  });

  it('errors back off, doubling, with no tight loop; Sync now tries at once', async () => {
    const w = world();
    w.rt.sync.mockImplementation(async () => rep('error'));
    await w.c.start();
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(57_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.rt.sync).toHaveBeenCalledTimes(3);
    w.write(); w.fire('visible');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(3); // triggers do not skip the backoff
    w.rt.sync.mockImplementation(async () => rep('synced'));
    await w.c.syncNow();
    expect(w.rt.sync).toHaveBeenCalledTimes(4);
    expect(w.c.getState().status).toBe('synced');
    expect(w.c.getState().retryAt).toBeNull();
  });

  it('a thrown error is treated as an error, not a crash', async () => {
    const w = world();
    w.rt.sync.mockRejectedValue(new Error('boom'));
    await w.c.start();
    expect(w.c.getState().status).toBe('error');
    expect(w.c.getState().running).toBe(false);
  });

  it('auth, mismatch and confirm-deletes stop automatic syncing until the user acts', async () => {
    for (const s of ['auth', 'account-mismatch'] as const) {
      const w = world();
      w.rt.sync.mockImplementation(async () => rep(s));
      w.rt.applyFirstSync.mockImplementation(async () => rep(s));
      await w.c.start();
      w.write(); w.fire('visible'); w.fire('online');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(w.rt.sync).toHaveBeenCalledTimes(1);
      w.c.stop();
    }
  });

  it('wakes on visibility, but not more than every 30 seconds', async () => {
    const w = world();
    await w.c.start();
    w.fire('visible');
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(26_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
  });

  it.each(['upload', 'download', 'merge', 'nothing'] as const)('first sign-in (%s) combines phone and account without asking', async (mode) => {
    const w = world();
    w.rt.results.push(rep('needs-first-sync'));
    w.rt.previewFirstSync.mockResolvedValue(preview(mode));
    await w.c.start();
    const s = w.c.getState();
    expect(w.rt.applyFirstSync).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ status: 'synced', previewing: false, running: false });
    expect(s.dataVersion).toBeGreaterThan(0);
    // Later changes keep saving by themselves.
    w.write();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
  });

  it('first sign-in that loses the connection finishes by itself when back online', async () => {
    const w = world();
    w.rt.results.push(rep('needs-first-sync'), rep('needs-first-sync'));
    w.rt.previewFirstSync.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 'offline' }));
    await w.c.start();
    expect(w.c.getState().previewFailed).toBe('offline');
    w.fire('online');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.c.getState()).toMatchObject({ previewFailed: null, status: 'synced' });
  });

  it('first sign-in that cannot read the account keeps trying with a backoff', async () => {
    const w = world();
    w.rt.results.push(rep('needs-first-sync'), rep('needs-first-sync'));
    w.rt.previewFirstSync.mockRejectedValueOnce(new Error('x'));
    await w.c.start();
    expect(w.c.getState()).toMatchObject({ previewFailed: 'error', status: 'needs-first-sync' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(w.rt.previewFirstSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(w.c.getState()).toMatchObject({ previewFailed: null, status: 'synced', retryAt: null });
  });

  it('a change waiting to save is never shown as saved', async () => {
    const w = world();
    await w.c.start();
    await flush();
    expect(w.c.getState().pending).toBe(0);
    w.write();
    expect(w.c.getState().pending).toBe(1);
  });

  it('a sync skipped as too soon is tried again, not reported as done', async () => {
    const w = world();
    await w.c.start();
    w.rt.results.push(rep('throttled'));
    w.write();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(w.c.getState().status).toBe('synced');
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6000);
    expect(w.rt.sync).toHaveBeenCalledTimes(3);
  });

  it('leaving the app saves at once instead of waiting, and only when there is something to save', async () => {
    const w = world();
    await w.c.start();
    w.fire('hidden');
    await flush();
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    w.write();
    w.fire('hidden');
    await flush();
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
    expect(w.rt.sync).toHaveBeenLastCalledWith(expect.objectContaining({ force: true })); // never skipped as "too soon"
  });

  it('a cloud holding a newer app version pauses without a sheet', async () => {
    const w = world();
    w.rt.results.push(rep('needs-first-sync'));
    w.rt.previewFirstSync.mockResolvedValue({ ...preview('upload'), blocked: 'paused-update' });
    await w.c.start();
    expect(w.c.getState().status).toBe('paused-update');
    expect(w.rt.applyFirstSync).not.toHaveBeenCalled();
  });

  it('mass delete: opens the sheet once, confirm sends with confirmDeletes, restore keeps the cloud copy', async () => {
    const w = world();
    w.rt.results.push(rep('confirm-deletes', { pendingDeletes: { count: 6, total: 20 } }));
    await w.c.start();
    let s = w.c.getState();
    expect(s.deletes).toEqual({ count: 6, total: 20, byKind: { log: 6 } });
    expect(s.deletesOpen).toBe(true);
    w.write();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await w.c.confirmDeletes();
    expect(w.rt.sync).toHaveBeenLastCalledWith({ force: true, confirmDeletes: true });
    expect(w.c.getState().deletes).toBeNull();
    // restore path
    w.rt.results.push(rep('confirm-deletes', { pendingDeletes: { count: 6, total: 20 } }));
    await w.c.syncNow();
    expect(w.c.getState().status).toBe('confirm-deletes');
    await w.c.restoreDeleted();
    s = w.c.getState();
    expect(w.rt.restoreDeleted).toHaveBeenCalledTimes(1);
    expect(s.status).toBe('synced');
    expect(s.deletes).toBeNull();
  });

  it('a cloud setup problem is reported, stops retries, and Sync now clears it to try again', async () => {
    const w = world();
    w.rt.problem = 'migration';
    w.rt.results.push(rep('pending', { issues: [{ kind: 'invalid', keys: ['cardio_cycle/x'] }] }));
    await w.c.start();
    expect(w.c.getState().problem).toBe('migration');
    w.write();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
    await w.c.syncNow();
    expect(w.rt.clearProblem).toHaveBeenCalled();
    expect(w.c.getState().problem).toBeNull();
  });

  it('a start-up failure (SDK not cached offline) retries when back online', async () => {
    const w = world({ online: false });
    w.open.mockRejectedValueOnce(new Error('chunk'));
    await w.c.start();
    expect(w.c.getState()).toMatchObject({ active: true, status: 'offline' });
    w.env.isOnline = true;
    w.fire('online');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.rt.sync).toHaveBeenCalledTimes(1);
  });

  it('no session means no sync', async () => {
    const w = world();
    w.open.mockResolvedValueOnce(null);
    await w.c.start();
    expect(w.c.getState().active).toBe(false);
    expect(w.rt.sync).not.toHaveBeenCalled();
  });

  it('another account on this phone: swapped by itself when everything here is saved', async () => {
    const w = world();
    w.rt.results.push(rep('account-mismatch'));
    await w.c.start();
    expect(w.rt.applyFirstSync).toHaveBeenCalledWith(expect.anything(), { replaceLocal: true });
    expect(w.c.getState().status).toBe('synced');
  });

  it('another account with unsaved training: waits for the user, then combines', async () => {
    const w = world();
    w.rt.results.push(rep('account-mismatch'));
    w.rt.applyFirstSync.mockResolvedValueOnce(rep('account-mismatch'));
    await w.c.start();
    expect(w.c.getState().status).toBe('account-mismatch');
    w.write();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(w.rt.applyFirstSync).toHaveBeenCalledTimes(1);
    w.rt.results.push(rep('needs-first-sync'));
    await w.c.useThisAccount();
    expect(w.rt.forgetState).toHaveBeenCalledTimes(1);
    expect(w.rt.applyFirstSync).toHaveBeenLastCalledWith(expect.anything(), { replaceLocal: false });
    expect(w.c.getState().status).toBe('synced');
  });

  it('forget stops and clears the saved state through the dependency', async () => {
    const w = world();
    await w.c.start();
    await w.c.forget();
    expect(w.forget).toHaveBeenCalledTimes(1);
    expect(w.c.getState().active).toBe(false);
  });

  it('hooks: a write during a sync schedules one more run', async () => {
    const w = world();
    await w.c.start();
    let release: (r: SyncReport) => void = () => {};
    w.rt.sync.mockImplementationOnce(() => new Promise((res) => { release = res; }));
    w.rt.sync.mockClear();
    const p = w.c.syncNow();
    await flush();
    w.write();
    release(rep('synced'));
    await p;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(w.rt.sync).toHaveBeenCalledTimes(2);
  });
});
