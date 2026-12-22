// Progress analytics derived from logs (pure; no schema). Warm-up sets never count.
import { isMainLift } from './exercises';
import type { LoggedSession, LoggedSet } from './types';

export interface RepPr {
  load: number;
  reps: number;
  date: string;
}

/** Best reps at each load for one exercise, heaviest first. Ties keep the earliest date. */
export function repPrs(logs: readonly LoggedSession[], exerciseId: string): RepPr[] {
  const best = new Map<number, RepPr>();
  const ordered = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  for (const l of ordered) {
    for (const s of l.sets) {
      if (s.warmup || s.exerciseId !== exerciseId || !(s.load > 0) || !(s.reps > 0)) continue;
      const cur = best.get(s.load);
      if (!cur || s.reps > cur.reps) best.set(s.load, { load: s.load, reps: s.reps, date: l.date });
    }
  }
  return [...best.values()].sort((a, b) => b.load - a.load);
}

export interface WeekVolume {
  /** Monday of the week, YYYY-MM-DD (UTC). */
  week: string;
  sets: number;
  tonnage: number;
}

function mondayOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

/** Working sets and tonnage (kg x reps) of one exercise per week, oldest first. */
export function liftWeeklyVolume(logs: readonly LoggedSession[], exerciseId: string): WeekVolume[] {
  const weeks = new Map<string, WeekVolume>();
  for (const l of logs) {
    for (const s of l.sets) {
      if (s.warmup || s.exerciseId !== exerciseId) continue;
      const wk = mondayOf(l.date);
      const w = weeks.get(wk) ?? { week: wk, sets: 0, tonnage: 0 };
      w.sets += 1;
      w.tonnage += s.load * s.reps;
      weeks.set(wk, w);
    }
  }
  return [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week));
}

/** The set a session is remembered by: its heaviest working set on a main lift, else its heaviest set (most reps on a tie). */
export function topSet(log: Pick<LoggedSession, 'sets'>): LoggedSet | null {
  const work = log.sets.filter((s) => !s.warmup && s.reps > 0);
  const main = work.filter((s) => isMainLift(s.exerciseId));
  return (main.length ? main : work).reduce<LoggedSet | null>((a, s) => (!a || s.load > a.load || (s.load === a.load && s.reps > a.reps) ? s : a), null);
}
