// Application services: glue between the pure engine and IndexedDB.
import {
  ALL_GROUPS, BACKFILL_SOURCE, auditTemplate, generateFromTemplate, hasExercise, isMainLift, isValidTemplate, backfillCandidates, backfillMarker, blendParams, canDo, currentWeek, gapSessions, matchBackfill, weekStartIso, detectWeaknesses, estimate1RM, EMPTY_ADJUSTMENTS, generateMesocycle, getExercise, initialTrack, initLiftState, MAIN_LIFTS,
  checkStartingWeight, estimateFromRelated, hasOwnData, isLoadable, knownLifts, loadableLoads, seedLiftState,
  auditSwap, SAFETY_RULES, explainPlan, profileOf, missingFor, suggestedPriorities, weekVolume, weekVolumeChange, normaliseEquipment, normaliseGoals, planNextCycle, nextStep, prescribe, reorderSession, substitute, swapPlanned, updateLiftState, reentryFactor,
  advanceRun, planLink, suggestLink, mondayOf, normaliseRunPlan, repeatWeekRef, structureError,
  applyExerciseOverride, buildC25kCycle, c25kView, CARDIO_MODALITIES, continuousStructure, LEGACY_C25K_CYCLE_ID, linkToCycle,
  RANKED_LIFTS, RANKS, rankSummary,
} from '../engine';
import type { Periodisation,
  ExerciseOverride, AdhocInfo, CustomTemplate, CycleChange, Equipment, GenerateInput, PlanExplanation, EquipmentProfile, Goals, LiftState, MuscleGroup, NextStep, LoggedSession, LoggedSet, Mesocycle, PlannedExercise, PlannedSession, Prescription,
  BackfillMatch, VolumeChange, CardioCycle, CardioModality, CardioSessionType, Segment, RunClock, RunLog, RunPlan, RunProgramRef, RunStructure, Track, Weakness, Rank, RankBests, RankedLift, RankSummary,
} from '../engine';
import { getEquipment, mergeSnapshots, replayLiftStates } from './backup';
import type { MergeSummary, Review, StoredProfile } from './backup';
import { DEFAULT_SETTINGS, DRAFT_KEY, readSnapshot, RUN_DRAFT_KEY, SETTINGS_KEY, writeSnapshot } from './db';
import { csvToIronLedger, isHistoryCsv } from './importers/csvHistory';
import { convertIronLedger, parseIronLedger, resolveImport, resolveRuns } from './importers/ironLedger';
import type { ImportResolution, IronLedgerImport, RunImportCounts } from './importers/ironLedger';
import type { LiftCycleDB, Settings } from './db';
import { accessoryTrimPlan, applyTrims, nextRun } from './cardioPlan';

export { DRAFT_KEY, getEquipment };
export * from './cardioPlan';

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
  baselines: Record<string, { load: number; reps: number; rir?: number } | null>;
  now: string;
  mesoId: string;
  /** Absent = commercial gym defaults. */
  equipment?: EquipmentProfile;
  /** Exercises from imported history, most-used first: the plan uses the user's usual variants. */
  preferred?: string[];
  /** Muscles to bring up (pre-filled from weaknesses in imported history, edited by the user). */
  priorities?: MuscleGroup[];
}

const tracksOf = (lifts: LiftState[]) =>
  Object.fromEntries(lifts.filter((l) => isMainLift(l.exerciseId)).map((l) => [l.exerciseId, l.track])) as Record<string, Track>;

export async function onboard(db: LiftCycleDB, input: OnboardInput): Promise<Mesocycle> {
  const goals = normaliseGoals(input.goals);
  const track = initialTrack(input.experienceMonths);
  const equipment = normaliseEquipment(input.equipment ?? getEquipment(null));
  const priorities = input.priorities ?? [];
  const profile: StoredProfile = {
    equipment,
    priorities,
    experienceMonths: input.experienceMonths,
    goals,
    daysPerWeek: input.daysPerWeek,
    bodyweight: input.bodyweight,
    createdAt: input.now,
    updatedAt: input.now,
    disclaimerAcceptedAt: input.now,
  };
  const lifts = baselineLifts(equipment).map((id) => initLiftState(id, track, input.baselines[id] ?? null, input.now, equipment));
  const meso = generateMesocycle({
    id: input.mesoId, index: 1, goals, daysPerWeek: input.daysPerWeek, liftTracks: tracksOf(lifts),
    defaultTrack: track, adjustments: EMPTY_ADJUSTMENTS, liftStates: lifts, now: input.now, equipment, preferred: input.preferred, priorities,
    sessionMinutes: (await getSettings(db)).sessionMinutes,
    hardLimit: (await getSettings(db)).hardSessionLimit,
    periodisation: (await getSettings(db)).periodisation,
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

export interface DayChoice { session: PlannedSession; done: boolean }

/** This week's sessions (the week of the lowest undone session), each flagged done or not. Empty when the cycle is finished. */
export function weekChoices(meso: Mesocycle, logs: LoggedSession[]): DayChoice[] {
  const next = nextPlannedSession(meso, logs);
  if (!next) return [];
  const done = new Set(logs.map((l) => l.plannedSessionId));
  return meso.sessions.filter((s) => s.week === next.week).map((session) => ({ session, done: done.has(session.id) }));
}

/** The session to do: the chosen undone one from this week, else the next undone session. */
export function pickSession(meso: Mesocycle, logs: LoggedSession[], chosenId: string | null): PlannedSession | null {
  const chosen = weekChoices(meso, logs).find((c) => !c.done && c.session.id === chosenId);
  return chosen ? chosen.session : nextPlannedSession(meso, logs);
}

/**
 * Lift state for each exercise. An exercise new to the program gets a default state; while a lift has
 * no data of its own (no baseline, no logged session) its first load is estimated from the user's
 * related lifts as they are now (`estimateFromRelated`), else it starts light as before. The estimate is
 * kept on `origin.seed` once the lift is saved, so merge replay reproduces it.
 */
export async function liftStatesFor(db: LiftCycleDB, ids: string[], now: string, eq?: EquipmentProfile): Promise<Map<string, LiftState>> {
  const [all, profile] = await Promise.all([db.lifts.toArray(), getProfile(db)]);
  const equipment = eq ?? getEquipment(profile);
  const byId = new Map(all.map((l) => [l.exerciseId, l]));
  const known = knownLifts(all, { bodyweight: profile?.bodyweight });
  const map = new Map<string, LiftState>();
  for (const id of ids) {
    const found = byId.get(id);
    const seed = !found || !hasOwnData(found) ? estimateFromRelated(id, known) : null;
    map.set(id, found ? seedLiftState(found, seed, equipment) : initLiftState(id, 'main', null, now, equipment, { seed }));
  }
  return map;
}

/**
 * Today's prescriptions for a session. Cardio changes nothing here unless the user set a weekly time budget, the
 * trim switch is on and the week is over budget: then accessories lose sets (`accessoryTrimPlan`; main lifts never).
 * `today` is the local day for the calendar week (default: the UTC date of `now`).
 */
export async function prescribeSession(
  db: LiftCycleDB, session: PlannedSession, opts: { lightDay?: boolean; daysOff?: number; now: string; today?: string },
): Promise<Prescription[]> {
  const eq = await loadEquipment(db);
  const states = await liftStatesFor(db, session.exercises.map((e) => e.exerciseId), opts.now, eq);
  const rx = session.exercises.map((e) => prescribe(e, states.get(e.exerciseId)!, { deload: session.deload, lightDay: opts.lightDay, daysOff: opts.daysOff }, eq));
  return applyTrims(session.id, rx, await accessoryTrimPlan(db, opts.today ?? opts.now.slice(0, 10)));
}

/** Today's prescription for one planned exercise (after its lift state changed mid-session, e.g. a starting weight was set). */
export async function prescribeExercise(
  db: LiftCycleDB, planned: PlannedExercise, opts: { deload?: boolean; lightDay?: boolean; daysOff?: number; now: string; equipment?: EquipmentProfile },
): Promise<Prescription> {
  const eq = opts.equipment ?? await loadEquipment(db);
  const state = (await liftStatesFor(db, [planned.exerciseId], opts.now, eq)).get(planned.exerciseId)!;
  return prescribe(planned, state, { deload: opts.deload, lightDay: opts.lightDay, daysOff: opts.daysOff }, eq);
}

export type StartingWeightResult =
  | { ok: true; state: LiftState }
  /** `confirm`: the value is implausibly high; call again with `confirmed: true` if the user says it is right. */
  | { ok: false; message: string; confirm?: boolean };

/**
 * "Set my starting weight" on the first encounter with an exercise: the user's own set (weight x reps)
 * becomes the lift's baseline, like a set entered at onboarding (flagged `origin.userSet`). It replaces
 * any estimate, seeds the e1RM, and from then on the strict caps apply (the lift has a baseline).
 * Sanity-checked first (`checkStartingWeight`): bad or absurd values are refused, and one far above the
 * related-lift estimate (or a plausible ceiling) needs `confirmed`. Refused once the exercise has logged
 * working sets: from then on its history decides.
 */
export async function setStartingWeight(
  db: LiftCycleDB, exerciseId: string, set: { load: number; reps: number }, now: string, opts: { confirmed?: boolean } = {},
): Promise<StartingWeightResult> {
  const logged = (await db.logs.toArray()).some((l) => l.sets.some((x) => x.exerciseId === exerciseId && !x.warmup));
  if (logged) return { ok: false, message: 'This exercise already has logged sets, so its history sets the weight.' };
  const [profile, all] = await Promise.all([getProfile(db), db.lifts.toArray()]);
  const eq = getEquipment(profile);
  const seed = isLoadable(exerciseId) ? estimateFromRelated(exerciseId, knownLifts(all, { bodyweight: profile?.bodyweight })) : null;
  const maxLoad = isLoadable(exerciseId) ? loadableLoads(exerciseId, eq).at(-1) : undefined;
  const check = checkStartingWeight(exerciseId, set, { seed, maxLoad });
  if (check.status === 'reject') return { ok: false, message: check.message };
  if (check.status === 'confirm' && !opts.confirmed) return { ok: false, message: check.message, confirm: true };
  const prev = all.find((l) => l.exerciseId === exerciseId);
  const track = prev?.origin?.track ?? prev?.track ?? 'main';
  const state = initLiftState(exerciseId, track, { load: set.load, reps: set.reps }, now, eq, { userSet: true });
  await db.lifts.put(state);
  return { ok: true, state };
}

/** Prescription for a swapped exercise, from the planned exercise it replaces and this session's options. */
export async function prescribeSwap(
  db: LiftCycleDB, planned: PlannedExercise, toId: string, opts: { deload?: boolean; lightDay?: boolean; daysOff?: number; now: string; session?: Pick<PlannedSession, 'zones'>; equipment?: EquipmentProfile },
): Promise<Prescription> {
  const eq = opts.equipment ?? await loadEquipment(db);
  const state = (await liftStatesFor(db, [toId], opts.now, eq)).get(toId)!;
  return prescribe(swapPlanned(planned, toId, opts.session), state, { deload: opts.deload, lightDay: opts.lightDay, daysOff: opts.daysOff }, eq);
}

export async function completeSession(db: LiftCycleDB, input: CompleteInput): Promise<LiftState[]> {
  return (await completeSessionSteps(db, input)).updated;
}

interface CompleteInput {
  id: string; meso: Mesocycle; session: PlannedSession; prescriptions: Prescription[];
  sets: LoggedSet[]; readiness?: number; lightDay?: boolean; daysOff?: number; now: string; clearDraftKey?: string;
  /** Swaps used in this session (planned id -> done id); today-only ones exist nowhere else. */
  swaps?: Record<string, string>;
  /** Quick workout: the ad hoc block and the equipment it was built for (loads were snapped with it). */
  adhoc?: AdhocInfo;
  equipment?: EquipmentProfile;
}

/** Save a finished session and return the new lift states plus the "Next time" step per exercise. */
async function completeSessionSteps(db: LiftCycleDB, input: CompleteInput): Promise<{ updated: LiftState[]; steps: NextStep[] }> {
  const profile = await getProfile(db);
  const eq = input.equipment ?? getEquipment(profile);
  const months = profile ? profile.experienceMonths + monthsSince(profile.createdAt, input.now) : 12;
  const states = await liftStatesFor(db, input.prescriptions.map((p) => p.exerciseId), input.now, eq);
  const updated = input.prescriptions.map((p) =>
    updateLiftState(states.get(p.exerciseId)!, p, input.sets.filter((s) => s.exerciseId === p.exerciseId), {
      // The first session back after a break holds: it neither progresses nor counts as a miss.
      date: input.now, experienceMonths: months, deload: input.session.deload || reentryFactor(input.daysOff) < 1,
    }, eq));
  const log: LoggedSession = {
    id: input.id, mesoId: input.meso.id, plannedSessionId: input.session.id, date: input.now,
    readiness: input.readiness, lightDay: input.lightDay || undefined,
    ...(reentryFactor(input.daysOff) < 1 ? { daysOff: input.daysOff } : {}), sets: input.sets, updatedAt: input.now,
    // Saved so merge replay reproduces this session: deload chosen on Today, swaps and equipment.
    deload: input.session.deload, equipment: eq,
    ...(input.swaps && Object.keys(input.swaps).length ? { swaps: { ...input.swaps } } : {}),
    ...(input.adhoc ? { adhoc: input.adhoc } : {}),
  };
  await db.transaction('rw', [db.logs, db.lifts, db.kv], async () => {
    await db.logs.put(log);
    await db.lifts.bulkPut(updated);
    if (input.clearDraftKey) await db.kv.delete(input.clearDraftKey);
  });
  const steps = input.prescriptions.flatMap((p, i) => {
    const step = nextStep(states.get(p.exerciseId)!, updated[i], p, eq);
    return step ? [step] : [];
  });
  return { updated, steps };
}

/** The persisted parts of an in-progress session that finishing needs. */
export interface SessionDraftRef {
  mesoId: string;
  session: PlannedSession;
  prescriptions: Prescription[];
  readiness: number;
  lightDay?: boolean;
  /** Days since the last lifting session (re-entry after a break lightens loads at 14+). */
  daysOff?: number;
  /** Exercise swaps made for today only (planned id -> done id). */
  swapsToday?: Record<string, string>;
  /** Swaps made in this session for the rest of the cycle (planned id -> done id). */
  swapsCycle?: Record<string, string>;
  /** Quick workout: its ad hoc block (`planned` is filled in when it is saved) and the equipment it was built for. */
  adhoc?: Omit<AdhocInfo, 'planned'>;
  equipment?: EquipmentProfile;
}

export type FinishResult = { ok: true; steps: NextStep[] } | { ok: false; message: string };

/**
 * Save a draft session to the cycle it was started in, and delete the draft in the same
 * transaction. If that cycle is no longer active the draft is kept and nothing is saved.
 */
export async function finishDraft(db: LiftCycleDB, draft: SessionDraftRef, input: { id: string; sets: LoggedSet[]; now: string }): Promise<FinishResult> {
  const meso = await getActiveMeso(db);
  if (!meso || meso.id !== draft.mesoId) {
    return { ok: false, message: 'This session belongs to a training cycle that is no longer active, so it was not saved. Your sets are kept as a draft; discard it to continue.' };
  }
  const { steps } = await completeSessionSteps(db, {
    id: input.id, meso, session: draft.session, prescriptions: draft.prescriptions, sets: input.sets,
    readiness: draft.readiness, lightDay: draft.lightDay, daysOff: draft.daysOff, now: input.now, clearDraftKey: DRAFT_KEY,
    swaps: { ...draft.swapsCycle, ...draft.swapsToday },
    ...(draft.adhoc ? { adhoc: { ...draft.adhoc, planned: draft.session.exercises, zones: draft.session.zones }, equipment: draft.equipment } : {}),
  });
  return { ok: true, steps };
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
  /** Set when the custom plan could not carry over and the app built the next cycle. */
  notice?: string;
}

export const TEMPLATE_FALLBACK_NOTICE = "Your custom plan didn't pass the safety checks, so the app built this plan instead. You can edit your plan in Plan settings.";

/** A custom plan that is well formed and passes the audit's hard rules, else null (the app's plan is used). */
function usableTemplate(t: CustomTemplate | undefined | null, input: GenerateInput): CustomTemplate | null {
  if (!t || !isValidTemplate(t)) return null;
  return auditTemplate(t, input).blockers.length ? null : t;
}

/**
 * Draft the end-of-cycle review. `skip` lists weakness evidence lines the user switched off: those
 * weaknesses are not acted on (their changes disappear) but are still reported.
 */
export async function draftReview(db: LiftCycleDB, opts: { goals?: Goals; now: string; nextId: string; skip?: string[]; appBuilt?: boolean }): Promise<ReviewDraft | null> {
  const prev = await getActiveMeso(db);
  const profile = await getProfile(db);
  if (!prev || !profile) return null;
  const goals = normaliseGoals(opts.goals ?? profile.goals);
  const logs = await getLogs(db, prev.id);
  const lifts = await db.lifts.toArray();
  const mainTracks = lifts.filter((l) => isMainLift(l.exerciseId)).map((l) => l.track);
  const novice = mainTracks.filter((t) => t === 'main').length < 3 && initialTrack(profile.experienceMonths) === 'novice';
  const weaknesses = detectWeaknesses({ meso: prev, logs, liftStates: lifts, goals, novice });
  const { meso: next, changes } = planNextCycle({
    prev, goals, daysPerWeek: profile.daysPerWeek, split: profile.split, defaultTrack: initialTrack(profile.experienceMonths),
    liftStates: lifts, weaknesses: weaknesses.filter((w) => !opts.skip?.includes(w.evidence)), id: opts.nextId, now: opts.now,
    equipment: getEquipment(profile),
    priorities: profile.priorities ?? [],
    sessionMinutes: (await getSettings(db)).sessionMinutes,
    hardLimit: (await getSettings(db)).hardSessionLimit,
    periodisation: (await getSettings(db)).periodisation,
  });
  // A custom plan carries over (the user's exercises; Auto fields re-run with the new cycle's progression), unless
  // the user lets the app build the next one. A plan chosen "At my next cycle" starts here.
  const template = profile.pendingTemplate ?? (!opts.appBuilt && prev.authoring === 'custom' ? prev.template : undefined);
  if (template) {
    const input = await planInput(db, next, { ...profile, goals }, next.id, opts.now);
    const gen = { ...input, index: next.index, blockPhase: next.blockPhase, adjustments: next.adjustments };
    const ok = usableTemplate(template, gen);
    if (ok) return { prev, weaknesses, changes, next: { ...generateFromTemplate(ok, gen), startE1rm: next.startE1rm } };
    return { prev, weaknesses, changes, next, notice: TEMPLATE_FALLBACK_NOTICE };
  }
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
    if (profile && (opts.goals || profile.pendingTemplate)) {
      const { pendingTemplate: _used, ...rest } = profile;
      await db.kv.put({ key: 'profile', value: { ...rest, ...(opts.goals ? { goals: normaliseGoals(opts.goals) } : {}), updatedAt: opts.now } });
    }
  });
}

/** Exercises in the active cycle's remaining sessions that the equipment cannot do. */
export async function impossibleInActive(db: LiftCycleDB, eq: EquipmentProfile): Promise<string[]> {
  const meso = await getActiveMeso(db);
  if (!meso) return [];
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const ids = meso.sessions.filter((s) => !done.has(s.id)).flatMap((s) => s.exercises.map((e) => e.exerciseId));
  const keep = new Set(meso.adjustments.keep ?? []);
  return [...new Set(ids)].filter((id) => !canDo(id, eq) && !keep.has(id));
}

/**
 * Replace an exercise in the active cycle's remaining sessions (not already logged) and remember the
 * swap so the next cycle keeps it. A session that already has `toId` just drops the old one.
 * `root` is the planned exercise `fromId` came from in this session (after A -> B, swapping B -> C has
 * root A). Future sessions are rewritten from whatever they hold now: B after an earlier A -> B cycle
 * swap, or still A after a today-only A -> B. `adjustments.swaps` keeps one entry keyed on the root.
 */
export async function swapForCycle(
  db: LiftCycleDB, fromId: string, toId: string, now: string, root: string = fromId, opts: { anyway?: boolean } = {},
): Promise<void> {
  const meso = await getActiveMeso(db);
  if (!meso) return;
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const olds = new Set([fromId, root]);
  const sessions = meso.sessions.map((s) => {
    if (done.has(s.id) || !s.exercises.some((e) => olds.has(e.exerciseId))) return s;
    const has = s.exercises.some((e) => e.exerciseId === toId);
    const exercises = has
      ? s.exercises.filter((e) => !olds.has(e.exerciseId))
      : s.exercises.map((e) => (olds.has(e.exerciseId) ? swapPlanned(e, toId, s) : e));
    // The new exercise takes its own place in the order (1.6+ plans; older plans keep their order). A custom
    // plan keeps the user's order.
    return meso.template ? { ...s, exercises } : reorderSession({ ...s, exercises }, meso.priorities);
  });
  const swaps = { ...meso.adjustments.swaps };
  if (fromId !== root) delete swaps[fromId];
  if (toId === root) delete swaps[root];
  else swaps[root] = toId;
  // "Use anyway" targets stay in the plan through rebuilds and next cycles; a target no swap points at any more is forgotten.
  const targets = new Set(Object.values(swaps));
  const keep = [...new Set([...(meso.adjustments.keep ?? []), ...(opts.anyway ? [toId] : [])])].filter((id) => targets.has(id));
  const { keep: _old, ...rest } = meso.adjustments;
  await db.mesocycles.put({ ...meso, sessions, adjustments: { ...rest, swaps, ...(keep.length ? { keep } : {}) }, updatedAt: now });
}

/**
 * "I have this": add what `exerciseId` needs to the equipment profile (nothing changes when it is already possible).
 * Returns the saved profile. Marks the plan stale like any equipment edit, so the user can rebuild.
 */
export async function addMissingEquipment(db: LiftCycleDB, exerciseId: string, now: string): Promise<EquipmentProfile> {
  const eq = await loadEquipment(db);
  const missing = missingFor(exerciseId, eq);
  if (!missing.length) return eq;
  const next = normaliseEquipment({ ...eq, available: [...new Set([...eq.available, ...missing])] });
  await updateEquipment(db, next, { now, swapActive: false });
  return next;
}

/**
 * Weekly sets per muscle for this session's week before and after a swap, by each exercise's own muscles.
 * `session` is the session on screen (it may already hold today's earlier swaps). A cycle swap also changes this
 * week's other unlogged sessions that hold `fromId` or its plan root. Only material changes (2+ sets) come back.
 */
export async function swapVolumeChanges(
  db: LiftCycleDB, session: PlannedSession, fromId: string, toId: string, scope: 'today' | 'cycle', root: string = fromId,
): Promise<VolumeChange[]> {
  const meso = await getActiveMeso(db);
  if (!meso || fromId === toId) return [];
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const sessions = meso.sessions.map((s) => (s.id === session.id ? session : s));
  const swaps = sessions.filter((s) => s.week === session.week && (s.id === session.id || (scope === 'cycle' && !done.has(s.id))))
    .flatMap((s) => [fromId, root].filter((id) => s.exercises.some((e) => e.exerciseId === id) && !s.exercises.some((e) => e.exerciseId === toId))
      .map((from) => ({ sessionId: s.id, from, to: toId })));
  return weekVolumeChange({ sessions }, session.week, swaps);
}

/**
 * What the swap would break in the plan's rules (computed order, rep zones, hinges, duplicates, caps,
 * priorities), in plain words. Same scope as `swapVolumeChanges`. `block`: safety caps (the swap is refused); `warn`: preferences (confirm first).
 */
export async function swapWarnings(
  db: LiftCycleDB, session: PlannedSession, fromId: string, toId: string, scope: 'today' | 'cycle', root: string = fromId,
): Promise<{ block: string[]; warn: string[] }> {
  const none = { block: [], warn: [] };
  const meso = await getActiveMeso(db);
  if (!meso || fromId === toId || !session.intent) return none;
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const olds = new Set([fromId, root]);
  const base = meso.sessions.map((s) => (s.id === session.id ? session : s));
  const sessions = base.map((s) => {
    if (!(s.id === session.id || (scope === 'cycle' && !done.has(s.id))) || !s.exercises.some((e) => olds.has(e.exerciseId))) return s;
    if (s.exercises.some((e) => e.exerciseId === toId)) return { ...s, exercises: s.exercises.filter((e) => !olds.has(e.exerciseId)) };
    return reorderSession({ ...s, exercises: s.exercises.map((e) => (olds.has(e.exerciseId) ? swapPlanned(e, toId, s) : e)) }, meso.priorities);
  });
  const profile = await getProfile(db);
  const settings = await getSettings(db);
  const found = auditSwap({ ...meso, sessions: base }, sessions, profileOf({ priorities: meso.priorities ?? [], sessionMinutes: settings.sessionMinutes, equipment: getEquipment(profile) }))
;
  // Safety caps block the swap; preferences (order, duplicates, region...) warn and ask to confirm.
  return {
    block: found.filter((f) => SAFETY_RULES.includes(f.rule)).map((f) => f.message),
    warn: found.filter((f) => !SAFETY_RULES.includes(f.rule)).map((f) => f.message),
  };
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
  await markPlanStale(db);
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

// ---- Read models for Today, Cycle, Progress and the session summary ----

export async function getAllLogs(db: LiftCycleDB): Promise<LoggedSession[]> {
  return (await db.logs.toArray()).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Whole days since the last logged session when that is long enough to lighten the next one
 * (`reentryFactor`), else undefined. Today and Plan both read this, so they show the same loads.
 */
export function daysOffFor(logs: LoggedSession[], now: string): number | undefined {
  if (!logs.length) return undefined;
  const last = logs.reduce((a, l) => (l.date > a ? l.date : a), logs[0].date);
  const days = Math.floor((Date.parse(now) - Date.parse(last)) / 86400000);
  return reentryFactor(days) < 1 ? days : undefined;
}

/**
 * Prescriptions for every session of a cycle with today's lift states (future weeks are estimates).
 * After a break only the next session is lighter, as on Today; the ones after it are back to normal.
 */
export async function prescribeCycle(db: LiftCycleDB, meso: Mesocycle, now: string, today: string = now.slice(0, 10)): Promise<Record<string, Prescription[]>> {
  const eq = await loadEquipment(db);
  const ids = [...new Set(meso.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))];
  const states = await liftStatesFor(db, ids, now, eq);
  const trims = await accessoryTrimPlan(db, today);
  const logs = await db.logs.toArray();
  const daysOff = daysOffFor(logs, now);
  const nextId = nextPlannedSession(meso, logs)?.id;
  return Object.fromEntries(meso.sessions.map((s) => [s.id, applyTrims(s.id, s.exercises.map((e) =>
    prescribe(e, states.get(e.exerciseId)!, { deload: s.deload, daysOff: s.id === nextId ? daysOff : undefined }, eq)), trims)]));
}

/** Heaviest working-set load last logged per exercise (for "+2.5" change markers). */
export function lastLoads(logs: LoggedSession[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of [...logs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const top: Record<string, number> = {};
    for (const s of l.sets) if (!s.warmup) top[s.exerciseId] = Math.max(top[s.exerciseId] ?? 0, s.load);
    Object.assign(out, top);
  }
  return out;
}

/** Best e1RM of a set list (working sets, RIR assumed 2 when not given). */
export function bestE1rm(sets: LoggedSet[]): number | null {
  let best: number | null = null;
  for (const s of sets) {
    if (s.warmup || s.override) continue;
    const e = estimate1RM(s.load, s.reps, s.rir ?? 2);
    if (e !== null && (best === null || e > best)) best = e;
  }
  return best;
}

export interface PR { exerciseId: string; kind: 'e1rm' | 'load'; value: number; previous: number }

/**
 * New bests in `sets` versus earlier logs: estimated max and heaviest working load per exercise.
 * Only exercises with earlier history count (a first session is a baseline, not a PR).
 */
export function findPRs(previous: LoggedSession[], sets: LoggedSet[]): PR[] {
  const out: PR[] = [];
  for (const id of [...new Set(sets.map((s) => s.exerciseId))]) {
    const before = previous.flatMap((l) => l.sets).filter((s) => s.exerciseId === id && !s.warmup);
    const now = sets.filter((s) => s.exerciseId === id && !s.warmup);
    if (!before.length || !now.length) continue;
    const e0 = bestE1rm(before);
    const e1 = bestE1rm(now);
    if (e0 !== null && e1 !== null && e1 > e0 + 1e-6) out.push({ exerciseId: id, kind: 'e1rm', value: e1, previous: e0 });
    const l0 = Math.max(...before.map((s) => s.load));
    const l1 = Math.max(...now.filter((s) => !s.override).map((s) => s.load), 0);
    if (l1 > l0 && l1 > 0) out.push({ exerciseId: id, kind: 'load', value: l1, previous: l0 });
  }
  return out;
}

/** Best results for the ranked lifts: the same best estimated max as `bestE1rm`, and most reps in a set of unloaded pull-ups. */
export function rankBests(logs: LoggedSession[]): RankBests {
  const out: RankBests = {};
  for (const id of RANKED_LIFTS) {
    const sets = logs.flatMap((l) => l.sets).filter((s) => s.exerciseId === id && !s.warmup);
    const best = id === 'pull_up' ? Math.max(0, ...sets.map((s) => s.reps)) : bestE1rm(sets);
    if (best) out[id] = best;
  }
  return out;
}

/** Strength ranks from the logs, or null until the user has given a bodyweight and a group to compare with. */
export function liftRanks(logs: LoggedSession[], profile: Pick<StoredProfile, 'bodyweight' | 'rankGroup'> | null): RankSummary | null {
  if (!profile?.bodyweight || (profile.rankGroup !== 'men' && profile.rankGroup !== 'women')) return null;
  return rankSummary(rankBests(logs), profile.rankGroup, profile.bodyweight);
}

export interface RankUp { lift: RankedLift | 'overall'; rank: Rank }

/** Ranks reached by the most recently saved log. A lift's first rank is a starting point, not a rank up. */
export function latestRankUps(logs: LoggedSession[], profile: Pick<StoredProfile, 'bodyweight' | 'rankGroup'> | null): RankUp[] {
  const last = logs.reduce<LoggedSession | undefined>((a, l) => (!a || l.updatedAt > a.updatedAt ? l : a), undefined);
  const now = liftRanks(logs, profile);
  const before = liftRanks(logs.filter((l) => l !== last), profile);
  if (!now || !before) return [];
  const up = (a: Rank | undefined, b: Rank | undefined) => !!a && !!b && RANKS.indexOf(b) > RANKS.indexOf(a);
  const out: RankUp[] = now.lifts.filter((l) => up(before.lifts.find((b) => b.lift === l.lift)?.rank, l.rank)).map(({ lift, rank }) => ({ lift, rank }));
  // A new lift can lift the average by itself, so the overall rank only counts as earned on the same lifts.
  if (now.overall && now.lifts.length === before.lifts.length && up(before.overall?.rank, now.overall.rank)) out.unshift({ lift: 'overall', rank: now.overall.rank });
  return out;
}

/** Ids of the logs that set a new best when they were done: `findPRs` for every log, in one pass. */
export function logsWithBests(logs: LoggedSession[]): Set<string> {
  const best = new Map<string, { e1rm: number | null; load: number }>();
  const out = new Set<string>();
  for (const l of [...logs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const work = l.sets.filter((s) => !s.warmup);
    for (const id of new Set(work.map((s) => s.exerciseId))) {
      const now = work.filter((s) => s.exerciseId === id);
      const e1rm = bestE1rm(now);
      const prev = best.get(id);
      const planned = Math.max(...now.filter((s) => !s.override).map((s) => s.load), 0);
      if (prev && ((prev.e1rm !== null && e1rm !== null && e1rm > prev.e1rm + 1e-6) || planned > prev.load)) out.add(l.id);
      best.set(id, {
        e1rm: prev?.e1rm != null ? Math.max(prev.e1rm, e1rm ?? 0) : e1rm,
        load: Math.max(prev?.load ?? 0, ...now.map((s) => s.load)),
      });
    }
  }
  return out;
}

/**
 * Hard sets per muscle per week over logs dated in [from, to): primary movers count 1, secondary
 * 0.5; sets with more than 4 reps left and warm-ups do not count.
 */
export function weeklySetsByMuscle(logs: LoggedSession[], from: string, to: string): Record<MuscleGroup, number> {
  const out = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
  const weeks = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / (7 * 86400000)));
  for (const l of logs) {
    if (l.date < from || l.date >= to) continue;
    for (const s of l.sets) {
      if (s.warmup || (s.rir !== undefined && s.rir > 4)) continue;
      if (!hasExercise(s.exerciseId)) continue; // a custom exercise whose record has not arrived yet
      for (const m of getExercise(s.exerciseId).muscles) if (m.group in out) out[m.group] += m.weight; // core is not tracked
    }
  }
  for (const g of ALL_GROUPS) out[g] = Math.round((out[g] / weeks) * 10) / 10;
  return out;
}

/** `weeklySetsByMuscle` over whole calendar days, [from, to) as YYYY-MM-DD; `dayOf` gives a log's local day. */
export function weeklySetsByDay(logs: LoggedSession[], from: string, to: string, dayOf: (iso: string) => string): Record<MuscleGroup, number> {
  return weeklySetsByMuscle(logs.map((l) => ({ ...l, date: dayOf(l.date) })), from, to);
}

/**
 * Weekly sets over the last `weeks` x 7 local days, ending on the day of the latest session so a break
 * from training doesn't blank the chart. Whole days: the time of day of a session never decides if it counts.
 */
export function latestSetsByMuscle(logs: LoggedSession[], weeks: number, dayOf: (iso: string) => string): Record<MuscleGroup, number> {
  const last = logs.reduce((a, l) => { const d = dayOf(l.date); return d > a ? d : a; }, '1970-01-01');
  const end = Date.parse(last) + 86400000;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return weeklySetsByDay(logs, day(end - weeks * 7 * 86400000), day(end), dayOf);
}

/** Weekly hard-set target band per muscle for the goals. */
export function setsTarget(goals: Goals): [number, number] {
  return blendParams(normaliseGoals(goals)).setsBand;
}

/** Delete a logged session and recompute lift states from the remaining logs. Returns the log for undo. */
export async function deleteLog(db: LiftCycleDB, id: string, now: string): Promise<LoggedSession | null> {
  const log = await db.logs.get(id);
  if (!log) return null;
  await db.logs.delete(id);
  await recomputeLifts(db, now);
  return log;
}

export async function restoreLog(db: LiftCycleDB, log: LoggedSession, now: string): Promise<void> {
  await db.logs.put(log);
  await recomputeLifts(db, now);
}

async function recomputeLifts(db: LiftCycleDB, now: string) {
  const [lifts, logs, mesos, profile] = await Promise.all([db.lifts.toArray(), db.logs.toArray(), db.mesocycles.toArray(), getProfile(db)]);
  const replayed = replayLiftStates(lifts, logs, mesos, profile).map((l, i) => (l === lifts[i] ? l : { ...l, updatedAt: now }));
  await db.lifts.bulkPut(replayed);
}

export async function updateProfile(db: LiftCycleDB, patch: Partial<Pick<StoredProfile, 'goals' | 'daysPerWeek' | 'bodyweight' | 'priorities' | 'rankGroup' | 'split'>>, now: string): Promise<StoredProfile | null> {
  const p = await getProfile(db);
  if (!p) return null;
  const next = { ...p, ...patch, goals: patch.goals ? normaliseGoals(patch.goals) : p.goals, updatedAt: now };
  if (!next.split) delete next.split; // the standard split is stored as no choice
  await db.kv.put({ key: 'profile', value: next });
  // A new split starts with the next cycle, so it does not ask for a rebuild (Rebuild plan still uses it).
  if (patch.goals || patch.daysPerWeek !== undefined || patch.priorities) await markPlanStale(db);
  return next;
}

// ---- Import from FitRPG / Iron Ledger ----

/** Parse and convert an Iron Ledger export for preview. Throws ImportError with a user-facing message. */
export function readIronLedger(text: string, now: string): IronLedgerImport {
  return convertIronLedger(isHistoryCsv(text) ? csvToIronLedger(text, now) : parseIronLedger(text), now);
}

/** What importing would do against the stored data, for the preview (updated / unchanged / skipped older). */
export async function previewIronLedgerAgainst(db: LiftCycleDB, imp: IronLedgerImport): Promise<ImportResolution['counts']> {
  return resolveImport(await readSnapshot(db), imp, new Date().toISOString()).counts;
}

/** What importing would do to run logs: new, updated by a newer export, unchanged, skipped (older than what is stored). */
export async function previewIronLedgerRuns(db: LiftCycleDB, imp: IronLedgerImport): Promise<RunImportCounts> {
  return resolveRuns(await db.runs.toArray(), imp.runs, new Date().toISOString()).counts;
}

/**
 * Merge imported history into local data (never replaces). Lift states are recomputed by the normal
 * replay, so imported history goes through the same caps and override rules as logged sessions.
 */
export async function applyIronLedger(db: LiftCycleDB, imp: IronLedgerImport, now: string): Promise<MergeSummary & { runs: RunImportCounts }> {
  const local = await readSnapshot(db);
  // Runs go straight to their own table: a runs-only file never touches lifting data, lift states or replay.
  const { runs, counts: runCounts } = resolveRuns(local.runs ?? [], imp.runs, now);
  if (!imp.meso) {
    if (runs.length) await db.runs.bulkPut(runs);
    return { added: 0, updated: 0, unchanged: 0, archivedPlans: 0, runs: runCounts };
  }
  // Per lift keep whichever origin is earlier (local baseline or imported first workout); replay then
  // runs every log, local and imported, from that origin. Local sessions before the import survive.
  const byId = new Map(local.lifts.map((l) => [l.exerciseId, l]));
  const lifts = imp.lifts.map((l) => {
    const mine = byId.get(l.exerciseId);
    const keepLocal = mine?.origin && mine.origin.at <= l.origin!.at;
    return { ...(keepLocal ? mine : l), updatedAt: now };
  });
  // Session by session: older sources never overwrite newer ones, and stored sets are never removed.
  const { logs, meso } = resolveImport(local, imp, now);
  const { result, summary } = mergeSnapshots(local, { profile: null, mesocycles: meso ? [meso] : [], logs, lifts, reviews: [], runs });
  await writeSnapshot(db, result);
  return { ...summary, runs: runCounts };
}

// ---- Equipment substitutions: explain and restore ----

export interface EquipmentSwap { from: string; to: string; missing: Equipment[] }

/** Exercises in the active cycle replaced because the equipment lacked something. */
export async function equipmentSwaps(db: LiftCycleDB): Promise<EquipmentSwap[]> {
  const meso = await getActiveMeso(db);
  if (!meso?.substitutions) return [];
  const eq = await loadEquipment(db);
  return Object.entries(meso.substitutions).map(([from, to]) => ({ from, to, missing: missingFor(from, eq) }));
}

/**
 * "I have this": add the missing equipment to the profile, then put back every substituted exercise
 * the equipment now allows in the active cycle's remaining sessions.
 */
export async function restoreEquipmentSwap(db: LiftCycleDB, fromId: string, now: string): Promise<string[]> {
  const profile = await getProfile(db);
  const meso = await getActiveMeso(db);
  if (!profile || !meso) return [];
  const eq0 = getEquipment(profile);
  const eq = normaliseEquipment({ ...eq0, available: [...new Set([...eq0.available, ...missingFor(fromId, eq0)])] });
  const done = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
  const acc = blendParams(normaliseGoals(meso.goals)).accReps;
  const restored: string[] = [];
  const substitutions = { ...meso.substitutions };
  for (const from of Object.keys(meso.substitutions ?? {})) {
    if (!canDo(from, eq)) continue;
    restored.push(from);
    delete substitutions[from];
  }
  const tag = (from: string) => `Equipment swap: replaces ${hasExercise(from) ? getExercise(from).name : 'an exercise'}`;
  const sessions = meso.sessions.map((s) => {
    if (done.has(s.id)) return s;
    const exercises = s.exercises.map((pe) => {
      const from = restored.find((f) => pe.reasons.includes(tag(f)));
      if (!from) return pe;
      const reasons = pe.reasons.filter((r) => r !== tag(from));
      if (isMainLift(from)) return { ...swapPlanned(pe, from, s), reasons };
      return { ...pe, exerciseId: from, scheme: 'dp' as const, repMin: acc[0], repMax: acc[1], reasons };
    });
    return { ...s, exercises };
  });
  await db.transaction('rw', [db.kv, db.mesocycles], async () => {
    await db.kv.put({ key: 'profile', value: { ...profile, equipment: eq, updatedAt: now } });
    await db.mesocycles.put({ ...meso, sessions, substitutions, equipmentSnapshot: eq, updatedAt: now });
  });
  return restored;
}

/**
 * Weaknesses in imported history (volume per muscle, balance, strength ratios, stalls), run before
 * the first cycle exists, and the muscles they suggest prioritising. Lift states come from the same
 * replay a real import uses, so the safety rules apply.
 */
export function weaknessesFromImport(imp: IronLedgerImport, goals: Partial<Goals>): { weaknesses: Weakness[]; priorities: MuscleGroup[] } {
  if (!imp.meso) return { weaknesses: [], priorities: [] };
  const empty = { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [] };
  const { result } = mergeSnapshots(empty, { ...empty, mesocycles: [imp.meso], logs: imp.logs, lifts: imp.lifts });
  const weaknesses = detectWeaknesses({ meso: imp.meso, logs: imp.logs, liftStates: result.lifts, goals: normaliseGoals(goals), novice: false });
  return { weaknesses, priorities: suggestedPriorities(weaknesses) };
}

// ---- Rebuild plan ----

export const PLAN_STALE_KEY = 'planStale';

/** Mark the plan as out of date after a settings change (goals, days, equipment, priorities). */
export async function markPlanStale(db: LiftCycleDB): Promise<void> {
  await db.kv.put({ key: PLAN_STALE_KEY, value: true });
}

export async function isPlanStale(db: LiftCycleDB): Promise<boolean> {
  return !!(await db.kv.get(PLAN_STALE_KEY))?.value;
}

/** Weaknesses from every logged cycle, imported history included, as priority suggestions. */
export async function detectedPriorities(db: LiftCycleDB): Promise<MuscleGroup[]> {
  const [mesos, logs, lifts, profile] = await Promise.all([db.mesocycles.toArray(), db.logs.toArray(), db.lifts.toArray(), getProfile(db)]);
  if (!profile) return [];
  const all: Weakness[] = [];
  for (const meso of mesos) {
    const ml = logs.filter((l) => l.mesoId === meso.id);
    if (ml.length < 2) continue;
    // Only what was logged: planned-but-not-done sessions are not evidence of missed training here.
    const done = new Set(ml.map((l) => l.plannedSessionId));
    const asLogged = { ...meso, sessions: meso.sessions.filter((s) => done.has(s.id)) };
    all.push(...detectWeaknesses({ meso: asLogged, logs: ml, liftStates: lifts, goals: profile.goals, novice: false }).filter((w) => w.type !== 'adherence'));
  }
  return suggestedPriorities(all.sort((a, b) => b.priority - a.priority));
}

export interface RebuildPreview {
  /** Set when the custom plan failed the safety checks and the app's plan is shown instead. */
  notice?: string;
  meso: Mesocycle;
  /** Week the rebuild starts from. */
  week: number;
  /** Whole week used for the before/after comparison (the next one when this week is part done). */
  compareWeek: number;
  before: Record<MuscleGroup, number>;
  after: Record<MuscleGroup, number>;
  added: string[];
  removed: string[];
  priorities: MuscleGroup[];
  /** The part-done week starts again in full as `week` (a later start was chosen with under half of it done). */
  repeats: boolean;
}

export type RebuildResult = { ok: true; preview: RebuildPreview } | { ok: false; reason: string };

/**
 * Regenerate the active cycle from today with the current profile (goals, days, equipment, priority
 * muscles; detected weaknesses when no priorities are set). Logged sessions and every lift state are
 * kept; only sessions not yet done are replaced, from the current week on, so the user keeps their
 * place in the cycle (and the deload stays at the end). Pure preview: nothing is saved.
 */
/** Unique per rebuild and device, so two devices rebuilding the same cycle never mint the same session ids. */
export function rebuildToken(now: string): string {
  const rand = globalThis.crypto?.randomUUID?.().slice(0, 6) ?? Math.random().toString(36).slice(2, 8);
  return `${now.replace(/\D/g, '').slice(0, 14)}${rand}`;
}

/** What Rebuild plan would generate the active cycle from: the current settings. */
export async function planInput(db: LiftCycleDB, meso: Mesocycle, profile: StoredProfile, id: string, now: string): Promise<GenerateInput> {
  const lifts = await db.lifts.toArray();
  const priorities = profile.priorities?.length ? profile.priorities : await detectedPriorities(db);
  return {
    id, index: meso.index, goals: normaliseGoals(profile.goals), daysPerWeek: profile.daysPerWeek, split: profile.split,
    liftTracks: tracksOf(lifts), defaultTrack: initialTrack(profile.experienceMonths), adjustments: meso.adjustments,
    blockPhase: meso.blockPhase, liftStates: lifts, now, equipment: getEquipment(profile), priorities,
    sessionMinutes: (await getSettings(db)).sessionMinutes,
    hardLimit: (await getSettings(db)).hardSessionLimit,
    periodisation: (await getSettings(db)).periodisation,
  };
}

export interface PlanQuality {
  explanation: PlanExplanation;
  sessionMinutes: number;
  /** The user chose to keep this shorter length ("accept less volume"). */
  accepted: boolean;
}

/**
 * The plan check for "Your plan explained" and Plan settings: the active cycle audited against the
 * spec's rules, why any muscle is below target (time, equipment, days), and the session length the
 * plan needs with the trade-off at the user's length.
 */
export async function planQuality(db: LiftCycleDB, now: string = new Date().toISOString()): Promise<PlanQuality | null> {
  const [meso, profile, settings] = await Promise.all([getActiveMeso(db), getProfile(db), getSettings(db)]);
  if (!meso || !profile || meso.source) return null;
  const input = await planInput(db, meso, profile, `${meso.id}-check`, now);
  return {
    explanation: explainPlan(meso, input, generateMesocycle),
    sessionMinutes: settings.sessionMinutes,
    accepted: settings.shortSessionOk === settings.sessionMinutes,
  };
}

/** Hard limit on: sessions never exceed the chosen length (cuts below the usual floors). Marks the plan for a rebuild. */
export async function setHardSessionLimit(db: LiftCycleDB, hard: boolean): Promise<void> {
  await saveSettings(db, { hardSessionLimit: hard || undefined });
  await markPlanStale(db);
}

/** Periodisation choice (absent = automatic from the goals). Marks the plan for a rebuild. */
export async function setPeriodisation(db: LiftCycleDB, p: Periodisation | undefined): Promise<void> {
  await saveSettings(db, { periodisation: p });
  await markPlanStale(db);
}

/** "Use 75 min": save the session length and mark the plan for a rebuild. "Keep 60": remember the choice. */
export async function chooseSessionLength(db: LiftCycleDB, choice: { use: number } | { keep: number }): Promise<void> {
  if ('use' in choice) {
    await saveSettings(db, { sessionMinutes: choice.use, shortSessionOk: undefined });
    await markPlanStale(db);
  } else {
    await saveSettings(db, { shortSessionOk: choice.keep });
  }
}

/**
 * `template`: rebuild from this custom plan (null: back to the app's generator). Absent: the cycle's own
 * authoring (a custom cycle regenerates from its template, never from the app generator).
 *
 * `startsOn`: the Monday to start from, null = this week, absent = keep the plan's own start. A later start always
 * begins with a whole week: a part-done week starts again if under half of it is done, else the plan moves on to the next.
 */
export async function previewRebuild(db: LiftCycleDB, now: string, token: string = rebuildToken(now), opts: { template?: CustomTemplate | null; startsOn?: string | null } = {}): Promise<RebuildResult> {
  if (await db.kv.get(DRAFT_KEY)) {
    return { ok: false, reason: "A session is in progress. Finish or discard it first, so its sets aren't saved against a plan that changed under them." };
  }
  const [meso, profile] = await Promise.all([getActiveMeso(db), getProfile(db)]);
  if (!meso || !profile) return { ok: false, reason: 'There is no active plan to rebuild.' };
  const logs = await getLogs(db, meso.id);
  const done = new Set(logs.map((l) => l.plannedSessionId));
  const next = nextPlannedSession(meso, logs);
  if (!next) return { ok: false, reason: 'This cycle is finished. Start your review for the next one.' };
  const week = next.week;
  const k = (meso.rebuilds ?? 0) + 1;
  const input = await planInput(db, meso, profile, `${meso.id}-r${k}-${token}`, now);
  const { priorities = [] } = input;
  const wanted = opts.template !== undefined ? opts.template : meso.template ?? null;
  const template = usableTemplate(wanted, input);
  const notice = wanted && !template ? TEMPLATE_FALLBACK_NOTICE : undefined;
  const generated = template ? generateFromTemplate(template, input) : generateMesocycle(input);
  const shift = meso.repeatedWeeks ?? 0;
  const fresh = shift ? { ...generated, weeks: generated.weeks + shift, sessions: generated.sessions.map((s) => ({ ...s, week: s.week + shift })) } : generated;
  const kept = meso.sessions.filter((s) => done.has(s.id));
  const replaced = meso.sessions.filter((s) => !done.has(s.id));
  // From the current week on; in the current week only as many new days as are still to do.
  const doneThisWeek = kept.filter((s) => s.week === week).length;
  const fromWhole = !!opts.startsOn && doneThisWeek > 0;
  const repeats = fromWhole && doneThisWeek * 2 < meso.sessions.filter((s) => s.week === week).length;
  const movesOn = fromWhole && !repeats && fresh.sessions.some((s) => s.week > week);
  const added = repeats
    ? fresh.sessions.filter((s) => s.week >= week).map((s) => ({ ...s, week: s.week + 1 }))
    : fresh.sessions.filter((s) => s.week > week || (!movesOn && s.week === week && s.day > doneThisWeek));
  // Every cycle ends with a deload. If the rebuilt cycle is shorter and the user is already at or past
  // its deload week, carry the deload over to the next free week (this week if nothing is done yet).
  const deloadSource = fresh.sessions.some((s) => s.deload) ? fresh.sessions.filter((s) => s.deload) : replaced.filter((s) => s.deload);
  if (deloadSource.length && !added.some((s) => s.deload) && template?.deload !== 'off') {
    const dw = doneThisWeek === 0 && !added.some((s) => s.week === week) ? week : Math.max(week, ...added.map((s) => s.week)) + 1;
    const first = deloadSource[0].week;
    for (const s of deloadSource.filter((x) => x.week === first)) added.push({ ...s, id: `${fresh.id}-w${dw}d${s.day}`, week: dw });
  }
  const sessions = [...kept, ...added].sort((a, b) => a.week - b.week || a.day - b.day);
  const rebuilt: Mesocycle = {
    ...meso, model: fresh.model, blockPhase: fresh.blockPhase, weeks: Math.max(fresh.weeks, week, ...sessions.map((s) => s.week)), sessions,
    goals: fresh.goals, equipmentSnapshot: fresh.equipmentSnapshot, substitutions: fresh.substitutions, dropped: fresh.dropped,
    priorities, rebuilds: k, retired: [...(meso.retired ?? []), ...replaced], engineVersion: fresh.engineVersion, updatedAt: now,
  };
  if (repeats) rebuilt.repeatedWeeks = shift + 1;
  if (opts.startsOn) rebuilt.startsOn = mondayOf(opts.startsOn); else if (opts.startsOn === null) delete rebuilt.startsOn;
  if (template) { rebuilt.authoring = 'custom'; rebuilt.template = template; } else { delete rebuilt.authoring; delete rebuilt.template; }
  // Compare a whole week: this one if nothing is done in it yet, else the next (not the deload).
  const lastWork = Math.max(...rebuilt.sessions.filter((s) => !s.deload).map((s) => s.week));
  const compareWeek = repeats ? week + 1 : doneThisWeek === 0 || week >= lastWork ? week : week + 1;
  const ids = (m: Pick<Mesocycle, 'sessions'>, w: number) => new Set(m.sessions.filter((s) => s.week === w).flatMap((s) => s.exercises.map((e) => e.exerciseId)));
  const beforeIds = ids(meso, repeats ? week : compareWeek);
  const afterIds = ids(rebuilt, compareWeek);
  return {
    ok: true,
    preview: {
      meso: rebuilt, week: repeats || movesOn ? week + 1 : week, repeats, compareWeek, before: weekVolume(meso, repeats ? week : compareWeek), after: weekVolume(rebuilt, compareWeek), priorities,
      added: [...afterIds].filter((id) => !beforeIds.has(id)), removed: [...beforeIds].filter((id) => !afterIds.has(id)),
      ...(notice ? { notice } : {}),
    },
  };
}

/** Save a previewed rebuild (re-checks the draft) and clear the "settings changed" prompt. */
export async function applyRebuild(db: LiftCycleDB, preview: RebuildPreview): Promise<RebuildResult> {
  if (await db.kv.get(DRAFT_KEY)) return { ok: false, reason: 'A session is in progress. Finish or discard it first.' };
  await db.transaction('rw', [db.mesocycles, db.kv], async () => {
    await db.mesocycles.put(preview.meso);
    await db.kv.delete(PLAN_STALE_KEY);
  });
  return { ok: true, preview };
}

/** Change when the active plan starts (a Monday; null = this week). Sessions, logs and lift states stay as they are. */
export async function setPlanStart(db: LiftCycleDB, startsOn: string | null, now: string): Promise<void> {
  await db.transaction('rw', db.mesocycles, async () => {
    const meso = await getActiveMeso(db);
    if (!meso) return;
    const { startsOn: _old, ...rest } = meso;
    await db.mesocycles.put({ ...rest, ...(startsOn ? { startsOn: mondayOf(startsOn) } : {}), updatedAt: now });
  });
}

// ---- Fill in earlier days from imported history ----

export interface BackfillPreview {
  week: number;
  weekStart: string;
  /** Undone days before a done day, each with the imported workout it would use (null = none fits). */
  days: BackfillMatch[];
  /** Imported workouts of this week not yet linked, for "pick a different workout". */
  candidates: LoggedSession[];
}

export type BackfillResult = { ok: true; preview: BackfillPreview } | { ok: false; reason: string };

/** What "Fill in earlier days" would do. Pure read: nothing is saved. */
export async function previewBackfill(db: LiftCycleDB, now: string): Promise<BackfillResult> {
  const meso = await getActiveMeso(db);
  if (!meso) return { ok: false, reason: 'There is no active plan.' };
  const all = await db.logs.toArray();
  const logs = all.filter((l) => l.mesoId === meso.id);
  const week = currentWeek(meso, logs);
  const gaps = gapSessions(meso, logs);
  if (week === null || !gaps.length) return { ok: false, reason: 'There are no earlier days to fill in this week.' };
  const weekStart = weekStartIso(meso, logs, now);
  const candidates = backfillCandidates(all, meso, weekStart, now);
  const days = matchBackfill(gaps, candidates);
  if (!days.some((d) => d.log)) {
    return { ok: false, reason: 'No imported workouts from this week match the days you have not done. Nothing was changed.' };
  }
  return { ok: true, preview: { week, weekStart, days, candidates } };
}

/**
 * Mark planned days done by imported workouts. Writes sets-free marker logs only, so lift states are
 * not touched (the import already seeded them). Idempotent: a day already done or a workout already
 * used is skipped. Returns how many days were filled.
 */
export async function applyBackfill(db: LiftCycleDB, links: { sessionId: string; logId: string }[], now: string): Promise<number> {
  if (await db.kv.get(DRAFT_KEY)) return 0;
  return db.transaction('rw', [db.logs, db.mesocycles], async () => {
    const meso = await getActiveMeso(db);
    if (!meso) return 0;
    const all = await db.logs.toArray();
    const done = new Set(all.filter((l) => l.mesoId === meso.id).map((l) => l.plannedSessionId));
    const used = new Set(all.filter((l) => l.source === BACKFILL_SOURCE).map((l) => l.backfillOf));
    const markers: LoggedSession[] = [];
    for (const { sessionId, logId } of links) {
      const session = meso.sessions.find((s) => s.id === sessionId);
      const imported = all.find((l) => l.id === logId);
      if (!session || !imported || imported.source === BACKFILL_SOURCE || imported.mesoId === meso.id) continue;
      if (done.has(session.id) || used.has(imported.id)) continue;
      done.add(session.id);
      used.add(imported.id);
      markers.push(backfillMarker(meso, session, imported, now));
    }
    await db.logs.bulkPut(markers);
    return markers.length;
  });
}

/** How many earlier days could be filled in, and how many unlinked imported workouts exist this week. */
export async function backfillOffer(db: LiftCycleDB, now: string): Promise<{ gaps: number; workouts: number }> {
  const meso = await getActiveMeso(db);
  if (!meso) return { gaps: 0, workouts: 0 };
  const all = await db.logs.toArray();
  const logs = all.filter((l) => l.mesoId === meso.id);
  const gaps = gapSessions(meso, logs).length;
  if (!gaps) return { gaps: 0, workouts: 0 };
  return { gaps, workouts: backfillCandidates(all, meso, weekStartIso(meso, logs, now), now).length };
}

// ---- Cardio (runs, incline walks, rides; Couch-to-5K). Stored in their own tables and never read by any lifting code path. ----

/** All cardio logs (every modality), newest first. */
export async function listRuns(db: LiftCycleDB): Promise<RunLog[]> {
  return (await db.runs.toArray()).sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
}

/** The Couch-to-5K cardio cycle (fixed id), or null before the user has any Couch-to-5K state. */
export async function getC25kCycle(db: LiftCycleDB): Promise<CardioCycle | null> {
  return (await db.cardioCycles.get(LEGACY_C25K_CYCLE_ID)) ?? null;
}

/** All cardio cycles. */
export async function listCardioCycles(db: LiftCycleDB): Promise<CardioCycle[]> {
  return db.cardioCycles.toArray();
}

/** The Couch-to-5K cycle, created on first use (a first program run or a skip) with the profile's old cursor, if any. */
async function ensureC25kCycle(db: LiftCycleDB, now: string): Promise<CardioCycle> {
  const have = await getC25kCycle(db);
  if (have) return have;
  const cycle = buildC25kCycle({ at: now, cursor: (await getProfile(db))?.runPlan?.cursor });
  await db.cardioCycles.put(cycle);
  return cycle;
}

/**
 * The run schedule and program position (defaults when never set). The schedule lives on the profile; the
 * skip/repeat cursor on the Couch-to-5K cycle (v6), falling back to the profile's `runPlan.cursor` before it exists.
 */
export async function getRunPlan(db: LiftCycleDB): Promise<RunPlan> {
  const [profile, cycle] = await Promise.all([getProfile(db), getC25kCycle(db)]);
  const plan = normaliseRunPlan(profile?.runPlan);
  if (!cycle) return plan;
  const { cursor: _old, ...schedule } = plan;
  return cycle.cursor ? { ...schedule, cursor: cycle.cursor } : schedule;
}

/**
 * Save the run schedule (on the profile, so backups carry it) and the cursor (on the Couch-to-5K cycle; written only
 * when it changes, so editing the schedule never bumps the cycle). Returns null before onboarding.
 */
export async function saveRunPlan(db: LiftCycleDB, plan: RunPlan, now: string): Promise<RunPlan | null> {
  const p = await getProfile(db);
  if (!p) return null;
  const runPlan = normaliseRunPlan(plan);
  const { cursor, ...schedule } = runPlan;
  const cycle = cursor ? await ensureC25kCycle(db, now) : await getC25kCycle(db);
  if (cycle && JSON.stringify(cycle.cursor ?? null) !== JSON.stringify(cursor ?? null)) {
    const next: CardioCycle = { ...cycle, updatedAt: now };
    if (cursor) next.cursor = cursor; else delete next.cursor;
    await db.cardioCycles.put(next);
  }
  // The profile keeps only the schedule once the cycle holds the cursor.
  await db.kv.put({ key: 'profile', value: { ...p, runPlan: cycle ? schedule : runPlan, updatedAt: now } });
  return runPlan;
}

async function moveRunCursor(db: LiftCycleDB, to: (next: RunProgramRef, perWeek: number) => RunProgramRef, now: string): Promise<RunProgramRef> {
  const plan = await getRunPlan(db);
  const ref = to(await nextRun(db), plan.runsPerWeek);
  await saveRunPlan(db, { ...plan, cursor: { ref, at: now } }, now);
  return ref;
}

/** Skip the next program run: the one after it becomes next. Nothing is logged; the skipped run just doesn't happen. */
export const skipRun = (db: LiftCycleDB, now: string) => moveRunCursor(db, (r, n) => advanceRun(r, n), now);

/** Repeat a week: back to run 1 of the week just finished (or the week in progress). Logged runs stay. */
export const repeatRunWeek = (db: LiftCycleDB, now: string) => moveRunCursor(db, (r) => repeatWeekRef(r), now);

export type RunSaveResult = { ok: true; run: RunLog } | { ok: false; message: string };

/**
 * Validate and save (insert or update) a cardio log. `updatedAt` is set to `now` so merges keep the newest edit.
 * Runs keep their interval structure; a program run is linked to its Couch-to-5K cycle session. Incline walks and
 * rides get one continuous block of their duration and never carry a program run.
 */
export async function saveRun(db: LiftCycleDB, input: Omit<RunLog, 'updatedAt'>, now: string): Promise<RunSaveResult> {
  if (input.modality !== undefined && !(CARDIO_MODALITIES as readonly string[]).includes(input.modality)) return { ok: false, message: 'Pick running, incline walk or cycling.' };
  const running = (input.modality ?? 'run') === 'run';
  let run = input;
  if (running) {
    const err = structureError(run.structure);
    if (err) return { ok: false, message: err };
  }
  if (!Number.isFinite(run.durationSecs) || run.durationSecs <= 0 || run.durationSecs > 24 * 3600) return { ok: false, message: running ? 'Enter how long the run took.' : 'Enter how long the session took.' };
  if (!running) {
    const { planned: _p, mixed: _m, ...rest } = run;
    run = { ...rest, structure: continuousStructure(run.durationSecs) };
  }
  if (run.modality !== 'incline-walk' && run.inclinePct !== undefined) { const { inclinePct: _i, ...rest } = run; run = rest; }
  if (run.inclinePct !== undefined && !(Number.isFinite(run.inclinePct) && run.inclinePct >= 0 && run.inclinePct <= 40)) return { ok: false, message: 'Incline is from 0 to 40%.' };
  if (run.distanceKm !== undefined && !(run.distanceKm > 0 && run.distanceKm < 200)) return { ok: false, message: 'Distance must be more than 0 km.' };
  if (run.rpe !== undefined && !(Number.isInteger(run.rpe) && run.rpe >= 1 && run.rpe <= 10)) return { ok: false, message: 'Effort (RPE) is from 1 to 10.' };
  if (Number.isNaN(Date.parse(run.date))) return { ok: false, message: 'Pick a date.' };
  const notes = run.notes?.trim() || undefined;
  let saved: RunLog = { ...run, notes, updatedAt: now };
  if (notes === undefined) delete saved.notes;
  if (saved.planned && running) saved = linkToCycle(saved, c25kView(await ensureC25kCycle(db, now), (await getRunPlan(db)).runsPerWeek));
  else if (saved.cycleId && saved.cycleId !== LEGACY_C25K_CYCLE_ID) {
    // A session of another cardio cycle keeps its plan reference while that session exists (current or retired).
    const c = await db.cardioCycles.get(saved.cycleId);
    const known = !!c && !!saved.plannedSessionId && [...c.sessions, ...(c.retired ?? [])].some((s) => s.id === saved.plannedSessionId);
    if (!known) saved = linkToCycle(saved, null);
  } else saved = linkToCycle(saved, null);
  await db.runs.put(saved);
  return { ok: true, run: saved };
}

export type RunLinkResult = { ok: true; changed: RunLog[]; before: RunLog[] } | { ok: false; message: string };

/**
 * "Link to program run": set (or with `null` clear) the Couch-to-5K week and run of a log. Imported logs keep their
 * `sourceUpdatedAt`, and a newer re-import keeps the link (`resolveRuns`). A later log that holds the position moves on
 * to the next one. The next run is derived from the links, so there is nothing else to repair. Idempotent.
 * `before` holds the previous versions for undo.
 */
export async function linkRunToProgram(db: LiftCycleDB, id: string, ref: RunProgramRef | null, now: string): Promise<RunLinkResult> {
  const all = await db.runs.toArray();
  const plan = planLink(all, id, ref, now);
  if (!plan.ok) return plan;
  if (!plan.changes.length) return { ok: true, changed: [], before: [] };
  const raw = ref ? await ensureC25kCycle(db, now) : await getC25kCycle(db);
  const cycle = raw ? c25kView(raw, (await getRunPlan(db)).runsPerWeek) : null;
  const changed = plan.changes.map((c) => linkToCycle(c, cycle));
  const before = all.filter((r) => changed.some((c) => c.id === r.id));
  await db.runs.bulkPut(changed);
  return { ok: true, changed, before };
}

/** An unlinked imported run that looks like the next program run, to offer with one tap (never applied by itself). */
export async function suggestRunLink(db: LiftCycleDB, skip: ReadonlySet<string> = new Set()) {
  return suggestLink(await db.runs.toArray(), (await getRunPlan(db)).cursor, skip);
}

/** Delete a run log. Returns it for undo. */
export async function deleteRun(db: LiftCycleDB, id: string): Promise<RunLog | null> {
  const run = await db.runs.get(id);
  if (!run) return null;
  await db.runs.delete(id);
  return run;
}

export async function restoreRun(db: LiftCycleDB, run: RunLog): Promise<void> {
  await db.runs.put(run);
}

/** An in-progress run: what is being run and the timestamp clock (null until Start). */
export interface RunDraft {
  id: string;
  planned?: RunProgramRef;
  structure: RunStructure;
  /** The cardio cycle session this draft follows (set when started from the prescription), kept on the saved log. */
  cycleId?: string;
  plannedSessionId?: string;
  sessionType?: CardioSessionType;
  /** Absent means a run. */
  modality?: CardioModality;
  /** The prescribed segments (general sessions); the timer runs `structure`, made from them. */
  plan?: Segment[];
  targetRpe?: number;
  clock: RunClock | null;
  /** ISO time the run was started (the log's date). */
  startedIso?: string;
  /** Stopped (or finished): the clock is frozen and the summary is showing. */
  ended?: boolean;
}

export async function getRunDraft(db: LiftCycleDB): Promise<RunDraft | null> {
  const d = (await db.kv.get(RUN_DRAFT_KEY))?.value as RunDraft | undefined;
  return d && d.structure && Array.isArray(d.structure.blocks) ? d : null;
}

export async function setRunDraft(db: LiftCycleDB, d: RunDraft): Promise<void> {
  await db.kv.put({ key: RUN_DRAFT_KEY, value: d });
}

export async function clearRunDraft(db: LiftCycleDB): Promise<void> {
  await db.kv.delete(RUN_DRAFT_KEY);
}
export * from './custom';

/** Fix sets and/or the rep range of one exercise on the active cycle's sessions not yet done. */
export async function setExerciseOverride(
  db: LiftCycleDB, exerciseId: string, o: ExerciseOverride, now: string,
): Promise<{ ok: true; changed: number } | { ok: false; reason: string }> {
  if (await db.kv.get(DRAFT_KEY)) return { ok: false, reason: 'A session is in progress. Finish or discard it first.' };
  const meso = await getActiveMeso(db);
  if (!meso) return { ok: false, reason: 'There is no active plan.' };
  const logs = (await db.logs.toArray()).filter((l) => l.mesoId === meso.id);
  const r = applyExerciseOverride(meso, logs, exerciseId, o, now);
  if (!r.ok) return r;
  await db.mesocycles.put(r.meso);
  return { ok: true, changed: r.changed };
}
