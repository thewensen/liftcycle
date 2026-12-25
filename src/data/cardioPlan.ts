// Cardio plan services: the next prescribed session, program setup and rebuild, the shared week calendar,
// the combined load view and the accessory trims. Cardio progression is never stored: every call replays
// the logs (`nextCardio`). Only the cardio cycle and the profile's run schedule are written here.
import {
  accessoryTrims, addDays, isHeavyLower, alignRecoveryWeek, assumedLiftDays, buildC25kCycle, c25kLinkPosition, c25kView, CARDIO_GOAL_LABELS, generateCardioCycle, isRunLog, LEGACY_C25K_CYCLE_ID,
  liftWeek, MINUTES_PER_SET, mondayOf, nextCardio, normaliseRunPlan, planCalendarWeek, PROGRAM_WEEKS, RUNS_PER_WEEK, plannedSecs, segmentsToStructure, upcomingSessions, waitingFor, weekDates,
  weekdayOf, weeklyLoad, loadTrend, sessionTargetRpe,
} from '../engine';
import type {
  AccessoryTrimPlan, CalendarPlacement, CardioCycle, CardioGoal, CardioLog, CardioModality, CardioPrescription, CardioState, LiftDay, LoggedSession,
  Mesocycle, PlannedCardioSession, Prescription, RunPlan, RunProgramRef, WeekCalendar, WeeklyLoad,
} from '../engine';
import type { LiftCycleDB } from './db';
import { clearRunDraft, getProfile, getRunDraft, getRunPlan, saveRunPlan } from './app';
import { liftingNow } from './selectors';
import type { RunDraft } from './app';

/** Local calendar day of an ISO time. The UI passes the device's local day; tests use the UTC date. */
export type DayOf = (iso: string) => string;
const utcDay: DayOf = (iso) => iso.slice(0, 10);

const DEFAULT_WEEKS: Record<CardioGoal, number> = { c25k: 9, base: 8, '5k': 8, '10k': 10 };

/** The active cardio cycle (newest when a merge left more than one), else null. */
export async function getActiveCardioCycle(db: LiftCycleDB): Promise<CardioCycle | null> {
  const active = (await db.cardioCycles.toArray()).filter((c) => c.status === 'active').sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return active[0] ?? null;
}

/**
 * The cycle the Cardio tab follows: the active one, else the Couch-to-5K cycle (any status), else a Couch-to-5K
 * cycle that is not saved yet (it is created on the first program run, as before).
 */
async function currentCycle(db: LiftCycleDB, today: string): Promise<{ cycle: CardioCycle; saved: boolean }> {
  const perWeek = (await getRunPlan(db)).runsPerWeek;
  const active = await getActiveCardioCycle(db);
  if (active) return { cycle: c25kView(active, perWeek), saved: true };
  const legacy = await db.cardioCycles.get(LEGACY_C25K_CYCLE_ID);
  if (legacy) return { cycle: c25kView(legacy, perWeek), saved: true };
  return { cycle: c25kView(buildC25kCycle({ at: `${today}T00:00:00.000Z` }), perWeek), saved: false };
}

export interface CardioNow {
  cycle: CardioCycle;
  /** False while the default Couch-to-5K cycle exists only in memory. */
  saved: boolean;
  state: CardioState;
  rx: CardioPrescription | null;
  /** The planned session the prescription comes from. */
  session: PlannedCardioSession | null;
  logs: CardioLog[];
  today: string;
  /** Couch to 5K: the links decided the position and the replay would have repeated a session. */
  overridden: boolean;
  /**
   * The run draft that still belongs to the plan (`reconcileRunDraft`): in progress, free, or ready for exactly
   * `rx`. A ready draft for a session the plan has moved past is gone, so no screen can show it as "next".
   */
  draft: RunDraft | null;
}

/**
 * Does a saved run draft still follow the plan? A started draft (clock set) is the user's run and always stays;
 * a draft with no plan reference (a free run) stays; a ready draft that follows a program session must be the
 * session the plan prescribes now (same cycle session, or the same Couch-to-5K week and run).
 */
export function draftFollowsPlan(d: RunDraft, cycle: CardioCycle, rx: CardioPrescription | null): boolean {
  if (d.clock || d.ended) return true;
  const planRef = !!d.plannedSessionId || !!d.planned;
  if (!planRef) return true;
  if (!rx) return false;
  if (d.cycleId && d.cycleId !== cycle.id) return false;
  if (d.plannedSessionId) return d.plannedSessionId === rx.sessionId;
  return !!d.planned && d.planned.week === rx.week && d.planned.run === rx.slot;
}

/** The saved run draft if it still follows the plan; a stale ready draft is removed (it was saved by opening the timer, then the plan moved on). */
export async function reconcileRunDraft(db: LiftCycleDB, cycle: CardioCycle, rx: CardioPrescription | null): Promise<RunDraft | null> {
  const d = await getRunDraft(db);
  if (!d) return null;
  if (draftFollowsPlan(d, cycle, rx)) return d;
  await clearRunDraft(db);
  return null;
}

/** The next prescribed cardio session: `prescribeCardio(cycle, replayCardio(cycle, logs, today), today)` (see `nextCardio`). */
export async function cardioNow(db: LiftCycleDB, today: string, dayOf: DayOf = utcDay): Promise<CardioNow> {
  const [{ cycle, saved }, logs] = await Promise.all([currentCycle(db, today), db.runs.toArray()]);
  const n = nextCardio(cycle, logs, today, { dayOf });
  const session = n.rx ? cycle.sessions.find((s) => s.id === n.rx!.sessionId) ?? null : null;
  const draft = await reconcileRunDraft(db, cycle, n.rx);
  return { cycle, saved, state: n.state, rx: n.rx, session, logs, today, overridden: n.overridden, draft };
}

/**
 * Couch to 5K's next program run, from the same position `cardioNow` shows (the links of the Couch-to-5K cycle and its
 * skip/repeat cursor). Stays at the last run once the program is done. Used by Progress, the program ring and skip/repeat.
 */
export async function nextRun(db: LiftCycleDB): Promise<RunProgramRef> {
  const [cycle, logs, plan] = await Promise.all([db.cardioCycles.get(LEGACY_C25K_CYCLE_ID), db.runs.toArray(), getRunPlan(db)]);
  const c = c25kView(cycle ?? buildC25kCycle({ at: '1970-01-01T00:00:00.000Z', cursor: plan.cursor }), plan.runsPerWeek);
  const pos = c25kLinkPosition(c, logs);
  return { program: 'c25k', week: pos?.week ?? PROGRAM_WEEKS, run: pos?.slot ?? Math.min(RUNS_PER_WEEK, plan.runsPerWeek) };
}

/** A ready-to-start timer draft for a prescription. It keeps the plan reference, so the saved log feeds replay. */
export function draftFromPrescription(cycle: CardioCycle, rx: CardioPrescription, id: string): RunDraft {
  const c25k = cycle.program === 'c25k';
  return {
    id,
    ...(c25k ? { planned: { program: 'c25k' as const, week: rx.week, run: rx.slot } } : {}),
    structure: rx.structure ? { ...rx.structure, blocks: rx.structure.blocks.map((b) => ({ ...b })) } : segmentsToStructure(rx.segments),
    clock: null,
    cycleId: cycle.id, plannedSessionId: rx.sessionId, sessionType: rx.type, modality: rx.modality, targetRpe: rx.targetRpe,
    ...(rx.structure ? {} : { plan: rx.segments.map((s) => ({ ...s })) }),
  };
}

// ---- Program setup and rebuild ----

/** A timer that was started (or ended and not saved). A ready draft only opened the timer, so it never blocks a rebuild or a program change; it goes stale and is dropped. */
async function runInProgress(db: LiftCycleDB): Promise<boolean> {
  const d = await getRunDraft(db);
  return !!d && (!!d.clock || !!d.ended);
}

export interface CardioSetup {
  goal: CardioGoal;
  modality: CardioModality;
  sessionsPerWeek: number;
  /** Chosen weekdays (JS getDay); fewer than the sessions a week: the rest are suggested. */
  days: number[];
  weeks?: number;
}

export interface CardioWeekSummary { week: number; sessions: { type: string; minutes: number; rpe: number }[] }

export interface CardioSetupPreview {
  /**
   * new: a new cycle (the old one is archived, its logs stay). rebuild: same program, unlogged sessions replaced
   * from the current week. c25k-keep: Couch to 5K stays as it is (only the schedule changes). c25k-resume: back to
   * the Couch-to-5K cycle, at the run the links give.
   */
  kind: 'new' | 'rebuild' | 'c25k-keep' | 'c25k-resume';
  cycle: CardioCycle;
  archive: CardioCycle | null;
  notes: string[];
  /** Week the change starts from (rebuild) or 1. */
  fromWeek: number;
  before: CardioWeekSummary | null;
  after: CardioWeekSummary | null;
  /** Couch to 5K: where the user is, e.g. "Week 1 · Run 3". */
  keepAt: string | null;
  runPlan: RunPlan;
  /** Logged sessions that stay with their plan reference. */
  keptLogs: number;
}

export type CardioSetupResult = { ok: true; preview: CardioSetupPreview } | { ok: false; reason: string };

const summary = (cycle: Pick<CardioCycle, 'sessions'>, week: number): CardioWeekSummary | null => {
  const ss = cycle.sessions.filter((s) => s.week === week).sort((a, b) => a.slot - b.slot);
  if (!ss.length) return null;
  return { week, sessions: ss.map((s) => ({ type: s.type, minutes: Math.round(plannedSecs(s) / 60), rpe: s.segments ? sessionTargetRpe(s.segments) : 5 })) };
};

/** Average weekly cardio minutes over the 3 calendar weeks before this one (null when there were none). */
function baselineMins(logs: CardioLog[], today: string, dayOf: DayOf): number | null {
  const monday = mondayOf(today);
  const from = addDays(monday, -21);
  const mins = logs.filter((l) => { const d = dayOf(l.date); return d >= from && d < monday; }).reduce((a, l) => a + (Number.isFinite(l.durationSecs) ? l.durationSecs : 0) / 60, 0);
  return mins > 0 ? Math.round(mins / 3) : null;
}

/** A unique id piece per device and time, so two devices never mint the same cycle or session ids. */
export function cardioToken(now: string): string {
  const rand = globalThis.crypto?.randomUUID?.().slice(0, 6) ?? Math.random().toString(36).slice(2, 8);
  return `${now.replace(/\D/g, '').slice(0, 14)}${rand}`;
}

/**
 * What choosing a cardio program would do. Pure read: nothing is saved. Couch to 5K always uses the one
 * fixed-id cycle, so its progress (derived from the links) is never reset. Choosing the same program again
 * rebuilds it like the lifting Rebuild plan: logged sessions stay, unlogged ones from the current week are
 * replaced and kept in `retired`. Blocked while a cardio session is in progress.
 */
export async function previewCardioSetup(db: LiftCycleDB, setup: CardioSetup, now: string, today: string, dayOf: DayOf = utcDay, token = cardioToken(now)): Promise<CardioSetupResult> {
  if (await runInProgress(db)) return { ok: false, reason: 'A cardio session is in progress. Finish or discard it first.' };
  const [all, logs, plan, current] = await Promise.all([db.cardioCycles.toArray(), db.runs.toArray(), getRunPlan(db), getActiveCardioCycle(db)]);
  const runPlan = normaliseRunPlan({ ...plan, runsPerWeek: setup.sessionsPerWeek, runDays: setup.days, pins: [] });
  const weeks = setup.weeks ?? DEFAULT_WEEKS[setup.goal];
  const base = { at: now, goal: setup.goal, modality: setup.modality, weeks, sessionsPerWeek: setup.sessionsPerWeek };
  const nextIndex = Math.max(0, ...all.map((c) => c.index)) + 1;

  if (setup.goal === 'c25k' && setup.modality === 'run') {
    const { notes } = generateCardioCycle({ id: LEGACY_C25K_CYCLE_ID, ...base });
    const legacy = all.find((c) => c.id === LEGACY_C25K_CYCLE_ID) ?? buildC25kCycle({ at: now });
    const resume = !!current && current.id !== LEGACY_C25K_CYCLE_ID;
    const cycle: CardioCycle = resume || legacy.status !== 'active' ? { ...legacy, status: 'active', updatedAt: now } : legacy;
    const n = nextCardio(c25kView(cycle, setup.sessionsPerWeek), logs, today, { dayOf });
    return {
      ok: true,
      preview: {
        kind: resume ? 'c25k-resume' : 'c25k-keep', cycle, archive: resume ? current : null, notes, fromWeek: 1,
        before: null, after: null, keepAt: n.rx ? `Week ${n.rx.week} · Run ${n.rx.slot}` : 'Program complete', runPlan,
        keptLogs: logs.filter((l) => l.planned && isRunLog(l)).length,
      },
    };
  }

  if (current && current.id !== LEGACY_C25K_CYCLE_ID && current.program !== 'c25k') {
    const probe = generateCardioCycle({ id: 'probe', ...base });
    const modality = current.sessions[0]?.modality ?? 'run';
    if (probe.cycle.program === current.program && probe.cycle.sessions[0]?.modality === modality) {
      const state = nextCardio(current, logs, today, { dayOf }).state;
      if (state.finished) return { ok: false, reason: 'This cardio plan is finished. Choose a goal to start a new one.' };
      const week = state.week;
      const done = new Set(logs.filter((l) => l.cycleId === current.id && l.plannedSessionId).map((l) => l.plannedSessionId!));
      const kept = current.sessions.filter((s) => s.week < week || done.has(s.id));
      const replaced = current.sessions.filter((s) => !kept.includes(s));
      const k = (current.rebuilds ?? 0) + 1;
      const fresh = generateCardioCycle({ id: `${current.id}-r${k}-${token}`, ...base, at: current.origin.at, baselineWeeklyMins: current.origin.baselineWeeklyMins, rampPct: current.rampPct });
      const lastDone = Math.max(0, ...kept.filter((s) => s.week === week).map((s) => s.slot));
      const added = fresh.cycle.sessions.filter((s) => s.week > week || (s.week === week && s.slot > lastDone));
      const sessions = [...kept, ...added].sort((a, b) => a.week - b.week || a.slot - b.slot);
      const cycle: CardioCycle = {
        ...current, sessions, weeks: Math.max(fresh.cycle.weeks, week, ...sessions.map((s) => s.week)), rebuilds: k,
        retired: [...(current.retired ?? []), ...replaced], updatedAt: now,
      };
      return {
        ok: true,
        preview: {
          kind: 'rebuild', cycle, archive: null, notes: fresh.notes, fromWeek: week, before: summary(current, week), after: summary(cycle, week),
          keepAt: null, runPlan, keptLogs: logs.filter((l) => l.cycleId === current.id).length,
        },
      };
    }
  }

  const g = generateCardioCycle({ id: `cardio-${token}`, ...base, index: nextIndex, baselineWeeklyMins: baselineMins(logs, today, dayOf), rampPct: current?.rampPct });
  return {
    ok: true,
    preview: {
      kind: 'new', cycle: g.cycle, archive: current, notes: g.notes, fromWeek: 1, before: current ? summary(current, nextCardio(current, logs, today, { dayOf }).state.week) : null,
      after: summary(g.cycle, 1), keepAt: null, runPlan, keptLogs: logs.length,
    },
  };
}

/** Save a previewed cardio setup or rebuild. Never writes a lifting table or a log. */
export async function applyCardioSetup(db: LiftCycleDB, preview: CardioSetupPreview, now: string): Promise<CardioSetupResult> {
  if (await runInProgress(db)) return { ok: false, reason: 'A cardio session is in progress. Finish or discard it first.' };
  await db.transaction('rw', [db.cardioCycles, db.kv], async () => {
    if (preview.archive && preview.archive.id !== preview.cycle.id) await db.cardioCycles.put({ ...preview.archive, status: 'archived', updatedAt: now });
    await db.cardioCycles.put(preview.cycle);
  });
  await saveRunPlan(db, preview.runPlan, now);
  return { ok: true, preview };
}

// ---- Shared week calendar ----

export interface CalendarSession { session: PlannedCardioSession; placement: CalendarPlacement; minutes: number; next: boolean }

export interface CalendarDayView {
  date: string;
  weekday: number;
  lift?: LiftDay;
  liftDone: boolean;
  planned: CalendarSession[];
  done: CardioLog[];
  rest: boolean;
}

export interface CardioWeek {
  now: CardioNow;
  monday: string;
  days: CalendarDayView[];
  calendar: WeekCalendar;
  /** Engine warnings (placement notes and week notes), de-duplicated. */
  warnings: string[];
  runPlan: RunPlan;
  liftDaysAssumed: boolean;
  /** The Monday the lifting plan is waiting for (its days are not on this week), else null. */
  startsOn: string | null;
  /** Days the user can move a session to (today on, no cardio yet). */
  freeDays: number[];
  /** Cardio minutes this calendar week: logged plus still planned. */
  cardioMinutes: number;
  load: { thisWeek: WeeklyLoad; previousAverage: number | null };
  /** Cardio recovery week next to a lifting deload: the suggestion from `alignRecoveryWeek`. */
  recovery: { weekStart: string; moved: boolean; reason: string | null; liftDeload: string | null } | null;
}

interface LiftWeekInfo { meso: Mesocycle | null; logs: LoggedSession[]; week: number | null; lifts: LiftDay[]; liftDaysAssumed: boolean; startsOn: string | null }

async function liftWeekInfo(db: LiftCycleDB, plan: RunPlan, today: string, dayOf: DayOf): Promise<LiftWeekInfo> {
  const [profile, { meso, logs, week }] = await Promise.all([getProfile(db), liftingNow(db)]);
  const startsOn = waitingFor(meso, today);
  // A day done before the plan's start week is behind it: the days still to do take the lifting weekdays.
  const early = new Set(meso?.startsOn && !startsOn ? logs.filter((l) => dayOf(l.date) < meso.startsOn!).map((l) => l.plannedSessionId) : []);
  const sessions = meso && week ? meso.sessions.filter((s) => s.week === week && !early.has(s.id)) : [];
  const liftDaysAssumed = plan.liftDays.length === 0;
  const liftDays = liftDaysAssumed ? assumedLiftDays(profile?.daysPerWeek ?? 3) : plan.liftDays;
  if (!startsOn) return { meso, logs, week, lifts: liftWeek(sessions, liftDays), liftDaysAssumed, startsOn };
  // Waiting for a later week: only the days already trained this week are on the calendar.
  const monday = mondayOf(today);
  const lifts = new Map(logs.filter((l) => dayOf(l.date) >= monday).flatMap((l) => {
    const s = meso!.sessions.find((x) => x.id === l.plannedSessionId);
    const weekday = weekdayOf(dayOf(l.date));
    return s ? [[weekday, { weekday, day: s.day, heavyLower: isHeavyLower(s) }] as const] : [];
  }));
  return { meso, logs, week, lifts: [...lifts.values()], liftDaysAssumed, startsOn };
}

const workingSets = (l: LoggedSession) => l.sets.filter((s) => !s.warmup).length;

/**
 * This week on one calendar: lifting on its weekdays, cardio placed by `planCalendarWeek` around it (the user's
 * chosen days and moved sessions stand), the combined load (information only) and the recovery-week suggestion.
 */
export async function cardioWeek(db: LiftCycleDB, today: string, dayOf: DayOf = utcDay): Promise<CardioWeek> {
  const plan = await getRunPlan(db);
  const [now, lw, allLift] = await Promise.all([cardioNow(db, today, dayOf), liftWeekInfo(db, plan, today, dayOf), db.logs.toArray()]);
  const monday = mondayOf(today);
  const dates = weekDates(monday);
  const thisWeek = (l: { date: string }) => { const d = dayOf(l.date); return d >= monday && d <= dates[6]; };
  const doneLogs = now.logs.filter(thisWeek);
  const programDone = doneLogs.filter((l) => l.cycleId === now.cycle.id || (now.cycle.program === 'c25k' && l.planned && isRunLog(l))).length;
  const busy = new Set(doneLogs.map((l) => weekdayOf(dayOf(l.date))));
  const freeDays = dates.filter((d) => d >= today).map(weekdayOf).filter((d) => !busy.has(d));
  // Chosen days stand: a chosen day already gone is missed, not moved. Only days the user left open are placed by the app.
  const open = Math.max(0, plan.runsPerWeek - plan.runDays.length);
  const remaining = Math.max(0, Math.min(plan.runsPerWeek - programDone, plan.runDays.filter((d) => freeDays.includes(d)).length + open));
  const upcoming = now.rx ? upcomingSessions(now.cycle, { week: now.rx.week, slot: now.rx.slot }, remaining) : [];
  const fixed = (plan.pins ?? []).flatMap((p) => {
    const s = upcoming.find((x) => x.slot === p.slot);
    return s && freeDays.includes(p.weekday) ? [{ sessionId: s.id, weekday: p.weekday }] : [];
  });
  const minutesOf = (s: PlannedCardioSession) => (now.rx && s.id === now.rx.sessionId ? now.rx.totalSecs : plannedSecs(s)) / 60;
  const calendar = planCalendarWeek({
    lifts: lw.lifts,
    cardio: upcoming.map((s) => ({ id: s.id, type: s.id === now.rx?.sessionId ? now.rx.type : s.type, minutes: minutesOf(s) })),
    chosenDays: plan.runDays.filter((d) => freeDays.includes(d)),
    availableDays: freeDays,
    fixed,
  });
  const liftDone = new Set(lw.logs.filter(thisWeek).map((l) => weekdayOf(dayOf(l.date))));
  const days: CalendarDayView[] = dates.map((date) => {
    const weekday = weekdayOf(date);
    const cd = calendar.days.find((d) => d.weekday === weekday)!;
    const planned = cd.cardio.map((placement) => {
      const session = upcoming.find((s) => s.id === placement.sessionId)!;
      return { session, placement, minutes: Math.round(minutesOf(session)), next: session.id === now.rx?.sessionId };
    });
    const done = doneLogs.filter((l) => dayOf(l.date) === date);
    return { date, weekday, ...(cd.lift ? { lift: cd.lift } : {}), liftDone: liftDone.has(weekday), planned, done, rest: !cd.lift && !planned.length && !done.length };
  });
  const warnings = [...new Set([...calendar.notes, ...calendar.placements.flatMap((p) => p.notes.filter((n) => !/^After your lift is fine/.test(n)))])];
  const cardioMinutes = Math.round(doneLogs.reduce((a, l) => a + l.durationSecs / 60, 0) + upcoming.reduce((a, s) => a + minutesOf(s), 0));

  // Combined load: this week so far against the 3 weeks before (RPE x minutes; lifting RPE estimated).
  const weekLoad = (from: string): WeeklyLoad => {
    const to = addDays(from, 6);
    const inWeek = (d: string) => d >= from && d <= to;
    return weeklyLoad({
      lifting: allLift.filter((l) => inWeek(dayOf(l.date)) && workingSets(l) > 0).map((l) => ({ minutes: workingSets(l) * MINUTES_PER_SET })),
      cardio: now.logs.filter((l) => inWeek(dayOf(l.date))).map((l) => ({ minutes: l.durationSecs / 60, ...(typeof l.rpe === 'number' ? { rpe: l.rpe } : {}) })),
    });
  };
  const thisLoad = weekLoad(monday);
  const trend = loadTrend([-3, -2, -1].map((i) => weekLoad(addDays(monday, 7 * i)).total).concat(thisLoad.total));

  // Recovery week beside the lifting deload (suggestion only).
  let recovery: CardioWeek['recovery'] = null;
  if (now.rx && now.cycle.program !== 'c25k') {
    const recWeek = now.cycle.sessions.filter((s) => s.recovery && s.week >= now.state.week).map((s) => s.week).sort((a, b) => a - b)[0];
    if (recWeek !== undefined) {
      const recStart = addDays(monday, 7 * (recWeek - now.state.week));
      const deloadWeek = lw.meso?.sessions.find((s) => s.deload)?.week;
      const liftDeload = deloadWeek !== undefined && lw.week !== null && deloadWeek >= lw.week ? addDays(lw.startsOn ?? monday, 7 * (deloadWeek - lw.week)) : null;
      const a = alignRecoveryWeek({ recoveryWeekStart: recStart, liftDeloadWeekStarts: liftDeload ? [liftDeload] : [] });
      recovery = { ...a, liftDeload };
    }
  }
  return { now, monday, days, calendar, warnings, runPlan: plan, liftDaysAssumed: lw.liftDaysAssumed, startsOn: lw.startsOn, freeDays, cardioMinutes, load: { thisWeek: thisLoad, previousAverage: trend.previousAverage }, recovery };
}

/**
 * Move a session (by its slot in the program week) to a weekday, or let the app place it again (`weekday` null).
 * Remembered on the run schedule, so it travels in backups and holds for later weeks.
 */
export async function moveCardioSession(db: LiftCycleDB, slot: number, weekday: number | null, now: string): Promise<RunPlan | null> {
  const plan = await getRunPlan(db);
  const pins = (plan.pins ?? []).filter((p) => p.slot !== slot && p.weekday !== weekday);
  return saveRunPlan(db, { ...plan, pins: weekday === null ? pins : [...pins, { slot, weekday }] }, now);
}

// ---- Accessory trims (lifting, behind a switch) ----

/**
 * The accessory trims for the lifting week in progress. Null (no change to any lifting prescription) unless the user
 * set a weekly time budget; with the switch off the plan says so and trims nothing. Main lifts are never trimmed.
 */
export async function accessoryTrimPlan(db: LiftCycleDB, today: string, dayOf: DayOf = utcDay): Promise<AccessoryTrimPlan | null> {
  const profile = await getProfile(db);
  const budget = profile?.weeklyBudgetMins;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget <= 0) return null;
  const plan = await getRunPlan(db);
  const lw = await liftWeekInfo(db, plan, today, dayOf);
  if (!lw.meso || lw.week === null) return null;
  const week = await cardioWeek(db, today, dayOf);
  return accessoryTrims({
    lifting: lw.meso.sessions.filter((s) => s.week === lw.week),
    cardioMinutes: week.cardioMinutes,
    budgetMinutes: budget,
    enabled: profile?.trimAccessories !== false,
  });
}

/** Apply a trim plan to one session's prescriptions: fewer sets on trimmed accessories (never below 1), with the reason. */
export function applyTrims(sessionId: string, rx: Prescription[], plan: AccessoryTrimPlan | null): Prescription[] {
  if (!plan?.trims.length) return rx;
  return rx.map((p) => {
    const t = plan.trims.find((x) => x.sessionId === sessionId && x.exerciseId === p.exerciseId);
    if (!t) return p;
    return { ...p, sets: Math.max(1, p.sets - (t.fromSets - t.toSets)), reasons: [...p.reasons, t.reason] };
  });
}

/** Save the weekly time budget (minutes, null clears it) and the trim switch on the profile (travels in backups). */
export async function saveTimeBudget(db: LiftCycleDB, patch: { weeklyBudgetMins?: number | null; trimAccessories?: boolean }, now: string) {
  const p = await getProfile(db);
  if (!p) return null;
  const next = { ...p, updatedAt: now };
  if (patch.trimAccessories !== undefined) next.trimAccessories = patch.trimAccessories;
  if (patch.weeklyBudgetMins !== undefined) {
    if (patch.weeklyBudgetMins === null) delete next.weeklyBudgetMins;
    else next.weeklyBudgetMins = Math.round(Math.min(2000, Math.max(30, patch.weeklyBudgetMins)));
  }
  await db.kv.put({ key: 'profile', value: next });
  return next;
}

export { CARDIO_GOAL_LABELS };
