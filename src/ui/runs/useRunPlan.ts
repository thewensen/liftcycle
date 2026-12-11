import { useEffect, useState } from 'react';
import { assumedLiftDays, isRunLog, liftWeek, resolveRunDays, runNudges } from '../../engine';
import type { LiftDay, PlannedSession, RunLog, RunNudge, RunPlan, RunProgramRef } from '../../engine';
import { getActiveMeso, getLogs, getProfile, getRunPlan, listRuns, nextPlannedSession, nextRun } from '../../data/app';
import { db } from '../../data/instance';
import { localDay } from '../util';

export interface RunPlanState {
  plan: RunPlan;
  runs: RunLog[];
  next: RunProgramRef;
  /** The sessions of the lifting week in progress (week of the next undone session). */
  sessions: PlannedSession[];
  liftWeekNo: number | null;
  /** Weekdays used for lifting: the saved ones, or assumed from days per week. */
  liftDays: number[];
  liftDaysAssumed: boolean;
  lifts: LiftDay[];
  /** Weekdays runs are planned on (chosen, topped up with suggestions). */
  runDays: number[];
  nudges: RunNudge[];
  today: string;
  runDates: string[];
}

/** The run schedule next to the lifting week. Reads lifting records only to place sessions on weekdays. */
export async function loadRunPlan(): Promise<RunPlanState> {
  const [plan, runs, next, profile, meso] = await Promise.all([getRunPlan(db), listRuns(db), nextRun(db), getProfile(db), getActiveMeso(db)]);
  const logs = meso ? await getLogs(db, meso.id) : [];
  const upcoming = meso ? nextPlannedSession(meso, logs) : null;
  const liftWeekNo = meso ? upcoming?.week ?? meso.weeks : null;
  const sessions = meso && liftWeekNo ? meso.sessions.filter((s) => s.week === liftWeekNo) : [];
  const liftDaysAssumed = plan.liftDays.length === 0;
  const liftDays = liftDaysAssumed ? assumedLiftDays(profile?.daysPerWeek ?? 3) : plan.liftDays;
  const lifts = liftWeek(sessions, liftDays);
  const runDays = resolveRunDays(plan, lifts);
  return {
    plan, runs, next, sessions, liftWeekNo, liftDays, liftDaysAssumed, lifts, runDays, nudges: runNudges(runDays, lifts),
    today: localDay(new Date()), runDates: runs.filter(isRunLog).map((r) => localDay(r.date)), // walks and rides don't fill a run day
  };
}

export function useRunPlan(deps: unknown[] = []) {
  const [state, setState] = useState<RunPlanState | null>(null);
  const reload = async () => setState(await loadRunPlan());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload().catch(() => setState(null)); }, deps);
  return { state, reload };
}
