// Plan quality checks (spec: aios/plans/session-construction-rules.md). Pure and deterministic.
//
// `auditPlan` runs the spec's rules on a plan: hard constraints (the generator must never break them)
// and soft targets (weekly volume, frequency, session time, balance). Every finding carries a
// plain-language message for the app; rule ids are for code and tests only.
import { canDo, DEFAULT_EQUIPMENT } from './equipment';
import { ALL_GROUPS, EXERCISES, getExercise } from './exercises';
import { blendParams, normaliseGoals } from './goals';
import {
  COVERAGE_RULES, dayDirection, dayOverlap, dayRegion, hingeFamily, HARD_OVER_TIME, LONG_SESSION_SET_CAP, MAX_SAME_DAYS, NEAR_IDENTICAL, MAX_PER_DAY, MUSCLE_SESSION_CAP, OVER_TIME_FACTOR, PRIORITY_MUSCLE_SESSION_CAP,
  sameMovement, SESSION_SET_CAP,
} from './cycle';
import { demandOf, estimateMinutes, HEAVY_HINGES, HINGE_REPS, orderIds, roleOf, zoneOf } from './session';
import { maxSetsFor, volumeTargets, weekVolume } from './volume';
import type { EquipmentProfile, Mesocycle, MuscleGroup, PlannedSession } from './types';

export type AuditRule =
  // hard
  | 'order' | 'intent' | 'hinge' | 'region' | 'duplicate' | 'heavy-pair' | 'exercise-count' | 'session-sets' | 'muscle-session-sets'
  | 'exercise-sets' | 'priority-guard' | 'hinge-duplicate' | 'time-cap' | 'goal-reps' | 'variation' | 'near-identical' | 'demanding-first'
  // soft
  | 'volume-low' | 'volume-high' | 'small-muscle' | 'frequency' | 'time' | 'coverage' | 'repeat-variant';

export const HARD_RULES: AuditRule[] = [
  'order', 'intent', 'hinge', 'region', 'duplicate', 'heavy-pair', 'exercise-count', 'session-sets', 'muscle-session-sets', 'exercise-sets', 'priority-guard',
  'hinge-duplicate', 'time-cap', 'goal-reps', 'variation', 'near-identical', 'demanding-first',
];
export const SOFT_RULES: AuditRule[] = ['volume-low', 'volume-high', 'small-muscle', 'frequency', 'time', 'coverage', 'repeat-variant', 'near-identical'];
/**
 * Safety rules: a swap or custom plan that breaks one is blocked. Only the heavy-hinge rule (heavy days, 6 reps at
 * most) is a safety rule. Set limits (session, muscle, exercise), the time cap and the heavy pair are quality
 * rules: the generator avoids them, and a user's swap or custom plan gets a warning, not a block.
 */
export const SAFETY_RULES: AuditRule[] = ['hinge'];
/** Quality limits that were safety blocks before: shown as warnings on swaps and custom plans. */
export const QUALITY_LIMIT_RULES: AuditRule[] = ['heavy-pair', 'session-sets', 'muscle-session-sets', 'exercise-sets', 'time-cap'];

/** Why a soft target is missed (filled in by `explainPlan`, which compares with other settings). */
export type Cause = 'time' | 'equipment' | 'days' | 'split';

export interface Finding {
  rule: AuditRule;
  severity: 'hard' | 'soft';
  message: string;
  group?: MuscleGroup;
  sessionId?: string;
  /** Weekly sets now and the target (volume findings). */
  sets?: number;
  target?: number;
  cause?: Cause;
}

export interface AuditProfile {
  priorities?: readonly MuscleGroup[];
  /** Session length (minutes). Absent: no time target. */
  sessionMinutes?: number;
  equipment?: EquipmentProfile;
}

export interface PlanAudit {
  findings: Finding[];
  hard: Finding[];
  soft: Finding[];
  /** Weekly sets (week 1) and the target per muscle with a target. */
  volume: Record<MuscleGroup, number>;
  targets: Record<MuscleGroup, number>;
  /** Muscles with a target that are in range. */
  inRange: MuscleGroup[];
  /** Plans made before engine 1.6 have no intent or computed order: only the weekly checks run. */
  legacy: boolean;
}

/** Small muscles get plenty of indirect work from compounds: their floor is two sets under the band's. */
export const SMALL_MUSCLES: MuscleGroup[] = ['biceps', 'triceps', 'calves'];
export const SMALL_FLOOR_OFFSET = 2;
export const SMALL_FLOOR_MIN = 4;
/** A priority may sit this many sets over the band top (R5.2). */
export const PRIORITY_OVER_TOP = 2;
/** Rounding slack on weekly targets (half sets). */
const SLACK = 0.5;

export const MUSCLE_NAME: Record<MuscleGroup, string> = {
  chest: 'chest', back: 'back', shoulders: 'shoulders', biceps: 'biceps', triceps: 'triceps',
  quads: 'quads', hamstrings: 'hamstrings', glutes: 'glutes', calves: 'calves', core: 'core',
} as Record<MuscleGroup, string>;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (n: number) => String(Math.round(n * 10) / 10);
const ids = (s: PlannedSession) => s.exercises.map((e) => e.exerciseId);
const dayName = (s: PlannedSession) => `Day ${s.day}`;
const primaryOf = (id: string) => getExercise(id).muscles[0].group;
const KNEE = ['squat', 'lunge'];

/** Week-1 weekly set target per muscle the audit holds the plan to (0 = no target). */
export function auditTargets(meso: Pick<Mesocycle, 'goals'>, priorities: readonly MuscleGroup[]): Record<MuscleGroup, number> {
  const t = volumeTargets(meso.goals, [...priorities]);
  for (const g of SMALL_MUSCLES) if (!priorities.includes(g) && t[g] > 0) t[g] = Math.max(SMALL_FLOOR_MIN, t[g] - SMALL_FLOOR_OFFSET);
  return t;
}

/** Muscles that must be trained on 2+ days a week: the frequency repair's set (calves only as a priority). */
export function frequencyMuscles(meso: Pick<Mesocycle, 'goals'>, priorities: readonly MuscleGroup[]): MuscleGroup[] {
  const g = normaliseGoals(meso.goals);
  return ALL_GROUPS.filter((m) => priorities.includes(m) || (g.hyp >= 0.3 && m !== 'calves'));
}

const trainsOn = (s: PlannedSession, g: MuscleGroup) =>
  ids(s).reduce((a, id) => a + (getExercise(id).muscles.find((m) => m.group === g)?.weight ?? 0), 0) >= 1;

export function auditPlan(plan: Pick<Mesocycle, 'sessions' | 'goals' | 'adjustments'> & Partial<Pick<Mesocycle, 'priorities' | 'equipmentSnapshot' | 'model'>>, profile: AuditProfile = {}): PlanAudit {
  const priorities = [...(profile.priorities ?? plan.priorities ?? [])];
  const eq = profile.equipment ?? plan.equipmentSnapshot ?? DEFAULT_EQUIPMENT;
  const minutes = profile.sessionMinutes;
  const isPrio = (g: MuscleGroup) => priorities.includes(g);
  const findings: Finding[] = [];
  const hard = (rule: AuditRule, message: string, extra: Partial<Finding> = {}) => findings.push({ rule, severity: 'hard', message, ...extra });
  const soft = (rule: AuditRule, message: string, extra: Partial<Finding> = {}) => findings.push({ rule, severity: 'soft', message, ...extra });
  const legacy = plan.sessions.some((s) => !s.intent);
  const goals = normaliseGoals(plan.goals);
  const [, bandTop] = blendParams(goals).setsBand;
  const targets = auditTargets(plan, priorities);

  // ------------------------------------------------------------------ hard, per session
  if (!legacy) {
    const setCap = (minutes ?? 0) >= 90 ? LONG_SESSION_SET_CAP : SESSION_SET_CAP;
    for (const s of plan.sessions) {
      const x = ids(s);
      const at = { sessionId: s.id };
      const where = `Week ${s.week}, ${dayName(s)}`;
      if (x.join() !== orderIds(x, { priorities }).join()) hard('order', `${where}: the heaviest lifts should come first.`, at);
      if (s.zones) {
        for (const e of s.exercises) {
          const [lo, hi] = zoneOf(e.exerciseId, s.zones);
          if (e.repMin !== lo || e.repMax !== hi) hard('intent', `${where}: ${getExercise(e.exerciseId).name} doesn't match the day's rep ranges.`, at);
        }
      }
      for (const e of s.exercises.filter((y) => HEAVY_HINGES.has(y.exerciseId))) {
        if (e.repMax > HINGE_REPS[1] || s.intent !== 'heavy') hard('hinge', `${where}: ${getExercise(e.exerciseId).name} only on heavy days, 6 reps at most.`, at);
      }
      // Region (R1.2): a day of lower-body compounds only takes no upper-body work, and the reverse.
      const comp = x.filter((id) => roleOf(id) === 'primary' || roleOf(id) === 'secondary');
      const lowerComp = comp.filter((id) => getExercise(id).lower).length;
      if (comp.length && dayRegion(x) === 'full' && (lowerComp === 0 || lowerComp === comp.length)) {
        const odd = x.filter((id) => getExercise(id).lower !== (lowerComp > 0));
        hard('region', `${where}: ${odd.map((id) => getExercise(id).name).join(', ')} doesn't belong on a ${lowerComp ? 'leg' : 'upper-body'} day.`, at);
      }
      const dir = dayDirection(x);
      const wrong = x.filter((id) => roleOf(id) === 'isolation' && ((dir === 'push' && primaryOf(id) === 'biceps') || (dir === 'pull' && primaryOf(id) === 'triceps')));
      if (wrong.length) hard('region', `${where}: ${wrong.map((id) => getExercise(id).name).join(', ')} doesn't belong on a ${dir} day.`, at);
      const prim = x.filter((id) => roleOf(id) === 'primary');
      if (prim.length && demandOf(x[0]) < Math.max(...prim.map(demandOf))) hard('demanding-first', `${where}: ${getExercise(prim.sort((a, b) => demandOf(b) - demandOf(a))[0]).name} should come first, while you are fresh.`, at);
      if (minutes && !s.deload) {
        const est = s.minutes ?? estimateMinutes(s.exercises, s.intent);
        if (est > minutes * HARD_OVER_TIME) hard('time-cap', `${where}: about ${est} min, far over your ${minutes} min.`, at);
      }
      if (s.zones && plan.model && plan.model !== 'lp') {
        for (const e of s.exercises.filter((y) => getExercise(y.exerciseId).main && !HEAVY_HINGES.has(y.exerciseId))) {
          const bad = (goals.str >= 0.6 && s.intent === 'heavy' && e.repMax > 6) || (goals.str < 0.3 && e.repMin < 5);
          if (bad) hard('goal-reps', `${where}: ${getExercise(e.exerciseId).name} at ${e.repMin}–${e.repMax} reps doesn't fit your goals.`, at);
        }
      }
      for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) {
        if (hingeFamily(x[i]) && hingeFamily(x[j])) hard('hinge-duplicate', `${where}: ${getExercise(x[i]).name} and ${getExercise(x[j]).name} are both heavy hip hinges; one is enough.`, at);
        else if (sameMovement(x[i], x[j])) hard('duplicate', `${where}: ${getExercise(x[i]).name} and ${getExercise(x[j]).name} are the same movement.`, at);
      }
      const d5 = s.exercises.filter((e) => demandOf(e.exerciseId) === 5);
      if (d5.length > 2 || (d5.length === 2 && Math.min(d5[0].sets, d5[1].sets) > 0.7 * Math.max(d5[0].sets, d5[1].sets))) {
        hard('heavy-pair', `${where}: too much heavy squatting and deadlifting in one session.`, at);
      }
      if (x.length > MAX_PER_DAY || x.length < 3) hard('exercise-count', `${where}: ${x.length} exercises (3 to ${MAX_PER_DAY} keeps a session useful).`, at);
      const total = s.exercises.reduce((a, e) => a + e.sets, 0);
      if (total > setCap) hard('session-sets', `${where}: ${total} sets, more than ${setCap} in one session.`, at);
      for (const g of ALL_GROUPS) {
        const n = s.exercises.filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1)).reduce((a, e) => a + e.sets, 0);
        const c = isPrio(g) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP;
        if (n > c) hard('muscle-session-sets', `${where}: ${n} sets for ${MUSCLE_NAME[g]}, more than ${c} in one session.`, { ...at, group: g });
      }
      for (const e of s.exercises) {
        const m = maxSetsFor(e.exerciseId) + Math.max(0, plan.adjustments.extraSets[e.exerciseId] ?? 0);
        if (e.sets > m) hard('exercise-sets', `${where}: ${e.sets} sets of ${getExercise(e.exerciseId).name} (at most ${m}).`, at);
      }
    }
  }

  // ------------------------------------------------------------------ weekly (week 1)
  const week1 = plan.sessions.filter((s) => s.week === 1);
  if (!legacy) {
    if (week1.length >= 4 && plan.model && plan.model !== 'lp' && new Set(week1.map((s) => s.intent)).size < 2) {
      hard('variation', 'Every day has the same effort; a mix of heavy and moderate days recovers better.');
    }
    for (let j = 1; j < week1.length; j++) for (let i = 0; i < j; i++) {
      if (dayOverlap(ids(week1[i]), ids(week1[j])) < NEAR_IDENTICAL) continue;
      // Hard when the days share an intent or the kit has another exercise for a shared one; with
      // different intents and no alternative in the kit, it is reported (soft).
      const used = new Set(week1.flatMap(ids));
      const shared = ids(week1[j]).filter((id) => ids(week1[i]).includes(id));
      const alt = shared.some((id) => EXERCISES.some((e) => !used.has(e.id) && canDo(e.id, eq) && roleOf(e.id) === roleOf(id)
        && e.muscles[0].group === primaryOf(id) && (e.pattern === getExercise(id).pattern || (KNEE.includes(e.pattern) && KNEE.includes(getExercise(id).pattern)))));
      const msg = `${dayName(week1[i])} and ${dayName(week1[j])} are almost the same session.`;
      if (week1[i].intent === week1[j].intent || alt) hard('near-identical', msg); else soft('near-identical', `${msg} Your equipment allows few other exercises; the reps differ.`);
    }
    for (const id of [...new Set(week1.flatMap(ids))]) {
      const n = week1.filter((s) => ids(s).includes(id)).length;
      if (!getExercise(id).main && n >= MAX_SAME_DAYS) soft('repeat-variant', `${getExercise(id).name} on ${n} days a week; varying it spreads the stress.`);
    }
  }
  const volume = weekVolume({ sessions: week1 }, 1);
  // Priority guard: no non-priority muscle ends the week above a priority while a set could still come off it.
  if (!legacy && priorities.length) {
    for (const w of [...new Set(plan.sessions.filter((s) => !s.deload).map((s) => s.week))]) {
      const ws = plan.sessions.filter((s) => s.week === w);
      const v = weekVolume({ sessions: ws }, w);
      const trimmable = (o: MuscleGroup) => ws.some((s) => s.exercises.some((e) => {
        const ex = getExercise(e.exerciseId);
        return e.sets > 2 && roleOf(e.exerciseId) !== 'primary' && ex.muscles.some((m) => m.group === o && m.weight >= 1)
          && !ex.muscles.some((m) => m.weight >= 1 && isPrio(m.group))
          && ex.muscles.every((m) => !(m.group in v) || isPrio(m.group) || v[m.group] - m.weight >= 8 - 1e-9);
      }));
      for (const p of priorities.filter((g) => g in v)) for (const o of ALL_GROUPS.filter((g) => !isPrio(g))) {
        if (v[p] + 1e-9 < v[o] && trimmable(o)) {
          hard('priority-guard', `Week ${w}: ${MUSCLE_NAME[o]} gets more sets than your priority ${MUSCLE_NAME[p]}.`, { group: p });
        }
      }
    }
  }

  // ------------------------------------------------------------------ soft
  const inRange: MuscleGroup[] = [];
  for (const g of ALL_GROUPS) {
    const t = targets[g];
    const v = volume[g];
    if (t > 0 && v < t - SLACK) {
      const small = SMALL_MUSCLES.includes(g) && !isPrio(g);
      soft(small ? 'small-muscle' : 'volume-low', `${cap(MUSCLE_NAME[g])}: ${fmt(v)} sets a week, target ${fmt(t)}.`, { group: g, sets: v, target: t });
      continue;
    }
    const top = bandTop + (isPrio(g) ? PRIORITY_OVER_TOP : 0);
    if (t > 0 && v > top + SLACK) {
      soft('volume-high', `${cap(MUSCLE_NAME[g])}: ${fmt(v)} sets a week, more than the ${fmt(top)} that still pays off.`, { group: g, sets: v, target: top });
      continue;
    }
    if (t > 0) inRange.push(g);
  }
  if (week1.length >= 2) {
    for (const g of frequencyMuscles(plan, priorities)) {
      // Small muscles with a low target may be trained once a week (R1.1).
      if (SMALL_MUSCLES.includes(g) && !isPrio(g) && targets[g] <= 6) continue;
      const n = week1.filter((s) => trainsOn(s, g)).length;
      if (n < 2) soft('frequency', `${cap(MUSCLE_NAME[g])} is trained on ${n === 0 ? 'no day' : 'one day'} a week; twice works better.`, { group: g });
    }
  }
  if (minutes) {
    const long = plan.sessions.filter((s) => !s.deload && s.week === 1).map((s) => ({ s, m: s.minutes ?? estimateMinutes(s.exercises, s.intent) }))
      .filter(({ m }) => m > minutes * OVER_TIME_FACTOR);
    if (long.length) {
      const worst = Math.max(...long.map(({ m }) => m));
      soft('time', `${long.map(({ s }) => dayName(s)).join(', ')}: about ${worst} min, longer than your ${minutes} min.`, { sets: worst, target: minutes });
    }
  }
  const g2 = goals;
  if (g2.hyp >= 0.3 || g2.str >= 0.3) {
    for (const rule of COVERAGE_RULES) {
      const possible = EXERCISES.some((e) => rule.patterns.includes(e.pattern) && canDo(e.id, eq) && roleOf(e.id) !== 'primary');
      if (!possible) continue;
      const n = week1.filter((s) => ids(s).some((id) => rule.patterns.includes(getExercise(id).pattern))).length;
      if (n < Math.min(rule.days, week1.length)) soft('coverage', `Only ${n} day${n === 1 ? '' : 's'} with a ${rule.name} exercise; ${rule.days} is better.`);
    }
  }

  return { findings, hard: findings.filter((f) => f.severity === 'hard'), soft: findings.filter((f) => f.severity === 'soft'), volume, targets, inRange, legacy };
}

/** A single number for comparing plans: hard findings dominate, then how far below target volume sits. */
export function auditScore(a: PlanAudit): number {
  let s = a.hard.length * 1000;
  for (const f of a.soft) {
    if ((f.rule === 'volume-low' || f.rule === 'small-muscle') && f.target !== undefined && f.sets !== undefined) s += (f.target - f.sets) * (f.rule === 'volume-low' ? 2 : 1);
    else if (f.rule === 'volume-high' && f.target !== undefined && f.sets !== undefined) s += (f.sets - f.target) * 0.5;
    else if (f.rule === 'time') s += 5 + Math.max(0, (f.sets ?? 0) - (f.target ?? 0) * 1.1);
    else s += 2;
  }
  return Math.round(s * 10) / 10;
}

const strip = (m: string) => m.replace(/^Week \d+(, |: )/, '');

/**
 * What a swap would break (R3.8): hard findings the plan with `sessions` has that `plan` doesn't, one
 * per problem (not per week), worded without the week. The app shows them before the swap is saved;
 * a swap is the user's choice, so it is a warning, not a block.
 */
export function auditSwap(plan: Parameters<typeof auditPlan>[0], sessions: PlannedSession[], profile: AuditProfile = {}): Finding[] {
  const before = new Set(auditPlan(plan, profile).hard.map((f) => `${f.rule}|${strip(f.message)}`));
  const out = new Map<string, Finding>();
  for (const f of auditPlan({ ...plan, sessions }, profile).hard) {
    const k = `${f.rule}|${strip(f.message)}`;
    if (!before.has(k) && !out.has(k)) out.set(k, { ...f, message: strip(f.message), sessionId: undefined });
  }
  return [...out.values()];
}
