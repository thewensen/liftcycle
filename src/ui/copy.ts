// Plain-English copy (spec section 4). Engine reason strings are rewritten here, not in the engine.
import type { BlockPhase, Equipment, Goals, Mesocycle, Model, Prescription } from '../engine';
import { GOAL_KEYS } from '../engine';

export const GOAL_SHORT: Record<keyof Goals, string> = { hyp: 'Muscle', str: 'Strength', fit: 'Fitness', fat: 'Lean out' };

/** "Muscle 60 / Strength 40" */
export function goalBlend(g: Goals): string {
  return GOAL_KEYS.filter((k) => g[k] >= 0.05).sort((a, b) => g[b] - g[a])
    .map((k) => `${GOAL_SHORT[k]} ${Math.round(g[k] * 100)}`).join(' / ');
}

export const MODEL_PLAIN: Record<Model, string> = {
  lp: 'Beginner plan: add a little weight each session',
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
  [/^Fewer sets: these muscles are already ahead$/, () => 'A set fewer here: these muscles already get plenty, so the time goes to the ones behind.'],
  [/^Capped: calibration load sanity limit$/, () => 'Weight capped while we learn your level.'],
  [/^From e1RM ([\d.]+) kg: (\d+) reps @ RIR (\d+)$/, (m) => `Your estimated max is ${Number(m[1])} kg. ${m[2]} reps with ${m[3]} left is about this weight, rounded to what your kit allows.`],
  [/^Linear progression: add weight when all reps are made$/, () => 'Add weight each session while you make all your reps.'],
  [/^Calibration: start light.*$/, () => 'Starting light. Tell us honestly how many reps you had left so we can learn your level.'],
  [/^Double progression: reach (\d+) reps on all sets, then add weight$/, (m) => `Reach ${m[1]} reps on every set, then the weight goes up.`],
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
  const order = [/^Held:/, /smallest jump|adding reps|heaviest weight/, /Pain/, /Deload/, /Lighter day/, /Capped/, /targeting a weakness/, /Equipment swap|Swapped|Your usual/, /From e1RM/, /Double progression|Linear|Calibration/];
  for (const re of order) {
    const r = p.reasons.find((x) => re.test(x));
    if (r) return explain(r);
  }
  return p.reasons[0] ? explain(p.reasons[0]) : '';
}

/** "3 × 8" or "3 × 8–12" (double progression shows the range). */
/** Target reps as shown: a range for normal double progression, one number while extra reps are added. */
export function repsText(p: Pick<Prescription, 'reps' | 'repMin' | 'repMax' | 'scheme' | 'extraReps'>): string {
  if (p.scheme === 'dp' && p.extraReps) return String(p.repMax);
  return p.scheme === 'dp' && p.repMax > p.repMin ? `${p.repMin}–${p.repMax}` : String(p.reps);
}

export function setsReps(p: Pick<Prescription, 'sets' | 'reps' | 'repMin' | 'repMax' | 'scheme' | 'extraReps'>): string {
  return `${p.sets} × ${repsText(p)}`;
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

export const HEALTH_QUESTIONS = [
  'Has a doctor ever said you have a heart condition or high blood pressure?',
  'Do you feel pain in your chest at rest, during daily activities or when you exercise?',
  'Do you lose balance because of dizziness, or have you lost consciousness in the last 12 months?',
  'Do you have a bone, joint or muscle problem that could be made worse by exercise?',
  'Are you pregnant, recovering from surgery, or taking medication for a chronic condition?',
];

export const DISCLAIMER = [
  'LiftCycle gives general training suggestions. It is not medical advice and does not replace a doctor, physiotherapist or qualified coach. Strength training carries a risk of injury.',
  'Warm up, use safe technique and safety equipment (a spotter or safety bars), and stop any exercise that causes pain. Suggested weights are estimates: you choose loads you can lift safely.',
];

export const RED_FLAG = "Please see your GP or an Accredited Exercise Physiologist before starting a new program. We'll keep your plan conservative until you clear this in Settings.";

export const GLOSSARY: [string, string][] = [
  ['Reps left (RIR)', 'How many more good reps you could have done when you stopped the set.'],
  ['Estimated max (e1RM)', 'The most you could likely lift once, estimated from your sets. It is not a tested max.'],
  ['Deload', 'An easy week with fewer sets and lighter weights so you recover and come back stronger.'],
  ['Set', 'A group of reps done back to back, followed by a rest.'],
  ['Rep', 'One complete lift, for example one squat down and up.'],
  ['Light day', 'When you feel rough, one set fewer and one more rep left in the tank. Progress continues next session.'],
  ['Cycle', 'A block of weeks with a plan that builds, ends with an easy week, then gets reviewed.'],
];
