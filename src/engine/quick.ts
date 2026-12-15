// Quick workout (spec 3.3): a one-off session for today's equipment. Pure and deterministic: the caller passes the
// week's sets, recent exercises, history and a seed. Safety caps are hard constraints (one hip hinge, no heavy
// pair, session, muscle and exercise set caps); the rest is best effort.
import { canDo } from './equipment';
import { customExerciseIds, EXERCISES, getExercise, hasExercise } from './exercises';
import { blendParams, normaliseGoals } from './goals';
import { hingeFamily, MUSCLE_SESSION_CAP, PRIORITY_MUSCLE_SESSION_CAP, SESSION_SET_CAP, sameMovement } from './cycle';
import { demandOf, estimateMinutes, orderSession, roleOf, zoneOf, zonesFor } from './session';
import { maxSetsFor } from './volume';
import type { EquipmentProfile, Goals, MuscleGroup, PlannedExercise, SessionZones, Track } from './types';

export type QuickFocus = 'today' | 'full' | 'upper' | 'lower';
export const QUICK_MINUTES = [30, 45, 60] as const;
export const QUICK_REASON = 'Quick workout';
export const PRIORITY_HINT = 'to help your priority';
export const WEAKNESS_HINT = 'to bring it up';

const FOCUS_MUSCLES: Record<Exclude<QuickFocus, 'today'>, MuscleGroup[]> = {
  full: ['quads', 'back', 'chest', 'hamstrings', 'shoulders', 'glutes', 'biceps', 'triceps'],
  upper: ['back', 'chest', 'shoulders', 'biceps', 'triceps'],
  lower: ['quads', 'hamstrings', 'glutes', 'calves'],
};
const BIG: MuscleGroup[] = ['quads', 'back', 'chest', 'hamstrings', 'glutes', 'shoulders'];
const SIZE: MuscleGroup[] = ['quads', 'glutes', 'back', 'hamstrings', 'chest', 'shoulders', 'triceps', 'biceps', 'calves'];

export interface QuickInput {
  equipment: EquipmentProfile;
  focus: QuickFocus;
  /** Exercise ids of today's planned day (focus 'today'). */
  plannedDay?: string[];
  minutes: number;
  goals: Goals;
  priorities?: readonly MuscleGroup[];
  weaknesses?: readonly MuscleGroup[];
  /** Working sets per muscle logged this week (planned and ad hoc). */
  weekSets?: Partial<Record<MuscleGroup, number>>;
  /** Exercises done in the last day (no heavy repeat). */
  recent?: readonly string[];
  /** Exercises with history (known loads), most-used first. */
  known?: readonly string[];
  liftTracks?: Record<string, Track>;
  defaultTrack?: Track;
  /** Picks among near-equal candidates ("Rebuild" passes a new one). */
  seed: number;
}

export type QuickResult =
  | { ok: true; exercises: PlannedExercise[]; zones: SessionZones; focus: QuickFocus; fellBack: boolean;
    /** One line per exercise that serves a priority or a weakness (keyed by exercise id). */
    hints: Record<string, string>; minutes: number }
  | { ok: false; reason: 'equipment' };

const primary = (id: string) => getExercise(id).muscles[0].group;

/** Muscles the session aims at, in order. */
export function quickMuscles(focus: QuickFocus, plannedDay: readonly string[] = []): MuscleGroup[] {
  if (focus !== 'today') return FOCUS_MUSCLES[focus];
  const out: MuscleGroup[] = [];
  for (const id of plannedDay) {
    if (!hasExercise(id)) continue;
    for (const m of getExercise(id).muscles) if (m.weight >= 1 && m.group !== 'core' && !out.includes(m.group)) out.push(m.group);
  }
  return out.length ? out : FOCUS_MUSCLES.full;
}

/** Every exercise the equipment allows (library and custom, not archived ones: the caller registers those it wants). */
export function quickCandidates(eq: EquipmentProfile, extra: readonly string[] = customExerciseIds()): string[] {
  return [...EXERCISES.map((e) => e.id), ...extra].filter((id) => hasExercise(id) && canDo(id, eq));
}

function prescribed(id: string, sets: number, zones: SessionZones, tracks: Record<string, Track>, track: Track): PlannedExercise {
  const ex = getExercise(id);
  const [repMin, repMax] = zoneOf(id, zones);
  const role = roleOf(id);
  const scheme = ex.main ? ((tracks[id] ?? track) === 'novice' ? 'lp' : 'dup') : 'dp';
  return { exerciseId: id, scheme, sets: Math.min(sets, maxSetsFor(id)), repMin, repMax, targetRir: role === 'primary' || role === 'secondary' ? 2 : 1, reasons: [QUICK_REASON] };
}

/** Build a Quick workout for today's equipment, focus and time. */
export function buildQuickSession(input: QuickInput): QuickResult {
  const first = build(input, input.focus);
  if (first.ok || input.focus === 'full') return first;
  const full = build(input, 'full');
  return full.ok ? { ...full, fellBack: true } : full;
}

function build(input: QuickInput, focus: QuickFocus): QuickResult {
  const goals = normaliseGoals(input.goals);
  const bandTop = blendParams(goals).setsBand[1];
  const prio = new Set(input.priorities ?? []);
  const weak = new Set(input.weaknesses ?? []);
  const week = input.weekSets ?? {};
  const known = input.known ?? [];
  const recentHeavy = (input.recent ?? []).filter((id) => hasExercise(id) && demandOf(id) >= 4);
  const zones = zonesFor('moderate', goals);
  const pool = quickCandidates(input.equipment).filter((id) => primary(id) !== 'core');
  let muscles = quickMuscles(focus, input.plannedDay);
  // Muscles already at the top of their weekly band this week are skipped (unless that leaves nothing).
  const open = muscles.filter((g) => (week[g] ?? 0) < bandTop);
  if (open.length) muscles = open;
  // Priority and weak muscles first (so trimming for time keeps them), then bigger muscles first.
  const rank = (g: MuscleGroup) => (prio.has(g) ? 0 : weak.has(g) ? 1 : 2) * 100 + SIZE.indexOf(g);
  muscles = [...muscles].sort((a, b) => rank(a) - rank(b));
  const slots = [...muscles, ...muscles.filter((g) => BIG.includes(g) && (g === 'back' || g === 'quads' || g === 'chest'))];

  const chosen: string[] = [];
  const setsOf = new Map<string, number>();
  const hints: Record<string, string> = {};
  const muscleSets = (g: MuscleGroup) => chosen.filter((id) => getExercise(id).muscles.some((m) => m.group === g && m.weight >= 1)).reduce((a, id) => a + setsOf.get(id)!, 0);
  for (const g of slots) {
    const second = chosen.some((id) => primary(id) === g);
    const options = pool.filter((id) => primary(id) === g && !chosen.includes(id)
      && !chosen.some((c) => sameMovement(c, id))
      && !(hingeFamily(id) && chosen.some(hingeFamily))
      && !(demandOf(id) === 5 && chosen.some((c) => demandOf(c) === 5))
      && !(demandOf(id) >= 4 && recentHeavy.some((r) => sameMovement(r, id) || getExercise(r).pattern === getExercise(id).pattern)));
    if (!options.length) continue;
    const score = (id: string) => {
      const ex = getExercise(id);
      const role = roleOf(id);
      let s = 0;
      // Big muscles start with a compound; a second slot or small muscles take an isolation.
      if (BIG.includes(g) && !second) s += role === 'primary' || role === 'secondary' ? 30 : 0;
      else s += role === 'isolation' || role === 'calves' ? 20 : 0;
      if (known.includes(id)) s += 25 - Math.min(10, known.indexOf(id));
      s += ex.loadType === 'bodyweight' || ex.loadType === 'band' ? 0 : 10;
      if (demandOf(id) === 5) s -= 5; // a one-off session leans away from the heaviest lifts
      return s;
    };
    const ranked = [...options].sort((a, b) => score(b) - score(a) || pool.indexOf(a) - pool.indexOf(b));
    const top = ranked.filter((id) => score(id) >= score(ranked[0]) - 5).slice(0, 3);
    const pick = top[Math.abs(Math.trunc(input.seed)) % top.length];
    let sets = 3;
    if (prio.has(g) && !second) { sets += 1; hints[pick] = `${cap(g)} +1 set ${PRIORITY_HINT}.`; }
    else if (weak.has(g) && !second) { sets += 1; hints[pick] = `${cap(g)} +1 set ${WEAKNESS_HINT}.`; }
    sets = Math.min(sets, maxSetsFor(pick));
    const capFor = (m: MuscleGroup) => (prio.has(m) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP);
    const over = getExercise(pick).muscles.some((m) => m.weight >= 1 && m.group !== 'core' && muscleSets(m.group) + sets > capFor(m.group));
    if (over) continue;
    const total = [...setsOf.values()].reduce((a, b) => a + b, 0);
    if (total + sets > SESSION_SET_CAP) break;
    chosen.push(pick);
    setsOf.set(pick, sets);
  }
  const tracks = input.liftTracks ?? {};
  const track = input.defaultTrack ?? 'main';
  let exercises = orderSession(chosen.map((id) => prescribed(id, setsOf.get(id)!, zones, tracks, track)), { priorities: [...prio] });
  // Fit the time: drop a set from the last exercises with more than 2, then the last exercises (keeping 3).
  const fits = () => estimateMinutes(exercises, 'moderate') <= input.minutes;
  while (!fits()) {
    const i = [...exercises].reverse().findIndex((e) => e.sets > 2);
    if (i >= 0) {
      const k = exercises.length - 1 - i;
      exercises = exercises.map((e, j) => (j === k ? { ...e, sets: e.sets - 1 } : e));
      continue;
    }
    if (exercises.length <= 3) break;
    const drop = exercises[exercises.length - 1].exerciseId;
    delete hints[drop];
    exercises = exercises.slice(0, -1);
  }
  if (exercises.length < 3) return { ok: false, reason: 'equipment' };
  return { ok: true, exercises, zones, focus, fellBack: false, hints, minutes: estimateMinutes(exercises, 'moderate') };
}

const cap = (g: string) => g.charAt(0).toUpperCase() + g.slice(1);

/** "I'll pick": the user's exercises with the app's sets and reps (3 sets, the moderate range), heaviest first. */
export function pickedSession(ids: readonly string[], goals: Goals, opts: { liftTracks?: Record<string, Track>; defaultTrack?: Track } = {}): { exercises: PlannedExercise[]; zones: SessionZones } {
  const zones = zonesFor('moderate', normaliseGoals(goals));
  const exercises = orderSession([...new Set(ids)].filter(hasExercise).map((id) => prescribed(id, 3, zones, opts.liftTracks ?? {}, opts.defaultTrack ?? 'main')));
  return { exercises, zones };
}
