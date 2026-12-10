// Application services: glue between the pure engine and IndexedDB.
import {
  detectWeaknesses, EMPTY_ADJUSTMENTS, generateMesocycle, getExercise, initialTrack, initLiftState, MAIN_LIFTS,
  normaliseGoals, planNextCycle, prescribe, updateLiftState,
} from '../engine';
import type {
  CycleChange, Goals, LiftState, LoggedSession, LoggedSet, Mesocycle, PlannedSession, Prescription, Track, Weakness,
} from '../engine';
import type { Review, StoredProfile } from './backup';
import { DRAFT_KEY } from './db';
import type { LiftCycleDB } from './db';

export { DRAFT_KEY };

export interface OnboardInput {
  experienceMonths: number;
  goals: Partial<Goals>;
  daysPerWeek: number;
  bodyweight?: number;
  healthFlag: boolean;
  baselines: Record<string, { load: number; reps: number; rir?: number } | null>;
  now: string;
  mesoId: string;
}

const tracksOf = (lifts: LiftState[]) =>
  Object.fromEntries(lifts.filter((l) => getExercise(l.exerciseId).main).map((l) => [l.exerciseId, l.track])) as Record<string, Track>;

export async function onboard(db: LiftCycleDB, input: OnboardInput): Promise<Mesocycle> {
  const goals = normaliseGoals(input.goals);
  const track = initialTrack(input.experienceMonths);
  const profile: StoredProfile = {
    experienceMonths: input.experienceMonths,
    goals,
    daysPerWeek: input.daysPerWeek,
    bodyweight: input.bodyweight,
    healthFlag: input.healthFlag,
    createdAt: input.now,
    updatedAt: input.now,
    disclaimerAcceptedAt: input.now,
  };
  const lifts = MAIN_LIFTS.map((id) => initLiftState(id, track, input.baselines[id] ?? null, input.now));
  const meso = generateMesocycle({
    id: input.mesoId, index: 1, goals, daysPerWeek: input.daysPerWeek, liftTracks: tracksOf(lifts),
    defaultTrack: track, adjustments: EMPTY_ADJUSTMENTS, liftStates: lifts, now: input.now,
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
export async function liftStatesFor(db: LiftCycleDB, ids: string[], now: string): Promise<Map<string, LiftState>> {
  const found = await db.lifts.bulkGet(ids);
  const map = new Map<string, LiftState>();
  ids.forEach((id, i) => map.set(id, found[i] ?? initLiftState(id, 'main', null, now)));
  return map;
}

export async function prescribeSession(
  db: LiftCycleDB, session: PlannedSession, opts: { lightDay?: boolean; now: string },
): Promise<Prescription[]> {
  const states = await liftStatesFor(db, session.exercises.map((e) => e.exerciseId), opts.now);
  return session.exercises.map((e) => prescribe(e, states.get(e.exerciseId)!, { deload: session.deload, lightDay: opts.lightDay }));
}

export async function completeSession(db: LiftCycleDB, input: {
  id: string; meso: Mesocycle; session: PlannedSession; prescriptions: Prescription[];
  sets: LoggedSet[]; readiness?: number; now: string; clearDraftKey?: string;
}): Promise<LiftState[]> {
  const profile = await getProfile(db);
  const months = profile ? profile.experienceMonths + monthsSince(profile.createdAt, input.now) : 12;
  const states = await liftStatesFor(db, input.prescriptions.map((p) => p.exerciseId), input.now);
  const updated = input.prescriptions.map((p) =>
    updateLiftState(states.get(p.exerciseId)!, p, input.sets.filter((s) => s.exerciseId === p.exerciseId), {
      date: input.now, experienceMonths: months, deload: input.session.deload,
    }));
  const log: LoggedSession = {
    id: input.id, mesoId: input.meso.id, plannedSessionId: input.session.id, date: input.now,
    readiness: input.readiness, sets: input.sets, updatedAt: input.now,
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
    readiness: draft.readiness, now: input.now, clearDraftKey: DRAFT_KEY,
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
    liftStates: lifts, weaknesses, id: opts.nextId, now: opts.now,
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
