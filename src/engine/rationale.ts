// Why the plan looks the way it does. Pure: derived from the cycle alone.
import { ALL_GROUPS, getExercise } from './exercises';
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

export function planRationale(meso: Mesocycle): PlanRationale {
  const week1 = meso.sessions.filter((s) => s.week === 1);
  const volume = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
  for (const s of week1) for (const e of s.exercises) for (const m of getExercise(e.exerciseId).muscles) {
    if (m.group in volume) volume[m.group] += e.sets * m.weight;
  }
  for (const g of ALL_GROUPS) volume[g] = Math.round(volume[g] * 10) / 10;
  const band = blendParams(normaliseGoals(meso.goals)).setsBand;
  const ramp = meso.sessions.find((s) => s.exercises.some((e) => e.reasons.includes('Volume ramp')));
  const rampWeek = ramp ? ramp.week : null;

  const emphasis: PlanRationale['emphasis'] = [];
  const seen = new Set<MuscleGroup>();
  const add = (group: MuscleGroup, why: string) => { if (!seen.has(group) && group in volume) { seen.add(group); emphasis.push({ group, why }); } };
  for (const [id, n] of Object.entries(meso.adjustments.extraSets)) {
    if (n > 0) add(getExercise(id).muscles[0].group, `+${n} set${n > 1 ? 's' : ''} on ${getExercise(id).name}: it was below target last cycle.`);
  }
  for (const id of meso.adjustments.added) add(getExercise(id).muscles[0].group, `${getExercise(id).name} added to bring up a weak point.`);
  for (const g of ALL_GROUPS) {
    if (volume[g] > band[1]) add(g, 'Above the band: several compound lifts in this split work it too.');
    else if (volume[g] < band[0]) add(g, rampWeek ? `Below the band in week 1; sets rise from week ${rampWeek}.` : 'Below the band with this split; it gets indirect work from compound lifts.');
  }
  return {
    days: week1.map((s) => focusOf(s.exercises.map((e) => e.exerciseId))),
    volume, band, emphasis, rampWeek,
    deloadWeek: meso.sessions.find((s) => s.deload)?.week ?? null,
    weeks: meso.weeks,
  };
}
