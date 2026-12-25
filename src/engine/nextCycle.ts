import type { Periodisation } from './goals';
import { ACCESSORY_FOR, getExercise, hasExercise, isMainLift, MAIN_LIFTS } from './exercises';
import { buildDays, EMPTY_ADJUSTMENTS, generateMesocycle, nextBlockPhase, weeklySets, type GenerateInput } from './cycle';
import { canDo, DEFAULT_EQUIPMENT } from './equipment';
import type { Adjustments, CycleChange, EquipmentProfile, Goals, LiftState, Mesocycle, MuscleGroup, SplitId, Track, Weakness } from './types';

export interface NextCycleInput {
  prev: Mesocycle;
  goals: Goals;
  daysPerWeek: number;
  /** See GenerateInput.split. */
  split?: SplitId;
  defaultTrack: Track;
  liftStates: LiftState[];
  weaknesses: Weakness[];
  id: string;
  now: string;
  /** Max weaknesses acted on (keep changes focused). */
  maxTargets?: number;
  /** Absent = commercial gym. */
  equipment?: EquipmentProfile;
  /** Muscles the user wants to bring up; turns on the volume balancer (see volume.ts). */
  priorities?: MuscleGroup[];
  /** Session length from the settings (minutes); see GenerateInput.sessionMinutes. */
  sessionMinutes?: number;
  /** See GenerateInput.hardLimit. */
  hardLimit?: boolean;
  /** See GenerateInput.periodisation. */
  periodisation?: Periodisation;
}

/** Best accessory for a muscle that the equipment allows and the program does not already have. */
export function accessoryFor(group: MuscleGroup, eq: EquipmentProfile, have: string[] = []): string | null {
  return ACCESSORY_FOR[group].find((id) => canDo(id, eq) && !have.includes(id)) ?? null;
}

export interface NextCycleResult {
  meso: Mesocycle;
  changes: CycleChange[];
}

const MIN_PRIORITY = 0.05;
const MAX_VOLUME_CHANGE = 0.2;

function cloneAdj(a: Adjustments): Adjustments {
  return { swaps: { ...a.swaps }, added: [...a.added], extraSets: {}, repShift: [...a.repShift], ...(a.keep?.length ? { keep: [...a.keep] } : {}) };
}

function liftTracks(states: LiftState[]): Record<string, Track> {
  const out: Record<string, Track> = {};
  for (const s of states) if ((MAIN_LIFTS as readonly string[]).includes(s.exerciseId) || isMainLift(s.exerciseId)) out[s.exerciseId] = s.track;
  return out;
}

/** Exercise in the program that most directly trains a group (primary mover, accessory preferred). */
function directExercise(days: string[][], group: MuscleGroup): string | null {
  const ids = [...new Set(days.flat())].filter(hasExercise);
  const hits = ids.filter((id) => getExercise(id).muscles.some((m) => m.group === group && m.weight >= 1));
  return hits.find((id) => !getExercise(id).main) ?? hits[0] ?? null;
}

/**
 * Plan the next mesocycle from goals and detected weaknesses (plan 2.7).
 * Deterministic: same inputs, same output.
 */
export function planNextCycle(input: NextCycleInput): NextCycleResult {
  const { prev, liftStates } = input;
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const changes: CycleChange[] = [];
  const adj = cloneAdj(prev.adjustments ?? EMPTY_ADJUSTMENTS);
  const tracks = liftTracks(liftStates);
  const painGroups = new Set<MuscleGroup>();
  for (const s of liftStates) {
    if (s.painFlag && hasExercise(s.exerciseId)) for (const m of getExercise(s.exerciseId).muscles) if (m.weight >= 1) painGroups.add(m.group);
  }

  // Graduations during the cycle
  for (const s of liftStates) {
    if (s.graduatedAt && s.graduatedAt >= prev.createdAt && hasExercise(s.exerciseId)) {
      changes.push({ kind: 'graduate', target: s.exerciseId, detail: `${getExercise(s.exerciseId).name} moves to the main model`, reason: 'Linear progression has slowed' });
    }
  }

  const gen = (a: Adjustments, fill: Pick<GenerateInput, 'fill' | 'maxFillSets'> = { fill: false }) => generateMesocycle({
    ...fill,
    id: input.id,
    index: prev.index + 1,
    goals: input.goals,
    daysPerWeek: input.daysPerWeek,
    split: input.split,
    liftTracks: tracks,
    defaultTrack: input.defaultTrack,
    adjustments: a,
    blockPhase: prev.model === 'block' ? nextBlockPhase(prev.blockPhase) : undefined,
    liftStates,
    now: input.now,
    equipment: input.equipment,
    priorities: input.priorities,
    sessionMinutes: input.sessionMinutes,
    hardLimit: input.hardLimit,
    periodisation: input.periodisation,
  });

  const baseline = gen(adj);
  if (baseline.model === 'block') {
    changes.push({ kind: 'phase', target: 'program', detail: `Strength block phase: ${baseline.blockPhase}`, reason: 'Strength is a main goal' });
  }
  const baseSets = Math.max(weeklySets(prev), 1);
  const withinBudget = (a: Adjustments) => weeklySets(gen(a)) <= baseSets * (1 + MAX_VOLUME_CHANGE);

  const adherenceIssue = input.weaknesses.some((w) => w.type === 'adherence' && w.priority >= MIN_PRIORITY);
  if (adherenceIssue) {
    changes.push({ kind: 'note', target: 'sessions', detail: 'No volume added this cycle', reason: 'Several sessions were missed; keep the plan achievable' });
  }

  const targets = input.weaknesses
    .filter((w) => w.priority >= MIN_PRIORITY && w.type !== 'adherence')
    .slice(0, input.maxTargets ?? 3);

  for (const w of targets) {
    const days = buildDays(input.daysPerWeek, adj, eq, input.split);
    if (w.type === 'volume' || w.type === 'balance') {
      const group = w.target as MuscleGroup;
      if (adherenceIssue) continue;
      if (painGroups.has(group)) {
        changes.push({ kind: 'note', target: group, detail: `No extra ${group} volume`, reason: 'Pain was flagged on an exercise for this muscle' });
        continue;
      }
      const ex = directExercise(days, group);
      const trial = cloneAdj(adj);
      trial.extraSets = { ...adj.extraSets };
      let change: CycleChange;
      const acc = ex ? null : accessoryFor(group, eq, days.flat());
      if (ex) {
        trial.extraSets[ex] = (trial.extraSets[ex] ?? 0) + 1;
        change = { kind: 'add_sets', target: ex, detail: `+1 set per session of ${getExercise(ex).name}`, reason: w.evidence };
      } else if (acc) {
        trial.added.push(acc);
        change = { kind: 'add_exercise', target: acc, detail: `Add ${getExercise(acc).name}`, reason: w.evidence };
      } else {
        changes.push({ kind: 'note', target: group, detail: `No ${group} exercise fits your equipment`, reason: w.evidence });
        continue;
      }
      if (withinBudget(trial)) {
        Object.assign(adj, trial);
        changes.push(change);
      } else {
        changes.push({ kind: 'note', target: group, detail: `Skipped extra ${group} volume`, reason: 'Would raise weekly volume by more than 20%' });
      }
    } else if (w.type === 'stall') {
      const ex = getExercise(w.target);
      if (ex.main && baseline.model === 'block') {
        changes.push({ kind: 'note', target: ex.id, detail: `${ex.name}: new block phase changes the stimulus`, reason: w.evidence });
      } else if (ex.main && tracks[ex.id] === 'main' && !adj.repShift.includes(ex.id)) {
        adj.repShift.push(ex.id);
        changes.push({ kind: 'rep_zone', target: ex.id, detail: `${ex.name}: swap heavy and moderate rep zones`, reason: w.evidence });
      } else if (ex.variation && !days.flat().includes(ex.variation) && !ex.main && canDo(ex.variation, eq)) {
        adj.swaps[ex.id] = ex.variation;
        changes.push({ kind: 'swap_exercise', target: ex.id, detail: `${ex.name} -> ${getExercise(ex.variation).name} for this cycle`, reason: w.evidence });
      } else if (ex.main && tracks[ex.id] === 'novice') {
        changes.push({ kind: 'note', target: ex.id, detail: `${ex.name}: keep linear progression from the reset weight`, reason: w.evidence });
      }
    } else if (w.type === 'ratio') {
      if (adherenceIssue) continue;
      const trial = cloneAdj(adj);
      trial.extraSets = { ...adj.extraSets, [w.target]: (adj.extraSets[w.target] ?? 0) + 1 };
      if (withinBudget(trial)) {
        Object.assign(adj, trial);
        changes.push({ kind: 'add_sets', target: w.target, detail: `+1 set per session of ${getExercise(w.target).name}`, reason: w.evidence });
      }
    } else if (w.type === 'retention') {
      changes.push({ kind: 'note', target: w.target, detail: `${getExercise(w.target).name}: keep the load heavy; volume is not cut`, reason: w.evidence });
    }
  }

  // Spare time is filled last, within the same +20% (unless the plan is past it anyway, e.g. more training days).
  const maxSets = Math.floor(baseSets * (1 + MAX_VOLUME_CHANGE));
  const meso = gen(adj, weeklySets(gen(adj)) <= maxSets ? { maxFillSets: maxSets } : {});
  return { meso, changes };
}
