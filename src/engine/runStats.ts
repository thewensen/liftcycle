// Cardio statistics for Progress. Pure. Cardio never feeds lifting volume, balance, e1RM or progression:
// nothing in this file (or any lifting code) reads the other's records.
import { isRunLog } from './cardio/legacy';
import { expandPhases, PROGRAM_WEEKS, weeksDone } from './runs';
import type { RunLog } from './runs';
import { addDays, mondayOf } from './runSchedule';

/** One week of cardio, every modality. */
export interface WeekStat { start: string; sessions: number; secs: number; km: number }

/** Seconds of the longest unbroken running stretch actually done: planned run phases clipped to the time logged. Unknown breakdowns count 0. */
export function longestContinuousSecs(r: Pick<RunLog, 'structure' | 'durationSecs' | 'mixed' | 'modality'>): number {
  if (r.mixed || !isRunLog(r)) return 0; // only running counts: walks and rides are not runs
  return expandPhases(r.structure).filter((p) => p.kind === 'run')
    .reduce((best, p) => Math.max(best, Math.min(p.secs, Math.max(0, r.durationSecs - p.start))), 0);
}

export interface RunStats {
  /** The last `weeks` Monday-start weeks up to the one containing `today`, oldest first. */
  weeks: WeekStat[];
  /** Cardio sessions of every modality. */
  totalSessions: number;
  totalSecs: number;
  totalKm: number;
  /** Longest continuous run (running only). */
  longest: { secs: number; date: string } | null;
  program: { done: boolean[]; completed: number; total: number };
}

export function runStats(runs: RunLog[], dayOf: (iso: string) => string, today: string, weeks = 8): RunStats {
  const thisMonday = mondayOf(today);
  const buckets: WeekStat[] = Array.from({ length: weeks }, (_, i) => ({ start: addDays(thisMonday, (i - weeks + 1) * 7), sessions: 0, secs: 0, km: 0 }));
  let longest: RunStats['longest'] = null;
  for (const r of runs) {
    const b = buckets.find((w) => mondayOf(dayOf(r.date)) === w.start);
    if (b) { b.sessions++; b.secs += r.durationSecs; b.km += r.distanceKm ?? 0; }
    const secs = longestContinuousSecs(r);
    if (secs > 0 && (!longest || secs > longest.secs || (secs === longest.secs && r.date > longest.date))) longest = { secs, date: r.date };
  }
  const done = weeksDone(runs);
  return {
    weeks: buckets.map((w) => ({ ...w, km: Math.round(w.km * 100) / 100 })),
    totalSessions: runs.length,
    totalSecs: runs.reduce((a, r) => a + r.durationSecs, 0),
    totalKm: Math.round(runs.reduce((a, r) => a + (r.distanceKm ?? 0), 0) * 100) / 100,
    longest,
    program: { done, completed: done.filter(Boolean).length, total: PROGRAM_WEEKS },
  };
}
