// Weekly-volume balancing for a generated cycle. Pure and deterministic.
//
// Goal (user decision): the plan must never give the least volume to the muscles the user most wants
// to bring up. In week 1 every muscle the user wants to grow starts at the band floor (MEV-ish) and
// each priority muscle at floor + 2; the volume ramp then builds up from there. The total stays
// within SETS_CAP_FACTOR of the unbalanced plan by trimming accessories whose muscles are ahead.
import { canDo, DEFAULT_EQUIPMENT } from './equipment';
import { ACCESSORY_FOR, ALL_GROUPS, getExercise } from './exercises';
import { blendParams, normaliseGoals } from './goals';
import type { GenerateInput } from './cycle';
import { roleOf } from './session';
import type { Goals, Mesocycle, MuscleGroup } from './types';

/** Extra priority volume may grow the weekly total at most this much over the unbalanced plan. */
export const SETS_CAP_FACTOR = 1.15;
/** Hard ceiling: even raising muscles to their floor never grows the weekly total past this. */
export const HARD_CAP_FACTOR = 1.3;
/** Extra sets a priority muscle starts with above the band floor. */
export const PRIORITY_BONUS = 2;
export const MAX_SETS = { main: 5, deadlift: 3, accessory: 6, hinge: 4 };
/** Most sets of one exercise in one session: a loaded hinge accessory (DB RDL, good morning) stops at 4. */
export function maxSetsFor(id: string): number {
  if (id === 'deadlift') return MAX_SETS.deadlift;
  const ex = getExercise(id);
  if (ex.main || roleOf(id) === 'primary') return MAX_SETS.main;
  if (ex.movement === 'rdl' || id === 'good_morning') return MAX_SETS.hinge;
  return MAX_SETS.accessory;
}

/** Hard sets per tracked muscle in one week of a cycle (primary 1, secondary 0.5). */
export function weekVolume(meso: Pick<Mesocycle, 'sessions'>, week = 1): Record<MuscleGroup, number> {
  const v = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
  for (const s of meso.sessions) {
    if (s.week !== week) continue;
    for (const e of s.exercises) for (const m of getExercise(e.exerciseId).muscles) if (m.group in v) v[m.group] += e.sets * m.weight;
  }
  for (const g of ALL_GROUPS) v[g] = Math.round(v[g] * 10) / 10;
  return v;
}

/** Tracked muscles the plan gives no sets in any week: "not in this plan" on charts, never a missed target. */
export function unplannedMuscles(meso: Pick<Mesocycle, 'sessions'>): MuscleGroup[] {
  const weeks = [...new Set(meso.sessions.map((s) => s.week))].map((w) => weekVolume(meso, w));
  return ALL_GROUPS.filter((g) => weeks.every((v) => !v[g]));
}

/** A muscle whose planned weekly sets move by at least this many sets is worth a note after a swap. */
export const VOLUME_NOTE_MIN = 2;

export interface VolumeChange { group: MuscleGroup; before: number; after: number }

/**
 * Weekly hard sets per muscle before and after replacing exercises in one week (each by its own
 * muscles). Only muscles that move by `VOLUME_NOTE_MIN` sets or more, biggest change first.
 */
export function weekVolumeChange(
  meso: Pick<Mesocycle, 'sessions'>, week: number, swaps: { sessionId: string; from: string; to: string }[],
): VolumeChange[] {
  const sessions = meso.sessions.map((s) => ({
    ...s, exercises: s.exercises.map((e) => (swaps.some((w) => w.sessionId === s.id && w.from === e.exerciseId) ? { ...e, exerciseId: swaps.find((w) => w.sessionId === s.id && w.from === e.exerciseId)!.to } : e)),
  }));
  const before = weekVolume(meso, week);
  const after = weekVolume({ sessions }, week);
  return ALL_GROUPS.map((group) => ({ group, before: before[group], after: after[group] }))
    .filter((c) => Math.abs(c.after - c.before) >= VOLUME_NOTE_MIN)
    .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
}

/** Week-1 weekly-set target per muscle: floor + 2 for priorities, the floor for growth goals, else 0. */
export function volumeTargets(goals: Goals, priorities: MuscleGroup[]): Record<MuscleGroup, number> {
  const g = normaliseGoals(goals);
  const [lo] = blendParams(g).setsBand;
  const grow = g.hyp >= 0.3;
  return Object.fromEntries(ALL_GROUPS.map((m) => [m, priorities.includes(m) ? lo + PRIORITY_BONUS : grow ? lo : 0])) as Record<MuscleGroup, number>;
}

/** Main lifts and heavy vertical pulls (primary role) are never trimmed as accessories. */
const primary = (id: string) => getExercise(id).main || roleOf(id) === 'primary';
const maxSets = maxSetsFor;

export function balanceVolume(input: GenerateInput, build: (i: GenerateInput) => Mesocycle): Mesocycle {
  const priorities = input.priorities ?? [];
  const target = volumeTargets(input.goals, priorities);
  const bandTop = blendParams(normaliseGoals(input.goals)).setsBand[1];
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const isPrio = (g: MuscleGroup) => priorities.includes(g);
  let adjustments = input.adjustments;
  const weekSets = (m: Mesocycle) => m.sessions.filter((s) => s.week === 1).reduce((a, s) => a + s.exercises.reduce((b, e) => b + e.sets, 0), 0);
  // Caps are measured against the plan as the template made it, before any balancing.
  // The frequency floor for priority muscles (more exercises) still has to fit these caps.
  const original = weekSets(build({ ...input, priorities: [], balance: {} }));
  const cap = Math.round(original * SETS_CAP_FACTOR);
  const hardCap = Math.floor(original * HARD_CAP_FACTOR);

  // Up to a few passes: a pass that finds a muscle it cannot raise (its exercises are maxed) adds
  // another exercise for it and starts again.
  for (let pass = 0; ; pass++) {
    const meso = build({ ...input, adjustments, balance: {} });
    const week1 = meso.sessions.filter((s) => s.week === 1);
    const ids = [...new Set(week1.flatMap((s) => s.exercises.map((e) => e.exerciseId)))];
    const direct = (id: string, g: MuscleGroup) => getExercise(id).muscles.some((m) => m.group === g && m.weight >= 1);

    // Every muscle with a target needs an exercise that trains it directly.
    const missing = ALL_GROUPS.filter((g) => target[g] > 0 && !ids.some((id) => direct(id, g)));
    const extraFor = (g: MuscleGroup) => ACCESSORY_FOR[g].find((id) => canDo(id, eq) && !ids.includes(id) && !adjustments.added.includes(id));
    const toAdd = missing.map(extraFor).filter((x): x is string => !!x);
    if (toAdd.length && pass < 4) { adjustments = { ...adjustments, added: [...adjustments.added, ...toAdd] }; continue; }

    const occ: Record<string, number> = {};
    // A balance change applies to every session of the exercise, in every week (the volume ramp adds a
    // set later on), so limits are checked against its highest and lowest planned session.
    const hi0: Record<string, number> = {};
    const lo0: Record<string, number> = {};
    for (const s of week1) for (const e of s.exercises) occ[e.exerciseId] = (occ[e.exerciseId] ?? 0) + 1;
    for (const s of meso.sessions) {
      if (s.deload) continue;
      for (const e of s.exercises) {
        hi0[e.exerciseId] = Math.max(hi0[e.exerciseId] ?? 0, e.sets);
        lo0[e.exerciseId] = Math.min(lo0[e.exerciseId] ?? Infinity, e.sets);
      }
    }
    const V = weekVolume(meso);
    let total = weekSets(meso);
    const bal: Record<string, number> = {};
    const setsOf = (id: string) => hi0[id] + (bal[id] ?? 0); // highest session: compare with the max
    const lowOf = (id: string) => lo0[id] + (bal[id] ?? 0); // lowest session: compare with the 2-set floor
    const step = (id: string, d: number) => {
      bal[id] = (bal[id] ?? 0) + d;
      total += d * occ[id];
      for (const m of getExercise(id).muscles) if (m.group in V) V[m.group] += d * occ[id] * m.weight;
    };
    const atTarget = (g: MuscleGroup) => V[g] >= target[g] - 1e-9;
    const feedsPrio = (id: string) => getExercise(id).muscles.some((m) => m.weight >= 1 && isPrio(m.group));
    const topVol = (id: string) => Math.max(...getExercise(id).muscles.filter((m) => m.group in V).map((m) => V[m.group]));
    const spill = (id: string, g: MuscleGroup) => getExercise(id).muscles
      .reduce((a, m) => a + (m.group !== g && m.group in V && !isPrio(m.group) && atTarget(m.group) ? m.weight : 0), 0);
    // Take one set from an accessory whose muscles are all ahead of target and that does not feed a
    // priority (or `g`): the muscle with the biggest surplus gives first.
    const trimOne = (g?: MuscleGroup): boolean => {
      const surplus = (id: string) => Math.min(...getExercise(id).muscles.filter((m) => m.group in V)
        .map((m) => V[m.group] - occ[id] * m.weight - target[m.group]));
      const c = ids.filter((id) => !primary(id) && lowOf(id) > 2 && surplus(id) >= 0
        && !getExercise(id).muscles.some((m) => m.weight >= 1 && (isPrio(m.group) || m.group === g)))
        .sort((a, b) => surplus(b) - surplus(a) || (a < b ? -1 : 1));
      if (!c.length) return false;
      step(c[0], -1);
      return true;
    };
    const addFor = (g: MuscleGroup): string | null => {
      const options = ids.filter((id) => setsOf(id) < maxSets(id) && direct(id, g))
        .sort((a, b) => (primary(a) ? 10 : 0) + spill(a, g) + setsOf(a) * 0.01 - ((primary(b) ? 10 : 0) + spill(b, g) + setsOf(b) * 0.01) || (a < b ? -1 : 1));
      return options[0] ?? null;
    };

    // 1. Floors: every muscle with a target reaches it, priorities first, funded by trims when at cap.
    const stuck: MuscleGroup[] = [];
    for (let i = 0; i < 300; i++) {
      const g = ALL_GROUPS.filter((x) => !stuck.includes(x) && !atTarget(x))
        .sort((a, b) => (isPrio(b) ? 1 : 0) - (isPrio(a) ? 1 : 0) || (target[b] - V[b]) - (target[a] - V[a]))[0];
      if (!g) break;
      const id = addFor(g);
      if (!id) { stuck.push(g); continue; }
      if (total + occ[id] > cap) trimOne(g);
      if (total + occ[id] > hardCap) { stuck.push(g); continue; }
      step(id, 1);
    }
    const more = (total < hardCap ? stuck : []).map(extraFor).filter((x): x is string => !!x);
    if (more.length && pass < 4) { adjustments = { ...adjustments, added: [...adjustments.added, ...more] }; continue; }

    // 2. Priorities get at least as much as every other muscle: trim what is ahead, then add while the
    // cap allows.
    if (priorities.length) {
      const done = new Set<MuscleGroup>();
      const maxed: MuscleGroup[] = [];
      for (let i = 0; i < 300; i++) {
        // A priority stops at the top of the band: more is not better.
        const p = priorities.filter((x) => x in V && !done.has(x) && V[x] < bandTop).sort((a, b) => V[a] - V[b])[0];
        if (!p) break;
        const ahead = ALL_GROUPS.filter((g) => !isPrio(g) && V[g] > V[p] + 1e-9);
        if (!ahead.length) { done.add(p); continue; }
        if (trimOne(p)) continue;
        const id = addFor(p);
        if (id && total + occ[id] <= cap && V[p] + occ[id] <= bandTop + 1e-9) { step(id, 1); continue; }
        // At the cap: borrow a set from a priority that is well ahead of this one (never below its own target).
        if (id && V[p] + occ[id] <= bandTop + 1e-9) {
          const donor = ids.filter((x) => !primary(x) && lowOf(x) > 2 && !direct(x, p)
            && getExercise(x).muscles.every((m) => !(m.group in V) || (V[m.group] - occ[x] * m.weight >= target[m.group] - 1e-9 && (!isPrio(m.group) || m.weight < 1 || V[m.group] - occ[x] * m.weight >= V[p] + occ[id] - 1e-9))))
            .sort((a, b) => topVol(b) - topVol(a) || (a < b ? -1 : 1))[0];
          if (donor && total - occ[donor] + occ[id] <= cap) { step(donor, -1); step(id, 1); continue; }
        }
        if (!id) maxed.push(p);
        done.add(p);
      }
      // A priority still behind because its exercises are maxed gets another exercise.
      const extra = maxed.map(extraFor).filter((x): x is string => !!x);
      // Up to the hard cap: steps 4-5 then trim non-priority accessories back towards the soft cap.
      if (extra.length && pass < 4 && total < hardCap) { adjustments = { ...adjustments, added: [...adjustments.added, ...extra] }; continue; }
    }

    // 3. Non-priority muscles above the top of the band give sets back (their accessories only).
    for (let i = 0; i < 100; i++) {
      const over = ALL_GROUPS.filter((g) => !isPrio(g) && V[g] > bandTop + 1e-9);
      const id = ids.filter((x) => !primary(x) && lowOf(x) > 2
        && getExercise(x).muscles.some((m) => m.weight >= 1 && over.includes(m.group))
        && !getExercise(x).muscles.some((m) => m.weight >= 1 && isPrio(m.group))
        && getExercise(x).muscles.every((m) => !(m.group in V) || V[m.group] - occ[x] * m.weight >= target[m.group] - 1e-9)).sort()[0];
      if (!id) break;
      step(id, -1);
    }

    // 4. Keep the total sane.
    while (total > cap && trimOne()) { /* trimmed one set */ }

    // 5. Hard cap, guaranteed: trim any accessory (most-trained muscle first, priorities last); if that
    // is not enough (e.g. exercises added in a later pass), fall back to the unbalanced template.
    while (total > hardCap) {
      const id = ids.filter((x) => !primary(x) && lowOf(x) > 2)
        .sort((a, b) => (feedsPrio(a) ? 1 : 0) - (feedsPrio(b) ? 1 : 0) || topVol(b) - topVol(a) || (a < b ? -1 : 1))[0];
      if (!id) break;
      step(id, -1);
    }
    for (const id of Object.keys(bal)) if (bal[id] === 0) delete bal[id];
    const out = build({ ...input, adjustments, balance: bal });
    const plain = build({ ...input, balance: {} });
    const chosen = weekSets(out) <= hardCap ? out : weekSets(plain) <= hardCap ? plain : build({ ...input, balance: {}, frequencyOnlyForGoals: true });
    // Exercises the balancer added are part of this plan only: the stored adjustments stay the user's /
    // review's own, so the next generation (rebuild, next cycle) balances from scratch, not on top.
    return { ...chosen, adjustments: input.adjustments };
  }
}
