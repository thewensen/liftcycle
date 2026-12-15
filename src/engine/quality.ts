// Self-checking plan generation: repair soft findings, recommend a session length, explain the plan.
// Pure and deterministic. See audit.ts for the rules.
import { canDo, DEFAULT_EQUIPMENT } from './equipment';
import { ACCESSORY_FOR, getExercise } from './exercises';
import { auditPlan, auditScore, MUSCLE_NAME, type AuditProfile, type Cause, type Finding, type PlanAudit } from './audit';
import { sameMovement, type GenerateInput } from './cycle';
import { roleOf } from './session';
import type { Mesocycle, MuscleGroup } from './types';

/** Rounds of repair and candidates tried per round (each candidate is one generation). */
const REPAIR_ROUNDS = 3;
const CANDIDATES_PER_ROUND = 8;
export const REPAIR_ADDED = 'Added so the plan reaches its weekly targets';
export const REPAIR_SWAPPED = 'Swapped in to balance the weekly sets';

export const profileOf = (input: Pick<GenerateInput, 'priorities' | 'sessionMinutes' | 'equipment'>): AuditProfile =>
  ({ priorities: input.priorities ?? [], sessionMinutes: input.sessionMinutes, equipment: input.equipment ?? DEFAULT_EQUIPMENT });

const week1Sets = (m: Mesocycle) => m.sessions.filter((s) => s.week === 1).reduce((a, s) => a + s.exercises.reduce((b, e) => b + e.sets, 0), 0);
const VOLUME_RULES = new Set(['volume-low', 'small-muscle', 'frequency']);

/**
 * Repair soft findings by trying small, rule-abiding changes and keeping the best-scoring plan:
 * add an equipment-valid accessory for a muscle under target or trained once, or swap a non-priority
 * isolation of a muscle with sets to spare for one of the muscle that is short. Every candidate goes
 * through the full generator (order, intent, caps, time fit), and a candidate with any hard finding is
 * never chosen, nor one whose weekly sets pass `maxWeekSets` (the balancer's hard cap). The stored adjustments stay the user's own: repairs are redone on every generation.
 */
export function repairPlan(input: GenerateInput, build: (i: GenerateInput) => Mesocycle, maxWeekSets = Infinity): Mesocycle {
  const profile = profileOf(input);
  const eq = input.equipment ?? DEFAULT_EQUIPMENT;
  const first = build(input);
  let best = first;
  let bestA = auditPlan(best, profile);
  let bestScore = auditScore(bestA);
  let adj = input.adjustments;
  const tried = new Set<string>();
  for (let round = 0; round < REPAIR_ROUNDS; round++) {
    const short = bestA.soft.filter((f) => VOLUME_RULES.has(f.rule) && f.group).map((f) => f.group!) as MuscleGroup[];
    const high = bestA.soft.filter((f) => f.rule === 'volume-high' && f.group).map((f) => f.group!) as MuscleGroup[];
    if (!short.length && !high.length) break;
    const planIds = new Set(best.sessions.filter((s) => s.week === 1).flatMap((s) => s.exercises.map((e) => e.exerciseId)));
    const candidates: { key: string; adj: GenerateInput['adjustments'] }[] = [];
    for (const g of [...new Set(short)]) {
      const options = ACCESSORY_FOR[g].filter((id) => canDo(id, eq) && roleOf(id) !== 'primary' && ![...planIds].some((x) => sameMovement(x, id)));
      for (const id of options.slice(0, 2)) candidates.push({ key: `+${id}`, adj: { ...adj, added: [...adj.added, id] } });
      // Swap: a non-priority isolation whose muscle is in range with sets to spare gives its slot.
      const spare = [...planIds].filter((x) => {
        const m = getExercise(x).muscles[0].group;
        return roleOf(x) === 'isolation' && !(input.priorities ?? []).includes(m) && m !== g
          && bestA.volume[m] - 3 >= bestA.targets[m] && !adj.swaps[x] && !Object.values(adj.swaps).includes(x);
      });
      const to = options.find((id) => roleOf(id) === 'isolation');
      for (const x of spare.slice(0, 2)) if (to && getExercise(to).lower === getExercise(x).lower) candidates.push({ key: `${x}>${to}`, adj: { ...adj, swaps: { ...adj.swaps, [x]: to } } });
    }
    // Too much for a muscle: one of its non-priority isolations makes way for the muscle with the most room.
    for (const g of high) {
      for (const x of [...planIds].filter((y) => roleOf(y) === 'isolation' && getExercise(y).muscles[0].group === g && !(input.priorities ?? []).includes(g) && !adj.swaps[y])) {
        const room = (Object.keys(bestA.targets) as MuscleGroup[])
          .filter((h) => h !== g && bestA.targets[h] > 0 && !high.includes(h))
          .sort((a, b) => bestA.volume[a] / bestA.targets[a] - bestA.volume[b] / bestA.targets[b] || (a < b ? -1 : 1));
        for (const h of room.slice(0, 2)) {
          const to = ACCESSORY_FOR[h].find((id) => roleOf(id) === 'isolation' && canDo(id, eq) && getExercise(id).lower === getExercise(x).lower && ![...planIds].some((p) => sameMovement(p, id)));
          if (to) candidates.push({ key: `${x}>${to}`, adj: { ...adj, swaps: { ...adj.swaps, [x]: to } } });
        }
      }
    }
    let improved = false;
    for (const c of candidates.filter((x) => !tried.has(x.key)).slice(0, CANDIDATES_PER_ROUND)) {
      tried.add(c.key);
      const m = build({ ...input, adjustments: c.adj });
      const a = auditPlan(m, profile);
      const sc = auditScore(a);
      if (a.hard.length === 0 && sc < bestScore - 0.25 && week1Sets(m) <= Math.max(maxWeekSets, week1Sets(first))) { best = m; bestA = a; bestScore = sc; adj = c.adj; improved = true; }
    }
    if (!improved) break;
  }
  if (best === first) return first;
  // Say why the repair's exercises are there; keep the user's own adjustments stored.
  const before = new Set(first.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)));
  const swappedIn = new Set(Object.entries(adj.swaps).filter(([k]) => input.adjustments.swaps[k] === undefined).map(([, v]) => v));
  for (const s of best.sessions) for (const e of s.exercises) {
    if (before.has(e.exerciseId)) continue;
    const why = swappedIn.has(e.exerciseId) ? REPAIR_SWAPPED : REPAIR_ADDED;
    if (!e.reasons.includes(why)) e.reasons = [...e.reasons, why];
  }
  return { ...best, adjustments: input.adjustments };
}

// ---------------------------------------------------------------- session length

export const SESSION_LENGTHS = [45, 60, 75, 90, 105, 120];
/** The reference "no time limit": long enough that nothing is trimmed, and 90+ min allows 30 sets a session. */
const NO_LIMIT = 240;
/** The recommendation is at most this many times the user's own session length. */
export const MAX_RECOMMEND_FACTOR = 1.5;

/** Muscles below target in `a` that the untimed plan `ideal` has at least a set more of. */
function timeShort(a: PlanAudit, ideal: PlanAudit): Finding[] {
  return a.soft.filter((f) => (f.rule === 'volume-low' || f.rule === 'small-muscle') && f.group && ideal.volume[f.group] >= a.volume[f.group] + 1 - 1e-9);
}

export interface SessionLengthAdvice {
  /** The shortest session length that fits the plan the goals, days and priorities need. */
  recommendedSessionMins: number;
  /** The longest session (minutes) of week 1 at that length. */
  estimate: number;
  /** At the user's length: muscles below target because of time, with sets and target. */
  shortAtCurrent: { group: MuscleGroup; sets: number; target: number }[];
  /** At the user's length: sessions still longer than the length + 10%. */
  overTimeAtCurrent: boolean;
  /** Plain words, e.g. "60 min: back 9 and biceps 6 sets a week (below target); 75 min: everything in range". Empty when the current length is enough. */
  tradeOff: string;
}

const weekMax = (m: Mesocycle) => Math.max(0, ...m.sessions.filter((s) => s.week === 1).map((s) => s.minutes ?? 0));

/**
 * The session length the plan needs (`recommendedSessionMins`): the shortest of 45-120 min at which no
 * session runs over (+10%) and no muscle is cut below target for time. Compared with the plan made with
 * no time limit; past 120 min, the untimed plan's longest session, rounded up to 15.
 */
export function sessionLengthAdvice(input: GenerateInput, generate: (i: GenerateInput) => Mesocycle): SessionLengthAdvice {
  const ideal = generate({ ...input, sessionMinutes: NO_LIMIT });
  const idealA = auditPlan(ideal, { ...profileOf(input), sessionMinutes: NO_LIMIT });
  const at = (mins: number) => {
    const m = mins === input.sessionMinutes ? generate(input) : generate({ ...input, sessionMinutes: mins });
    const a = auditPlan(m, { ...profileOf(input), sessionMinutes: mins });
    return { m, a, short: timeShort(a, idealA), over: a.soft.some((f) => f.rule === 'time') };
  };
  let rec: number | null = null;
  let estimate = 0;
  let complete = !idealA.soft.some((f) => f.rule === 'volume-low' || f.rule === 'small-muscle');
  // Never below the user's own choice: search from it up.
  const cur0 = input.sessionMinutes;
  for (const L of cur0 ? [cur0, ...SESSION_LENGTHS.filter((l) => l > cur0)] : SESSION_LENGTHS) {
    const r = at(L);
    if (!r.short.length && !r.over) { rec = L; estimate = weekMax(r.m); complete = !r.a.soft.some((f) => f.rule === 'volume-low' || f.rule === 'small-muscle'); break; }
  }
  if (rec === null) {
    estimate = weekMax(ideal);
    rec = Math.max(SESSION_LENGTHS[SESSION_LENGTHS.length - 1], Math.ceil(estimate / 15) * 15);
  }
  const cur = input.sessionMinutes;
  // Respect the user's choice: never below it, never more than about 1.5x it (no 105 min for a 45 min user).
  if (cur) rec = Math.min(Math.max(rec, cur), Math.max(cur, Math.floor((cur * MAX_RECOMMEND_FACTOR) / 15) * 15));
  if (!cur || cur >= rec) return { recommendedSessionMins: rec, estimate, shortAtCurrent: [], overTimeAtCurrent: false, tradeOff: '' };
  const c = at(cur);
  {
    const r = at(rec);
    complete = !r.a.soft.some((f) => f.rule === 'volume-low' || f.rule === 'small-muscle');
  }
  const shortAtCurrent = c.short.map((f) => ({ group: f.group!, sets: f.sets!, target: f.target! }));
  const tradeOff = tradeOffText(cur, shortAtCurrent, c.over, rec, complete);
  return { recommendedSessionMins: rec, estimate, shortAtCurrent, overTimeAtCurrent: c.over, tradeOff };
}

const round = (n: number) => String(Math.round(n));
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** `complete`: at `rec` every muscle is in range (else: as much as the days and equipment allow). */
export function tradeOffText(cur: number, short: { group: MuscleGroup; sets: number }[], over: boolean, rec: number, complete = true): string {
  const parts: string[] = [];
  if (short.length) parts.push(`${list(short.map((s) => `${MUSCLE_NAME[s.group]} ${round(s.sets)}`))} sets a week (below target)`);
  if (over) parts.push('some sessions run over');
  if (!parts.length) parts.push('a little less volume');
  return `${cur} min: ${parts.join(', ')}; ${rec} min: ${complete ? 'everything in range' : 'as much as your days and equipment allow'}`;
}

// ---------------------------------------------------------------- explanation

export interface PlanExplanation {
  /** Muscles with a weekly target that are in range. */
  inRange: MuscleGroup[];
  /** Muscles below target, with why and what the user could change. */
  below: { group: MuscleGroup; sets: number; target: number; cause: Cause; why: string; fix: string }[];
  /** Other soft findings, in plain words (frequency, time, balance, coverage, too much volume). */
  notes: string[];
  /** 2-3 day plans: one line instead of a list of below-target muscles (the user's time is respected). */
  summary?: string;
  /** Problems with the plan as it is saved (only possible on plans made before these checks): rebuild to fix. */
  problems: string[];
  advice: SessionLengthAdvice;
}

const CAUSE_WHY: Record<Cause, string> = {
  time: 'your session length',
  equipment: 'your equipment',
  days: 'the number of training days',
  split: 'the other muscles in the split',
};

/**
 * The audit summary for the app: what's in range, what's below and why (time, equipment, days), and
 * what the user could change. Causes are found by generating the plan with each limit lifted.
 */
export function explainPlan(plan: Mesocycle, input: GenerateInput, generate: (i: GenerateInput) => Mesocycle): PlanExplanation {
  const profile = profileOf(input);
  const a = auditPlan(plan, profile);
  const advice = sessionLengthAdvice(input, generate);
  const lifted = (i: GenerateInput) => auditPlan(generate(i), { ...profileOf(i), sessionMinutes: NO_LIMIT });
  let untimed: PlanAudit | null = null;
  let fullGym: PlanAudit | null = null;
  let moreDays: PlanAudit | null = null;
  const fixed = (x: PlanAudit, g: MuscleGroup) => x.volume[g] >= x.targets[g] - 0.5;
  const below: PlanExplanation['below'] = [];
  for (const f of a.soft.filter((x) => (x.rule === 'volume-low' || x.rule === 'small-muscle') && x.group)) {
    const g = f.group!;
    untimed ??= lifted({ ...input, sessionMinutes: NO_LIMIT });
    fullGym ??= lifted({ ...input, sessionMinutes: NO_LIMIT, equipment: DEFAULT_EQUIPMENT });
    if (input.daysPerWeek < 6) moreDays ??= lifted({ ...input, sessionMinutes: NO_LIMIT, daysPerWeek: input.daysPerWeek + 1 });
    // Each limit lifted in turn: the first that brings the muscle into range is the cause; failing that,
    // the one that adds the most sets (at least one).
    const options: { cause: Cause; gain: number; ok: boolean }[] = [
      { cause: 'time', gain: input.sessionMinutes ? untimed.volume[g] - f.sets! : 0, ok: !!input.sessionMinutes && fixed(untimed, g) },
      { cause: 'equipment', gain: fullGym.volume[g] - untimed.volume[g], ok: fixed(fullGym, g) && !fixed(untimed, g) },
      { cause: 'days', gain: moreDays ? moreDays.volume[g] - untimed.volume[g] : 0, ok: !!moreDays && fixed(moreDays, g) && !fixed(untimed, g) },
    ];
    const pick = options.find((o) => o.ok) ?? [...options].sort((a, b) => b.gain - a.gain).find((o) => o.gain >= 1);
    const cause: Cause = pick?.cause ?? 'split';
    const fix = cause === 'time' ? `Sessions of ${advice.recommendedSessionMins} min ${pick!.ok ? 'bring it into range' : 'give it more sets'}.`
      : cause === 'equipment' ? `More equipment (cables or machines) would ${pick!.ok ? 'cover it' : 'help'}.`
        : cause === 'days' ? `Training ${input.daysPerWeek + 1} days a week would ${pick!.ok ? 'cover it' : 'help'}.`
          : (input.priorities ?? []).includes(g) ? 'It already gets as much as the other muscles allow.' : 'Make it a priority to give it more sets.';
    below.push({ group: g, sets: f.sets!, target: f.target!, cause, why: `Held back by ${CAUSE_WHY[cause]}.`, fix });
  }
  const fewDays = input.daysPerWeek <= 3 && below.length > 0;
  const summary = fewDays
    ? input.daysPerWeek === 2
      ? 'Two days gives solid progress. A third day, or longer sessions, would add more.'
      : 'Three days gives solid progress. A fourth day, or longer sessions, would add more.'
    : undefined;
  const notes = a.soft.filter((f) => !(f.rule === 'volume-low' || f.rule === 'small-muscle')).map((f) => f.message);
  const problems = [...new Set(a.hard.map((f) => f.message))];
  return { inRange: a.inRange, below: fewDays ? [] : below, notes, problems, advice: fewDays ? { ...advice, tradeOff: '' } : advice, ...(summary ? { summary } : {}) };
}

/** Plain-language summary lines (for text snapshots and the app). */
export function explanationLines(e: PlanExplanation): string[] {
  const out: string[] = [];
  if (e.inRange.length) out.push(`In range: ${list(e.inRange.map((g) => MUSCLE_NAME[g]))}.`);
  if (e.summary) out.push(e.summary);
  for (const b of e.below) out.push(`Below target: ${MUSCLE_NAME[b.group]} ${round(b.sets)} of ${round(b.target)} sets a week. ${b.why} ${b.fix}`);
  out.push(...e.notes);
  if (e.advice.tradeOff) out.push(e.advice.tradeOff);
  return out;
}

