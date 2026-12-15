// Plain-English copy (spec section 4). Engine reason strings are rewritten here, not in the engine.
import type { BlockPhase, Equipment, Goals, Mesocycle, Model, MuscleGroup, NextStep, Pattern, Prescription } from '../engine';
import { GOAL_KEYS, isLoadable } from '../engine';

export const GOAL_SHORT: Record<keyof Goals, string> = { hyp: 'Muscle', str: 'Strength', fit: 'Fitness', fat: 'Lean out' };

/** "Muscle 60 / Strength 40" */
export function goalBlend(g: Goals): string {
  return GOAL_KEYS.filter((k) => g[k] >= 0.05).sort((a, b) => g[b] - g[a])
    .map((k) => `${GOAL_SHORT[k]} ${Math.round(g[k] * 100)}`).join(' / ');
}

export const MODEL_PLAIN: Record<Model, string> = {
  lp: 'Beginner plan: add weight each time you reach the top of your reps',
  dup: 'Heavy, medium and light days',
  block: 'Strength blocks',
};

const BLOCK_PLAIN: Record<BlockPhase, string> = { accumulation: 'Building', intensification: 'Heavier', realisation: 'Peak' };

/** Phase name for a week in plain words: Building / Heavier / Peak / Deload. */
export function phaseName(meso: Pick<Mesocycle, 'model' | 'blockPhase' | 'weeks' | 'sessions'>, week: number): string {
  if (meso.sessions.some((s) => s.week === week && s.deload)) return 'Deload';
  if (meso.model === 'block' && meso.blockPhase) return BLOCK_PLAIN[meso.blockPhase];
  if (meso.model === 'lp') return 'Building';
  const work = meso.weeks - (meso.sessions.some((s) => s.deload) ? 1 : 0);
  if (week === work && work > 2) return 'Peak';
  return week <= Math.ceil(work / 2) ? 'Building' : 'Heavier';
}

const RULES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Heavy day$/, () => 'Heavy day: fewer reps, more weight.'],
  [/^Moderate day$/, () => 'Moderate day: more reps, a bit lighter.'],
  [/^Strength block: (\w+)$/, (m) => `Strength block, ${BLOCK_PLAIN[m[1] as BlockPhase]?.toLowerCase() ?? m[1]} phase.`],
  [/^Volume ramp$/, () => 'One set added for the second half of the cycle.'],
  [/^\+(\d+) set\(s\) targeting a weakness$/, (m) => `${m[1] === '1' ? 'One set' : `${m[1]} sets`} added because this muscle was below target.`],
  [/^Capped: max load jump per session$/, () => 'Weight capped: it never jumps more than 5% (upper body) or 7.5% (lower body) in one session.'],
  [/^Held: reps maxed and the next jump is over the safety cap$/, () => "You've outgrown this weight. Smaller dumbbells or plates (e.g. microplates) let you keep progressing."],
  [/^\+(\d+) set\(s\) to bring a muscle up to its target$/, (m) => `${m[1] === '1' ? 'One set' : `${m[1]} sets`} added so a muscle you want to grow starts at its target.`],
  [/^Fewer sets: keeps the session within its cap$/, () => 'A set fewer here so the whole session fits its set cap and your session length.'],
  [/^Heavy day: deadlift 2 sets after the squat$/, () => 'Deadlift for 2 heavy sets after the squat: enough to keep it strong without doubling the fatigue.'],
  [/^Fewer sets: your priority muscles come first$/, () => 'A set fewer here so the muscles you chose to bring up get the most work.'],
  [/^Fewer sets: fits your session length$/, () => 'A set fewer here so the session fits the session length in your settings.'],
  [/^Fewer sets: this muscle is at the top of its weekly range$/, () => 'A set fewer here: this muscle already gets as many sets a week as still pay off.'],
  [/^One set more: moved from a day short on time$/, () => 'One set added here: it moved from a day that was short on time.'],
  [/^Moderate day: RDL instead of (.+)$/, (m) => `A Romanian deadlift instead of the ${m[1].toLowerCase()} today: heavy hinges stay on heavy days.`],
  [/^Fewer sets: these muscles are already ahead$/, () => 'A set fewer here: these muscles already get plenty, so the time goes to the ones behind.'],
  [/^Capped: calibration load sanity limit$/, () => 'Weight capped while we learn your level.'],
  [/^From e1RM ([\d.]+) kg: (\d+) reps @ RIR (\d+)$/, (m) => `Your estimated max is ${Number(m[1])} kg. This weight lets you make at least ${m[2]} reps with ${m[3]} left, the bottom of your range (rounded to what your kit allows).`],
  [/^Linear progression: add weight when all reps are made$/, () => 'Add weight each session while you make all your reps.'],
  [/^Estimated from related lifts: (.+)$/, (m) => {
    const parts = m[1].split('; ').map((x) => x.replace(/^(.+) e1RM ([\d.]+) kg$/, '$1 (e1RM $2 kg)'));
    return `Estimated from your ${parts.join(' and your ')}. Adjust it after your first set.`;
  }],
  [/^Estimate confidence: medium$/, () => 'A close variant of a lift you already do, still started a little light so technique comes first.'],
  [/^Estimate confidence: low$/, () => 'Strength ratios between exercises vary a lot from person to person, so this is a rough estimate and a deliberately light start.'],
  [/^Catching up: your first sets were easy$/, () => 'Catching up: your first sets were easy, so the weight goes up faster while we learn your level.'],
  [/^Calibration: estimated start.*$/, () => 'Tell us honestly how many reps you had left: if it feels easy, the weight catches up over the next sessions.'],
  [/^Starting weight you set: ([\d.]+) kg x (\d+)$/, (m) => `From the starting weight you set (${Number(m[1])} kg × ${m[2]}). Adjust it after your first set.`],
  [/^Calibration: start light.*$/, () => 'Starting light. Tell us honestly how many reps you had left so we can learn your level.'],
  [/^Double progression: reach (\d+) reps on all sets, then add weight$/, (m) => `Stay in the range and add reps. Reach ${m[1]} on every set with your reps left, then the weight goes up and you start again at the bottom.`],
  [/^Pain flagged last time: no progression$/, () => "You flagged pain last time, so this won't get heavier until it feels fine."],
  [/^Deload: half the sets, lighter load$/, () => 'Easy week: half the sets and a bit lighter so you recover.'],
  [/^Lighter day \(low readiness\).*$/, () => 'Light day: one set fewer, and stop a rep earlier.'],
  [/^Equipment swap: replaces (.+)$/, (m) => `Swapped in for ${m[1]} to suit your equipment.`],
  [/^Your usual variant of (.+)$/, (m) => `Your usual way to do ${m[1].toLowerCase()}, from your history.`],
];

/** Rewrite an engine reason into a plain sentence. Unknown reasons pass through. */
export function explain(reason: string): string {
  for (const [re, f] of RULES) {
    const m = reason.match(re);
    if (m) return f(m);
  }
  return reason;
}

/** One-line "why" for a prescription: the most specific reason. */
export function whyLine(p: Prescription): string {
  const order = [/^Held:/, /smallest jump|adding reps|heaviest weight/, /Pain/, /Deload/, /Lighter day/, /^Catching up/, /Capped/, /^Estimated from related lifts|^Starting weight you set/, /targeting a weakness/, /Equipment swap|Swapped|Your usual/, /From e1RM/, /Double progression|Linear|Calibration/];
  for (const re of order) {
    const r = p.reasons.find((x) => re.test(x));
    if (r) return explain(r);
  }
  return p.reasons[0] ? explain(p.reasons[0]) : '';
}

type RepsPick = Pick<Prescription, 'reps' | 'repMin' | 'repMax' | 'scheme' | 'extraReps'>;

/**
 * Reps as shown: a range ("6–8") for every exercise. The bottom rises while a capped main lift holds.
 * While extra reps are added on a held load the target is one number (bug 3), e.g. "16".
 */
export function repsText(p: RepsPick): string {
  if (p.extraReps) return String(p.repMax);
  const lo = Math.max(p.repMin, p.reps);
  return p.repMax > lo ? `${lo}–${p.repMax}` : String(p.repMax);
}

/** "3 × 6–8" */
export function setsReps(p: RepsPick & Pick<Prescription, 'sets'>): string {
  return `${p.sets} × ${repsText(p)}`;
}

/** What earns the next weight, e.g. "Hit 8 on every set to go up". Null when the load cannot go up today. */
export function goUpHint(p: Pick<Prescription, 'exerciseId' | 'repMin' | 'repMax' | 'targetRir' | 'reasons'>): string | null {
  if (p.reasons.some((r) => /^(Deload|Pain flagged|Held:)/.test(r))) return null;
  if (p.reasons.some((r) => /^Calibration/.test(r))) return `Aim for ${p.repMin}–${p.repMax} and stop with ${p.targetRir} left: we're learning your level`;
  return isLoadable(p.exerciseId) ? `Hit ${p.repMax} on every set to go up` : `Hit ${p.repMax} on every set, then aim for more`;
}

/** Rep aim of a prescription: today's aim, or the bottom for drafts saved before aims existed. */
export function aimOf(p: Pick<Prescription, 'reps' | 'aimReps' | 'startReps'>): number {
  return p.aimReps ?? p.startReps ?? p.reps;
}

/** Set-row detail after the aim, e.g. "(3–5) · 2 left". The range is dropped when it is a single number. */
export function aimDetail(range: string, aim: number, rir: number): string {
  const left = `${rir >= 4 ? '4+' : rir} left`;
  return String(aim) === range ? left : `(${range}) · ${left}`;
}

/** The one "Next time" line per exercise in the session summary. */
export function nextStepCopy(n: NextStep, fmt: (kg: number) => string): string {
  const range = n.repMax > n.repMin ? `${n.repMin}–${n.repMax}` : String(n.repMax);
  const kg = n.load > 0 ? fmt(n.load) : '';
  const beat = n.last.length ? `beat ${n.last.join('·')}` : `aim ${n.aim ?? n.repMin}`;
  const sep = kg ? `${kg}, ` : '';
  switch (n.kind) {
    case 'load_up': return `Next time: ${kg} × ${range} (${n.reason})`;
    case 'add_reps': return `Next time: ${sep}${beat}`;
    case 'reps_first': return `Next time: ${sep}aim ${n.aim ?? n.repMax}: ${n.reason}`;
    case 'repeat': return `Next time: ${kg ? `${kg} again` : 'same again'} (${n.reason})`;
    case 'reset': return `Next time: ${kg ? `${kg}: ` : ''}${n.reason}`;
    case 'hold_pain': return `Next time: ${kg ? `${kg}, ` : ''}${n.reason}`;
    case 'deload': return `Next time: ${kg ? `${kg} ` : ''}${n.reason}`;
  }
}

/** Short note shown with a held lift's target ("+3 reps while the weight holds"). */
export function extraRepsNote(p: Pick<Prescription, 'extraReps'>): string | null {
  return p.extraReps ? `+${p.extraReps} rep${p.extraReps > 1 ? 's' : ''} while the weight holds` : null;
}

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  barbell: 'Barbell + plates', rack: 'Squat rack / stands', flat_bench: 'Flat bench', adj_bench: 'Adjustable bench',
  smith: 'Smith machine', ez_bar: 'EZ bar', hex_bar: 'Trap / hex bar', landmine: 'Landmine',
  dumbbell: 'Dumbbells', kettlebell: 'Kettlebells',
  cable: 'Cable / pulley station', band: 'Resistance bands', pullup_bar: 'Pull-up bar', dip_station: 'Dip station',
  bodyweight: 'Bodyweight',
  m_leg_press: 'Leg press', m_hack_squat: 'Hack squat', m_leg_ext: 'Leg extension', m_leg_curl: 'Leg curl',
  m_calf: 'Standing calf raise machine', m_seated_calf: 'Seated calf raise machine', m_hip_thrust: 'Hip thrust / glute machine',
  m_abductor: 'Hip abduction machine', m_back_ext: 'Back extension (45 degree / roman chair)',
  m_chest_press: 'Chest press machine', m_incline_press: 'Incline press machine', m_pec_deck: 'Pec deck / rear delt machine',
  m_shoulder_press: 'Shoulder press machine', m_lateral: 'Lateral raise machine', m_lat_pulldown: 'Lat pulldown machine',
  m_row: 'Seated row machine', m_curl: 'Biceps curl machine', m_triceps: 'Triceps extension machine', m_ab: 'Ab crunch machine',
};

export const LOAD_TYPE_LABEL = { barbell: 'Barbell', dumbbell: 'Dumbbells', kettlebell: 'Kettlebell', stack: 'Machine / cable', bodyweight: 'Bodyweight', band: 'Band' } as const;

/** One-line notice shown with the disclaimer at onboarding. */
export const SAFETY_NOTICE = 'Training carries a risk of injury. Stop if something hurts. Talk to a doctor first if you have a health condition.';

export const DISCLAIMER = [
  'LiftCycle gives general training suggestions. It is not medical advice and does not replace a doctor, physiotherapist or qualified coach. Strength training carries a risk of injury.',
  'Warm up, use safe technique and safety equipment (a spotter or safety bars), and stop any exercise that causes pain. Suggested weights are estimates: you choose loads you can lift safely.',
];


export const GLOSSARY: [string, string][] = [
  ['Reps left (RIR)', 'How many more good reps you could have done when you stopped the set.'],
  ['Estimated max (e1RM)', 'The most you could likely lift once, estimated from your sets. It is not a tested max.'],
  ['Deload', 'An easy week with fewer sets and lighter weights so you recover and come back stronger.'],
  ['Set', 'A group of reps done back to back, followed by a rest.'],
  ['Rep', 'One complete lift, for example one squat down and up.'],
  ['Light day', 'When you feel rough, one set fewer and one more rep left in the tank. Progress continues next session.'],
  ['Cycle', 'A block of weeks with a plan that builds, ends with an easy week, then gets reviewed.'],
  ['Cycle review', 'At the end of a cycle, a short look at your lifting and cardio that sets up the next cycle. You can end a cycle early from Plan settings.'],
  ['Plan', 'Your cycle, this week on one calendar (lifting and cardio), and a section for each. Plan settings holds goals, days, cardio and rebuild.'],
  ['Cardio program', 'The run, walk or ride plan that runs beside your lifting, such as Couch-to-5K. It moves on as you log sessions.'],
  ['Weekly load', 'Effort times minutes for the week, lifting and cardio together. Just for information.'],
];

/** The four tabs in one line each, for the Help page. */
export const TABS_HELP: [string, string][] = [
  ['Today', "What to do today: your lifting session and cardio, in order, with what's next once you're done."],
  ['Plan', 'Your cycle and the week ahead for lifting and cardio. Plan settings holds goals, priority muscles, training days, time budget, cardio program, equipment and Rebuild plan.'],
  ['Progress', 'Strength: estimated maxes, sets per muscle and history. Cardio: time, distance and history.'],
  ['Settings', 'Units, appearance, timers and cues, equipment, backup and data, and your account.'],
];

export const MUSCLE_LABEL: Record<MuscleGroup, string> = {
  chest: 'Chest', back: 'Back', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps',
  quads: 'Quads', hamstrings: 'Hamstrings', glutes: 'Glutes', calves: 'Calves', core: 'Core',
};

export const PATTERN_LABEL: Record<Pattern, string> = {
  squat: 'Squat', hinge: 'Hinge', h_push: 'Horizontal push', v_push: 'Vertical push', h_pull: 'Horizontal pull', v_pull: 'Vertical pull',
  lunge: 'Lunge', isolation: 'Isolation',
};

const sets = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** One line for the swap sheet, e.g. "Chest volume this week: 12 → 9 sets". Only the biggest change; null when nothing moved enough. */
export function volumeNote(changes: { group: MuscleGroup; before: number; after: number }[]): string | null {
  if (!changes.length) return null;
  return changes.slice(0, 1).map((c) => `${MUSCLE_LABEL[c.group]} volume this week: ${sets(c.before)} → ${sets(c.after)} sets`).join('. ');
}

/** One short line behind each (i) on the Plan tab. Cards show at most one line of muted text; the reasons live here. */
export const PLAN_INFO = {
  goals: 'Your goals set the rep ranges and weekly sets.',
  progression: 'Reps first, then weight, never more than 5% (upper) or 7.5% (lower) in a session.',
  deload: 'Half the sets, a bit lighter, so you recover. A review follows.',
  beginner: 'Add 2.5 kg each session while you hit your reps.',
  learning: 'Weights firm up after your first sessions.',
  volume: 'Green band is your target. Hard sets planned each week; a half set counts for a muscle worked secondarily.',
  progress: 'Tell us how many reps you had left; the plan learns from it.',
  recovery: 'Sets rise through the cycle, then a short review sets up the next one.',
  length: 'A new length applies when you rebuild your plan.',
  priority: 'Applies from your next cycle.',
  budget: 'Only accessories lose a set or two, with the reason shown on the session. Main lifts are never trimmed. With no budget or the switch off, cardio never changes your lifting.',
} as const;

export const DAY_INFO_TITLE = (day: number, name: string) => `Why Day ${day} is ${name}`;

/** "Next up · 4 exercises · ~45 min": the day card's one muted line. */
export function dayMeta(status: string, exercises: number, minutes?: number): string {
  return `${status} · ${exercises} exercises${minutes ? ` · ~${Math.round(minutes)} min` : ''}`;
}
