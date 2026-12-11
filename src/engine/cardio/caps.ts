// Cardio safety caps (signed off by the user). Pure functions; the prescription engine applies them last,
// so no prescription ever exceeds them, and each one that binds adds a visible reason.
//  - Hard: no single run over 110% of the longest run in the last 30 days (Frandsen 2025).
//  - Default only: +10% a week over the rolling weekly average. The user can change it (`CardioCycle.rampPct`), 0 holds.
//  - Recovery weeks: every 4th week, or brought forward after two weeks of sessions rated harder than planned.
import { addDays } from '../runSchedule';

export const SINGLE_RUN_CAP = 1.1;
export const LONGEST_LOOKBACK_DAYS = 30;
export const DEFAULT_RAMP_PCT = 10;
/** Weeks the rolling weekly average covers. */
export const RAMP_WEEKS = 3;
/** A recovery week brought forward by RPE drift needs at least this many weeks since the last one. */
export const DRIFT_RECOVERY_MIN_WEEKS = 3;
/** Average logged RPE over target (last two program weeks) that brings a recovery week forward. */
export const DRIFT_RPE = 1;
/**
 * Floor of the single-run cap (seconds): a valid short run is always allowed, even after a very short
 * run or when the plan has no run to take an entry level from.
 */
export const MIN_RUN_CAP_SECS = 600;

const fmtMins = (secs: number) => {
  const m = Math.floor(secs / 60);
  const s = Math.round(secs % 60);
  return s ? `${m}:${String(s).padStart(2, '0')} min` : `${m} min`;
};

/** The longest run (running seconds) on a day within the last 30 days, today included. 0 when none. */
export function longestRecentRunSecs(runs: { day: string; runSecs: number }[], today: string, lookbackDays = LONGEST_LOOKBACK_DAYS): number {
  const from = addDays(today, -lookbackDays);
  return runs.reduce((m, r) => (r.day >= from && r.day <= today && Number.isFinite(r.runSecs) && r.runSecs > m ? r.runSecs : m), 0);
}

export interface SingleRunCap { capSecs: number; longestSecs: number; basis: 'history' | 'entry'; reason: string }

/**
 * The hard single-run cap: 110% of the longest run in the last 30 days. With no run in that window it
 * falls back to the plan's entry level (the first week's run). Never below `MIN_RUN_CAP_SECS` (10 min),
 * so there is always a valid session to prescribe.
 */
export function singleRunCap(a: { longestSecs: number; entrySecs: number }): SingleRunCap {
  const longest = Number.isFinite(a.longestSecs) && a.longestSecs > 0 ? a.longestSecs : 0;
  if (longest > 0) {
    const capSecs = Math.max(MIN_RUN_CAP_SECS, Math.floor(longest * SINGLE_RUN_CAP));
    return { capSecs, longestSecs: longest, basis: 'history', reason: `Capped at 110% of your longest run in the last 30 days (${fmtMins(longest)}).` };
  }
  const entry = Math.max(MIN_RUN_CAP_SECS, Number.isFinite(a.entrySecs) && a.entrySecs > 0 ? Math.floor(a.entrySecs) : 0);
  return { capSecs: entry, longestSecs: 0, basis: 'entry', reason: `No run in the last 30 days: kept to the plan's starting run (${fmtMins(entry)}).` };
}

export interface WeeklyRampCap { capMins: number | null; baseMins: number | null; rampPct: number; reason: string }

/** A usable ramp percentage: the user's choice when it is a number of 0 or more, else the +10% default. */
export const rampPctOf = (p: number | undefined | null) => (typeof p === 'number' && Number.isFinite(p) && p >= 0 ? p : DEFAULT_RAMP_PCT);

/**
 * The weekly minutes ceiling: the rolling average of the last completed weeks (up to 3) plus the ramp.
 * With no completed week yet it uses the cycle's baseline, and with neither there is no weekly cap.
 * `floorMins` (the week's sessions at their minimum length) keeps the ceiling from falling below a usable week.
 * +10% is a default only: `rampPct` overrides it and 0 holds the volume.
 */
export function weeklyRampCap(a: { recentWeeksMins: number[]; rampPct?: number | null; baselineWeeklyMins?: number | null; floorMins?: number }): WeeklyRampCap {
  const rampPct = rampPctOf(a.rampPct);
  const recent = a.recentWeeksMins.filter((m) => Number.isFinite(m) && m >= 0).slice(-RAMP_WEEKS);
  const baseline = typeof a.baselineWeeklyMins === 'number' && Number.isFinite(a.baselineWeeklyMins) && a.baselineWeeklyMins > 0 ? a.baselineWeeklyMins : null;
  const base = recent.length ? recent.reduce((x, y) => x + y, 0) / recent.length : baseline;
  if (base === null) return { capMins: null, baseMins: null, rampPct, reason: 'No weekly history yet: the weekly ramp starts after your first full week.' };
  // Floor: the week's sessions at their minimum length, so a tiny history never leaves no session at all.
  const floor = typeof a.floorMins === 'number' && Number.isFinite(a.floorMins) && a.floorMins > 0 ? a.floorMins : 0;
  const capMins = Math.max(floor, Math.floor(base * (1 + rampPct / 100)));
  const what = rampPct === 0 ? 'Holding weekly volume' : `Weekly volume up to +${rampPct}%`;
  return { capMins, baseMins: base, rampPct, reason: `${what} on your recent average (${Math.round(base)} min a week): ${capMins} min this week.` };
}

/** Whether this program week runs as a recovery week, and why. */
export function recoveryWeekDue(a: { week: number; plannedRecovery: boolean; lastRecoveryWeek: number; rpeDrift: number | null }): { due: boolean; reason: string | null } {
  if (a.plannedRecovery) return { due: true, reason: 'Recovery week: about 75% of the usual volume, quality kept short.' };
  if (a.rpeDrift !== null && a.rpeDrift >= DRIFT_RPE && a.week - a.lastRecoveryWeek >= DRIFT_RECOVERY_MIN_WEEKS) {
    return { due: true, reason: 'Sessions have felt harder than planned for two weeks: recovery week brought forward.' };
  }
  return { due: false, reason: null };
}
