// The sync engine: pull, merge (mergeSnapshots + replay), push, first-sign-in merge. No UI and no
// Supabase: the cloud is a `SyncTransport`, the device a `LocalStore`, time and waiting are injected.
//
// Invariants:
// - `mergeSnapshots` is the only merge. Lift states are recomputed by its replay after every pull.
// - Nothing is lost: a local change stays pending until the server confirms it; a pulled record only
//   replaces a local one that is not newer; a pulled tombstone only deletes a local record that is not newer.
// - Pulled changes are never applied while a session or run is in progress (they wait; the draft is kept).
// - A newer cloud schema pauses sync ("update the app"); records are never downgraded.
// - The first merge with an account never deletes on either side.
import { mergeSnapshots, SCHEMA_VERSION } from '../data/backup';
import { hashOf } from './canon';
import { decodeRow, deviceSettings, emptySnapshot, fromRecords, makeRecord, syncedSettings, toRecords, upgradeRows } from './records';
import type { DecodedRow, Json, LocalData, SyncKind, SyncRecord } from './records';
import { newState, parseState } from './state';
import type { SyncState } from './state';
import type { LocalRead, LocalStore } from './store';
import { clockRepairs, DEFAULT_DELETE_GUARD, deleteGuardTrips, diffLocal, noteDeletes } from './tracker';
import type { DeleteGuard } from './tracker';
import { TransportError } from './transport';
import type { PulledRow, PushRow, Rejection, SyncTransport } from './transport';

export interface SyncConfig {
  /** Rows per push_records call (the server allows 500). */
  batchSize: number;
  /** Rows per pull page. */
  pullPageSize: number;
  /** Re-read this many seq values before the cursor (a lower seq can commit after a higher one was read). */
  pullOverlap: number;
  /** Attempts per call for retryable errors. */
  maxAttempts: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** A sync started sooner than this after the previous one is skipped ('throttled') unless forced. */
  minIntervalMs: number;
  /** Push at most this many batches per sync; the rest stays pending for the next one. */
  maxBatchesPerSync: number;
  /** Pull, then push, then pull again after stale rejections: at most this many rounds per sync. */
  maxRounds: number;
  deleteGuard: DeleteGuard;
}

export const DEFAULT_CONFIG: SyncConfig = {
  batchSize: 500, pullPageSize: 1000, pullOverlap: 500, maxAttempts: 4, backoffBaseMs: 2000, backoffMaxMs: 300_000,
  minIntervalMs: 2000, maxBatchesPerSync: 20, maxRounds: 3, deleteGuard: DEFAULT_DELETE_GUARD,
};

export type SyncStatus =
  | 'synced' // everything confirmed both ways
  | 'pending' // local changes left to push (batch limit, clock or quota issues, or more rounds needed)
  | 'deferred' // a session is in progress: pulled changes wait until it is finished
  | 'paused-update' // the cloud has data from a newer app version: update LiftCycle to keep syncing
  | 'confirm-deletes' // the push would delete many records in the cloud: ask first
  | 'quota' // the account's record limit is reached
  | 'needs-first-sync' // no sync state for this account yet: run previewFirstSync / applyFirstSync
  | 'account-mismatch' // this device last synced with a different account
  | 'offline'
  | 'auth' // sign in again
  | 'error' // retries ran out (server unavailable)
  | 'throttled';

export type IssueKind = 'quota' | 'clock' | 'too-large' | 'invalid' | 'bad-id' | 'pulled-invalid';

export interface SyncIssue {
  kind: IssueKind;
  keys: string[];
}

export interface SyncReport {
  status: SyncStatus;
  /** Rows the server accepted. */
  pushed: number;
  /** Pulled rows applied. */
  pulled: number;
  issues: SyncIssue[];
  /** Set with 'confirm-deletes': how many cloud records the push would delete, out of how many. */
  pendingDeletes?: { count: number; total: number };
}

/** Counts for the first-merge preview. Totals leave out lift states (derived; recomputed on every device). */
export interface DirectionCounts {
  added: number;
  updated: number;
  unchanged: number;
  byKind: Partial<Record<SyncKind, { added: number; updated: number; unchanged: number }>>;
}

export interface FirstSyncPreview {
  userId: string;
  /** upload: device data, empty cloud. download: empty device, cloud data. merge: both. nothing: neither. */
  mode: 'upload' | 'download' | 'merge' | 'nothing';
  toCloud: DirectionCounts;
  toDevice: DirectionCounts;
  /** Plans archived because two were active. */
  archivedPlans: number;
  /** 'paused-update' when the cloud holds data from a newer app: nothing can be merged. */
  blocked?: 'paused-update';
  /** Internal: the cloud rows read for the preview. */
  rows: DecodedRow[];
  cursor: number;
}

export interface EngineDeps {
  store: LocalStore;
  transport: SyncTransport;
  /** The signed-in account. */
  userId: string;
  /** Current time as an ISO string. */
  now: () => string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  config?: Partial<SyncConfig>;
}

/** Thrown by `previewFirstSync` when the cloud cannot be read (offline, auth, error). */
export class SyncStopped extends Error {
  constructor(public status: SyncStatus) { super(status); }
}
const Stop = SyncStopped;

const STATUS_ORDER: SyncStatus[] = ['paused-update', 'auth', 'offline', 'error', 'confirm-deletes', 'quota', 'deferred', 'pending', 'synced'];
const isNewer = (a: string, b: string) => Date.parse(a) > Date.parse(b);

export class SyncEngine {
  private cfg: SyncConfig;
  private running: Promise<SyncReport> | null = null;
  private lastStart: number | null = null;
  private sleep: (ms: number) => Promise<void>;
  private random: () => number;

  constructor(private deps: EngineDeps) {
    this.cfg = { ...DEFAULT_CONFIG, ...deps.config };
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = deps.random ?? Math.random;
  }

  private get store() { return this.deps.store; }

  /** One sync run: pull, merge, push. Concurrent calls share one run. Never throws for transport errors. */
  sync(opts: { confirmDeletes?: boolean; force?: boolean } = {}): Promise<SyncReport> {
    if (this.running) return this.running;
    const t = Date.parse(this.deps.now());
    if (!opts.force && this.lastStart !== null && t - this.lastStart < this.cfg.minIntervalMs) {
      return Promise.resolve(report('throttled'));
    }
    this.lastStart = t;
    this.running = this.run(opts).finally(() => { this.running = null; });
    return this.running;
  }

  /** Changes waiting to be pushed (for a "pending" count). */
  async pending(): Promise<{ upserts: number; tombstones: number }> {
    const st = await this.loadState();
    const { data } = await this.store.read();
    const ch = diffLocal(toRecords(data), 'state' in st && st.state ? st.state.synced : {}, this.deps.now(), SCHEMA_VERSION);
    return { upserts: ch.upserts.length, tombstones: ch.tombstones.length };
  }

  private async loadState() {
    return parseState(await this.store.loadState());
  }

  private async run(opts: { confirmDeletes?: boolean }): Promise<SyncReport> {
    const rep = report('synced');
    try {
      const read = await this.loadState();
      if ('futureFormat' in read) return report('paused-update');
      if (!read.state) return report('needs-first-sync');
      let state = read.state;
      if (state.userId !== this.deps.userId) return report('account-mismatch');
      if (state.pausedForVersion !== undefined) {
        if (state.pausedForVersion > SCHEMA_VERSION) return report('paused-update');
        // The app was updated: resume, re-reading what the pause skipped.
        state = { ...state, pausedForVersion: undefined, cursor: 0 };
        await this.store.saveState(state);
      }
      await this.repairClock(state);
      state = await this.noteDeletes(state);
      for (let round = 0; round < this.cfg.maxRounds; round++) {
        const inSession = await this.store.sessionInProgress();
        if (inSession) bump(rep, 'deferred');
        else state = await this.pullAndApply(state, Math.max(0, state.cursor - this.cfg.pullOverlap), rep);
        const out = await this.push(state, rep, { confirmDeletes: !!opts.confirmDeletes, inSession });
        state = out.state;
        if (!out.again || inSession) break;
        if (round === this.cfg.maxRounds - 1) bump(rep, 'pending');
      }
      state = { ...state, lastSyncAt: this.deps.now() };
      await this.store.saveState(state);
    } catch (e) {
      if (e instanceof Stop) bump(rep, e.status);
      else throw e;
    }
    return rep;
  }

  /** Re-time records saved while the device clock was far ahead, before anything is merged or pushed. */
  private async repairClock(state: SyncState): Promise<void> {
    const read = await this.store.read();
    const puts = clockRepairs(toRecords(read.data), state.synced, this.deps.now());
    if (puts.length) await this.store.write({ base: read.fingerprint, puts, deletes: [] });
  }

  /** Record the time of local deletes before touching the network (works offline). */
  private async noteDeletes(state: SyncState): Promise<SyncState> {
    const { data } = await this.store.read();
    const next = noteDeletes(toRecords(data), state.synced, state.deletedAt ?? {}, this.deps.now());
    if (!next) return state;
    const s = { ...state, deletedAt: next };
    await this.store.saveState(s);
    return s;
  }

  // ---- transport with retries ----

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const code = e instanceof TransportError ? e.code : 'retry';
        if (code === 'offline') throw new Stop('offline');
        if (code === 'auth') throw new Stop('auth');
        if (code === 'rejected') throw e;
        if (attempt >= this.cfg.maxAttempts) throw new Stop('error');
        const base = Math.min(this.cfg.backoffMaxMs, this.cfg.backoffBaseMs * 2 ** (attempt - 1));
        await this.sleep(base * (0.5 + this.random() * 0.5));
      }
    }
  }

  /** Push one batch. A batch the server refuses as a whole is split until the bad row is found (reported 'invalid'). */
  private async pushBatch(rows: PushRow[]): Promise<Rejection[]> {
    try {
      return await this.call(() => this.deps.transport.push(rows));
    } catch (e) {
      if (!(e instanceof TransportError) || e.code !== 'rejected') throw e;
      if (rows.length === 1) return [{ kind: rows[0].kind, id: rows[0].id, reason: 'invalid' }];
      const mid = Math.ceil(rows.length / 2);
      return [...await this.pushBatch(rows.slice(0, mid)), ...await this.pushBatch(rows.slice(mid))];
    }
  }

  private async pullAll(from: number): Promise<PulledRow[]> {
    const out: PulledRow[] = [];
    let seq = from;
    for (;;) {
      const page = await this.call(() => this.deps.transport.pullSince(seq, this.cfg.pullPageSize));
      out.push(...page);
      if (page.length < this.cfg.pullPageSize) return out;
      const last = page[page.length - 1].seq;
      if (!(last > seq)) return out; // a broken server cannot loop us forever
      seq = last;
    }
  }

  /** Decode, version-check and upgrade pulled rows. Throws Stop('paused-update') for a newer schema. */
  private async decode(raw: PulledRow[], rep: SyncReport | null, state: SyncState | null): Promise<DecodedRow[]> {
    const rows: DecodedRow[] = [];
    const invalid: string[] = [];
    for (const r of raw) {
      const d = decodeRow(r);
      if (d.ok) rows.push(d.row); else invalid.push(`${d.kind}/${d.id}`);
    }
    const newest = Math.max(0, ...rows.map((r) => r.v));
    if (newest > SCHEMA_VERSION) {
      if (state) await this.store.saveState({ ...state, pausedForVersion: newest });
      throw new Stop('paused-update');
    }
    // Same key twice (overlap re-read): keep the highest seq.
    const byKey = new Map<string, DecodedRow>();
    for (const r of rows) if ((byKey.get(r.key)?.seq ?? -1) < r.seq) byKey.set(r.key, r);
    const up = upgradeRows([...byKey.values()]);
    invalid.push(...up.failed.map((r) => r.key));
    if (rep && invalid.length) addIssue(rep, 'pulled-invalid', invalid);
    return up.rows;
  }

  // ---- pull ----

  private async pullAndApply(state: SyncState, from: number, rep: SyncReport): Promise<SyncState> {
    const raw = await this.pullAll(from);
    if (!raw.length) return state;
    const rows = await this.decode(raw, rep, state);
    const cursor = Math.max(state.cursor, ...raw.map((r) => r.seq));
    for (let attempt = 0; attempt < 3; attempt++) {
      const read = await this.store.read();
      const { write, next, applied } = applyPulled(read, rows, state, this.deps.now());
      next.cursor = cursor;
      const ok = await this.store.write({ base: read.fingerprint, ...write, state: next, requireNoSession: true });
      if (ok) {
        rep.pulled += applied;
        return next;
      }
      if (await this.store.sessionInProgress()) { bump(rep, 'deferred'); return state; }
    }
    bump(rep, 'pending'); // local data kept changing under us; try again next time
    return state;
  }

  // ---- push ----

  private async push(state: SyncState, rep: SyncReport, o: { confirmDeletes: boolean; inSession: boolean }): Promise<{ state: SyncState; again: boolean }> {
    const read = await this.store.read();
    const now = this.deps.now();
    const ch = diffLocal(toRecords(read.data), state.synced, now, SCHEMA_VERSION, state.deletedAt);
    for (const s of ch.skipped) addIssue(rep, s.reason, [s.key]);
    let tombstones = ch.tombstones;
    if (tombstones.length && !o.confirmDeletes && deleteGuardTrips(ch.guardedDeletes, ch.liveSynced, this.cfg.deleteGuard)) {
      // Hold every delete until the user confirms; other changes still go up.
      rep.pendingDeletes = { count: ch.guardedDeletes, total: ch.liveSynced };
      bump(rep, 'confirm-deletes');
      tombstones = [];
    }
    let upserts = ch.upserts;
    const stamped = upserts.filter((c) => c.stamped);
    if (stamped.length) {
      if (o.inSession) {
        // Re-timing a record means writing it locally; leave that until the session is over.
        upserts = upserts.filter((c) => !c.stamped);
        bump(rep, 'pending');
      } else {
        const ok = await this.store.write({ base: read.fingerprint, puts: stamped.map((c) => ({ kind: c.kind, data: c.stamped! })), deletes: [] });
        if (!ok) return { state, again: true };
      }
    }
    const changes = [...upserts, ...tombstones];
    if (!changes.length) return { state, again: false };
    const limit = this.cfg.batchSize * this.cfg.maxBatchesPerSync;
    if (changes.length > limit) bump(rep, 'pending');
    let stale = false;
    let next = state;
    for (let i = 0; i < Math.min(changes.length, limit); i += this.cfg.batchSize) {
      const batch = changes.slice(i, i + this.cfg.batchSize);
      const rejected = await this.pushBatch(batch.map((c) => c.row));
      const why = new Map(rejected.map((r) => [`${r.kind}/${r.id}`, r.reason]));
      const synced = { ...next.synced };
      const deletedAt = { ...next.deletedAt };
      for (const c of batch) {
        const reason = why.get(c.key);
        if (!reason) {
          synced[c.key] = c.row.deleted ? { h: '', t: c.row.updated_at, d: 1, v: c.row.v } : { h: c.hash, t: c.row.updated_at, v: c.row.v };
          delete deletedAt[c.key];
          rep.pushed++;
        } else if (reason === 'stale') stale = true;
        else if (reason === 'older_version') next = { ...next, pausedForVersion: SCHEMA_VERSION + 1 };
        else if (reason === 'future') addIssue(rep, 'clock', [c.key]);
        else if (reason === 'quota') addIssue(rep, 'quota', [c.key]);
        else addIssue(rep, 'invalid', [c.key]);
      }
      next = { ...next, synced, deletedAt };
      await this.store.saveState(next); // progress survives a failure in a later batch
      if (next.pausedForVersion !== undefined) throw new Stop('paused-update');
    }
    if (rep.issues.some((i) => i.kind === 'quota')) bump(rep, 'quota');
    else if (rep.issues.some((i) => i.kind === 'clock' || i.kind === 'invalid')) bump(rep, 'pending');
    // Stale: the cloud has something newer. The next round pulls it, merges, and pushes what is still ours.
    return { state: next, again: stale };
  }

  // ---- first sign-in ----

  /** Read the whole cloud copy and say what a merge would do. Changes nothing. */
  async previewFirstSync(): Promise<FirstSyncPreview> {
    const raw = await this.pullAll(0);
    const cursor = Math.max(0, ...raw.map((r) => r.seq));
    let rows: DecodedRow[];
    let blocked: FirstSyncPreview['blocked'];
    try {
      rows = await this.decode(raw, null, null);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      rows = [];
      blocked = 'paused-update';
    }
    const { data } = await this.store.read();
    return { userId: this.deps.userId, cursor, rows, blocked, ...firstSyncCounts(data, rows) };
  }

  /**
   * Combine this device's data with the cloud copy read by `previewFirstSync`, then push what the cloud
   * lacks. Never deletes on either side. Saves the device's data as it was under `preSyncBackup` first.
   * `replaceLocal`: the device holds another account's data. It is swapped for this account's, but only when
   * all of it is confirmed saved in that other account; otherwise nothing changes ('account-mismatch').
   */
  async applyFirstSync(preview: FirstSyncPreview, o: { replaceLocal?: boolean } = {}): Promise<SyncReport> {
    if (preview.blocked) return report(preview.blocked);
    if (preview.userId !== this.deps.userId) return report('account-mismatch');
    if (await this.store.sessionInProgress()) return report('deferred');
    const now = this.deps.now();
    for (let attempt = 0; attempt < 3; attempt++) {
      const read = await this.store.read();
      const local = toRecords(read.data);
      // Records saved with a clock far ahead get the current time before the merge (none is synced yet).
      const repaired = new Map(clockRepairs(local, {}, now).map((p) => [makeRecord(p.kind, p.data).key, p]));
      let data = repaired.size ? fromRecords(local.map((r) => repaired.get(r.key) ?? r), read.data.settings) : read.data;
      if (o.replaceLocal) {
        if (!await this.savedElsewhere(local)) return report('account-mismatch');
        data = { snapshot: emptySnapshot(), settings: read.data.settings };
      }
      const live = preview.rows.filter((r) => !r.deleted);
      const incoming = fromRecords(live.map((r) => ({ kind: r.kind, data: r.data! })), data.settings);
      const merged = mergeSnapshots(data.snapshot, incoming.snapshot).result;
      const remoteSettings = live.find((r) => r.kind === 'settings');
      // Settings have no time of their own: they follow the plan that stays active (the account's when it holds that plan).
      const activeId = merged.mesocycles.find((m) => m.status === 'active')?.id;
      const settings = remoteSettings && (!data.settings || !hasData(data) || incoming.snapshot.mesocycles.some((m) => m.id === activeId))
        ? { ...remoteSettings.data, ...deviceSettings(data.settings) } : data.settings;
      const next: LocalData = { snapshot: { ...emptySnapshot(), ...merged }, settings };
      const state = newState(this.deps.userId, now);
      state.cursor = preview.cursor;
      for (const r of preview.rows) state.synced[r.key] = r.deleted ? { h: '', t: r.updatedAt, d: 1, v: r.v } : { h: r.hash, t: r.updatedAt, v: r.v };
      const w = diffData(local, toRecords(next));
      const ok = await this.store.write({
        base: read.fingerprint, ...w, settings: settings && hashOf(settings) !== hashOf(read.data.settings) ? settings : undefined,
        state, resetPlanFlags: o.replaceLocal, backup: { at: now, userId: this.deps.userId, data: read.data }, requireNoSession: true,
      });
      if (ok) {
        const rep = await this.sync({ force: true });
        rep.pulled += preview.rows.length;
        return rep;
      }
      if (await this.store.sessionInProgress()) return report('deferred');
    }
    return report('pending');
  }

  /** True when this device last synced with another account and everything on it is confirmed saved there. */
  private async savedElsewhere(local: SyncRecord[]): Promise<boolean> {
    const r = await this.loadState();
    if (!('state' in r) || !r.state || r.state.userId === this.deps.userId) return false;
    const ch = diffLocal(local, r.state.synced, this.deps.now(), 0, r.state.deletedAt);
    return !ch.upserts.length && !ch.tombstones.length && !ch.skipped.length;
  }

  /**
   * After 'confirm-deletes', the user chose to keep the cloud copy: forget the pending deletes and
   * download those records again. Nothing is deleted anywhere.
   */
  async restoreDeleted(): Promise<SyncReport> {
    const read = await this.loadState();
    if (!('state' in read) || !read.state) return report('needs-first-sync');
    const { data } = await this.store.read();
    const ch = diffLocal(toRecords(data), read.state.synced, this.deps.now(), SCHEMA_VERSION);
    const synced = { ...read.state.synced };
    const deletedAt = { ...read.state.deletedAt };
    for (const t of ch.tombstones) { delete synced[t.key]; delete deletedAt[t.key]; }
    const rep = report('synced');
    try {
      const state = await this.pullAndApply({ ...read.state, synced, deletedAt }, 0, rep);
      await this.store.saveState(state);
    } catch (e) {
      if (e instanceof Stop) bump(rep, e.status); else throw e;
    }
    return rep;
  }
}

/**
 * Account deleted (or "stop syncing"): forget the sync state. Local data stays exactly as it is. A later
 * sign-in starts with the first-sync merge, which never deletes.
 */
export async function forgetSyncState(store: LocalStore): Promise<void> {
  await store.clearState();
}

// ---- pure helpers ----

function report(status: SyncStatus): SyncReport {
  return { status, pushed: 0, pulled: 0, issues: [] };
}

function bump(rep: SyncReport, status: SyncStatus) {
  if (STATUS_ORDER.indexOf(status) < STATUS_ORDER.indexOf(rep.status)) rep.status = status;
}

function addIssue(rep: SyncReport, kind: IssueKind, keys: string[]) {
  const i = rep.issues.find((x) => x.kind === kind);
  if (i) i.keys.push(...keys); else rep.issues.push({ kind, keys: [...keys] });
}

const hasData = (d: LocalData) => {
  const s = d.snapshot;
  return !!s.profile || [s.mesocycles, s.logs, s.lifts, s.reviews, s.runs, s.cardioCycles, s.customExercises, s.locations].some((a) => a.length > 0);
};

/** Puts and deletes that turn `before` into `after` (full content compare, so replayed lift states are written). */
function diffData(before: SyncRecord[], after: SyncRecord[]): { puts: { kind: SyncKind; data: Json }[]; deletes: { kind: SyncKind; id: string }[] } {
  const old = new Map(before.filter((r) => r.kind !== 'settings').map((r) => [r.key, hashOf(r.data)]));
  const puts: { kind: SyncKind; data: Json }[] = [];
  const keep = new Set<string>();
  for (const r of after) {
    if (r.kind === 'settings') continue;
    keep.add(r.key);
    if (old.get(r.key) !== hashOf(r.data)) puts.push({ kind: r.kind, data: r.data });
  }
  const deletes = before.filter((r) => r.kind !== 'settings' && !keep.has(r.key)).map((r) => ({ kind: r.kind, id: r.id }));
  return { puts, deletes };
}

/**
 * Apply pulled rows to local data: tombstones first (a tombstone deletes a local record that is not newer),
 * then `mergeSnapshots` (newest wins, one active cycle, union of retired sessions, replay of lift states).
 * Settings: the cloud copy wins unless this device changed its settings since the last sync.
 */
export function applyPulled(read: LocalRead, rows: DecodedRow[], state: SyncState, now: string): {
  write: { puts: { kind: SyncKind; data: Json }[]; deletes: { kind: SyncKind; id: string }[]; settings?: Json };
  next: SyncState;
  applied: number;
} {
  const { data } = read;
  const next: SyncState = { ...state, synced: { ...state.synced } };
  // Rows this device already has (re-read through the pull overlap, or its own pushes) are not applied
  // again: re-applying a known tombstone would delete a record restored on purpose (undo, first merge).
  rows = rows.filter((r) => !isKnown(state.synced[r.key], r));
  if (!rows.length) return { write: { puts: [], deletes: [] }, next, applied: 0 };
  const before = toRecords(data);
  const localByKey = new Map(before.map((r) => [r.key, r]));
  const removed = new Set<string>();
  for (const t of rows.filter((r) => r.deleted)) {
    const loc = localByKey.get(t.key);
    if (!loc) continue;
    const e = state.synced[t.key];
    const unchanged = !!e && !e.d && e.h === loc.hash;
    // A local record wins only if it was changed after the delete (and is not just the copy the cloud had).
    const localTime = loc.updatedAt ?? (unchanged ? e!.t : now);
    if (unchanged || !isNewer(localTime, t.updatedAt)) removed.add(t.key);
  }
  const kept = before.filter((r) => !removed.has(r.key));
  const local = fromRecords(kept, data.settings);
  // A record deleted here but not yet pushed stays deleted unless the cloud copy was changed after the delete.
  const deletedHere = (r: DecodedRow) => {
    const e = state.synced[r.key];
    if (!e || e.d || localByKey.has(r.key)) return false;
    const t = typeof r.data?.updatedAt === 'string' ? r.data.updatedAt as string : r.updatedAt;
    return !isNewer(t, state.deletedAt?.[r.key] ?? now);
  };
  const live = rows.filter((r) => !r.deleted && !deletedHere(r));
  const incoming = fromRecords(live.filter((r) => r.kind !== 'settings').map((r) => ({ kind: r.kind, data: r.data! })));
  const merged = mergeSnapshots(local.snapshot, incoming.snapshot).result;

  let settings = data.settings && !removed.has('settings/settings') ? data.settings : null;
  const remote = live.find((r) => r.kind === 'settings');
  if (remote) {
    const e = state.synced['settings/settings'];
    const localChanged = !!data.settings && !(e && !e.d && e.h === makeRecord('settings', syncedSettings(data.settings)).hash);
    if (!localChanged) settings = { ...remote.data, ...deviceSettings(data.settings) };
  }
  const after = toRecords({ snapshot: { ...emptySnapshot(), ...merged }, settings: null });
  const w = diffData(before, after);
  for (const r of rows) next.synced[r.key] = r.deleted ? { h: '', t: r.updatedAt, d: 1, v: r.v } : { h: r.hash, t: r.updatedAt, v: r.v };
  const settingsChanged = hashOf(settings) !== hashOf(data.settings);
  if (settingsChanged && !settings) w.deletes.push({ kind: 'settings', id: 'settings' });
  return { write: { ...w, settings: settingsChanged && settings ? settings : undefined }, next, applied: rows.length };
}

function isKnown(e: SyncState['synced'][string] | undefined, r: DecodedRow): boolean {
  if (!e || e.t !== r.updatedAt) return false;
  return r.deleted ? e.d === 1 : !e.d && e.h === r.hash;
}

/** Counts for the first-sync preview. */
export function firstSyncCounts(data: LocalData, rows: DecodedRow[]): Pick<FirstSyncPreview, 'mode' | 'toCloud' | 'toDevice' | 'archivedPlans'> {
  const zero = (): DirectionCounts => ({ added: 0, updated: 0, unchanged: 0, byKind: {} });
  const toCloud = zero();
  const toDevice = zero();
  const count = (c: DirectionCounts, kind: SyncKind, what: 'added' | 'updated' | 'unchanged') => {
    const k = (c.byKind[kind] ??= { added: 0, updated: 0, unchanged: 0 });
    k[what]++;
    if (kind !== 'lift') c[what]++;
  };
  const local = new Map(toRecords(data).map((r) => [r.key, r]));
  const live = new Map(rows.filter((r) => !r.deleted).map((r) => [r.key, r]));
  for (const [key, r] of live) {
    const l = local.get(key);
    if (!l) count(toDevice, r.kind, 'added');
    else if (l.hash === r.hash) { count(toDevice, r.kind, 'unchanged'); count(toCloud, r.kind, 'unchanged'); }
    else if (r.kind === 'settings' ? !hasData(data) : isNewer(r.data!.updatedAt as string, l.updatedAt ?? '')) count(toDevice, r.kind, 'updated');
    else count(toCloud, r.kind, 'updated');
  }
  for (const [key, l] of local) if (!live.has(key)) count(toCloud, l.kind, 'added');
  const incoming = fromRecords([...live.values()].map((r) => ({ kind: r.kind, data: r.data! })));
  const archivedPlans = mergeSnapshots(data.snapshot, incoming.snapshot).summary.archivedPlans;
  const cloudHas = [...live.values()].some((r) => r.kind !== 'settings');
  const mode = hasData(data) ? (cloudHas ? 'merge' : 'upload') : cloudHas ? 'download' : 'nothing';
  return { mode, toCloud, toDevice, archivedPlans };
}
