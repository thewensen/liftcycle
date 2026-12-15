import { blendParams, weaknessWeight } from './goals';
import { ALL_GROUPS, getExercise, hasExercise, PAIRS } from './exercises';
import { isStalled } from './progression';
import { isAdhocId } from './types';
import type { Goals, LiftState, LoggedSession, Mesocycle, MuscleGroup, Weakness, WeaknessType } from './types';

/** Practitioner reference bands (thin evidence; plan 2.6b). */
export const RATIO_BANDS: { name: string; num: string; den: string; lo: number; hi: number }[] = [
  { name: 'Deadlift : Squat', num: 'deadlift', den: 'squat', lo: 1.05, hi: 1.25 },
  { name: 'Squat : Bench', num: 'squat', den: 'bench', lo: 1.2, hi: 1.5 },
  { name: 'Overhead : Bench', num: 'ohp', den: 'bench', lo: 0.6, hi: 0.7 },
  { name: 'Row : Bench', num: 'row', den: 'bench', lo: 0.7, hi: 1.0 },
];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Average weekly hard sets (RIR <= 4 or unreported) per muscle group, excluding deload weeks. */
export function weeklyVolume(meso: Mesocycle, logs: LoggedSession[]): Record<MuscleGroup, number> {
  const planned = new Map(meso.sessions.map((s) => [s.id, s]));
  const totals = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
  const weeks = new Set<number>();
  for (const log of logs) {
    const ps = planned.get(log.plannedSessionId);
    if (!ps || ps.deload) continue;
    weeks.add(ps.week);
    for (const set of log.sets) {
      if (set.warmup) continue;
      if (set.rir !== undefined && set.rir > 4) continue;
      if (!hasExercise(set.exerciseId)) continue;
      for (const m of getExercise(set.exerciseId).muscles) if (m.group in totals) totals[m.group] += m.weight; // core is not tracked
    }
  }
  const n = Math.max(1, weeks.size);
  for (const g of ALL_GROUPS) totals[g] = totals[g] / n;
  return totals;
}

/**
 * Muscles worth prioritising from detected weaknesses. Muscle-level evidence first (low volume,
 * imbalance), then lagging strength ratios, then stalls (a stalled lift says less about the muscle),
 * each by priority. Ratios and stalls name the lift's primary muscle.
 */
export function suggestedPriorities(ws: Weakness[], max = 3): MuscleGroup[] {
  const tier = (w: Weakness) => (w.type === 'volume' || w.type === 'balance' ? 0 : w.type === 'ratio' ? 1 : 2);
  const out: MuscleGroup[] = [];
  for (const w of [...ws].sort((a, b) => tier(a) - tier(b) || b.priority - a.priority)) {
    let g: MuscleGroup | null = null;
    if (w.type === 'volume' || w.type === 'balance') g = w.target as MuscleGroup;
    else if (w.type === 'ratio' || w.type === 'stall') g = getExercise(w.target).muscles[0].group;
    if (g && (ALL_GROUPS as string[]).includes(g) && !out.includes(g)) out.push(g);
    if (out.length >= max) break;
  }
  return out;
}

export interface DetectInput {
  meso: Mesocycle;
  logs: LoggedSession[];
  liftStates: LiftState[];
  goals: Goals;
  novice: boolean;
}

export function detectWeaknesses(input: DetectInput): Weakness[] {
  const { meso, logs, liftStates, goals, novice } = input;
  const out: Weakness[] = [];
  const add = (type: WeaknessType, target: string, severity: number, confidence: number, evidence: string) => {
    severity = clamp01(severity);
    out.push({ type, target, severity, confidence, priority: severity * confidence * weaknessWeight(type, goals), evidence });
  };

  // Adherence
  const planned = meso.sessions.length;
  const done = new Set(logs.map((l) => l.plannedSessionId).filter((id) => !isAdhocId(id))).size; // Quick workouts are not planned sessions
  const adherence = planned ? done / planned : 1;
  if (adherence < 0.8) {
    add('adherence', 'sessions', 1 - adherence, 0.9, `Completed ${done} of ${planned} planned sessions`);
  }
  const lowData = done < 2;

  // Volume vs goal band, and paired-group balance
  if (!lowData) {
    const vol = weeklyVolume(meso, logs);
    const [min] = blendParams(goals).setsBand;
    for (const g of ALL_GROUPS) {
      if (vol[g] < min) {
        const sev = (min - vol[g]) / min;
        if (novice && sev < 0.5) continue; // novices: gross gaps only
        add('volume', g, sev, 0.6, `${vol[g].toFixed(1)} hard sets/week vs target of at least ${min}`);
      }
    }
    if (!novice) {
      for (const [a, b] of PAIRS) {
        const [weak, strong] = vol[a] < vol[b] ? [a, b] : [b, a];
        if (vol[strong] > 0 && vol[weak] < 0.6 * vol[strong]) {
          add('balance', weak, 1 - vol[weak] / vol[strong], 0.6,
            `${weak} ${vol[weak].toFixed(1)} vs ${strong} ${vol[strong].toFixed(1)} sets/week`);
        }
      }
    }
  }

  const byId = new Map(liftStates.map((s) => [s.exerciseId, s]));

  // Strength ratios (main track only; noisy for novices)
  if (!novice) {
    for (const r of RATIO_BANDS) {
      const n = byId.get(r.num);
      const d = byId.get(r.den);
      if (!n?.e1rm || !d?.e1rm || n.track !== 'main' || d.track !== 'main') continue;
      const ratio = n.e1rm / d.e1rm;
      if (ratio < r.lo) {
        add('ratio', r.num, ((r.lo - ratio) / r.lo) * 4, 0.4,
          `${r.name} is ${ratio.toFixed(2)} (typical ${r.lo}-${r.hi}): ${getExercise(r.num).name} may be lagging`);
      } else if (ratio > r.hi) {
        add('ratio', r.den, ((ratio - r.hi) / r.hi) * 4, 0.4,
          `${r.name} is ${ratio.toFixed(2)} (typical ${r.lo}-${r.hi}): ${getExercise(r.den).name} may be lagging`);
      }
    }
  }

  // Stalls
  for (const s of liftStates) {
    if (!hasExercise(s.exerciseId)) continue; // a custom exercise whose record has not arrived yet
    const ex = getExercise(s.exerciseId);
    const scheme = ex.main ? (s.track === 'novice' ? 'lp' : 'dup') : 'dp';
    if (isStalled(s, scheme)) {
      add('stall', s.exerciseId, 0.6, 0.7, `${ex.name} has not progressed over its last few sessions`);
    }
  }

  // Strength retention (fat-loss goal)
  if (goals.fat > 0) {
    for (const [id, start] of Object.entries(meso.startE1rm)) {
      const end = byId.get(id)?.e1rm;
      if (!end || !start || !hasExercise(id)) continue;
      const drop = (start - end) / start;
      if (drop > 0.05) {
        add('retention', id, drop * 5, 0.6, `${getExercise(id).name} e1RM fell ${(drop * 100).toFixed(0)}% this cycle`);
      }
    }
  }

  return out.sort((a, b) => b.priority - a.priority);
}
