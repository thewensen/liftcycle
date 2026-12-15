// Cardio progression, derived from the logs and never stored. `replayCardio` folds the logs (oldest first)
// through the same two steps the app uses live (`advanceCardio` to a day, `applyCardioLog` for a log), so a
// replay always equals a live run, on every device. `prescribeCardio` turns the state into the next session,
// applying the safety caps last.
//
// Autoregulation (scope 3.4): completed at or under the target RPE progresses; 1 over holds; 2 or more over,
// stopped early or cut short counts as hard, and twice in a row steps back (run/walk: repeat the session,
// then the week). A pain flag stops progression for that session type until a completed pain-free session and
// suggests rest (run/walk: one level back, each run interval a minute shorter, until pain-free). Missed sessions never move anyone ahead: half or more of a week missed repeats the week, a
// 14-day gap steps back a week and a 28-day gap two (with a re-check).
import { cloneStructure, runningSecs, totalSecs } from '../runs';
import type { RunStructure } from '../runs';
import { addDays, mondayOf, weekdayOf } from '../runSchedule';
import { CONSISTENT_WEEKS, longRunAdvice, longestRecentRunSecs, recoveryWeekDue, weeklyRampCap } from './caps';
import { cycleLadder, plannedStep, RECOVERY_FACTOR, weekFactor, weekSessions } from './generate';
import { modalityOf } from './legacy';
import { buildSegments, CARDIO_ZONES, fitSegments, MIN_SESSION_MINS, RUNWALK_RPE, segmentsSecs, sessionTargetRpe, sessionZone, structureSegments } from './prescription';
import type { CardioCycle, CardioLog, CardioModality, CardioSessionType, CardioZone, PlannedCardioSession, Segment } from './types';

/** A session counts as completed at 90% of its planned time or more (and not stopped early). */
export const COMPLETE_FRACTION = 0.9;
export const GAP_STEP_BACK_DAYS = 14;
export const GAP_STEP_BACK_TWO_DAYS = 28;
/** Couch to 5K follows the user: after a good level each run interval grows by this many seconds (one level). */
export const FOLLOW_STEP_SECS = 60;
/** ... and by this many when the last run felt easy (RPE at or under `FEELS_EASY_RPE`). */
export const FOLLOW_EASY_STEP_SECS = 120;
export const FEELS_EASY_RPE = 3;
/** Run/walk after a pain flag: one level back (each run interval this much shorter, walks unchanged) until pain-free. */
export const PAIN_STEP_BACK_SECS = FOLLOW_STEP_SECS;
/** Shortest run interval a step back leaves. */
const MIN_INTERVAL_SECS = 60;
/** Logs kept in the state for the 30-day longest run, the weekly average and the pace hint. */
const RECENT_DAYS = 40;

export type CardioOutcomeKind = 'progress' | 'hold' | 'hard' | 'incomplete' | 'pain' | 'free';

export interface CardioOutcome {
  logId: string;
  day: string;
  sessionId: string | null;
  type: CardioSessionType | null;
  outcome: CardioOutcomeKind;
  reason: string;
}

export interface CardioEvent { day: string; kind: 'repeat-week' | 'step-back' | 'recovery-week'; week: number; reason: string }

export interface RecentCardio { day: string; mins: number; runSecs: number; modality: CardioModality; type: CardioSessionType | null; paceSecsPerKm: number | null }

/** Derived cardio progression state. Recomputed from the logs; never stored or merged. */
export interface CardioState {
  cycleId: string;
  originDay: string;
  /** The last day the state was advanced to (YYYY-MM-DD). */
  asOf: string;
  /** Next program session. */
  week: number;
  slot: number;
  finished: boolean;
  weekMode: 'normal' | 'recovery';
  weekModeReason: string | null;
  lastRecoveryWeek: number;
  /** Ladder step earned per session type (prescribed step = min(plan, earned): never ahead of the plan). */
  earned: Partial<Record<CardioSessionType, number>>;
  hardStreak: Partial<Record<CardioSessionType, number>>;
  painHold: Partial<Record<CardioSessionType, boolean>>;
  /** The most recent log (any) was pain-flagged: suggest rest. */
  lastPain: boolean;
  /** Set after a 28-day gap until the next program session: offer a re-check. */
  recheck: boolean;
  started: boolean;
  firstLogDay: string | null;
  lastLogDay: string | null;
  firstProgramDay: string | null;
  lastProgramUpdatedAt: string | null;
  /** Calendar week (Monday) being counted, and program sessions logged in it. */
  calWeek: string;
  calDone: number;
  drift: { week: number; over: number }[];
  recent: RecentCardio[];
  outcomes: CardioOutcome[];
  events: CardioEvent[];
  /**
   * The logs this state was built from, in replay order. A late, edited or merged log is applied by
   * replaying these with it (see `applyCardioLog`), so the state never depends on arrival order.
   */
  logs: CardioLog[];
}

export interface CardioReplayOptions {
  /** Local calendar day of an ISO time (default: its first 10 characters). */
  dayOf?: (iso: string) => string;
}

const defaultDayOf = (iso: string) => iso.slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const TYPE_NAMES: Record<CardioSessionType, string> = { runwalk: 'run/walk', easy: 'easy', long: 'long', tempo: 'tempo', intervals: 'intervals', strides: 'strides', free: 'free' };

function sessionIndex(cycle: CardioCycle): Map<string, PlannedCardioSession> {
  const m = new Map<string, PlannedCardioSession>();
  for (const s of cycle.retired ?? []) m.set(s.id, s);
  for (const s of cycle.sessions) m.set(s.id, s);
  return m;
}

const sessionAt = (cycle: CardioCycle, week: number, slot: number) => cycle.sessions.find((s) => s.week === week && s.slot === slot);

/** Planned seconds of a stored session. */
export const plannedSecs = (s: Pick<PlannedCardioSession, 'structure' | 'segments'>) => (s.structure ? totalSecs(s.structure) : segmentsSecs(s.segments ?? []));

/** Running seconds of a log: run/walk jogs only, general runs all of it; scaled down when cut short. Not a run: 0. */
export function logRunSecs(log: CardioLog): number {
  if (modalityOf(log) !== 'run') return 0;
  const dur = Number.isFinite(log.durationSecs) && log.durationSecs > 0 ? log.durationSecs : 0;
  if (log.mixed) return dur;
  const planTotal = log.plan ? segmentsSecs(log.plan) : totalSecs(log.structure);
  const planRun = log.plan ? planTotal : runningSecs(log.structure);
  if (planTotal <= 0) return dur;
  return Math.round(planRun * Math.min(1, dur / planTotal));
}

/** Start state for a cycle: Couch to 5K starts where the user was placed, others at week 1. */
export function initialCardioState(cycle: CardioCycle, opts: CardioReplayOptions = {}): CardioState {
  const dayOf = opts.dayOf ?? defaultDayOf;
  const originDay = dayOf(cycle.origin.at);
  const placed = cycle.origin.placedAt;
  const first = placed && sessionAt(cycle, placed.week, placed.run) ? { week: placed.week, slot: placed.run } : { week: 1, slot: 1 };
  const s: CardioState = {
    cycleId: cycle.id, originDay, asOf: originDay, week: first.week, slot: first.slot, finished: false,
    weekMode: 'normal', weekModeReason: null, lastRecoveryWeek: 0, earned: {}, hardStreak: {}, painHold: {},
    lastPain: false, recheck: false, started: false, firstLogDay: null, lastLogDay: null, firstProgramDay: null, lastProgramUpdatedAt: null,
    calWeek: mondayOf(originDay), calDone: 0, drift: [], recent: [], outcomes: [], events: [], logs: [],
  };
  setMode(s, cycle, first.week, false, originDay);
  return s;
}

function setMode(s: CardioState, cycle: CardioCycle, week: number, allowDrift: boolean, day: string) {
  const plannedRecovery = weekSessions(cycle, week).some((x) => x.recovery);
  const recentDrift = s.drift.filter((d) => d.week < week && d.week >= week - 2);
  const rpeDrift = allowDrift && recentDrift.length >= 2 ? recentDrift.reduce((a, d) => a + d.over, 0) / recentDrift.length : null;
  const due = recoveryWeekDue({ week, plannedRecovery, lastRecoveryWeek: s.lastRecoveryWeek, rpeDrift });
  s.weekMode = due.due ? 'recovery' : 'normal';
  s.weekModeReason = due.reason;
  if (due.due) {
    s.lastRecoveryWeek = week;
    if (!plannedRecovery) s.events.push({ day, kind: 'recovery-week', week, reason: due.reason! });
  }
}

function moveTo(s: CardioState, cycle: CardioCycle, week: number, slot: number, day: string) {
  const entering = week !== s.week;
  s.week = week;
  s.slot = slot;
  if (entering) setMode(s, cycle, week, true, day);
}

/** The program session after `p`; null when the cycle is done. */
function nextAfter(cycle: CardioCycle, p: Pick<PlannedCardioSession, 'week' | 'slot'>): { week: number; slot: number } | null {
  const later = cycle.sessions.filter((x) => x.week > p.week || (x.week === p.week && x.slot > p.slot))
    .sort((a, b) => a.week - b.week || a.slot - b.slot)[0];
  return later ? { week: later.week, slot: later.slot } : null;
}

function stepBack(s: CardioState, cycle: CardioCycle, weeks: number, day: string, reason: string) {
  s.week = Math.max(1, s.week - weeks);
  s.slot = weekSessions(cycle, s.week)[0]?.slot ?? 1;
  s.finished = false;
  for (const k of Object.keys(s.earned) as CardioSessionType[]) s.earned[k] = Math.max(0, (s.earned[k] ?? 0) - weeks);
  setMode(s, cycle, s.week, false, day);
  s.events.push({ day, kind: 'step-back', week: s.week, reason });
}

function closeCalendarWeek(s: CardioState, cycle: CardioCycle, newMonday: string) {
  const prev = s.calWeek;
  const exempt = prev === mondayOf(s.originDay) || (s.firstProgramDay !== null && prev <= mondayOf(s.firstProgramDay));
  const perWeek = weekSessions(cycle, s.week).length;
  const firstSlot = weekSessions(cycle, s.week)[0]?.slot ?? 1;
  if (s.started && !exempt && !s.finished && s.slot > firstSlot && s.calDone * 2 <= perWeek) {
    s.slot = firstSlot;
    s.events.push({ day: newMonday, kind: 'repeat-week', week: s.week, reason: `Half or more of last week's sessions were missed: repeating week ${s.week}.` });
  }
  s.calWeek = newMonday;
  s.calDone = 0;
}

function advanceDraft(s: CardioState, cycle: CardioCycle, day: string) {
  for (let d = addDays(s.asOf, 1); d <= day; d = addDays(d, 1)) {
    if (weekdayOf(d) === 1 && d > s.calWeek) closeCalendarWeek(s, cycle, d);
    if (s.started && s.lastLogDay) {
      const gap = daysBetween(s.lastLogDay, d);
      if (gap === GAP_STEP_BACK_DAYS) stepBack(s, cycle, 1, d, `No cardio for ${GAP_STEP_BACK_DAYS} days: back one week.`);
      if (gap === GAP_STEP_BACK_TWO_DAYS) {
        stepBack(s, cycle, 1, d, `No cardio for ${GAP_STEP_BACK_TWO_DAYS} days: back another week. Check how the next session feels.`);
        s.recheck = true;
      }
    }
    s.asOf = d;
  }
  const from = addDays(s.asOf, -RECENT_DAYS);
  s.recent = s.recent.filter((r) => r.day >= from);
}

/** The state advanced to `day` (week closes and gap rules for each day passed). Pure. */
export function advanceCardio(state: CardioState, cycle: CardioCycle, day: string): CardioState {
  if (day <= state.asOf) return state;
  const s = structuredClone(state);
  advanceDraft(s, cycle, day);
  return s;
}

/** The ladder step a session is prescribed at: the plan's step, held back to what the user has earned. */
export function currentStep(state: Pick<CardioState, 'earned'>, cycle: CardioCycle, s: Pick<PlannedCardioSession, 'week' | 'type'>): number {
  return Math.min(plannedStep(cycle, s), state.earned[s.type] ?? 0);
}

function applyDraft(s: CardioState, cycle: CardioCycle, log: CardioLog, index: Map<string, PlannedCardioSession>, dayOf: (iso: string) => string) {
  const day = dayOf(log.date);
  if (day > s.asOf) advanceDraft(s, cycle, day);
  s.logs.push(log);
  const modality = modalityOf(log);
  const dur = Number.isFinite(log.durationSecs) && log.durationSecs > 0 ? log.durationSecs : 0;
  const session = log.cycleId === cycle.id && log.plannedSessionId ? index.get(log.plannedSessionId) : undefined;
  const pace = modality === 'run' && typeof log.distanceKm === 'number' && log.distanceKm > 0 && dur > 0 ? dur / log.distanceKm : null;
  s.recent.push({ day, mins: dur / 60, runSecs: logRunSecs(log), modality, type: session?.type ?? log.sessionType ?? null, paceSecsPerKm: pace });
  if (!s.firstLogDay || day < s.firstLogDay) s.firstLogDay = day;
  if (!s.lastLogDay || day > s.lastLogDay) s.lastLogDay = day;
  s.lastPain = !!log.pain;

  if (!session) {
    s.outcomes.push({ logId: log.id, day, sessionId: null, type: null, outcome: 'free', reason: 'Logged session: counts for load and gaps, never moves the plan.' });
    return;
  }
  s.started = true;
  s.recheck = false;
  if (!s.firstProgramDay || day < s.firstProgramDay) s.firstProgramDay = day;
  if (!s.lastProgramUpdatedAt || log.updatedAt > s.lastProgramUpdatedAt) s.lastProgramUpdatedAt = log.updatedAt;
  if (mondayOf(day) === s.calWeek) s.calDone++;

  const type = session.type;
  const planTotal = log.plan ? segmentsSecs(log.plan) : log.structure ? totalSecs(log.structure) : plannedSecs(session);
  const complete = !log.stoppedEarly && (planTotal <= 0 || dur >= COMPLETE_FRACTION * planTotal);
  const target = log.plan?.length ? sessionTargetRpe(log.plan) : type === 'runwalk' ? RUNWALK_RPE : sessionTargetRpe(session.segments ?? []);
  const rpe = typeof log.rpe === 'number' && Number.isFinite(log.rpe) ? log.rpe : null;
  // A completed session with no RPE counts as progress (deliberate: Couch to 5K advanced on every logged
  // run before RPE existed, and the caps still bound what comes next).
  const kind: CardioOutcomeKind = log.pain ? 'pain' : !complete ? 'incomplete' : rpe === null || rpe <= target ? 'progress' : rpe < target + 2 ? 'hold' : 'hard';
  if (rpe !== null) {
    s.drift.push({ week: session.week, over: rpe - target });
    s.drift = s.drift.filter((d) => d.week >= session.week - 3);
  }
  const wasHeld = !!s.painHold[type];
  if (kind === 'pain') s.painHold[type] = true;
  else if (complete) s.painHold[type] = false;
  const name = TYPE_NAMES[type];
  let reason: string;

  if (type === 'runwalk') {
    let to: { week: number; slot: number } | null = { week: session.week, slot: session.slot };
    if (kind === 'progress' && wasHeld) { s.hardStreak[type] = 0; reason = 'Pain-free one level back: repeat this session at the full level.'; }
    else if (kind === 'progress') { s.hardStreak[type] = 0; to = nextAfter(cycle, session); reason = 'Done: on to the next session.'; }
    else if (kind === 'hold') { s.hardStreak[type] = 0; reason = 'Felt a little harder than planned: repeat this session.'; }
    else if (kind === 'pain') reason = 'Pain flagged: no progression; rest, then one level back until a pain-free run.';
    else {
      const streak = (s.hardStreak[type] ?? 0) + 1;
      if (streak >= 2) {
        s.hardStreak[type] = 0;
        to = { week: session.week, slot: weekSessions(cycle, session.week)[0]?.slot ?? 1 };
        reason = `Hard twice in a row: repeat week ${session.week}.`;
      } else {
        s.hardStreak[type] = streak;
        reason = kind === 'incomplete' ? 'Cut short: repeat this session.' : 'Felt much harder than planned: repeat this session.';
      }
    }
    if (to) { s.finished = false; moveTo(s, cycle, to.week, to.slot, day); } else s.finished = true;
  } else {
    const used = currentStep(s, cycle, session);
    const volumeWeek = session.recovery || session.taper || (s.weekMode === 'recovery' && session.week === s.week);
    if (kind === 'progress') {
      s.hardStreak[type] = 0;
      if (wasHeld) reason = `Pain-free ${name} session: progression resumes next time.`;
      else if (volumeWeek) reason = 'Lighter week: holding the step.';
      else { s.earned[type] = Math.max(s.earned[type] ?? 0, used + 1); reason = `Done at or under the target effort: next ${name} session steps up.`; }
    } else if (kind === 'hold') {
      s.hardStreak[type] = 0;
      reason = `Rated a little harder than planned: holding the ${name} session.`;
    } else if (kind === 'pain') {
      reason = `Pain flagged: no ${name} progression and easy sessions only until a pain-free session.`;
    } else {
      const streak = (s.hardStreak[type] ?? 0) + 1;
      if (streak >= 2) {
        s.hardStreak[type] = 0;
        s.earned[type] = Math.max(0, used - 1);
        reason = `Hard twice in a row: ${name} sessions step back one step.`;
      } else {
        s.hardStreak[type] = streak;
        reason = kind === 'incomplete' ? `Cut short: holding the ${name} session.` : `Felt much harder than planned: holding the ${name} session.`;
      }
    }
    const to = nextAfter(cycle, session);
    if (to) { s.finished = false; moveTo(s, cycle, to.week, to.slot, day); } else s.finished = true;
  }
  s.outcomes.push({ logId: log.id, day, sessionId: session.id, type, outcome: kind, reason });
}

/** The state after one more log (advancing to its day first). Pure. */
export function applyCardioLog(state: CardioState, cycle: CardioCycle, log: CardioLog, opts: CardioReplayOptions = {}): CardioState {
  const dayOf = opts.dayOf ?? defaultDayOf;
  const last = state.logs[state.logs.length - 1];
  const late = dayOf(log.date) < state.asOf || (last !== undefined && logOrder(dayOf)(log, last) < 0);
  if (late || state.logs.some((l) => l.id === log.id)) {
    // Late, edited or merged log: rebuild from every log, so the result equals logging in date order.
    const logs = [...state.logs.filter((l) => l.id !== log.id), log];
    const today = dayOf(log.date) > state.asOf ? dayOf(log.date) : state.asOf;
    return replayCardio(cycle, logs, today, opts);
  }
  const s = structuredClone(state);
  applyDraft(s, cycle, log, sessionIndex(cycle), dayOf);
  return s;
}

const logOrder = (dayOf: (iso: string) => string) => (a: CardioLog, b: CardioLog) => {
  const da = dayOf(a.date); const db = dayOf(b.date);
  if (da !== db) return da < db ? -1 : 1;
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** Sort logs the way replay applies them: by day, then time, then id. */
export const sortCardioLogs = (logs: CardioLog[], opts: CardioReplayOptions = {}) => [...logs].sort(logOrder(opts.dayOf ?? defaultDayOf));

/**
 * Recompute the cardio state for a cycle from every log (any order in, sorted here), advanced to `today`.
 * Logs of other cycles and logged-only sessions count for the longest run, weekly minutes and gaps only.
 */
export function replayCardio(cycle: CardioCycle, logs: CardioLog[], today: string, opts: CardioReplayOptions = {}): CardioState {
  const dayOf = opts.dayOf ?? defaultDayOf;
  const s = initialCardioState(cycle, opts);
  const index = sessionIndex(cycle);
  // The same log from two devices counts once: the newest edit wins (as in the backup merge).
  const byId = new Map<string, CardioLog>();
  for (const l of logs) { const o = byId.get(l.id); if (!o || l.updatedAt > o.updatedAt) byId.set(l.id, l); }
  for (const log of sortCardioLogs([...byId.values()], opts)) {
    if (dayOf(log.date) > today) break;
    applyDraft(s, cycle, log, index, dayOf);
  }
  advanceDraft(s, cycle, today);
  return s;
}

// ---- Prescription ----

export type CardioCapKind = 'weekly';

export interface CardioPrescription {
  sessionId: string;
  week: number;
  slot: number;
  /** The type prescribed (a quality session becomes `easy` while a pain flag holds). */
  type: CardioSessionType;
  plannedType: CardioSessionType;
  modality: CardioModality;
  /** Couch to 5K: the run/walk structure. */
  structure?: RunStructure;
  segments: Segment[];
  totalSecs: number;
  /** Running time the single-run cap checks (runs only; 0 otherwise). */
  runSecs: number;
  targetRpe: number;
  zone: CardioZone;
  talkTest: string;
  step: number | null;
  plannedStep: number | null;
  recovery: boolean;
  taper: boolean;
  capped: CardioCapKind[];
  /** Continuous run more than 10% over the 30-day longest: ask before starting (the reason says why). Never trimmed. */
  needsConfirm: boolean;
  /** Nothing left in this week's minutes: rest or move the session. */
  rest: boolean;
  /** The last session was pain-flagged. */
  suggestRest: boolean;
  recheck: boolean;
  /** Typical easy pace from logged distances, as a hint only. */
  paceHintSecsPerKm: number | null;
  reasons: string[];
}

/** Completed calendar weeks' minutes before the week of `today`, oldest first (up to 3, not before the first full week of logs). */
export function recentWeeklyMins(state: Pick<CardioState, 'recent' | 'firstLogDay'>, today: string, weeks = 3): number[] {
  if (!state.firstLogDay) return [];
  const firstFull = weekdayOf(state.firstLogDay) === 1 ? state.firstLogDay : addDays(mondayOf(state.firstLogDay), 7);
  const monday = mondayOf(today);
  const out: number[] = [];
  for (let i = weeks; i >= 1; i--) {
    const start = addDays(monday, -7 * i);
    if (start < firstFull) continue;
    const end = addDays(start, 6);
    out.push(state.recent.filter((r) => r.day >= start && r.day <= end).reduce((a, r) => a + r.mins, 0));
  }
  return out;
}

const longestInterval = (s: RunStructure) => s.blocks.reduce((m, b) => Math.max(m, b.run), 0);
const fmtRunMins = (secs: number) => { const m = Math.floor(secs / 60); const r = Math.round(secs % 60); return r ? `${m}:${String(r).padStart(2, '0')}` : `${m}`; };

export type FollowKind = 'up' | 'repeat' | 'back';

/**
 * Couch to 5K is never easier than the last completed level. When the template session is not harder than the user's
 * last program run (within 14 days), the program follows that run's structure (walks and rounds kept):
 * - a new program week (the week rule moved the user on) after a good run (RPE at or under the target, no pain,
 *   completed): each run interval +1 minute, +2 when it felt easy (RPE 3 or less);
 * - the same week after an easy run (RPE 3 or less, completed, no pain): on to the next level (+1 minute) now,
 *   without waiting for the rest of the week's runs (GUESS: +1 minute, the size of one level);
 * - the same week otherwise (level not done yet at the user's runs a week) or a hard run (RPE over the target): repeat it;
 * - stopped early, cut short or pain: back one level (each run interval -1 minute; `pain` marks the pain case).
 *   After a pain-free run one level back on the same session, the level that hurt is repeated.
 * Returns null when the template stands (it is harder, or no recent run).
 */
export function followUser(cycle: CardioCycle, state: CardioState, template: RunStructure, today: string, week?: number): { structure: RunStructure; last: RunStructure; kind: FollowKind; why: string; pain?: boolean; weekly?: boolean } | null {
  const idx = sessionIndex(cycle);
  const program = state.logs.filter((l) => modalityOf(l) === 'run' && !l.mixed && l.cycleId === cycle.id && idx.get(l.plannedSessionId ?? '')?.type === 'runwalk' && runningSecs(l.structure) > 0);
  const latest = program[program.length - 1];
  // A pain-free repeat of a session stepped back for pain goes back to the level that hurt, not the lower one.
  const before = program[program.length - 2];
  const last = latest && before && before.pain && latest.plannedSessionId === before.plannedSessionId ? before : latest;
  if (!last || daysBetween(last.date.slice(0, 10), today) > GAP_STEP_BACK_DAYS) return null;
  const was = last.structure;
  if (runningSecs(template) > runningSecs(was) || longestInterval(template) > longestInterval(was)) return null;
  const dur = Number.isFinite(last.durationSecs) ? last.durationSecs : 0;
  const rpe = typeof last.rpe === 'number' && Number.isFinite(last.rpe) ? last.rpe : null;
  const out = cloneStructure(was);
  const shift = (d: number) => { for (const b of out.blocks) b.run = Math.max(MIN_INTERVAL_SECS, b.run + d); };
  const rpeTxt = rpe !== null ? ` (RPE ${rpe})` : '';
  // Pain: one level back (each run interval a minute shorter, walks the same) until a pain-free run.
  if (last === latest && latest.pain) {
    shift(-PAIN_STEP_BACK_SECS);
    return { structure: out, last: was, kind: 'back', why: 'you flagged pain, so one level back', pain: true };
  }
  if (last === latest && (latest.stoppedEarly || dur < COMPLETE_FRACTION * totalSecs(was))) {
    shift(-FOLLOW_STEP_SECS);
    return { structure: out, last: was, kind: 'back', why: 'your last run was cut short, so one level back' };
  }
  if (last !== latest) return { structure: out, last: was, kind: 'repeat', why: 'pain-free one level back, so back to the level that hurt' };
  if (rpe !== null && rpe > RUNWALK_RPE) return { structure: out, last: was, kind: 'repeat', why: `repeat: your last run felt hard${rpeTxt}` };
  const lastWeek = idx.get(last.plannedSessionId ?? '')?.week ?? 0;
  const easy = rpe !== null && rpe <= FEELS_EASY_RPE;
  if (week === undefined || week <= lastWeek) {
    if (easy) { shift(FOLLOW_STEP_SECS); return { structure: out, last: was, kind: 'up', why: `your last run felt easy${rpeTxt}, so on to the next level now` }; }
    return { structure: out, last: was, kind: 'repeat', why: 'same level until you have done this week\'s runs' };
  }
  shift(easy ? FOLLOW_EASY_STEP_SECS : FOLLOW_STEP_SECS);
  return { structure: out, last: was, kind: 'up', why: `last week's runs felt ${easy ? 'easy' : 'good'}${rpeTxt}`, weekly: true };
}

function paceHint(state: CardioState): number | null {
  const paces = state.recent.filter((r) => r.paceSecsPerKm !== null && r.type !== 'tempo' && r.type !== 'intervals').slice(-5).map((r) => r.paceSecsPerKm as number).sort((a, b) => a - b);
  if (!paces.length) return null;
  const mid = Math.floor(paces.length / 2);
  return Math.round(paces.length % 2 ? paces[mid] : (paces[mid - 1] + paces[mid]) / 2);
}

/**
 * The next prescription, or null when the cycle is finished. `state` is advanced to `today` here.
 * Order: plan session -> earned step (never ahead of the plan) -> pain swap -> recovery/taper volume ->
 * weekly ramp (default +10%, not for Couch to 5K) -> the hard 110% single-run cap. Each binding rule adds a reason.
 */
export function prescribeCardio(cycle: CardioCycle, stateIn: CardioState, today: string): CardioPrescription | null {
  const state = advanceCardio(stateIn, cycle, today);
  let week = state.week;
  let slot = state.slot;
  let finished = state.finished;
  const reasons: string[] = [];
  if (cycle.program === 'c25k' && cycle.cursor && !(state.lastProgramUpdatedAt && state.lastProgramUpdatedAt > cycle.cursor.at)) {
    if (sessionAt(cycle, cycle.cursor.ref.week, cycle.cursor.ref.run)) { week = cycle.cursor.ref.week; slot = cycle.cursor.ref.run; finished = false; reasons.push('Following your skip or repeat.'); }
  }
  if (finished) return null;
  const session = sessionAt(cycle, week, slot);
  if (!session) return null;

  if (state.lastPain) reasons.push('You flagged pain last session: take a rest day, and keep the next one easy. Stop if it comes back.');
  if (state.recheck) reasons.push('Back after a long break: see how this session feels before moving on.');
  const last = [...state.outcomes].reverse().find((o) => o.type === session.type);
  if (last && (last.outcome === 'hold' || last.outcome === 'hard' || last.outcome === 'incomplete')) reasons.push(last.reason);

  const recoveryMode = state.weekMode === 'recovery' && week === state.week && !session.recovery && !session.taper;
  let type = session.type;
  let structure: RunStructure | undefined;
  let segments: Segment[];
  let step: number | null = null;
  let planned: number | null = null;
  let followed: ReturnType<typeof followUser> = null;

  if (session.type === 'runwalk' && session.structure) {
    structure = cloneStructure(session.structure);
    followed = followUser(cycle, state, structure, today, week);
    if (followed) structure = followed.structure;
    if (state.painHold.runwalk) {
      // One level back while a pain flag holds (followUser already stepped back from the run that hurt).
      if (!followed?.pain) structure = { ...structure, blocks: structure.blocks.map((b) => ({ ...b, run: Math.max(MIN_INTERVAL_SECS, b.run - PAIN_STEP_BACK_SECS) })) };
      reasons.push('One level back until a pain-free run: each run interval is a minute shorter, walks stay the same.');
    }
    segments = structureSegments(structure);
  } else {
    const ladder = cycleLadder(cycle);
    if (state.painHold[type] && type !== 'easy') {
      reasons.push(`Easy only until a pain-free session: swapped from ${TYPE_NAMES[type]}.`);
      type = 'easy';
    }
    planned = plannedStep(cycle, { week, type });
    step = currentStep(state, cycle, { week, type });
    if (step < planned && !state.painHold[session.type]) reasons.push(`Held at step ${step + 1} of the ${TYPE_NAMES[type]} ladder (plan: step ${planned + 1}) after recent sessions.`);
    let factor = weekFactor(session, week, cycle.weeks);
    if (recoveryMode) factor = Math.min(factor, RECOVERY_FACTOR);
    if (session.recovery || recoveryMode) reasons.push(state.weekModeReason ?? 'Recovery week: about 75% of the usual volume.');
    if (session.taper) reasons.push('Taper: less volume, same intensity, so you arrive fresh.');
    segments = buildSegments(ladder, type, step, factor);
  }

  const capped: CardioCapKind[] = [];
  let rest = false;

  // Weekly ramp (soft default, the user can change it): every program except Couch to 5K.
  if (cycle.program !== 'c25k') {
    const consistent = !!state.firstLogDay && daysBetween(state.firstLogDay, today) >= CONSISTENT_WEEKS * 7;
    const cap = weeklyRampCap({ recentWeeksMins: recentWeeklyMins(state, today), rampPct: cycle.rampPct, baselineWeeklyMins: cycle.origin.baselineWeeklyMins, floorMins: weekSessions(cycle, week).length * MIN_SESSION_MINS, consistent });
    if (cap.warning) reasons.push(cap.warning);
    if (cap.capMins !== null) {
      const monday = mondayOf(today);
      const done = state.recent.filter((r) => r.day >= monday && r.day <= today).reduce((a, r) => a + r.mins, 0);
      const thisMins = segmentsSecs(segments) / 60;
      const others = weekSessions(cycle, week).filter((x) => x.slot > slot).reduce((a, x) => a + plannedSecs(x) / 60, 0);
      const allowance = Math.max(0, cap.capMins - done);
      const share = thisMins + others > 0 ? (allowance * thisMins) / (thisMins + others) : allowance;
      if (thisMins > share) {
        capped.push('weekly');
        reasons.push(cap.reason);
        // Never below a minimal session while the week has room for one; rest only when it has none.
        const mins = Math.min(thisMins, allowance, Math.max(share, MIN_SESSION_MINS));
        if (mins < MIN_SESSION_MINS) {
          rest = true;
          segments = [];
          reasons.push("This week's minutes are used up: rest today or move this session to next week.");
        } else segments = fitSegments(segments, Math.floor(mins * 60));
      }
    }
  }

  // Long-run advice (continuous runs only, never run/walk): over +10% on the 30-day longest asks for a confirm; never trims.
  let runSecs = 0;
  let needsConfirm = false;
  if (session.modality === 'run' && !rest) {
    runSecs = structure ? runningSecs(structure) : segmentsSecs(segments);
    if (!structure) {
      const advice = longRunAdvice({ runSecs, longestSecs: longestRecentRunSecs(state.recent.filter((r) => r.modality === 'run'), today) });
      if (advice.needsConfirm) { needsConfirm = true; reasons.push(advice.reason!); }
    }
  }

  if (followed && structure && !rest) {
    const n = followed.structure.blocks[0]?.reps ?? 1;
    reasons.push(`Following your progress: ${n}x${fmtRunMins(longestInterval(structure))}-min runs${followed.kind === 'up' ? '' : followed.kind === 'repeat' ? ' again' : ''} (last ${followed.weekly ? 'week' : 'run'} ${fmtRunMins(longestInterval(followed.last))}): ${followed.why}.`);
  }

  const targetRpe = structure ? RUNWALK_RPE : sessionTargetRpe(segments);
  const zone = sessionZone(segments);
  return {
    sessionId: session.id, week, slot, type, plannedType: session.type, modality: session.modality,
    ...(structure ? { structure } : {}), segments, totalSecs: structure ? totalSecs(structure) : segmentsSecs(segments), runSecs,
    targetRpe, zone, talkTest: CARDIO_ZONES[zone].talk, step, plannedStep: planned,
    recovery: session.recovery || recoveryMode, taper: session.taper, capped, needsConfirm, rest, suggestRest: state.lastPain, recheck: state.recheck,
    paceHintSecsPerKm: paceHint(state), reasons,
  };
}
