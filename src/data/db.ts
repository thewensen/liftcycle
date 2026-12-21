import Dexie, { type EntityTable } from 'dexie';
import { setCustomExercises, LEGACY_DEFAULT_EQUIPMENT, migrateLegacyCardio, migrateLegacyEquipment, migratePlateInventory, sanitiseEquipment } from '../engine';
import type { CardioCycle, CustomExercise, LiftState, LoggedSession, Mesocycle, Periodisation, RunLog, SavedLocation } from '../engine';
import { inferLightDay } from './backup';
import type { Review, Snapshot, StoredProfile } from './backup';
import { notifyPlanChanged } from './planEvents';

export const DRAFT_KEY = 'draft';
export const SETTINGS_KEY = 'settings';
/** The in-progress run (timer state and structure), so a refresh or a killed tab resumes it. */
export const RUN_DRAFT_KEY = 'runDraft';

export interface Settings {
  units: 'kg' | 'lb';
  theme: 'system' | 'light' | 'dark';
  /** Default rest in seconds for main lifts and accessories. */
  restDefaults: { main: number; accessory: number };
  /** Tone and vibration when the rest timer ends. */
  sound: boolean;
  /** Preferred session length in minutes (asked at onboarding). */
  sessionMinutes: number;
  /** The session length the user chose to keep although the plan needs longer ("Keep 60, accept less volume"). */
  shortSessionOk?: number;
  /** Never plan a session longer than sessionMinutes (cuts below the usual floors). Absent = soft limit. */
  hardSessionLimit?: boolean;
  /** Periodisation for experienced lifters: DUP or block. Absent = automatic from the goals (novices always LP). */
  periodisation?: Periodisation;
  /** How effort is entered in a session: reps left (default) or RPE (10 - reps left; stored as RIR). */
  effortScale?: 'rir' | 'rpe';
  /** Show the general warm-up (easy cardio and mobility) at the top of each session. Ramp-up sets are separate and always offered. */
  generalWarmup: boolean;
  /** Run timer cues at each phase change and for the last 3 seconds: a short beep (WebAudio) and vibration. */
  runBeep: boolean;
  runVibrate: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  units: 'kg', theme: 'system', restDefaults: { main: 150, accessory: 90 }, sound: true, sessionMinutes: 60, generalWarmup: true, runBeep: true, runVibrate: true,
};

const STORES = {
  kv: 'key',
  mesocycles: 'id, status, index',
  logs: 'id, mesoId, plannedSessionId, date',
  lifts: 'exerciseId',
  reviews: 'id, mesoId',
};
/** v5 adds run logs in their own table, apart from lifting logs. */
const STORES_V5 = { ...STORES, runs: 'id, date' };
/** v6 adds cardio cycles (the Couch-to-5K program and, later, other cardio programs). */
const STORES_V6 = { ...STORES_V5, cardioCycles: 'id, status, index' };
/** v7 adds custom exercises and saved locations (Quick workout). Ad hoc logs and custom plans are optional fields. */
const STORES_V7 = { ...STORES_V6, customExercises: 'id, updatedAt', locations: 'id, updatedAt' };

interface KV {
  key: string;
  value: unknown;
}

export class LiftCycleDB extends Dexie {
  kv!: EntityTable<KV, 'key'>;
  mesocycles!: EntityTable<Mesocycle, 'id'>;
  logs!: EntityTable<LoggedSession, 'id'>;
  lifts!: EntityTable<LiftState, 'exerciseId'>;
  reviews!: EntityTable<Review, 'id'>;
  runs!: EntityTable<RunLog, 'id'>;
  cardioCycles!: EntityTable<CardioCycle, 'id'>;
  customExercises!: EntityTable<CustomExercise, 'id'>;
  locations!: EntityTable<SavedLocation, 'id'>;

  constructor(name = 'liftcycle') {
    super(name);
    this.version(1).stores(STORES);
    // v2: equipment profile (absent = commercial gym defaults) and app settings.
    this.version(2).stores(STORES).upgrade(async (tx) => {
      const kv = tx.table<KV, string>('kv');
      const row = await kv.get('profile');
      const profile = row?.value as StoredProfile | undefined;
      if (profile && !profile.equipment) await kv.put({ key: 'profile', value: { ...profile, equipment: LEGACY_DEFAULT_EQUIPMENT } });
      if (!(await kv.get(SETTINGS_KEY))) await kv.put({ key: SETTINGS_KEY, value: DEFAULT_SETTINGS });
      // v1 logs have no lightDay flag: readiness <= 2 outside a deload was a light day.
      const mesos = await tx.table<Mesocycle, string>('mesocycles').toArray();
      const deloads = new Map(mesos.flatMap((m) => m.sessions.map((s) => [`${m.id}/${s.id}`, s.deload] as const)));
      await tx.table<LoggedSession, string>('logs').toCollection().modify((l) => {
        const fixed = inferLightDay(l, deloads.get(`${l.mesoId}/${l.plannedSessionId}`) ?? false);
        if (fixed.lightDay) l.lightDay = true;
      });
    });
    // v3: the single "machines" item was split into specific machines, and Smith, EZ bar, hex bar,
    // landmine, kettlebells and a dip station were added. Existing profiles keep what they could do
    // (machines -> every machine) and commercial gyms get everything, so no plan is swapped.
    this.version(3).stores(STORES).upgrade(async (tx) => {
      const kv = tx.table<KV, string>('kv');
      const row = await kv.get('profile');
      const profile = row?.value as StoredProfile | undefined;
      if (profile?.equipment) await kv.put({ key: 'profile', value: { ...profile, equipment: sanitiseEquipment(migrateLegacyEquipment(profile.equipment)) } });
      await tx.table<Mesocycle, string>('mesocycles').toCollection().modify((m) => {
        if (m.equipmentSnapshot) m.equipmentSnapshot = sanitiseEquipment(migrateLegacyEquipment(m.equipmentSnapshot));
      });
      await tx.table<LoggedSession, string>('logs').toCollection().modify((l) => {
        if (l.equipment) l.equipment = sanitiseEquipment(migrateLegacyEquipment(l.equipment));
      });
    });
    // v4: plate inventory (sizes with optional pair counts) and per-bar weights (EZ, Smith, trap).
    // The plate list is derived from the old smallest plate plus the gym type's defaults; the other bars
    // keep the old bar weight, so every load the user could make before is still loadable.
    this.version(4).stores(STORES).upgrade(async (tx) => {
      const kv = tx.table<KV, string>('kv');
      const row = await kv.get('profile');
      const profile = row?.value as StoredProfile | undefined;
      if (profile?.equipment) await kv.put({ key: 'profile', value: { ...profile, equipment: sanitiseEquipment(migratePlateInventory(profile.equipment)) } });
      await tx.table<Mesocycle, string>('mesocycles').toCollection().modify((m) => {
        if (m.equipmentSnapshot) m.equipmentSnapshot = sanitiseEquipment(migratePlateInventory(m.equipmentSnapshot));
      });
      await tx.table<LoggedSession, string>('logs').toCollection().modify((l) => {
        if (l.equipment) l.equipment = sanitiseEquipment(migratePlateInventory(l.equipment));
      });
    });
    // v5: a new `runs` table (Couch-to-5K run logs). Nothing existing changes, so there is no data to upgrade.
    this.version(5).stores(STORES_V5);
    // v6: cardio cycles. Couch-to-5K state (program runs and the skip/repeat cursor) moves into one cycle with
    // the fixed id `c25k-legacy`, and program runs point at its sessions. Deterministic (no clock), so two devices
    // that migrate apart merge cleanly. Only the `runs` and `cardioCycles` tables are written: no lifting
    // table and not the profile, and no record's `updatedAt` changes.
    this.version(6).stores(STORES_V6).upgrade(async (tx) => {
      const profile = (await tx.table<KV, string>('kv').get('profile'))?.value as StoredProfile | undefined;
      const runsTable = tx.table<RunLog, string>('runs');
      const cyclesTable = tx.table<CardioCycle, string>('cardioCycles');
      const runs = await runsTable.toArray();
      const before = await cyclesTable.toArray();
      const out = migrateLegacyCardio({ runs, cardioCycles: before, runPlan: profile?.runPlan, profileCreatedAt: profile?.createdAt });
      const added = out.cardioCycles.filter((c) => !before.includes(c));
      if (added.length) await cyclesTable.bulkPut(added);
      const changed = out.runs.filter((r, i) => r !== runs[i]);
      if (changed.length) await runsTable.bulkPut(changed);
    });
    // v7: two new tables (custom exercises, saved locations). Nothing existing changes, so there is no data to upgrade.
    this.version(7).stores(STORES_V7).upgrade(() => {});
  }
}

export async function readSnapshot(db: LiftCycleDB): Promise<Snapshot> {
  const [profileRow, mesocycles, logs, lifts, reviews, runs, cardioCycles, customExercises, locations] = await Promise.all([
    db.kv.get('profile'),
    db.mesocycles.toArray(),
    db.logs.toArray(),
    db.lifts.toArray(),
    db.reviews.toArray(),
    db.runs.toArray(),
    db.cardioCycles.toArray(),
    db.customExercises.toArray(),
    db.locations.toArray(),
  ]);
  return { profile: (profileRow?.value as StoredProfile) ?? null, mesocycles, logs, lifts, reviews, runs, cardioCycles, customExercises, locations };
}

/**
 * Replace all data in one transaction. An in-progress session draft is kept only if the cycle it
 * belongs to exists in the imported data; otherwise it is discarded so it cannot be saved against
 * a cycle that is gone. A snapshot without `runs` or `cardioCycles` (older callers) leaves none, like any other table.
 * An in-progress run is not tied to a cycle and is kept.
 */
export async function writeSnapshot(db: LiftCycleDB, s: Snapshot): Promise<void> {
  await db.transaction('rw', [db.kv, db.mesocycles, db.logs, db.lifts, db.reviews, db.runs, db.cardioCycles, db.customExercises, db.locations], async () => {
    await Promise.all([db.mesocycles.clear(), db.logs.clear(), db.lifts.clear(), db.reviews.clear(), db.runs.clear(), db.cardioCycles.clear(),
      db.customExercises.clear(), db.locations.clear(), db.kv.delete('profile')]);
    const draft = (await db.kv.get(DRAFT_KEY))?.value as { mesoId?: string } | undefined;
    if (draft && !s.mesocycles.some((m) => m.id === draft.mesoId && m.status === 'active')) await db.kv.delete(DRAFT_KEY);
    if (s.profile) await db.kv.put({ key: 'profile', value: s.profile });
    await db.mesocycles.bulkPut(s.mesocycles);
    await db.logs.bulkPut(s.logs);
    await db.lifts.bulkPut(s.lifts);
    await db.reviews.bulkPut(s.reviews);
    await db.runs.bulkPut(s.runs ?? []);
    await db.cardioCycles.bulkPut(s.cardioCycles ?? []);
    await db.customExercises.bulkPut(s.customExercises ?? []);
    await db.locations.bulkPut(s.locations ?? []);
  });
  setCustomExercises(s.customExercises ?? []);
  notifyPlanChanged(); // clear() fires no table hooks, so say so once the replace has committed
}

export async function getMeta<T>(db: LiftCycleDB, key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}

export async function setMeta(db: LiftCycleDB, key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value });
}
