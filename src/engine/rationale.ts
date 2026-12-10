// Why the plan looks the way it does. Pure: derived from the cycle alone.
import { ALL_GROUPS, getExercise } from './exercises';
import { weekVolume } from './volume';
import { blendParams, normaliseGoals } from './goals';
import type { Mesocycle, MuscleGroup } from './types';

export type DayFocus = 'full' | 'upper' | 'lower';

export interface PlanRationale {
  /** Focus of each training day in week 1. */
  days: DayFocus[];
  /** Planned hard sets per tracked muscle in week 1 (primary 1, secondary 0.5). */
  volume: Record<MuscleGroup, number>;
  /** Weekly hard-set target band for the goals. */
  band: [number, number];
  /** Muscles that got extra volume or sit outside the band, with a plain reason. */
  emphasis: { group: MuscleGroup; why: string }[];
  /** First week with the second-half volume ramp, if any. */
  rampWeek: number | null;
  deloadWeek: number | null;
  weeks: number;
}

const focusOf = (ids: string[]): DayFocus => {
  const lower = ids.filter((id) => getExercise(id).lower).length;
  return lower === 0 ? 'upper' : lower === ids.length ? 'lower' : 'full';
};

/** The last full-volume week (the week before the deload, or the last week). */
export function peakWeek(meso: Pick<Mesocycle, 'sessions' | 'weeks'>): number {
  const deload = meso.sessions.find((s) => s.deload)?.week;
  return deload ? deload - 1 : meso.weeks;
}

export function planRationale(meso: Mesocycle, week = 1): PlanRationale {
  const week1 = meso.sessions.filter((s) => s.week === 1);
  const volume = weekVolume(meso, week);
  const band = blendParams(normaliseGoals(meso.goals)).setsBand;
  const ramp = meso.sessions.find((s) => s.exercises.some((e) => e.reasons.includes('Volume ramp')));
  const rampWeek = ramp ? ramp.week : null;

  const emphasis: PlanRationale['emphasis'] = [];
  const floor = band[0];
  for (const g of meso.priorities ?? []) {
    if (!(g in volume)) continue;
    const d = Math.round((volume[g] - floor) * 10) / 10;
    emphasis.push({ group: g, why: `Priority: ${d >= 0 ? '+' : ''}${d} sets vs maintenance (${floor}).` });
  }
  const seen = new Set<MuscleGroup>(meso.priorities ?? []);
  const add = (group: MuscleGroup, why: string) => { if (!seen.has(group) && group in volume) { seen.add(group); emphasis.push({ group, why }); } };
  for (const [id, n] of Object.entries(meso.adjustments.extraSets)) {
    if (n > 0) add(getExercise(id).muscles[0].group, `+${n} set${n > 1 ? 's' : ''} on ${getExercise(id).name}: it was below target last cycle.`);
  }
  for (const id of meso.adjustments.added) add(getExercise(id).muscles[0].group, `${getExercise(id).name} added to bring up a weak point.`);
  for (const g of ALL_GROUPS) {
    if (volume[g] > band[1]) add(g, 'Above the band: several compound lifts in this split work it too.');
    else if (volume[g] < band[0]) add(g, rampWeek ? `Below the band in week ${week}; sets rise from week ${rampWeek}.` : 'Below the band with this split; it gets indirect work from compound lifts.');
  }
  return {
    days: week1.map((s) => focusOf(s.exercises.map((e) => e.exerciseId))),
    volume, band, emphasis, rampWeek,
    deloadWeek: meso.sessions.find((s) => s.deload)?.week ?? null,
    weeks: meso.weeks,
  };
}
