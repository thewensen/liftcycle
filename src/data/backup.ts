// Backup file format and merge logic. Pure functions, no storage access.
import { BACKFILL_SOURCE, DEFAULT_EQUIPMENT, dropBadPending, dropBadTemplate, hasExercise, withCustomExercises, estimateFromRelated, hasOwnData, initLiftState, knownLifts, seedLiftState, LEGACY_DEFAULT_EQUIPMENT, migrateLegacyEquipment, migratePlateInventory, prescribe, sanitiseEquipment, swapPlanned, updateLiftState, reentryFactor } from '../engine';
import { CARDIO_MODALITIES, migrateLegacyCardio, RUN_SOURCES } from '../engine';
import type { CardioCycle, CustomTemplate, CustomExercise, SavedLocation, RunPlan, CycleChange, EquipmentProfile, LiftState, LoggedSession, Mesocycle, PlannedExercise, Profile, RunLog, Weakness } from '../engine';

/**
 * v7: custom exercises (`customExercises`) and saved locations (`locations`); optional `adhoc` on logs (Quick
 * workout) and an optional `template` / `authoring` on cycles (custom plans). Older files get empty arrays.
 * v6: cardio cycles (`cardioCycles`) and optional cardio fields on run logs (modality, incline, cycle and planned
 * session reference, ...). Couch-to-5K state moves into the fixed-id cycle `c25k-legacy` (`migrateLegacyCardio`).
 * v5: run logs (`runs`, Couch-to-5K alongside lifting). Kept apart from lifting logs: they never feed volume, e1RM, progression, weaknesses or replay.
 * v4: plate inventory (`plates` as sizes with optional pair counts) and per-bar weights (`bars`).
 * v3: equipment split (specific machines, Smith, EZ/hex bar, ...) and more exercise ids. v2: profile.equipment, LoggedSession.lightDay.
 */
export const SCHEMA_VERSION = 7;

/** Equipment for a profile; older profiles without one get commercial-gym defaults. */
export function getEquipment(profile: Pick<Profile, 'equipment'> | null | undefined): EquipmentProfile {
  return profile?.equipment ?? DEFAULT_EQUIPMENT;
}
export const APP_ID = 'liftcycle';

export interface StoredProfile extends Profile {
  updatedAt: string;
  disclaimerAcceptedAt: string;
  /**
   * Run schedule (runs per week, run and lifting weekdays). Optional: absent means the defaults. Travels with the
   * profile in backups. Its `cursor` (skip/repeat) moved to the Couch-to-5K cardio cycle in v6 and is only read
   * when there is no cycle yet (older data).
   */
  runPlan?: RunPlan;
  /** Weekly training time budget in minutes (lifting + cardio). Absent: no budget, so nothing is ever trimmed. */
  weeklyBudgetMins?: number;
  /** "Trim lifting accessories if my weekly time budget is exceeded" (absent = on). Main lifts are never trimmed. */
  trimAccessories?: boolean;
  /** Custom plan being edited (autosaved), or the custom plan kept after switching back to app-built. */
  customTemplateDraft?: CustomTemplate;
  /** Custom plan chosen "At my next cycle": the next cycle is generated from it. */
  pendingTemplate?: CustomTemplate;
}

export interface Review {
  id: string;
  mesoId: string;
  weaknesses: Weakness[];
  changes: CycleChange[];
  nextMesoId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Snapshot {
  profile: StoredProfile | null;
  mesocycles: Mesocycle[];
  logs: LoggedSession[];
  lifts: LiftState[];
  reviews: Review[];
  /** Run logs (schema v5). Optional so older callers and files without runs still work; absent means none. */
  runs?: RunLog[];
  /** Cardio cycles (schema v6). Optional like `runs`; absent means none. */
  cardioCycles?: CardioCycle[];
  /** Custom exercises (schema v7). Optional like `runs`; absent means none. */
  customExercises?: CustomExercise[];
  /** Saved locations (schema v7). Optional; absent means none. */
  locations?: SavedLocation[];
}

export interface BackupFile extends Snapshot {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
}

export function toBackup(s: Snapshot, now: string): BackupFile {
  return { app: APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt: now, ...s };
}

export class BackupError extends Error {}

const isArr = (x: unknown) => Array.isArray(x);
const hasId = (key: string) => (x: unknown) =>
  typeof x === 'object' && x !== null && typeof (x as Record<string, unknown>)[key] === 'string';

/** Parse and validate a backup file. Throws BackupError with a user-facing message. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError('This file is not valid JSON.');
  }
  const d = data as Partial<BackupFile>;
  if (!d || d.app !== APP_ID) throw new BackupError('This is not a LiftCycle backup file.');
  if (typeof d.schemaVersion !== 'number') throw new BackupError('The backup has no version.');
  if (d.schemaVersion > SCHEMA_VERSION) throw new BackupError('This backup is from a newer version of the app. Update the app first.');
  if (!isArr(d.mesocycles) || !isArr(d.logs) || !isArr(d.lifts) || !isArr(d.reviews)) {
    throw new BackupError('The backup is incomplete or damaged.');
  }
  if ((d.runs !== undefined && !isArr(d.runs)) || (d.cardioCycles !== undefined && !isArr(d.cardioCycles))
    || (d.customExercises !== undefined && !isArr(d.customExercises)) || (d.locations !== undefined && !isArr(d.locations))) throw new BackupError('The backup is incomplete or damaged.');
  if (!d.mesocycles!.every(hasId('id')) || !d.logs!.every(hasId('id')) || !d.reviews!.every(hasId('id')) || !d.lifts!.every(hasId('exerciseId'))
    || !(d.runs ?? []).every(isRunLog) || !(d.cardioCycles ?? []).every(isCardioCycle)
    || !(d.customExercises ?? []).every(isCustomExercise) || !(d.locations ?? []).every(isLocation)) {
    throw new BackupError('The backup contains damaged records.');
  }
  return sanitiseBackup(upgradeBackup(d as BackupFile));
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
/** A run record has an id, a date, a duration, a known source and an interval structure. */
function isRunLog(x: unknown): x is RunLog {
  if (!hasId('id')(x)) return false;
  const r = x as Partial<RunLog>;
  const st = r.structure;
  return typeof r.date === 'string' && isNum(r.durationSecs) && typeof r.updatedAt === 'string'
    && (RUN_SOURCES as readonly string[]).includes(r.source as string)
    && !!st && isNum(st.warmup) && isNum(st.cooldown) && isArr(st.blocks)
    && (r.modality === undefined || (CARDIO_MODALITIES as readonly string[]).includes(r.modality));
}

/** A cardio cycle has an id, a status, its sessions (each with an id) and timestamps. */
function isCardioCycle(x: unknown): x is CardioCycle {
  if (!hasId('id')(x)) return false;
  const c = x as Partial<CardioCycle>;
  return typeof c.status === 'string' && typeof c.updatedAt === 'string' && typeof c.createdAt === 'string'
    && isArr(c.sessions) && c.sessions!.every(hasId('id')) && (c.retired === undefined || (isArr(c.retired) && c.retired.every(hasId('id'))));
}

/** A custom exercise has an x_ id, a name, a primary muscle, load type, pattern and equipment list. */
function isCustomExercise(x: unknown): x is CustomExercise {
  if (!hasId('id')(x)) return false;
  const c = x as Partial<CustomExercise>;
  return c.id!.startsWith('x_') && typeof c.name === 'string' && typeof c.primary === 'string' && typeof c.loadType === 'string'
    && typeof c.pattern === 'string' && isArr(c.equipment) && typeof c.updatedAt === 'string';
}

function isLocation(x: unknown): x is SavedLocation {
  if (!hasId('id')(x)) return false;
  const l = x as Partial<SavedLocation>;
  return typeof l.name === 'string' && !!l.equipment && typeof l.equipment === 'object' && typeof l.updatedAt === 'string';
}

/** v1 logs predate `lightDay`: a readiness of 2 or less (outside a deload) was a light day. */
export function inferLightDay<T extends Pick<LoggedSession, 'lightDay' | 'readiness'>>(log: T, deload: boolean): T {
  if (log.lightDay !== undefined || log.readiness === undefined) return log;
  return log.readiness <= 2 && !deload ? { ...log, lightDay: true } : log;
}

/** Validate every equipment profile in the file; broken ones fall back to defaults field by field. */
function sanitiseBackup(f: BackupFile): BackupFile {
  return {
    ...f,
    profile: f.profile ? dropBadPending({ ...f.profile, equipment: sanitiseEquipment(f.profile.equipment) }) : null,
    mesocycles: f.mesocycles.map((m) => dropBadTemplate(m.equipmentSnapshot ? { ...m, equipmentSnapshot: sanitiseEquipment(m.equipmentSnapshot) } : m)),
    logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: sanitiseEquipment(l.equipment) } : l)),
    locations: (f.locations ?? []).map((l) => ({ ...l, equipment: sanitiseEquipment(l.equipment) })),
  };
}

/** Bring an older backup up to the current schema. v1 -> v2: default equipment (same behaviour). v2 -> v3: equipment split. v3 -> v4: plate inventory and bar weights. */
function upgradeBackup(file: BackupFile): BackupFile {
  let f = file;
  if (f.schemaVersion < 2) {
    const deloads = new Map(f.mesocycles.flatMap((m) => m.sessions.map((s) => [`${m.id}/${s.id}`, s.deload] as const)));
    f = {
      ...f, schemaVersion: 2,
      profile: f.profile ? { ...f.profile, equipment: f.profile.equipment ?? LEGACY_DEFAULT_EQUIPMENT } : null,
      logs: f.logs.map((l) => inferLightDay(l, deloads.get(`${l.mesoId}/${l.plannedSessionId}`) ?? false)),
    };
  }
  if (f.schemaVersion < 3) {
    // v2 -> v3: "machines" becomes every specific machine; a commercial gym gets all the new equipment.
    const up = (eq: EquipmentProfile) => migrateLegacyEquipment(eq);
    f = {
      ...f, schemaVersion: 3,
      profile: f.profile?.equipment ? { ...f.profile, equipment: up(f.profile.equipment) } : f.profile,
      mesocycles: f.mesocycles.map((m) => (m.equipmentSnapshot ? { ...m, equipmentSnapshot: up(m.equipmentSnapshot) } : m)),
      logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: up(l.equipment) } : l)),
    };
  }
  if (f.schemaVersion < 4) {
    // v3 -> v4: plate sizes become an inventory (derived from the old smallest plate plus defaults); other bars keep the old bar weight.
    const up = (eq: EquipmentProfile) => migratePlateInventory(eq);
    f = {
      ...f, schemaVersion: 4,
      profile: f.profile?.equipment ? { ...f.profile, equipment: up(f.profile.equipment) } : f.profile,
      mesocycles: f.mesocycles.map((m) => (m.equipmentSnapshot ? { ...m, equipmentSnapshot: up(m.equipmentSnapshot) } : m)),
      logs: f.logs.map((l) => (l.equipment ? { ...l, equipment: up(l.equipment) } : l)),
    };
  }
  if (f.schemaVersion < 5) {
    // v4 -> v5: run logs were added; an older file has none.
    f = { ...f, schemaVersion: 5, runs: f.runs ?? [] };
  }
  if (f.schemaVersion < 6) {
    // v5 -> v6: Couch-to-5K state moves into the fixed-id cardio cycle; program runs point at its sessions.
    // Same function as the Dexie upgrade, so a file and a device migrate to identical records.
    const m = migrateLegacyCardio({ runs: f.runs ?? [], cardioCycles: f.cardioCycles ?? [], runPlan: f.profile?.runPlan, profileCreatedAt: f.profile?.createdAt });
    f = { ...f, schemaVersion: 6, runs: m.runs, cardioCycles: m.cardioCycles };
  }
  if (f.schemaVersion < 7) {
    // v6 -> v7: custom exercises and saved locations were added; an older file has none.
    f = { ...f, schemaVersion: 7, customExercises: f.customExercises ?? [], locations: f.locations ?? [] };
  }
  return { ...f, runs: f.runs ?? [], cardioCycles: f.cardioCycles ?? [], customExercises: f.customExercises ?? [], locations: f.locations ?? [] };
}

export interface MergeSummary {
  added: number;
  updated: number;
  unchanged: number;
  archivedPlans: number;
}

function mergeBy<T extends { updatedAt: string }>(local: T[], incoming: T[], key: (x: T) => string, sum: MergeSummary): T[] {
  const map = new Map(local.map((x) => [key(x), x]));
  for (const inc of incoming) {
    const cur = map.get(key(inc));
    if (!cur) {
      map.set(key(inc), inc);
      sum.added++;
    } else if (inc.updatedAt > cur.updatedAt) {
      map.set(key(inc), inc);
      sum.updated++;
    } else {
      sum.unchanged++;
    }
  }
  return [...map.values()];
}

/**
 * After newest-wins on cycles, keep every planned session any copy of a cycle had: the union of all
 * `retired` lists plus sessions the losing copy had that the winner lacks (e.g. both devices rebuilt the
 * cycle). Replay looks sessions up there, so no device's logs are skipped. A cycle with nothing to add
 * is returned unchanged, so merging stays idempotent.
 */
function unionRetired<S extends { id: string }, C extends { id: string; sessions: S[]; retired?: S[] }>(merged: C[], all: C[]): C[] {
  return merged.map((m) => {
    const copies = all.filter((x) => x.id === m.id && x !== m);
    if (!copies.length) return m;
    const have = new Set([...m.sessions, ...(m.retired ?? [])].map((s) => s.id));
    const extra: S[] = [];
    for (const c of copies) for (const s of [...c.sessions, ...(c.retired ?? [])]) {
      if (!have.has(s.id)) { have.add(s.id); extra.push(s); }
    }
    return extra.length ? { ...m, retired: [...(m.retired ?? []), ...extra] } : m;
  });
}

/**
 * The newer profile wins, but nothing ever removes a run schedule once saved, so a winner without `runPlan` is
 * from a file or device that never had one (a backup from before v5, or an older app). Keep the other side's
 * schedule rather than resetting runs per week, run days, lifting days and pins to the defaults.
 */
function keepRunPlan(winner: StoredProfile | null, other: StoredProfile | null | undefined): StoredProfile | null {
  return winner && !winner.runPlan && other?.runPlan ? { ...winner, runPlan: other.runPlan } : winner;
}

/**
 * Merge an imported backup into local data. Union by id; on duplicates the newer `updatedAt` wins.
 * Only one mesocycle may be active: the plan being trained on stays active (`keepTrainedPlan`), others are archived.
 * Idempotent: merging the same file twice changes nothing the second time.
 */
export function mergeSnapshots(local: Snapshot, incoming: Snapshot): { result: Snapshot; summary: MergeSummary } {
  const summary: MergeSummary = { added: 0, updated: 0, unchanged: 0, archivedPlans: 0 };
  const mesocycles = unionRetired(mergeBy(local.mesocycles, incoming.mesocycles, (m) => m.id, summary), [...local.mesocycles, ...incoming.mesocycles]);
  const logs = mergeBy(local.logs, incoming.logs, (l) => l.id, summary);
  const lifts = keepEarliestOrigins(mergeBy(local.lifts, incoming.lifts, (l) => l.exerciseId, summary), [...local.lifts, ...incoming.lifts], logs);
  const reviews = mergeBy(local.reviews, incoming.reviews, (r) => r.id, summary);
  // Runs: union by id, newest wins. They are separate from lifting logs, so replay below never sees them.
  const runs = mergeBy(local.runs ?? [], incoming.runs ?? [], (r) => r.id, summary);
  // Cardio cycles: same rules as lifting cycles (newest wins, union of retired sessions, one active).
  // Cardio progression state is never stored or merged: it is recomputed from the merged logs.
  const localCardio = local.cardioCycles ?? [];
  const incomingCardio = incoming.cardioCycles ?? [];
  const cardioCycles = keepOneActive(unionRetired(mergeBy(localCardio, incomingCardio, (c) => c.id, summary), [...localCardio, ...incomingCardio]), summary);

  const fixed = keepTrainedPlan(mesocycles, logs, [...local.mesocycles, ...incoming.mesocycles], summary);
  // Custom exercises and locations: union by id, newest wins. Custom exercises are registered before replay so
  // logs that use them replay (an exercise not known yet is skipped, never thrown on).
  const customExercises = mergeBy(local.customExercises ?? [], incoming.customExercises ?? [], (c) => c.id, summary);
  const locations = mergeBy(local.locations ?? [], incoming.locations ?? [], (l) => l.id, summary);
  let profile = pickProfile(local, incoming, fixed.find((m) => m.status === 'active')?.id);
  profile = keepRunPlan(profile, profile === local.profile ? incoming.profile : local.profile);

  // Replay needs the merged custom exercises registered; the global registry is restored (the write path sets it once it succeeds).
  const replayed = withCustomExercises(customExercises, () => replayLiftStates(lifts, logs, fixed, profile));
  return { result: { profile, mesocycles: fixed, logs, lifts: replayed, reviews, runs, cardioCycles, customExercises, locations }, summary };
}

/**
 * A lift's origin is merged apart from the rest of its state (which replay recomputes anyway). When copies
 * disagree (two devices first met the exercise offline), keep the earliest origin, so replay includes the
 * sessions logged since then on every device: the result equals one device doing all the sessions. An earlier
 * origin with no work sets of the lift before the next one was superseded (e.g. an estimate replaced by "Set my
 * starting weight" before any set was logged) and gives way to it. Deterministic, so every device agrees.
 */
function keepEarliestOrigins(merged: LiftState[], all: LiftState[], logs: LoggedSession[]): LiftState[] {
  return merged.map((m) => {
    if (!m.origin) return m;
    const copies = all.filter((l) => l.exerciseId === m.exerciseId && l.origin);
    const ats = [...new Set(copies.map((l) => l.origin!.at))].sort();
    if (ats.length < 2) return m;
    const worked = (from: string, to: string) => logs.some((l) => l.source !== BACKFILL_SOURCE && l.date >= from && l.date < to
      && l.sets.some((x) => x.exerciseId === m.exerciseId && !x.warmup));
    let i = 0;
    while (i + 1 < ats.length && !worked(ats[i], ats[i + 1])) i++;
    if (m.origin.at === ats[i]) return m;
    // Copies with the same start differ only by what later prescriptions added (e.g. the seed): newest wins, as for records.
    const pick = copies.filter((l) => l.origin!.at === ats[i])
      .sort((a, b) => (a.updatedAt !== b.updatedAt ? (a.updatedAt > b.updatedAt ? -1 : 1) : JSON.stringify(a.origin) < JSON.stringify(b.origin) ? -1 : 1))[0];
    return { ...m, origin: pick.origin };
  });
}

/** Cardio: only one cycle may be active: the most recently created stays active, the others are archived. */
function keepOneActive<C extends { id: string; status: string; createdAt: string }>(cycles: C[], summary: MergeSummary): C[] {
  const active = cycles.filter((m) => m.status === 'active').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return cycles.map((m) => {
    if (m.status === 'active' && active.length > 1 && m.id !== active[0].id) {
      summary.archivedPlans++;
      return { ...m, status: 'archived' as const };
    }
    return m;
  });
}

/**
 * When a plan was last in use: its latest session, or for a follow-on cycle (index above 1, made by a review) not
 * trained yet, when it was made. A first plan with no session is '' (someone went through set-up again on another
 * phone). Backfill markers don't count: their sets were done before the plan existed.
 */
function planUsedAt(m: Mesocycle, logs: LoggedSession[]): string {
  const last = logs.reduce((d, l) => (l.mesoId === m.id && l.source !== BACKFILL_SOURCE && l.date > d ? l.date : d), '');
  return last || (m.index > 1 ? m.createdAt : '');
}

/**
 * Only one lifting plan may be active: the one used last, so an untouched plan from repeating set-up never replaces
 * the plan with the training in it. Ties: the most recently created, then the id, so every device picks the same.
 * Two devices that merged before seeing each other's sessions can each archive the other's plan; then the best of
 * the archived ones is active again, so a merge never ends without a plan when one side had one.
 */
function keepTrainedPlan(merged: Mesocycle[], logs: LoggedSession[], copies: Mesocycle[], summary: MergeSummary): Mesocycle[] {
  const active = merged.filter((m) => m.status === 'active');
  const status = new Map(merged.map((m) => [m.id, m.status]));
  const lost = !active.length && copies.some((m) => m.status === 'active' && status.get(m.id) === 'archived');
  const from = lost ? merged.filter((m) => m.status === 'archived' && !m.source) : active;
  if (!lost && active.length < 2) return merged;
  const rank = new Map(from.map((m) => [m.id, [planUsedAt(m, logs), m.createdAt, m.id]]));
  const best = from.reduce((a, b) => {
    const [x, y] = [rank.get(a.id)!, rank.get(b.id)!];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i >= 0 && y[i] > x[i] ? b : a;
  });
  return merged.map((m) => {
    if (m.id === best.id) return m.status === 'active' ? m : { ...m, status: 'active' as const };
    if (m.status !== 'active') return m;
    summary.archivedPlans++;
    return { ...m, status: 'archived' as const };
  });
}

/**
 * The newer profile wins, except between two separate set-ups (different `createdAt`): then the profile that came
 * with the plan that stays active wins, so answers from repeating set-up don't replace the real ones.
 */
function pickProfile(local: Snapshot, incoming: Snapshot, activeId: string | undefined): StoredProfile | null {
  const [a, b] = [local.profile, incoming.profile];
  if (!a || !b) return a ?? b;
  const own = (s: Snapshot) => s.mesocycles.some((m) => !m.source);
  if (a.createdAt !== b.createdAt && own(local) && own(incoming)) {
    const here = local.mesocycles.some((m) => m.id === activeId);
    const there = incoming.mesocycles.some((m) => m.id === activeId);
    if (here !== there) return here ? a : b;
  }
  return b.updatedAt > a.updatedAt ? b : a;
}

const MONTH_MS = 30.44 * 24 * 3600 * 1000;

/**
 * Recompute each lift's state by replaying `updateLiftState` over the logs in chronological order,
 * starting from the lift's recorded origin (baseline). Lifts without an origin (older records), or
 * whose logs reference a cycle or session that is missing, keep the newest-wins state.
 * Lifts are replayed side by side so a lift that started from an estimate (`origin.seed`) gets the
 * estimate live would have made from the other lifts as they were just before its first session.
 */
export function replayLiftStates(lifts: LiftState[], logs: LoggedSession[], mesocycles: Mesocycle[], profile: StoredProfile | null): LiftState[] {
  const mesos = new Map(mesocycles.map((m) => [m.id, m]));
  const ordered = [...logs].sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
  const current = getEquipment(profile);
  // Not replayed (no origin, or a log it can't place): the stored state is kept.
  // A custom exercise whose record has not arrived yet (sync) can't be replayed: its stored state stands.
  const fixed = lifts.map((lift) => !lift.origin || !hasExercise(lift.exerciseId));
  const states = lifts.map((lift, i) => {
    if (fixed[i] || !lift.origin) return lift;
    // The baseline was snapped with the equipment of that time: the first log's snapshot is the best record of it.
    const atOrigin = ordered.find((l) => l.equipment && l.date >= lift.origin!.at)?.equipment ?? current;
    return initLiftState(lift.exerciseId, lift.origin.track, lift.origin.baseline, lift.origin.at, atOrigin,
      { seed: lift.origin.seed, userSet: lift.origin.userSet });
  });
  for (const log of ordered) {
    if (log.source === BACKFILL_SOURCE) continue; // marks a day done; its sets were already replayed from the imported log
    const open = lifts.map((lift, i) => !fixed[i] && log.date >= lift.origin!.at); // replay only from the lift's origin
    if (!open.some(Boolean)) continue;
    const m = mesos.get(log.mesoId);
    // A rebuilt cycle keeps the sessions it replaced in `retired`, so older logs still replay. A Quick workout
    // carries its own prescription (`adhoc.planned`) and needs no planned session.
    const session = log.adhoc
      ? { id: log.plannedSessionId, deload: false, zones: log.adhoc.zones, exercises: log.adhoc.planned }
      : m?.sessions.find((x) => x.id === log.plannedSessionId) ?? m?.retired?.find((x) => x.id === log.plannedSessionId);
    // Today-only (and cycle) swaps live on the log: replay what was actually done.
    const swaps = log.swaps ?? {};
    const planned = session?.exercises.map((e) => (swaps[e.exerciseId] ? swapPlanned(e, swaps[e.exerciseId], session) : e)) ?? [];
    const here: { i: number; pe: PlannedExercise }[] = [];
    lifts.forEach((lift, i) => {
      if (!open[i]) return;
      if (!session) { states[i] = lift; fixed[i] = true; return; }
      const pe = planned.find((e) => e.exerciseId === lift.exerciseId);
      // A custom exercise whose record has not arrived yet: skip it (its stored state stands), never throw.
      if (pe && !hasExercise(pe.exerciseId)) { states[i] = lift; fixed[i] = true; return; }
      if (pe) here.push({ i, pe });
    });
    if (!here.length) continue;
    // Replay against the equipment and deload choice of that day (older logs: current / planned).
    const eq = log.equipment ?? current;
    const deload = log.deload ?? session!.deload;
    const lightDay = log.lightDay ?? (log.readiness !== undefined && log.readiness <= 2 && !deload);
    const months = profile ? profile.experienceMonths + Math.max(0, (Date.parse(log.date) - Date.parse(profile.createdAt)) / MONTH_MS) : 12;
    // Estimates first, from every lift as it was before this session (as `liftStatesFor` does live).
    const toSeed = here.filter(({ i }) => lifts[i].origin!.seed !== undefined && !hasOwnData(states[i]));
    if (toSeed.length) {
      const known = knownLifts(states.filter((_, j) => fixed[j] || log.date >= lifts[j].origin!.at), { bodyweight: profile?.bodyweight });
      for (const { i } of toSeed) states[i] = seedLiftState(states[i], estimateFromRelated(lifts[i].exerciseId, known), eq);
    }
    for (const { i, pe } of here) {
      const rx = prescribe(pe, states[i], { deload, lightDay, daysOff: log.daysOff }, eq);
      states[i] = updateLiftState(states[i], rx, log.sets.filter((x) => x.exerciseId === lifts[i].exerciseId), {
        date: log.date, experienceMonths: months, deload: deload || reentryFactor(log.daysOff) < 1,
      }, eq);
    }
  }
  return states;
}

/** CSV of all logged working and warm-up sets. */
export function logsToCsv(logs: LoggedSession[]): string {
  const rows = ['date,session,exercise,load_kg,reps,rir,warmup,pain'];
  const sorted = [...logs].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const l of sorted) {
    for (const s of l.sets) {
      rows.push([l.date, l.plannedSessionId, s.exerciseId, s.load, s.reps, s.rir ?? '', s.warmup ? 1 : 0, s.pain ? 1 : 0].join(','));
    }
  }
  return rows.join('\n');
}

const csvText = (s: string | undefined) => (s ? `"${s.replace(/"/g, '""')}"` : '');

const flag = (b: boolean | undefined) => (b === undefined ? '' : b ? 1 : 0);

/**
 * CSV of all cardio logs (a separate file from the lifting sets: the columns differ). The v5 columns come first,
 * unchanged; v6 columns are appended. Intervals are only written for runs (walks and rides have none).
 */
export function runsToCsv(runs: RunLog[]): string {
  const rows = ['date,program_week,program_run,warmup_s,intervals,cooldown_s,duration_s,distance_km,rpe,source,notes,'
    + 'modality,incline_pct,session_type,cycle_id,planned_session_id,stopped_early,pain,avg_hr'];
  for (const r of [...runs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const run = (r.modality ?? 'run') === 'run';
    const intervals = run ? r.structure.blocks.map((b) => `${b.reps}x(${b.run}s run+${b.walk}s walk)`).join(' ') : '';
    rows.push([r.date, r.planned?.week ?? '', r.planned?.run ?? '', run ? r.structure.warmup : '', intervals, run ? r.structure.cooldown : '', r.durationSecs,
      r.distanceKm ?? '', r.rpe ?? '', r.source, csvText(r.notes),
      r.modality ?? 'run', r.inclinePct ?? '', r.sessionType ?? '', r.cycleId ?? '', r.plannedSessionId ?? '', flag(r.stoppedEarly), flag(r.pain), r.avgHr ?? ''].join(','));
  }
  return rows.join('\n');
}
