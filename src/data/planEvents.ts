// "The plan changed" signal. Every screen that shows the plan (Today, Plan, Progress, the week strip, the
// cardio cards) re-reads its selectors when this version changes, so one adjustment shows up everywhere straight
// away, whichever code path wrote it (skip, repeat, move, swap, rebuild, link, schedule, program, backfill, sync pull).
// Writers do not call anything: the Dexie table hooks below fire for every write to the tables and kv keys the plan
// is derived from.
import Dexie from 'dexie';
import type { LiftCycleDB } from './db';

let version = 0;
const listeners = new Set<() => void>();
let pending = false;

/** Coalesce a burst of writes (a bulk import, a sync pull) into one notification. */
function schedule() {
  if (pending) return;
  pending = true;
  setTimeout(() => { pending = false; notifyPlanChanged(); }, 0);
}

/** Bump the version and tell every subscriber. Safe to call from anywhere (also used after a bulk replace). */
export function notifyPlanChanged(): void {
  version++;
  for (const l of [...listeners]) { try { l(); } catch { /* a screen must never break a write */ } }
}

export const planVersion = () => version;
export function subscribePlan(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** kv keys the plan reads: the profile (schedule, days, pins), settings, the run draft and the stale-plan flag. */
const PLAN_KV = new Set(['profile', 'settings', 'runDraft', 'planStale']);

/** Hooks run inside the write's transaction, so notify once it has committed (never read half-written data). */
function after() {
  const tx = Dexie.currentTransaction;
  if (tx) tx.on('complete', schedule); else schedule();
}

/** Watch the tables the plan comes from. Idempotent per database; returns an unsubscribe. */
export function watchPlanChanges(db: LiftCycleDB): () => void {
  const subs: (() => void)[] = [];
  const hook = (t: { hook: Dexie.Table['hook'] }, fn: (...a: never[]) => void) => {
    t.hook('creating', fn as never); t.hook('updating', fn as never); t.hook('deleting', fn as never);
    subs.push(() => { t.hook('creating').unsubscribe(fn as never); t.hook('updating').unsubscribe(fn as never); t.hook('deleting').unsubscribe(fn as never); });
  };
  const any = () => { after(); };
  for (const t of [db.mesocycles, db.logs, db.lifts, db.runs, db.cardioCycles, db.customExercises, db.locations]) hook(t, any);
  const kv = (key: unknown) => { if (PLAN_KV.has(key as string)) after(); };
  db.kv.hook('creating', kv); db.kv.hook('deleting', kv);
  const upd = (_m: unknown, key: unknown) => { if (PLAN_KV.has(key as string)) after(); };
  db.kv.hook('updating', upd);
  subs.push(() => { db.kv.hook('creating').unsubscribe(kv); db.kv.hook('deleting').unsubscribe(kv); db.kv.hook('updating').unsubscribe(upd); });
  return () => subs.forEach((s) => s());
}
