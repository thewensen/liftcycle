// When to sync, and what the UI shows about it. Nothing here runs unless the user is signed in to a configured
// account: `start()` is the only entry point, and App only calls it for a signed-in session. The engine, the
// Supabase transport and the Dexie hooks live in `runtime.ts`, loaded on demand (signed-out users never fetch it).
import { useSyncExternalStore } from 'react';
import type { FirstSyncPreview, SyncIssue, SyncReport, SyncStatus } from './index';
import type { CloudProblem } from './supabaseTransport';

/** What the controller needs from the engine side. `runtime.ts` builds the real one; tests pass a fake. */
export interface Runtime {
  userId: string;
  sync(o: { force?: boolean; confirmDeletes?: boolean }): Promise<SyncReport>;
  pending(): Promise<number>;
  previewFirstSync(): Promise<FirstSyncPreview>;
  applyFirstSync(p: FirstSyncPreview): Promise<SyncReport>;
  restoreDeleted(): Promise<SyncReport>;
  sessionInProgress(): Promise<boolean>;
  /** Forget the saved sync state for this account on this phone (data is kept); the next sync starts with a first-sync preview. */
  forgetState(): Promise<void>;
  lastSyncAt(): Promise<string | null>;
  /** Records waiting to be deleted in the cloud, counted by kind. */
  deleteSummary(): Promise<Record<string, number>>;
  /** Cloud setup problem seen by the transport (a migration or the setup SQL has not been run). */
  problem(): CloudProblem | null;
  clearProblem(): void;
  /** Call `fn` after a local write that may need syncing (never for the sync's own bookkeeping). */
  watch(fn: () => void): () => void;
}

export interface DeleteInfo { count: number; total: number; byKind: Record<string, number> }
export interface FirstSyncDone { mode: FirstSyncPreview['mode']; toCloud: number; toDevice: number }

export interface SyncUi {
  /** Started: signed in, configured. */
  active: boolean;
  /** Opening the engine or reading the account. */
  starting: boolean;
  running: boolean;
  online: boolean;
  /** The last engine status. null until the first run. */
  status: SyncStatus | null;
  issues: SyncIssue[];
  problem: CloudProblem | null;
  inSession: boolean;
  /** Changes waiting to upload; null when not known. */
  pending: number | null;
  lastSyncAt: string | null;
  /** The cloud copy read for the first sync, waiting for the user's choice. */
  preview: FirstSyncPreview | null;
  previewing: boolean;
  previewFailed: SyncStatus | null;
  firstSyncOpen: boolean;
  firstSyncDone: FirstSyncDone | null;
  deletes: DeleteInfo | null;
  deletesOpen: boolean;
  /** When the next automatic retry runs (after errors). */
  retryAt: number | null;
  /** Bumps whenever sync changed data on this device (so screens can reload). */
  dataVersion: number;
}

const idle: SyncUi = {
  active: false, starting: false, running: false, online: true, status: null, issues: [], problem: null, inSession: false, pending: null,
  lastSyncAt: null, preview: null, previewing: false, previewFailed: null, firstSyncOpen: false, firstSyncDone: null, deletes: null, deletesOpen: false, retryAt: null, dataVersion: 0,
};

export interface Timing {
  /** Quiet time after a local change before syncing. */
  debounceMs: number;
  /** Minimum gap between automatic syncs. */
  minGapMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
}
export const TIMING: Timing = { debounceMs: 5000, minGapMs: 30_000, retryBaseMs: 30_000, retryMaxMs: 15 * 60_000 };

export interface Env {
  online(): boolean;
  visible(): boolean;
  on(event: 'online' | 'offline' | 'visible', fn: () => void): () => void;
}

export const browserEnv: Env = {
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  on(event, fn) {
    if (event === 'visible') {
      const h = () => { if (document.visibilityState === 'visible') fn(); };
      document.addEventListener('visibilitychange', h);
      return () => document.removeEventListener('visibilitychange', h);
    }
    addEventListener(event, fn);
    return () => removeEventListener(event, fn);
  },
};

/** Statuses that stop automatic syncing until the user acts (or the app is reopened). */
const BLOCKING: SyncStatus[] = ['auth', 'confirm-deletes', 'account-mismatch', 'needs-first-sync'];

export interface ControllerDeps {
  open(): Promise<Runtime | null>;
  /** Forget the saved sync state on this device (needs no session). */
  forget?(): Promise<void>;
  env?: Env;
  now?: () => number;
  timing?: Partial<Timing>;
}

export function createSyncController(deps: ControllerDeps) {
  const env = deps.env ?? browserEnv;
  const now = deps.now ?? Date.now;
  const timing = { ...TIMING, ...deps.timing };
  let ui: SyncUi = idle;
  const listeners = new Set<() => void>();
  let rt: Runtime | null = null;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let lastAutoStart = -Infinity;
  let failures = 0;
  let dirty = false;
  let blocked = false;
  let offs: (() => void)[] = [];

  const reset = () => set({ ...idle, dataVersion: ui.dataVersion });
  const set = (p: Partial<SyncUi>) => { ui = { ...ui, ...p }; listeners.forEach((l) => l()); };
  const gap = () => Math.max(0, lastAutoStart + timing.minGapMs - now());

  function schedule(delay: number) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void run('auto'); }, delay);
  }

  function retryDelay() { return Math.min(timing.retryMaxMs, timing.retryBaseMs * 2 ** Math.max(0, failures - 1)); }

  /** An automatic trigger: respects "never while blocked, offline, in backoff or too soon". */
  function auto(reason: 'open' | 'online' | 'visible' | 'write') {
    if (!rt || blocked || !env.online()) return;
    if (ui.retryAt !== null && now() < ui.retryAt) return;
    if (reason === 'write') { schedule(Math.max(timing.debounceMs, gap())); return; }
    if (reason === 'visible') { schedule(gap()); return; }
    schedule(0);
  }

  async function refreshPending() {
    if (!rt || ui.status === null || (BLOCKING.includes(ui.status) && ui.status !== 'confirm-deletes')) return;
    try { set({ pending: await rt.pending() }); } catch { /* unknown */ }
  }

  async function run(how: 'auto' | 'manual', opts: { confirmDeletes?: boolean } = {}): Promise<void> {
    const r = rt;
    if (!r || ui.running) return;
    if (how === 'auto' && (blocked || !env.online())) return;
    if (!env.online()) { set({ status: 'offline' }); return; }
    try {
      if (await r.sessionInProgress()) { set({ inSession: true }); return; }
    } catch { /* treat as no session */ }
    if (r !== rt) return;
    set({ running: true, inSession: false });
    if (how === 'auto') lastAutoStart = now();
    dirty = false;
    try {
      const rep = await r.sync({ force: how === 'manual', confirmDeletes: opts.confirmDeletes });
      if (r !== rt) return;
      await handle(rep, how);
    } catch {
      if (r === rt) { fail('error'); }
    } finally {
      if (r === rt) {
        set({ running: false });
        void refreshPending();
        if (dirty) { dirty = false; auto('write'); }
      }
    }
  }

  function fail(status: SyncStatus) {
    failures++;
    const retryAt = now() + retryDelay();
    set({ status, retryAt });
    if (env.online()) schedule(retryDelay());
  }

  async function handle(rep: SyncReport, how: 'auto' | 'manual') {
    const problem = rt!.problem();
    const patch: Partial<SyncUi> = { status: rep.status, issues: rep.issues, problem };
    if (rep.pulled > 0) patch.dataVersion = ui.dataVersion + 1;
    if (problem) patch.status = rep.status === 'synced' ? 'pending' : rep.status;
    blocked = BLOCKING.includes(rep.status) || problem !== null;
    switch (rep.status) {
      case 'needs-first-sync':
        set(patch);
        await beginFirstSync();
        return;
      case 'confirm-deletes': {
        const byKind = await rt!.deleteSummary().catch(() => ({}));
        set({ ...patch, deletes: { count: rep.pendingDeletes?.count ?? 0, total: rep.pendingDeletes?.total ?? 0, byKind }, deletesOpen: how === 'manual' || !ui.deletes });
        return;
      }
      case 'error':
        failures++;
        set({ ...patch, retryAt: now() + retryDelay() });
        if (env.online()) schedule(retryDelay());
        return;
      case 'offline':
        set({ ...patch, retryAt: null });
        return;
      default:
        break;
    }
    if (rep.status === 'auth') { set({ ...patch, retryAt: null }); return; }
    failures = 0;
    const done = ['synced', 'pending', 'quota', 'deferred', 'paused-update'].includes(rep.status);
    set({ ...patch, retryAt: null, deletes: null, deletesOpen: false, ...(done ? { lastSyncAt: new Date(now()).toISOString() } : {}) });
  }

  async function beginFirstSync() {
    const r = rt;
    if (!r) return;
    set({ previewing: true, previewFailed: null });
    try {
      const preview = await r.previewFirstSync();
      if (r !== rt) return;
      if (preview.blocked) { set({ previewing: false, status: 'paused-update' }); blocked = false; return; }
      // An empty phone has nothing to combine or lose, so its account comes down without asking.
      if (preview.mode === 'nothing' || preview.mode === 'download') {
        set({ previewing: false });
        await finishFirstSync(preview);
        return;
      }
      set({ preview, previewing: false, firstSyncOpen: true });
    } catch (e) {
      if (r !== rt) return;
      const status = (e as { status?: SyncStatus }).status;
      set({ previewing: false, previewFailed: status === 'offline' || status === 'auth' ? status : 'error' });
    }
  }

  async function finishFirstSync(preview: FirstSyncPreview) {
    const r = rt!;
    set({ running: true });
    try {
      const rep = await r.applyFirstSync(preview);
      if (r !== rt) return;
      blocked = false;
      set({ preview: null, firstSyncOpen: false });
      await handle(rep, 'manual');
      if ((rep.status === 'synced' || rep.status === 'pending') && !ui.problem) {
        set({ dataVersion: ui.dataVersion + 1, firstSyncDone: preview.mode === 'nothing' ? null : { mode: preview.mode, toCloud: preview.toCloud.added + preview.toCloud.updated, toDevice: preview.toDevice.added + preview.toDevice.updated } });
      }
    } catch {
      if (r === rt) fail('error');
    } finally {
      if (r === rt) { set({ running: false }); void refreshPending(); }
    }
  }

  function teardown() {
    generation++;
    if (timer) clearTimeout(timer);
    if (pendingTimer) clearTimeout(pendingTimer);
    timer = pendingTimer = null;
    offs.forEach((o) => o());
    offs = [];
    rt = null;
    failures = 0; dirty = false; blocked = false; lastAutoStart = -Infinity;
  }

  const api = {
    getState: () => ui,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },

    /** Signed in to a configured account: open the engine and sync. Safe to call again (it restarts cleanly). */
    async start(): Promise<void> {
      teardown();
      const gen = generation;
      set({ ...idle, dataVersion: ui.dataVersion, active: true, starting: true, online: env.online() });
      let opened: Runtime | null = null;
      let loadFailed = false;
      try { opened = await deps.open(); } catch { loadFailed = true; }
      if (gen !== generation) return;
      if (loadFailed) {
        // The SDK could not load (offline with the chunk not cached yet). Try again when we are back online.
        const retry = () => { if (env.online()) void api.start(); };
        offs = [env.on('online', retry), env.on('visible', retry)];
        set({ starting: false, status: env.online() ? 'error' : 'offline' });
        return;
      }
      if (!opened) { reset(); return; }
      rt = opened;
      offs = [
        env.on('online', () => { set({ online: true }); auto('online'); }),
        env.on('offline', () => set({ online: false })),
        env.on('visible', () => auto('visible')),
        rt.watch(() => {
          if (!rt) return;
          if (ui.running) { dirty = true; return; }
          if (pendingTimer) clearTimeout(pendingTimer);
          pendingTimer = setTimeout(() => { pendingTimer = null; void refreshPending(); }, 1500);
          auto('write');
        }),
      ];
      const last = await rt.lastSyncAt().catch(() => null);
      if (gen !== generation) return;
      set({ starting: false, lastSyncAt: last });
      await run('auto');
      if (gen === generation) void refreshPending();
    },

    /** Signed out (or accounts turned off): stop everything. Local data and the saved sync state stay as they are. */
    stop(): void {
      teardown();
      reset();
    },

    /** "Sync now". Clears a backoff or a blocked state and tries once. */
    async syncNow(): Promise<void> {
      if (!rt) return;
      blocked = false;
      if (ui.problem) { rt.clearProblem(); set({ problem: null }); }
      set({ retryAt: null });
      failures = 0;
      await run('manual');
    },

    openFirstSync() { set({ firstSyncOpen: true }); },
    closeFirstSync() { set({ firstSyncOpen: false }); },
    dismissFirstSyncDone() { set({ firstSyncDone: null }); },
    async retryFirstSync() { await beginFirstSync(); },
    async confirmFirstSync(): Promise<void> {
      if (!rt || !ui.preview) return;
      await finishFirstSync(ui.preview);
    },

    /** Account mismatch: use this account on this phone. Forgets the old sync state, then shows the first-sync preview. */
    async useThisAccount(): Promise<void> {
      const r = rt;
      if (!r) return;
      await r.forgetState();
      blocked = false;
      set({ status: null, issues: [], preview: null });
      await run('manual');
    },

    openDeletes() { set({ deletesOpen: true }); },
    closeDeletes() { set({ deletesOpen: false }); },
    async confirmDeletes(): Promise<void> {
      if (!rt) return;
      blocked = false;
      set({ deletesOpen: false });
      await run('manual', { confirmDeletes: true });
    },
    /** Keep the cloud copy: forget the pending deletes and download those records again. */
    async restoreDeleted(): Promise<void> {
      const r = rt;
      if (!r || ui.running) return;
      set({ running: true, deletesOpen: false });
      try {
        const rep = await r.restoreDeleted();
        if (r !== rt) return;
        if (rep.status === 'synced') { blocked = false; set({ dataVersion: ui.dataVersion + 1, deletes: null, status: 'synced', lastSyncAt: new Date(now()).toISOString() }); }
        else set({ status: rep.status });
      } catch { if (r === rt) set({ status: 'error' }); }
      finally { if (r === rt) { set({ running: false }); void refreshPending(); } }
    },

    /** Account deleted: stop, and forget the sync state. Local data is kept. */
    async forget(): Promise<void> {
      teardown();
      reset();
      await deps.forget?.();
    },
  };
  return api;
}

export const syncController = createSyncController({
  open: async () => (await import('./runtime')).openRuntime(),
  forget: async () => (await import('./runtime')).forgetLocal(),
});

export const useSyncUi = (): SyncUi => useSyncExternalStore(syncController.subscribe, syncController.getState, syncController.getState);
