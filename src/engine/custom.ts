// Custom plans (spec 2): the user's split and exercises as a `CustomTemplate` on the cycle. The engine turns it
// into ordinary planned sessions (same zones, ramp, deload, time estimate and why line as `generateMesocycle`), so
// progression, replay, Rebuild, swaps and sync work unchanged. The app still owns loads and deloads.
// Pure and deterministic.
import { blendParams, chooseModel, normaliseGoals } from './goals';
import { canDo, DEFAULT_EQUIPMENT, substitute } from './equipment';
import { ALL_GROUPS, getExercise, hasExercise } from './exercises';
import { auditPlan, SAFETY_RULES } from './audit';
import type { AuditRule } from './audit';
import { ENGINE_VERSION, LONG_SESSION_SET_CAP, MAX_PER_DAY, MUSCLE_SESSION_CAP, overallTrack, PRIORITY_MUSCLE_SESSION_CAP, SESSION_SET_CAP } from './cycle';
import type { GenerateInput } from './cycle';
import { dayIntents, demandOf, estimateMinutes, HEAVY_HINGES, HINGE_REPS, roleOf, sessionWhy, zoneOf, zonesFor } from './session';
import { maxSetsFor } from './volume';
import { profileOf } from './quality';
import type {
  BlockPhase, CustomTemplate, Mesocycle, MuscleGroup, PlannedExercise, PlannedSession, Scheme, SessionIntent, TemplateDayType, TemplateExercise,
} from './types';

export const DAY_TYPES: TemplateDayType[] = ['full', 'upper', 'lower', 'push', 'pull', 'legs'];
export const DAY_TYPE_NAME: Record<TemplateDayType, string> = {
  full: 'Full body', upper: 'Upper body', lower: 'Lower body', push: 'Push', pull: 'Pull', legs: 'Legs',
};
/** Sets a user may fix per exercise (the editor's stepper). */
export const TEMPLATE_SETS: [number, number] = [1, 6];
/** Custom rep range limits: 2 to 8 wide (the editor's chips go up to 12-20); compounds start at 3 reps or more. */
export const REP_WIDTH: [number, number] = [2, 8];
export const MIN_EXERCISES = 3;
export const PICK_REASON = 'Your pick';
export const DEFAULT_TEMPLATE_WEEKS = 5;

const BLOCK_WEEKS: Record<BlockPhase, number> = { accumulation: 5, intensification: 4, realisation: 3 };
const BLOCK_SETS: Record<BlockPhase, number> = { accumulation: 4, intensification: 4, realisation: 3 };

/** A fixed rep range the editor accepts. */
export function validRepRange(exerciseId: string, repMin: number, repMax: number): boolean {
  const w = repMax - repMin;
  if (!Number.isInteger(repMin) || !Number.isInteger(repMax) || w < REP_WIDTH[0] || w > REP_WIDTH[1]) return false;
  const iso = hasExercise(exerciseId) && getExercise(exerciseId).pattern === 'isolation';
  return repMin >= (iso ? 1 : 3) && repMax <= 30;
}


/** A fixed set count the editor accepts, else null (Auto). */
const safeSets = (n: number | null): number | null =>
  n !== null && Number.isInteger(n) && n >= TEMPLATE_SETS[0] && n <= TEMPLATE_SETS[1] ? n : null;

/** A fixed rep range the editor accepts (heavy hinges: 3 to 6 only), else both Auto. */
function safeReps(id: string, e: TemplateExercise): Pick<TemplateExercise, 'repMin' | 'repMax'> {
  const { repMin, repMax } = e;
  const ok = repMin !== null && repMax !== null && validRepRange(id, repMin, repMax)
    && (!HEAVY_HINGES.has(id) || (repMin >= HINGE_REPS[0] && repMax <= HINGE_REPS[1]));
  return ok ? { repMin, repMax } : { repMin: null, repMax: null };
}

/**
 * Safety caps at generation, whatever the template says: exercise sets, two heavy lifts (the second at most
 * 70% of the first), session sets and sets per muscle. Trims the largest contributor first, never below 1 set.
 */
function capSets(exs: PlannedExercise[], minutes: number | undefined, prio: Set<MuscleGroup>, extra: Record<string, number>): void {
  for (const e of exs) e.sets = Math.max(1, Math.min(e.sets, maxSetsFor(e.exerciseId) + Math.max(0, extra[e.exerciseId] ?? 0)));
  const d5 = exs.filter((e) => demandOf(e.exerciseId) === 5);
  if (d5.length >= 2) {
    const [a, b] = d5;
    if (b.sets > 0.7 * a.sets) { if (a.sets < 2) a.sets = 2; b.sets = Math.max(1, Math.floor(0.7 * a.sets)); }
  }
  const trim = (pool: PlannedExercise[]) => { const t = [...pool].sort((x, y) => y.sets - x.sets)[0]; if (!t || t.sets <= 1) return false; t.sets -= 1; return true; };
  const total = () => exs.reduce((a, e) => a + e.sets, 0);
  const cap = (minutes ?? 0) >= 90 ? LONG_SESSION_SET_CAP : SESSION_SET_CAP;
  for (const g of ALL_GROUPS) {
    const pool = exs.filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1));
    const c = prio.has(g) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP;
    while (pool.reduce((a, e) => a + e.sets, 0) > c && trim(pool));
  }
  while (total() > cap && trim(exs));
}

/**
 * A custom plan's sessions for weeks 1..N. `input` is what `generateMesocycle` would get (goals, tracks, block
 * phase, equipment, priorities, session length); the template decides the days, exercises and their order.
 * Auto sets follow the app's ramp; fixed sets stay fixed (the deload still halves them when prescribed).
 * Auto reps come from the day's intent and the goal; fixed ranges are pinned.
 */
export function generateFromTemplate(t: CustomTemplate, input: GenerateInput, opts: { raw?: boolean } = {}): Mesocycle {
  const safe = !opts.raw; // raw: the template as given, so `auditTemplate` can report what the safety caps would catch
  const goals = normaliseGoals(input.goals);
  const model = chooseModel(goals, overallTrack(input), input.periodisation);
  const params = blendParams(goals);
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const priorities = input.priorities ?? [];
  const blockPhase = model === 'block' ? input.blockPhase ?? 'accumulation' : undefined;
  const keep = new Set(input.adjustments.keep ?? []);
  const substitutions: Record<string, string> = {};
  const dropped: string[] = [];
  // Cycle swaps (swap sheet, "for the rest of the cycle") and equipment substitutions apply as for app plans.
  const days: TemplateExercise[][] = t.days.map((d) => {
    const out: TemplateExercise[] = [];
    for (const e of d.exercises) {
      if (safe && out.length >= MAX_PER_DAY) break;
      let id = input.adjustments.swaps[e.exerciseId] ?? e.exerciseId;
      if (!hasExercise(id)) continue; // a custom exercise whose record has not arrived yet
      if (!canDo(id, eq) && !keep.has(id)) {
        const sub = substitute(id, eq, out.map((x) => x.exerciseId));
        if (!sub) { dropped.push(id); continue; }
        substitutions[id] = sub;
        id = sub;
      }
      if (safe && out.some((x) => x.exerciseId === id)) continue; // never the same lift twice in a day
      out.push(safe ? { ...e, exerciseId: id, sets: safeSets(e.sets), ...safeReps(id, e) } : { ...e, exerciseId: id });
    }
    let heavy = 0; // never more than two very demanding lifts in a day
    return safe ? out.filter((x) => demandOf(x.exerciseId) !== 5 || ++heavy <= 2) : out;
  });
  const idsOf = (d: TemplateExercise[]) => d.map((e) => e.exerciseId);
  const intents: SessionIntent[] = model !== 'lp' ? dayIntents(days.map(idsOf)) : days.map(() => 'heavy');
  // Deadlifts and other high-fatigue hinges only on heavy days (the safety rule `hinge`).
  days.forEach((d, i) => { if (d.some((e) => HEAVY_HINGES.has(e.exerciseId))) intents[i] = 'heavy'; });
  const zonesOf = (intent: SessionIntent) => {
    const z = zonesFor(intent, goals, blockPhase);
    return model === 'lp' ? { ...z, primary: params.mainReps } : z;
  };
  const weeks = Math.max(1, Math.min(12, Math.round(t.weeks || (model === 'block' ? BLOCK_WEEKS[blockPhase!] : DEFAULT_TEMPLATE_WEEKS))));
  const hasDeload = t.deload !== 'off' && weeks > 1;
  const workWeeks = hasDeload ? weeks - 1 : weeks;

  const sessions: PlannedSession[] = [];
  for (let w = 1; w <= weeks; w++) {
    const deload = hasDeload && w === weeks;
    const frac = workWeeks > 1 ? (Math.min(w, workWeeks) - 1) / (workWeeks - 1) : 0;
    const weekRir = Math.round(params.rirStart - (params.rirStart - params.rirEnd) * frac);
    days.forEach((day, di) => {
      const intent = intents[di];
      const zones = zonesOf(intent);
      const exercises: PlannedExercise[] = day.map((te) => {
        const id = te.exerciseId;
        const ex = getExercise(id);
        const role = roleOf(id);
        const liftTrack = input.liftTracks[id] ?? input.defaultTrack;
        const reasons: string[] = [PICK_REASON];
        const swappedFrom = Object.entries(substitutions).find(([, to]) => to === id)?.[0];
        if (swappedFrom) reasons.push(`Equipment swap: replaces ${getExercise(swappedFrom).name}`);
        let scheme: Scheme;
        let sets: number;
        let targetRir: number;
        if (ex.main && liftTrack === 'novice') {
          scheme = 'lp'; sets = id === 'deadlift' ? 2 : 3; targetRir = 2;
        } else if (ex.main) {
          scheme = model === 'block' ? 'block' : 'dup';
          sets = scheme === 'block' ? BLOCK_SETS[blockPhase!] : 3;
          if (id === 'deadlift') sets = Math.min(sets, 3);
          reasons.push(scheme === 'block' ? `Strength block: ${blockPhase}` : intent === 'heavy' ? 'Heavy day' : 'Moderate day');
          targetRir = Math.max(1, weekRir);
        } else {
          scheme = 'dp';
          sets = 3;
          if (role !== 'primary' && goals.hyp >= 0.3 && !deload && w > Math.ceil(workWeeks / 2)) { sets += 1; reasons.push('Volume ramp'); }
          targetRir = role === 'primary' || role === 'secondary' ? Math.max(1, weekRir) : Math.max(0, weekRir);
        }
        sets = Math.min(sets, maxSetsFor(id));
        // Two very demanding lifts on a day (squat and deadlift): the later one is held at 2 sets, as the app does.
        const heavy = day.filter((x) => demandOf(x.exerciseId) === 5);
        if (heavy.length === 2 && heavy[1] === te && te.sets === null) { sets = 2; reasons.push('Heavy day: 2 sets after the other heavy lift'); }
        const pinned: PlannedExercise['pinned'] = {};
        if (te.sets !== null) { sets = te.sets; pinned.sets = true; }
        let [repMin, repMax] = zoneOf(id, zones);
        if (te.repMin !== null && te.repMax !== null) { repMin = te.repMin; repMax = te.repMax; pinned.reps = true; }
        return { exerciseId: id, scheme, sets, repMin, repMax, targetRir, reasons, ...(pinned.sets || pinned.reps ? { pinned } : {}) };
      });
      if (safe) capSets(exercises, input.sessionMinutes, new Set(priorities), input.adjustments.extraSets);
      const ids = idsOf(day);
      const minutes = estimateMinutes(exercises, intent);
      const overTime = input.sessionMinutes ? minutes > input.sessionMinutes * 1.1 : false;
      const why = (deload ? 'Deload week: same lifts, fewer sets, easier effort. ' : '') + `Your plan: ${DAY_TYPE_NAME[t.days[di].type]}. `
        + sessionWhy(intent, zones, ids, { block: blockPhase, priorities }).replace('Heaviest lifts first while you are fresh, then accessories.', 'In your order.');
      sessions.push({ id: `${input.id}-w${w}d${di + 1}`, week: w, day: di + 1, deload, exercises, intent, zones, why, minutes, ...(overTime ? { overTime } : {}) });
    });
  }
  const startE1rm: Record<string, number> = {};
  for (const s of input.liftStates) if (s.e1rm !== null) startE1rm[s.exerciseId] = s.e1rm;
  return {
    id: input.id, index: input.index, model, blockPhase, goals, weeks, sessions, engineVersion: ENGINE_VERSION, startE1rm,
    adjustments: input.adjustments, equipmentSnapshot: input.equipment, substitutions, dropped,
    ...(input.priorities ? { priorities: [...input.priorities] } : {}),
    authoring: 'custom', template: t, status: 'active', createdAt: input.now, updatedAt: input.now,
  };
}

/** A custom plan check result: blockers stop saving, warnings can be kept (and dismissed). */
export interface TemplateFinding {
  rule: AuditRule | 'template' | 'mixed-zones' | 'no-deload';
  message: string;
  /** Template day id (when the finding is about one day). */
  day?: string;
  block: boolean;
}

export interface TemplateCheck {
  blockers: TemplateFinding[];
  warnings: TemplateFinding[];
  /** Week 1 sets per muscle and the targets (for the bars). */
  volume: Record<MuscleGroup, number>;
  targets: Record<MuscleGroup, number>;
}

const stripWeek = (m: string) => m.replace(/^Week \d+(, |: )/, '');

/** Structure checks the template must pass before the audit (each day 3 to 8 exercises, valid ranges and sets). */
export function templateProblems(t: CustomTemplate): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  if (!t.days.length) out.push({ rule: 'template', message: 'Add at least one day.', block: true });
  t.days.forEach((d, i) => {
    const n = d.exercises.length;
    if (n < MIN_EXERCISES || n > MAX_PER_DAY) out.push({ rule: 'template', day: d.id, block: true, message: `Day ${i + 1}: ${n} exercises. Use ${MIN_EXERCISES} to ${MAX_PER_DAY}.` });
    for (const e of d.exercises) {
      const name = hasExercise(e.exerciseId) ? getExercise(e.exerciseId).name : 'An exercise';
      if (e.sets !== null && (e.sets < TEMPLATE_SETS[0] || e.sets > TEMPLATE_SETS[1] || !Number.isInteger(e.sets))) out.push({ rule: 'template', day: d.id, block: true, message: `Day ${i + 1}: ${name} sets must be ${TEMPLATE_SETS[0]} to ${TEMPLATE_SETS[1]}.` });
      if ((e.repMin === null) !== (e.repMax === null) || (e.repMin !== null && !validRepRange(e.exerciseId, e.repMin, e.repMax!))) {
        out.push({ rule: 'template', day: d.id, block: true, message: `Day ${i + 1}: ${name} needs a rep range 2 to 8 reps wide.` });
      }
    }
    const seen = new Set<string>();
    for (const e of d.exercises) {
      if (seen.has(e.exerciseId)) out.push({ rule: 'template', day: d.id, block: true, message: `Day ${i + 1}: ${hasExercise(e.exerciseId) ? getExercise(e.exerciseId).name : 'An exercise'} is in twice.` });
      seen.add(e.exerciseId);
    }
  });
  return out;
}

/** Big lifts on one day whose ranges don't touch (e.g. squat 4-6 and bench 12-20): a warning. */
function mixedZones(s: PlannedSession): string | null {
  const big = s.exercises.filter((e) => { const r = roleOf(e.exerciseId); return r === 'primary' || r === 'secondary'; });
  for (const a of big) for (const b of big) {
    if (a !== b && a.repMax < b.repMin && b.repMin - a.repMax >= 2) {
      return `Day ${s.day}: ${getExercise(a.exerciseId).name} at ${a.repMin}–${a.repMax} and ${getExercise(b.exerciseId).name} at ${b.repMin}–${b.repMax}. Mixed rep zones on big lifts.`;
    }
  }
  return null;
}

/**
 * Check a template the way the app checks its own plans (`auditPlan` on the generated cycle). Safety caps
 * (heavy pair, hinge, session sets, muscle session sets, exercise sets) and structure problems block saving;
 * everything else (late heavy lifts, order, mixed rep zones, volume) is a warning the user may keep.
 */
export function auditTemplate(t: CustomTemplate, input: GenerateInput): TemplateCheck {
  const structure = templateProblems(t);
  if (structure.some((f) => f.block) && (!t.days.length || t.days.some((d) => d.exercises.length === 0))) {
    return { blockers: structure, warnings: [], volume: {} as TemplateCheck['volume'], targets: {} as TemplateCheck['targets'] };
  }
  const meso = generateFromTemplate(t, input, { raw: true });
  const audit = auditPlan(meso, profileOf(input));
  const dayIdOf = (sessionId?: string) => {
    const s = meso.sessions.find((x) => x.id === sessionId);
    return s ? t.days[s.day - 1]?.id : undefined;
  };
  const seen = new Set<string>();
  const blockers: TemplateFinding[] = [...structure];
  const warnings: TemplateFinding[] = [];
  for (const f of audit.findings) {
    const message = stripWeek(f.message);
    const k = `${f.rule}|${message}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const block = SAFETY_RULES.includes(f.rule);
    // A deload week legitimately differs; only the work weeks speak for the plan.
    (block ? blockers : warnings).push({ rule: f.rule, message, day: dayIdOf(f.sessionId), block });
  }
  for (const s of meso.sessions.filter((x) => x.week === 1)) {
    const m = mixedZones(s);
    if (m) warnings.push({ rule: 'mixed-zones', message: m, day: t.days[s.day - 1]?.id, block: false });
  }
  if (t.deload === 'off') warnings.push({ rule: 'no-deload', message: 'No deload week. Recovery weeks help you keep progressing.', block: false });
  const dismissed = new Set((t.dismissed ?? []).map((d) => `${d.day}|${d.rule}`));
  return {
    blockers,
    warnings: warnings.filter((w) => !dismissed.has(`${w.day ?? ''}|${w.rule}`)),
    volume: audit.volume, targets: audit.targets,
  };
}

const TYPE_FROM_REGION = (ids: string[]): TemplateDayType => {
  const lower = ids.filter((id) => getExercise(id).lower).length;
  return lower === ids.length ? 'lower' : lower === 0 ? 'upper' : 'full';
};

/** "Start from the app's plan": week 1 of a cycle as a template, every field Auto. */
export function templateFromMeso(meso: Pick<Mesocycle, 'sessions' | 'weeks'>, ids: (i: number) => string): CustomTemplate {
  const week1 = meso.sessions.filter((s) => s.week === 1).sort((a, b) => a.day - b.day);
  return {
    v: 1, weeks: meso.weeks, deload: meso.sessions.some((s) => s.deload) ? 'auto' : 'off', derivedFrom: 'app',
    days: week1.map((s, i) => ({
      id: ids(i), type: TYPE_FROM_REGION(s.exercises.map((e) => e.exerciseId)),
      exercises: s.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: null, repMin: null, repMax: null })),
    })),
  };
}

/** A blank template with `days` empty days of the given types. */
export function blankTemplate(types: TemplateDayType[], weeks: number, ids: (i: number) => string): CustomTemplate {
  return { v: 1, weeks, deload: 'auto', derivedFrom: 'blank', days: types.map((type, i) => ({ id: ids(i), type, exercises: [] })) };
}

/** Every exercise a template refers to. */
export function templateExerciseIds(t: CustomTemplate): string[] {
  return [...new Set(t.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)))];
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/**
 * Shape and range check for a template from a file or the cloud (never trusted): version, weeks, deload, each day
 * (id, type, 3 to MAX_PER_DAY exercises), fixed sets within TEMPLATE_SETS and a valid pair of rep bounds. Exercise
 * ids are not looked up (a custom exercise may not have arrived yet). Safety caps are applied at generation.
 */
export function isValidTemplate(t: unknown): t is CustomTemplate {
  const o = t as Partial<CustomTemplate> | null;
  if (!o || typeof o !== 'object' || o.v !== 1 || !isInt(o.weeks) || o.weeks < 1 || o.weeks > 12) return false;
  if (o.deload !== 'auto' && o.deload !== 'off') return false;
  if (!Array.isArray(o.days) || o.days.length < 1 || o.days.length > 7) return false;
  return o.days.every((d) => !!d && typeof d.id === 'string' && DAY_TYPES.includes(d.type) && Array.isArray(d.exercises)
    && d.exercises.length >= MIN_EXERCISES && d.exercises.length <= MAX_PER_DAY
    && d.exercises.every((e) => !!e && typeof e.exerciseId === 'string'
      && (e.sets === null || (isInt(e.sets) && e.sets >= TEMPLATE_SETS[0] && e.sets <= TEMPLATE_SETS[1]))
      && ((e.repMin === null && e.repMax === null)
        || (isInt(e.repMin) && isInt(e.repMax) && e.repMin >= 1 && e.repMax <= 30 && e.repMax - e.repMin >= REP_WIDTH[0] && e.repMax - e.repMin <= REP_WIDTH[1]))));
}

/** A cycle record from a file or the cloud with an invalid `template` loses it (and `authoring`): the plan stays as saved, rebuilds use the app's. */
export function dropBadTemplate<T extends { template?: unknown; authoring?: unknown }>(m: T): T {
  if (m.template === undefined || isValidTemplate(m.template)) return m;
  const { template: _t, authoring: _a, ...rest } = m;
  return rest as T;
}

/** A profile record with an invalid `pendingTemplate` loses it. */
export function dropBadPending<T extends { pendingTemplate?: unknown }>(p: T): T {
  if (p.pendingTemplate === undefined || isValidTemplate(p.pendingTemplate)) return p;
  const { pendingTemplate: _t, ...rest } = p;
  return rest as T;
}
