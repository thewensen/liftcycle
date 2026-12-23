// Services for custom plans, custom exercises, saved locations and the Quick workout (spec 2 and 3).
import {
  auditTemplate, blankTemplate, buildQuickSession, getExercise, hasExercise, historyPreference, initialTrack,
  isAdhocId, isCustomId, normaliseGoals, pickedSession, prescribe, sanitiseEquipment, setCustomExercises, templateExerciseIds, templateFromMeso,
  ADHOC_PREFIX,
} from '../engine';
import type {
  AdhocInfo, CustomExercise, CustomTemplate, EquipmentProfile, LoggedSession, MuscleGroup, PlannedExercise, PlannedSession, Prescription,
  QuickFocus, QuickResult, SavedLocation, SessionZones, TemplateCheck, TemplateDayType,
} from '../engine';
import { getEquipment } from './backup';
import type { StoredProfile } from './backup';
import { DRAFT_KEY } from './db';
import type { LiftCycleDB } from './db';
import {
  applyRebuild, detectedPriorities, getActiveMeso, getLogs, getProfile, getSettings, liftStatesFor, nextPlannedSession, planInput, previewRebuild,
  weeklySetsByDay,
} from './app';
import type { RebuildResult, SessionDraftRef } from './app';

// ---------------------------------------------------------------- custom exercises

/** Register the stored custom exercises with the engine (boot, and after any change or sync). */
export async function loadCustomExercises(db: LiftCycleDB): Promise<CustomExercise[]> {
  const list = await db.customExercises.toArray();
  setCustomExercises(list);
  return list;
}

export async function listCustomExercises(db: LiftCycleDB, opts: { archived?: boolean } = {}): Promise<CustomExercise[]> {
  const list = await loadCustomExercises(db);
  return list.filter((c) => opts.archived || !c.archived).sort((a, b) => a.name.localeCompare(b.name));
}

export type CustomExerciseInput = Pick<CustomExercise, 'name' | 'primary' | 'loadType' | 'equipment' | 'pattern'> & Partial<Pick<CustomExercise, 'secondary' | 'note'>>;
export type SaveCustomResult = { ok: true; exercise: CustomExercise } | { ok: false; message: string };

/** Create or edit a custom exercise. `id` must start with `x_` (the caller mints it). Accessory-only. */
export async function saveCustomExercise(db: LiftCycleDB, id: string, input: CustomExerciseInput, now: string): Promise<SaveCustomResult> {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (!isCustomId(id)) return { ok: false, message: 'Invalid exercise id.' };
  if (!name) return { ok: false, message: 'Give it a name' };
  if (name.length > 60) return { ok: false, message: 'Use 60 characters or fewer' };
  const prev = await db.customExercises.get(id);
  const exercise: CustomExercise = {
    id, name, primary: input.primary, loadType: input.loadType, pattern: input.pattern,
    equipment: [...new Set(input.equipment)],
    ...(input.secondary?.length ? { secondary: input.secondary.filter((g) => g !== input.primary) } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(prev?.archived ? { archived: true } : {}),
    updatedAt: now,
  };
  await db.customExercises.put(exercise);
  await loadCustomExercises(db);
  return { ok: true, exercise };
}

/** Is a custom exercise used by a plan, a draft, a log or a lift state? */
export async function customInUse(db: LiftCycleDB, id: string): Promise<boolean> {
  const [mesos, logs, lift, profile] = await Promise.all([db.mesocycles.toArray(), db.logs.toArray(), db.lifts.get(id), getProfile(db)]);
  if (lift) return true;
  if (logs.some((l) => l.sets.some((s) => s.exerciseId === id) || l.adhoc?.planned.some((e) => e.exerciseId === id))) return true;
  const inTemplate = (t?: CustomTemplate) => !!t && templateExerciseIds(t).includes(id);
  if (inTemplate(profile?.customTemplateDraft) || inTemplate(profile?.pendingTemplate)) return true;
  return mesos.some((m) => inTemplate(m.template) || [...m.sessions, ...(m.retired ?? [])].some((s) => s.exercises.some((e) => e.exerciseId === id))
    || Object.values(m.adjustments.swaps).includes(id));
}

/** Delete a custom exercise; one that is in use is archived instead (hidden from pickers, kept for history). */
export async function deleteCustomExercise(db: LiftCycleDB, id: string, now: string): Promise<'deleted' | 'archived'> {
  const c = await db.customExercises.get(id);
  if (!c) return 'deleted';
  if (await customInUse(db, id)) {
    await db.customExercises.put({ ...c, archived: true, updatedAt: now });
    await loadCustomExercises(db);
    return 'archived';
  }
  await db.customExercises.delete(id);
  await loadCustomExercises(db);
  return 'deleted';
}

/** Custom exercises the pickers offer (not archived). */
export const pickableCustomIds = (list: CustomExercise[]) => list.filter((c) => !c.archived).map((c) => c.id);

// ---------------------------------------------------------------- saved locations

export async function listLocations(db: LiftCycleDB): Promise<SavedLocation[]> {
  return (await db.locations.toArray()).sort((a, b) => a.name.localeCompare(b.name));
}

export type SaveLocationResult = { ok: true; location: SavedLocation } | { ok: false; message: string };

export async function saveLocation(db: LiftCycleDB, id: string, name: string, equipment: EquipmentProfile, now: string): Promise<SaveLocationResult> {
  const n = name.trim();
  if (!n) return { ok: false, message: 'Give it a name' };
  if (n.length > 40) return { ok: false, message: 'Use 40 characters or fewer' };
  const location: SavedLocation = { id, name: n, equipment: sanitiseEquipment(equipment), updatedAt: now };
  await db.locations.put(location);
  return { ok: true, location };
}

export async function deleteLocation(db: LiftCycleDB, id: string): Promise<void> {
  await db.locations.delete(id);
}

/** Equipment for a Quick workout: the usual profile's dumbbells, plates and bars, with only `available` changed. */
export function temporaryEquipment(usual: EquipmentProfile, available: EquipmentProfile['available']): EquipmentProfile {
  return sanitiseEquipment({ ...usual, gymType: 'custom', available: [...new Set([...available, 'bodyweight' as const])] });
}

// ---------------------------------------------------------------- custom plan

/** The template the builder starts from: the app's plan (week 1, all Auto) or blank days of the given types. */
export async function startTemplate(db: LiftCycleDB, from: 'app' | 'blank', types: TemplateDayType[], ids: (i: number) => string): Promise<CustomTemplate | null> {
  const meso = await getActiveMeso(db);
  if (!meso) return null;
  if (from === 'app') return meso.template ? { ...meso.template } : templateFromMeso(meso, ids);
  return blankTemplate(types, meso.weeks, ids);
}

/** Autosave the builder's draft (kept on the profile, so it syncs). null clears it. */
export async function saveTemplateDraft(db: LiftCycleDB, t: CustomTemplate | null, now: string): Promise<void> {
  const profile = await getProfile(db);
  if (!profile) return;
  const { customTemplateDraft: _old, ...rest } = profile;
  await db.kv.put({ key: 'profile', value: { ...rest, ...(t ? { customTemplateDraft: t } : {}), updatedAt: now } satisfies StoredProfile });
}

/** Check a template against the safety caps (blockers) and the app's other rules (warnings). */
export async function checkTemplate(db: LiftCycleDB, t: CustomTemplate, now: string): Promise<TemplateCheck | null> {
  const [meso, profile] = await Promise.all([getActiveMeso(db), getProfile(db)]);
  if (!meso || !profile) return null;
  await loadCustomExercises(db);
  return auditTemplate(t, await planInput(db, meso, profile, `${meso.id}-check`, now));
}

export type ApplyCustomResult = { ok: true; when: 'now' | 'next' } | { ok: false; reason: string };

/**
 * Start a custom plan. 'now' rebuilds the active cycle from the template (logged sessions and lift states stay,
 * unlogged sessions go to `retired`); 'next' keeps it for the next cycle. Refused while any blocker remains.
 */
export async function applyCustomPlan(db: LiftCycleDB, t: CustomTemplate, when: 'now' | 'next', now: string): Promise<ApplyCustomResult> {
  const check = await checkTemplate(db, t, now);
  if (!check) return { ok: false, reason: 'There is no active plan.' };
  if (check.blockers.length) return { ok: false, reason: `Fix ${check.blockers.length} to save.` };
  const profile = (await getProfile(db))!;
  if (when === 'next') {
    const { customTemplateDraft: _d, ...rest } = profile;
    await db.kv.put({ key: 'profile', value: { ...rest, pendingTemplate: t, updatedAt: now } });
    return { ok: true, when };
  }
  const preview = await previewRebuild(db, now, undefined, { template: t });
  if (!preview.ok) return preview;
  const applied = await applyRebuild(db, preview.preview);
  if (!applied.ok) return applied;
  await saveTemplateDraft(db, null, now);
  return { ok: true, when };
}

/** Back to app-built: the app rebuilds the sessions not yet done; the custom plan is kept to restore later. */
export async function switchToAppBuilt(db: LiftCycleDB, now: string): Promise<RebuildResult> {
  const meso = await getActiveMeso(db);
  const kept = meso?.template;
  const preview = await previewRebuild(db, now, undefined, { template: null });
  if (!preview.ok) return preview;
  const applied = await applyRebuild(db, preview.preview);
  if (applied.ok && kept) await saveTemplateDraft(db, kept, now);
  return applied;
}

// ---------------------------------------------------------------- Quick workout

export interface QuickContext {
  usual: EquipmentProfile;
  locations: SavedLocation[];
  /** Today's planned session (the one a Quick workout would stand in for). */
  planned: PlannedSession | null;
  sessionMinutes: number;
}

export async function quickContext(db: LiftCycleDB): Promise<QuickContext> {
  const [meso, profile, settings, locations] = await Promise.all([getActiveMeso(db), getProfile(db), getSettings(db), listLocations(db)]);
  await loadCustomExercises(db);
  const planned = meso ? nextPlannedSession(meso, await getLogs(db, meso.id)) : null;
  return { usual: getEquipment(profile), locations, planned, sessionMinutes: settings.sessionMinutes };
}

/** Working sets per muscle logged this week (Monday to now, by local day), planned and ad hoc. */
export async function weekSetsNow(db: LiftCycleDB, today: string, dayOf: (iso: string) => string): Promise<Record<MuscleGroup, number>> {
  const d = new Date(`${today}T00:00:00Z`);
  const from = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
  const to = new Date(Date.parse(from) + 7 * 86400000).toISOString().slice(0, 10);
  return weeklySetsByDay(await db.logs.toArray(), from, to, dayOf);
}

/** "Build it for me": today's planned muscles first, priorities and detected weak muscles +1 set, this week's volume respected. */
export async function buildQuick(db: LiftCycleDB, opts: { equipment: EquipmentProfile; focus: QuickFocus; minutes: number; seed: number; now: string; today: string; dayOf: (iso: string) => string }): Promise<QuickResult> {
  const [ctx, profile, lifts, logs] = await Promise.all([quickContext(db), getProfile(db), db.lifts.toArray(), db.logs.toArray()]);
  const since = new Date(Date.parse(opts.now) - 36 * 3600 * 1000).toISOString();
  const recent = logs.filter((l) => l.date >= since).flatMap((l) => l.sets.filter((s) => !s.warmup).map((s) => s.exerciseId));
  const weaknesses = profile ? await detectedPriorities(db) : [];
  return buildQuickSession({
    equipment: opts.equipment, focus: opts.focus, minutes: opts.minutes, seed: opts.seed,
    plannedDay: ctx.planned?.exercises.map((e) => e.exerciseId),
    goals: normaliseGoals(profile?.goals ?? { hyp: 1, str: 0, fit: 0, fat: 0 }),
    priorities: profile?.priorities ?? [], weaknesses: weaknesses.filter((g) => !(profile?.priorities ?? []).includes(g)),
    weekSets: await weekSetsNow(db, opts.today, opts.dayOf), recent, known: historyPreference(lifts),
    liftTracks: Object.fromEntries(lifts.map((l) => [l.exerciseId, l.track])), defaultTrack: initialTrack(profile?.experienceMonths ?? 12),
  });
}

/** "I'll pick": the user's exercises with the app's sets and reps. */
export async function pickQuick(db: LiftCycleDB, ids: string[]): Promise<{ exercises: PlannedExercise[]; zones: SessionZones }> {
  const [profile, lifts] = await Promise.all([getProfile(db), db.lifts.toArray()]);
  return pickedSession(ids, profile?.goals ?? { hyp: 1, str: 0, fit: 0, fat: 0 }, {
    liftTracks: Object.fromEntries(lifts.map((l) => [l.exerciseId, l.track])), defaultTrack: initialTrack(profile?.experienceMonths ?? 12),
  });
}

/** Prescriptions for a Quick workout, with loads snapped to its equipment. */
export async function prescribeQuick(db: LiftCycleDB, exercises: PlannedExercise[], eq: EquipmentProfile, now: string): Promise<Prescription[]> {
  const states = await liftStatesFor(db, exercises.map((e) => e.exerciseId), now, eq);
  return exercises.map((e) => prescribe(e, states.get(e.exerciseId)!, {}, eq));
}

/**
 * The draft for a Quick workout. Its session id is `adhoc:<id>` (no planned session has it, so the plan's next
 * session stays next: it slides to the next training day when the workout stands in for today).
 */
export async function quickDraftRef(db: LiftCycleDB, input: {
  id: string; exercises: PlannedExercise[]; zones: SessionZones; equipment: EquipmentProfile; now: string;
  adhoc: Omit<AdhocInfo, 'planned' | 'zones'>;
}): Promise<SessionDraftRef | { error: string }> {
  if (await db.kv.get(DRAFT_KEY)) return { error: 'Finish or discard your current session first' };
  const meso = await getActiveMeso(db);
  if (!meso) return { error: 'There is no active plan.' };
  const planned = nextPlannedSession(meso, await getLogs(db, meso.id));
  const session: PlannedSession = {
    id: `${ADHOC_PREFIX}${input.id}`, week: planned?.week ?? meso.weeks, day: 0, deload: false, exercises: input.exercises, intent: 'moderate', zones: input.zones,
    why: 'Quick workout: built for today.',
  };
  return {
    mesoId: meso.id, session, readiness: 3, equipment: input.equipment,
    prescriptions: await prescribeQuick(db, input.exercises, input.equipment, input.now),
    adhoc: { ...input.adhoc, ...(input.adhoc.counts === 'instead' && planned ? { basis: planned.id } : {}) },
  };
}

/** How long after saving "Counts as" can still be flipped on the Done screen. */
export const COUNTS_EDIT_MS = 10 * 60 * 1000;

/** Flip a Quick workout between "Today's session" and "An extra" (within 10 minutes of saving). */
export async function setAdhocCounts(db: LiftCycleDB, logId: string, counts: AdhocInfo['counts'], now: string): Promise<boolean> {
  const log = await db.logs.get(logId);
  if (!log?.adhoc || Date.parse(now) - Date.parse(log.date) > COUNTS_EDIT_MS) return false;
  await db.logs.put({ ...log, adhoc: { ...log.adhoc, counts }, updatedAt: now });
  return true;
}

/** Logs that stand for a planned day: planned sessions and Quick workouts counted as "Today's session". */
export const countsAsSession = (l: LoggedSession) => !l.adhoc || l.adhoc.counts === 'instead';
export const isExtra = (l: LoggedSession) => !!l.adhoc && l.adhoc.counts === 'extra';
export { isAdhocId };

/** A name for any exercise id, also a custom one whose record has not arrived yet. */
export const exerciseName = (id: string) => (hasExercise(id) ? getExercise(id).name : 'Custom exercise');
