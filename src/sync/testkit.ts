// Test helpers for sync: simulated devices (fake-indexeddb + the real Dexie store) on one FakeServer.
// Not imported by the app.
import { LiftCycleDB } from '../data/db';
import type { LiftState } from '../engine';
import { canonical } from './canon';
import { SyncEngine } from './engine';
import type { SyncConfig } from './engine';
import { FakeServer } from './fakeServer';
import { syncedSettings } from './records';
import { dexieStore } from './store';
import type { LocalStore } from './store';

export class Clock {
  constructor(public ms = Date.parse('2027-03-01T00:00:00.000Z')) {}
  now = () => new Date(this.ms).toISOString();
  tick(ms = 1000) { this.ms += ms; return this.now(); }
}

let n = 0;

export interface Device {
  name: string;
  db: LiftCycleDB;
  store: LocalStore;
  engine: SyncEngine;
  transport: ReturnType<FakeServer['transportFor']>;
  sleeps: number[];
}

export function makeDevice(server: FakeServer, user: string, clock: Clock, name = 'dev', config: Partial<SyncConfig> = {}): Device {
  const db = new LiftCycleDB(`sync-${name}-${++n}`);
  const store = dexieStore(db);
  const transport = server.transportFor(user);
  const sleeps: number[] = [];
  const engine = new SyncEngine({
    store, transport, userId: user, now: clock.now, config: { minIntervalMs: 0, ...config },
    sleep: async (ms) => { sleeps.push(ms); }, random: () => 0.5,
  });
  return { name, db, store, engine, transport, sleeps };
}

/**
 * A lift state with an origin is derived. Its `updatedAt` is not compared: app.ts `recomputeLifts` (after
 * deleting or restoring a log) stamps the wall clock on it, where a replay on another device takes the log date.
 */
export const liftView = (l: LiftState) => (l.origin ? { ...l, updatedAt: '(derived)' } : l);

/** Synced data of a device in a comparable form (sorted, JSON-normalised, device-local settings left out). */
export async function syncedView(store: LocalStore): Promise<string> {
  const { data } = await store.read();
  const s = data.snapshot;
  const by = <T>(xs: T[], k: (x: T) => string) => [...xs].sort((a, b) => (k(a) < k(b) ? -1 : 1));
  return canonical({
    profile: s.profile,
    settings: data.settings ? syncedSettings(data.settings) : null,
    mesocycles: by(s.mesocycles, (x) => x.id),
    logs: by(s.logs, (x) => x.id),
    lifts: by(s.lifts, (x) => x.exerciseId).map(liftView),
    reviews: by(s.reviews, (x) => x.id),
    runs: by(s.runs, (x) => x.id),
    cardioCycles: by(s.cardioCycles, (x) => x.id),
    customExercises: by(s.customExercises, (x) => x.id),
    locations: by(s.locations, (x) => x.id),
  });
}
