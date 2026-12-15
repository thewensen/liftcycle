// Cardio progression guides (signed off by the user: evidence-based, not arbitrary caps). Pure functions.
//  - Long run (continuous runs only): more than 10% over the longest run in the last 30 days asks for a
//    confirm with the reason (Frandsen 2025, distance spikes); it never trims. Not applied to run/walk.
//  - Weekly ramp: a +10% default (+15% after 8 consistent weeks), user-changeable; above 30% warns (Nielsen 2014).
//  - Recovery weeks: planned every 4th week for continuous plans, or triggered by two weeks of sessions rated
//    harder than planned. Couch to 5K plans none (the original program has none): triggered only.
import { addDays } from '../runSchedule';

/** A continuous run over this share of the 30-day longest asks for a confirm. */
export const LONG_RUN_CONFIRM = 1.1;
export const LONGEST_LOOKBACK_DAYS = 30;
export const DEFAULT_RAMP_PCT = 10;
/** Default weekly ramp after `CONSISTENT_WEEKS` weeks of running. */
export const CONSISTENT_RAMP_PCT = 15;
export const CONSISTENT_WEEKS = 8;
/** A weekly ramp above this shows a warning (large weekly jumps go with more injuries in novices). */
export const RAMP_WARN_PCT = 30;
/** Weeks the rolling weekly average covers. */
export const RAMP_WEEKS = 3;
/** A recovery week brought forward by RPE drift needs at least this many weeks since the last one. */
export const DRIFT_RECOVERY_MIN_WEEKS = 3;
/** Average logged RPE over target (last two program weeks) that brings a recovery week forward. */
export const DRIFT_RPE = 1;
/** Shortest session the weekly ramp leaves (seconds), so there is always a valid session. */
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

export interface LongRunAdvice { needsConfirm: boolean; longestSecs: number; pct: number; reason: string | null }

/**
 * Long-run advice for continuous runs: a run more than 10% longer than the longest run in the last 30 days
 * needs a confirm and says why. It never trims the run. No recent run: no advice.
 */
export function longRunAdvice(a: { runSecs: number; longestSecs: number }): LongRunAdvice {
  const longest = Number.isFinite(a.longestSecs) && a.longestSecs > 0 ? a.longestSecs : 0;
  const run = Number.isFinite(a.runSecs) && a.runSecs > 0 ? a.runSecs : 0;
  if (!longest || run <= longest * LONG_RUN_CONFIRM) return { needsConfirm: false, longestSecs: longest, pct: 0, reason: null };
  const pct = Math.round((run / longest - 1) * 100);
  return {
    needsConfirm: true, longestSecs: longest, pct,
    reason: `Longer than your longest run this month (${fmtMins(longest)}, +${pct}%): fine if you feel good; it is the biggest jump since your last long run.`,
  };
}

export interface WeeklyRampCap { capMins: number | null; baseMins: number | null; rampPct: number; reason: string; warning: string | null }

/** A usable ramp percentage: the user's choice when it is a number of 0 or more, else the +10% default. */
export const rampPctOf = (p: number | undefined | null, consistent = false) => (typeof p === 'number' && Number.isFinite(p) && p >= 0 ? p : consistent ? CONSISTENT_RAMP_PCT : DEFAULT_RAMP_PCT);

/**
 * The weekly minutes ceiling: the rolling average of the last completed weeks (up to 3) plus the ramp.
 * With no completed week yet it uses the cycle's baseline, and with neither there is no weekly cap.
 * `floorMins` (the week's sessions at their minimum length) keeps the ceiling from falling below a usable week.
 * +10% (+15% once consistent) is a default only: `rampPct` overrides it, 0 holds, above 30% warns.
 */
export function weeklyRampCap(a: { recentWeeksMins: number[]; rampPct?: number | null; baselineWeeklyMins?: number | null; floorMins?: number; consistent?: boolean }): WeeklyRampCap {
  const rampPct = rampPctOf(a.rampPct, a.consistent);
  const warning = rampPct > RAMP_WARN_PCT ? `A weekly increase over ${RAMP_WARN_PCT}% (yours: ${rampPct}%) is a big jump; consider a smaller step.` : null;
  const recent = a.recentWeeksMins.filter((m) => Number.isFinite(m) && m >= 0).slice(-RAMP_WEEKS);
  const baseline = typeof a.baselineWeeklyMins === 'number' && Number.isFinite(a.baselineWeeklyMins) && a.baselineWeeklyMins > 0 ? a.baselineWeeklyMins : null;
  const base = recent.length ? recent.reduce((x, y) => x + y, 0) / recent.length : baseline;
  if (base === null) return { capMins: null, baseMins: null, rampPct, warning, reason: 'No weekly history yet: the weekly ramp starts after your first full week.' };
  // Floor: the week's sessions at their minimum length, so a tiny history never leaves no session at all.
  const floor = typeof a.floorMins === 'number' && Number.isFinite(a.floorMins) && a.floorMins > 0 ? a.floorMins : 0;
  const capMins = Math.max(floor, Math.floor(base * (1 + rampPct / 100) + 1e-9));
  const what = rampPct === 0 ? 'Holding weekly volume' : `Weekly volume up to +${rampPct}%`;
  return { capMins, baseMins: base, rampPct, warning, reason: `${what} on your recent average (${Math.round(base)} min a week): ${capMins} min this week.` };
}

/** Whether this program week runs as a recovery week, and why. */
export function recoveryWeekDue(a: { week: number; plannedRecovery: boolean; lastRecoveryWeek: number; rpeDrift: number | null }): { due: boolean; reason: string | null } {
  if (a.plannedRecovery) return { due: true, reason: 'Recovery week: about 75% of the usual volume, quality kept short.' };
  if (a.rpeDrift !== null && a.rpeDrift >= DRIFT_RPE && a.week - a.lastRecoveryWeek >= DRIFT_RECOVERY_MIN_WEEKS) {
    return { due: true, reason: 'Sessions have felt harder than planned for two weeks: recovery week brought forward.' };
  }
  return { due: false, reason: null };
}
