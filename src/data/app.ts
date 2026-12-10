// Application services: glue between the pure engine and IndexedDB.
import {
  canDo, detectWeaknesses, EMPTY_ADJUSTMENTS, generateMesocycle, getExercise, initialTrack, initLiftState, MAIN_LIFTS,
  normaliseEquipment, normaliseGoals, planNextCycle, prescribe, substitute, swapPlanned, updateLiftState,
} from '../engine';
import type {
  CycleChange, EquipmentProfile, Goals, LiftState, LoggedSession, LoggedSet, Mesocycle, PlannedExercise, PlannedSession, Prescription,
  Track, Weakness,
} from '../engine';
import { getEquipment } from './backup';
import type { Review, StoredProfile } from './backup';
import { DEFAULT_SETTINGS, DRAFT_KEY, SETTINGS_KEY } from './db';
import type { LiftCycleDB, Settings } from './db';

export { DRAFT_KEY, getEquipment };

export async function getSettings(db: LiftCycleDB): Promise<Settings> {
  const s = (await db.kv.get(SETTINGS_KEY))?.value as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...s, restDefaults: { ...DEFAULT_SETTINGS.restDefaults, ...s?.restDefaults } };
}

export async function saveSettings(db: LiftCycleDB, patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings(db)), ...patch };
  await db.kv.put({ key: SETTINGS_KEY, value: next });
  return next;
}

/** Main lifts (or what replaces them for this equipment) that get a starting point at onboarding. */
export function baselineLifts(eq: EquipmentProfile): string[] {
  const out: string[] = [];
  for (const id of MAIN_LIFTS) {
    const sub = substitute(id, eq, out);
    if (sub && !out.includes(sub)) out.push(sub);
  }
  return out;
}

export async function loadEquipment(db: LiftCycleDB): Promise<EquipmentProfile> {
  return getEquipment(await getProfile(db));
}

export interface OnboardInput {
  experienceMonths: number;
  goals: Partial<Goals>;
  daysPerWeek: number;
  bodyweight?: number;
  healthFlag: boolean;
  baselines: Record<string, { load: number; reps: number; rir?: number } | null>;
  now: string;
  mesoId: string;
  /** Absent = commercial gym defaults. */
  equipment?: EquipmentProfile;
}

const tracksOf = (lifts: LiftState[]) =>
  Object.fromEntries(lifts.filter((l) => getExercise(l.exerciseId).main).map((l) => [l.exerciseId, l.track])) as Record<string, Track>;

export async function onboard(db: LiftCycleDB, input: OnboardInput): Promise<Mesocycle> {
  const goals = normaliseGoals(input.goals);
  const track = initialTrack(input.experienceMonths);
  const equipment = normaliseEquipment(input.equipment ?? getEquipment(null));
  const profile: StoredProfile = {
    equipment,
    experienceMonths: input.experienceMonths,
    goals,
    daysPerWeek: input.daysPerWeek,
    bodyweight: input.bodyweight,
    healthFlag: input.healthFlag,
    createdAt: input.now,
    updatedAt: input.now,
    disclaimerAcceptedAt: input.now,
  };
  const lifts = baselineLifts(equipment).map((id) => initLiftState(id, track, input.baselines[id] ?? null, input.now, equipment));
  const meso = generateMesocycle({
    id: input.mesoId, index: 1, goals, daysPerWeek: input.daysPerWeek, liftTracks: tracksOf(lifts),
    defaultTrack: track, adjustments: EMPTY_ADJUSTMENTS, liftStates: lifts, now: input.now, equipment,
  });
  await db.transaction('rw', [db.kv, db.mesocycles, db.lifts], async () => {
    await db.kv.put({ key: 'profile', value: profile });
    await db.lifts.bulkPut(lifts);
    await db.mesocycles.put(meso);
  });
  return meso;
}

export async function getProfile(db: LiftCycleDB): Promise<StoredProfile | null> {
  return ((await db.kv.get('profile'))?.value as StoredProfile) ?? null;
}

export async function getActiveMeso(db: LiftCycleDB): Promise<Mesocycle | null> {
  return (await db.mesocycles.where('status').equals('active').first()) ?? null;
}

export async function getLogs(db: LiftCycleDB, mesoId: string): Promise<LoggedSession[]> {
  return db.logs.where('mesoId').equals(mesoId).toArray();
}

export function nextPlannedSession(meso: Mesocycle, logs: LoggedSession[]): PlannedSession | null {
  const done = new Set(logs.map((l) => l.plannedSessionId));
  return meso.sessions.find((s) => !done.has(s.id)) ?? null;
}

/** Lift state for an exercise, creating a default one for exercises new to the program. */
export async function liftStatesFor(db: LiftCycleDB, ids: string[], now: string, eq?: EquipmentProfile): Promise<Map<string, LiftState>> {
  const found = await db.lifts.bulkGet(ids);
  const equipment = eq ?? await loadEquipment(db);
  const map = new Map<string, LiftState>();
  ids.forEach((id, i) => map.set(id, found[i] ?? initLiftState(id, 'main', null, now, equipment)));
  return map;
}

export async function prescribeSession(
  db: LiftCycleDB, session: PlannedSession, opts: { lightDay?: boolean; now: string },
): Promise<Prescription[]> {
  const eq = await loadEquipment(db);
  const states = await liftStatesFor(db, session.exercises.map((e) => e.exerciseId), opts.now, eq);
  return session.exercises.map((e) => prescribe(e, states.get(e.exerciseId)!, { deload: session.deload, lightDay: opts.lightDay }, eq));
}

/** Prescription for a swapped exercise, from the planned exercise it replaces and this session's options. */
export async function prescribeSwap(
  db: LiftCycleDB, planned: PlannedExercise, toId: string, opts: { deload?: boolean; lightDay?: boolean; now: string },
): Promise<Prescription> {
  const eq = await loadEquipment(db);
  const state = (await liftStatesFor(db, [toId], opts.now, eq)).get(toId)!;
  return prescribe(swapPlanned(planned, toId), state, { deload: opts.deload, lightDay: opts.lightDay }, eq);
}

export async function completeSession(db: LiftCycleDB, input: {
  id: string; meso: Mesocycle; session: PlannedSession; prescriptions: Prescription[];
  sets: LoggedSet[]; readiness?: number; lightDay?: boolean; now: string; clearDraftKey?: string;
}): Promise<LiftState[]> {
  const profile = await getProfile(db);
  const eq = getEquipment(profile);
  const months = profile ? profile.experienceMonths + monthsSince(profile.createdAt, input.now) : 12;
  const states = await liftStatesFor(db, input.prescriptions.map((p) => p.exerciseId), input.now, eq);
  const updated = input.prescriptions.map((p) =>
    updateLiftState(states.get(p.exerciseId)!, p, input.sets.filter((s) => s.exerciseId === p.exerciseId), {
      date: input.now, experienceMonths: months, deload: input.session.deload,
    }, eq));
  const log: LoggedSession = {
    id: input.id, mesoId: input.meso.id, plannedSessionId: input.session.id, date: input.now,
    readiness: input.readiness, lightDay: input.lightDay || undefined, sets: input.sets, updatedAt: input.now,
  };
  await db.transaction('rw', [db.logs, db.lifts, db.kv], async () => {
    await db.logs.put(log);
    await db.lifts.bulkPut(updated);
    if (input.clearDraftKey) await db.kv.delete(input.clearDraftKey);
  });
  return updated;
}

/** The persisted parts of an in-progress session that finishing needs. */
export interface SessionDraftRef {
  mesoId: string;
  session: PlannedSession;
  prescriptions: Prescription[];
  readiness: number;
  lightDay?: boolean;
}

export type FinishResult = { ok: true } | { ok: false; message: string };

/**
 * Save a draft session to the cycle it was started in, and delete the draft in the same
 * transaction. If that cycle is no longer active the draft is kept and nothing is saved.
 */
export async function finishDraft(db: LiftCycleDB, draft: SessionDraftRef, input: { id: string; sets: LoggedSet[]; now: string }): Promise<FinishResult> {
  const meso = await getActiveMeso(db);
  if (!meso || meso.id !== draft.mesoId) {
    return { ok: false, message: 'This session belongs to a training cycle that is no longer active, so it was not saved. Your sets are kept as a draft; discard it to continue.' };
  }
  await completeSession(db, {
    id: input.id, meso, session: draft.session, prescriptions: draft.prescriptions, sets: input.sets,
    readiness: draft.readiness, lightDay: draft.lightDay, now: input.now, clearDraftKey: DRAFT_KEY,
  });
  return { ok: true };
}

export function monthsSince(fromIso: string, toIso: string): number {
  return Math.max(0, (Date.parse(toIso) - Date.parse(fromIso)) / (30.44 * 24 * 3600 * 1000));
}

export function weeksSince(fromIso: string, toIso: string): number {
  return Math.max(0, (Date.parse(toIso) - Date.parse(fromIso)) / (7 * 24 * 3600 * 1000));
}

export interface ReviewDraft {
  prev: Mesocycle;
  weaknesses: Weakness[];
  changes: CycleChange[];
  next: Mesocycle;
}

export async function draftReview(db: LiftCycleDB, opts: { goals?: Goals; now: string; nextId: string }): Promise<ReviewDraft | null> {
  const prev = await getActiveMeso(db);
  const profile = await getProfile(db);
  if (!prev || !profile) return null;
  const goals = normaliseGoals(opts.goals ?? profile.goals);
  const logs = await getLogs(db, prev.id);
  const lifts = await db.lifts.toArray();
  const mainTracks = lifts.filter((l) => getExercise(l.exerciseId).main).map((l) => l.track);
  const novice = mainTracks.filter((t) => t === 'main').length < 3 && initialTrack(profile.experienceMonths) === 'novice';
  const weaknesses = detectWeaknesses({ meso: prev, logs, liftStates: lifts, goals, novice });
  const { meso: next, changes } = planNextCycle({
    prev, goals, daysPerWeek: profile.daysPerWeek, defaultTrack: initialTrack(profile.experienceMonths),
    liftStates: lifts, weaknesses, id: opts.nextId, now: opts.now, equipment: getEquipment(profile),
  });
  return { prev, weaknesses, changes, next };
}

export async function acceptReview(db: LiftCycleDB, draft: ReviewDraft, opts: { now: string; reviewId: string; goals?: Goals }) {
  const review: Review = {
    id: opts.reviewId, mesoId: draft.prev.id, weaknesses: draft.weaknesses, changes: draft.changes,
    nextMesoId: draft.next.id, createdAt: opts.now, updatedAt: opts.now,
  };
  const profile = await getProfile(db);
  await db.transaction('rw', [db.kv, db.mesocycles, db.reviews], async () => {
    await db.mesocycles.put({ ...draft.prev, status: 'complete', updatedAt: opts.now });
    await db.mesocycles.put(draft.next);
    await db.reviews.put(review);
    if (profile && opts.goals) await db.kv.put({ key: 'profile', value: { ...profile, goals: normaliseGoals(opts.goals), updatedAt: opts.now } });
  });
}

/** Exercises in the active cycle's remaining sessions that the equipment cannot do. */
export async function impossibleInActive(db: LiftCycleDB, eq: EquipmentProfile): Promise<string[]> {
  const meso = await getActiveMeso(db);
  if (!meso) return [];
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const ids = meso.sessions.filter((s) => !done.has(s.id)).flatMap((s) => s.exercises.map((e) => e.exerciseId));
  return [...new Set(ids)].filter((id) => !canDo(id, eq));
}

/**
 * Replace an exercise in the active cycle's remaining sessions (not already logged) and remember the
 * swap so the next cycle keeps it. A session that already has `toId` just drops `fromId`.
 */
export async function swapForCycle(db: LiftCycleDB, fromId: string, toId: string, now: string): Promise<void> {
  const meso = await getActiveMeso(db);
  if (!meso) return;
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const sessions = meso.sessions.map((s) => {
    if (done.has(s.id) || !s.exercises.some((e) => e.exerciseId === fromId)) return s;
    const has = s.exercises.some((e) => e.exerciseId === toId);
    const exercises = has
      ? s.exercises.filter((e) => e.exerciseId !== fromId)
      : s.exercises.map((e) => (e.exerciseId === fromId ? swapPlanned(e, toId) : e));
    return { ...s, exercises };
  });
  await db.mesocycles.put({
    ...meso, sessions, adjustments: { ...meso.adjustments, swaps: { ...meso.adjustments.swaps, [fromId]: toId } }, updatedAt: now,
  });
}

/**
 * Save new equipment. Optionally swap every now-impossible exercise in the rest of the active cycle
 * for its best alternative. Loads re-snap to the new increments from the next session.
 */
export async function updateEquipment(db: LiftCycleDB, eq: EquipmentProfile, opts: { now: string; swapActive: boolean }): Promise<Record<string, string>> {
  const profile = await getProfile(db);
  if (!profile) return {};
  const equipment = normaliseEquipment(eq);
  await db.kv.put({ key: 'profile', value: { ...profile, equipment, updatedAt: opts.now } });
  const swapped: Record<string, string> = {};
  if (!opts.swapActive) return swapped;
  for (const id of await impossibleInActive(db, equipment)) {
    const to = substitute(id, equipment);
    if (!to) continue;
    await swapForCycle(db, id, to, opts.now);
    swapped[id] = to;
  }
  return swapped;
}
