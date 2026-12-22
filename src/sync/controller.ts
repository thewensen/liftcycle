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
  applyFirstSync(p: FirstSyncPreview, o?: { replaceLocal?: boolean }): Promise<SyncReport>;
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
  /** Reading the account for the first time on this device. */
  previewing: boolean;
  previewFailed: SyncStatus | null;
  deletes: DeleteInfo | null;
  deletesOpen: boolean;
  /** When the next automatic retry runs (after errors). */
  retryAt: number | null;
  /** Bumps whenever sync changed data on this device (so screens can reload). */
  dataVersion: number;
}

const idle: SyncUi = {
  active: false, starting: false, running: false, online: true, status: null, issues: [], problem: null, inSession: false, pending: null,
  lastSyncAt: null, previewing: false, previewFailed: null, deletes: null, deletesOpen: false, retryAt: null, dataVersion: 0,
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
  on(event: 'online' | 'offline' | 'visible' | 'hidden', fn: () => void): () => void;
}

export const browserEnv: Env = {
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  on(event, fn) {
    if (event === 'visible' || event === 'hidden') {
      const h = () => { if (document.visibilityState === event) fn(); };
      document.addEventListener('visibilitychange', h);
      return () => document.removeEventListener('visibilitychange', h);
    }
    addEventListener(event, fn);
    return () => removeEventListener(event, fn);
  },
};

/** Statuses that stop automatic syncing until the user acts (or the app is reopened). */
const BLOCKING: SyncStatus[] = ['auth', 'confirm-deletes', 'account-mismatch'];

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
  /** A local write has not been part of a sync run yet. */
  let unsaved = false;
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

  async function run(how: 'auto' | 'manual', opts: { confirmDeletes?: boolean; force?: boolean } = {}): Promise<void> {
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
    dirty = unsaved = false;
    try {
      const rep = await r.sync({ force: how === 'manual' || !!opts.force, confirmDeletes: opts.confirmDeletes });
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

  async function handle(rep: SyncReport, how: 'auto' | 'manual', swapping = false): Promise<void> {
    const problem = rt!.problem();
    const patch: Partial<SyncUi> = { status: rep.status, issues: rep.issues, problem };
    if (rep.pulled > 0) patch.dataVersion = ui.dataVersion + 1;
    if (problem) patch.status = rep.status === 'synced' ? 'pending' : rep.status;
    blocked = BLOCKING.includes(rep.status) || problem !== null;
    switch (rep.status) {
      case 'throttled': // too soon after the last one: nothing was saved, so go again shortly
        unsaved = true;
        schedule(timing.debounceMs);
        return;
      case 'needs-first-sync':
        set(patch);
        await beginFirstSync(how);
        return;
      case 'account-mismatch':
        // Everything here is saved in the other account: swap it for this one's. Otherwise the user decides.
        set(patch);
        if (!swapping) await beginFirstSync(how, true);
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

  /**
   * First time this device meets the account: combine the two without asking. The engine deletes nothing, keeps the
   * plan being trained on and saves a copy first. `swap`: the device holds another account's data (see `replaceLocal`).
   */
  async function beginFirstSync(how: 'auto' | 'manual', swap = false) {
    const r = rt;
    if (!r) return;
    set({ previewing: true, previewFailed: null });
    try {
      const preview = await r.previewFirstSync();
      if (r !== rt) return;
      if (preview.blocked) { blocked = false; set({ previewing: false, status: 'paused-update' }); return; }
      const rep = await r.applyFirstSync(preview, { replaceLocal: swap });
      if (r !== rt) return;
      set({ previewing: false });
      await handle(rep, how, swap);
      if (r === rt && (rep.status === 'synced' || rep.status === 'pending')) set({ dataVersion: ui.dataVersion + 1 });
    } catch (e) {
      if (r !== rt) return;
      const s = (e as { status?: SyncStatus }).status;
      const previewFailed = s === 'offline' || s === 'auth' ? s : 'error';
      set({ previewing: false, previewFailed });
      // Offline waits for the connection, an expired sign-in for the user; anything else is retried with a backoff.
      blocked = s === 'auth';
      if (previewFailed === 'error') fail(ui.status ?? 'error');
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
    failures = 0; dirty = unsaved = false; blocked = false; lastAutoStart = -Infinity;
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
        // Leaving the app: save now rather than after the quiet time, so another device has it.
        env.on('hidden', () => { if (unsaved && ui.retryAt === null) void run('auto', { force: true }); }),
        rt.watch(() => {
          if (!rt) return;
          unsaved = true;
          if (ui.running) { dirty = true; return; }
          // Never say "saved" while a change is waiting; the exact count follows.
          if (!ui.pending) set({ pending: 1 });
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

    /** "Try again". Clears a backoff or a blocked state and tries once. */
    async syncNow(): Promise<void> {
      if (!rt) return;
      blocked = false;
      if (ui.problem) { rt.clearProblem(); set({ problem: null }); }
      set({ retryAt: null });
      failures = 0;
      await run('manual');
    },

    /** Account mismatch with unsaved training: combine this phone's data with this account. Forgets the old sync state first. */
    async useThisAccount(): Promise<void> {
      const r = rt;
      if (!r) return;
      await r.forgetState();
      blocked = false;
      set({ status: null, issues: [] });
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
