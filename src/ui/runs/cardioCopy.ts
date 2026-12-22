// Cardio copy shared by the Plan tab's Cardio section, Today and the calendar. Australian English, plain words, no health claims.
import { CARDIO_GOAL_LABELS, CARDIO_ZONES, segmentsToStructure } from '../../engine';
import type { CardioCycle, CardioGoal, CardioModality, CardioPrescription, CardioSessionType, CardioZone, PlannedCardioSession, Segment } from '../../engine';
import { fmtMins } from './RunForms';

export const MODALITY_NOUN: Record<CardioModality, string> = { run: 'Run', 'incline-walk': 'Walk', cycle: 'Ride' };

const TITLES: Record<CardioModality, Partial<Record<CardioSessionType, string>>> = {
  run: { runwalk: 'Run/walk', easy: 'Easy run', long: 'Long run', tempo: 'Tempo run', intervals: 'Intervals', strides: 'Strides', free: 'Run' },
  'incline-walk': { easy: 'Steady incline walk', long: 'Long incline walk', tempo: 'Incline blocks', intervals: 'Incline blocks', free: 'Incline walk' },
  cycle: { easy: 'Steady ride', long: 'Long ride', tempo: 'Ride intervals', intervals: 'Ride intervals', free: 'Ride' },
};

/** "Easy run", "Steady ride", "Incline blocks". */
export const sessionTitle = (type: CardioSessionType, modality: CardioModality) => TITLES[modality][type] ?? TITLES[modality].free ?? 'Cardio';

export const isC25k = (c: Pick<CardioCycle, 'program'>) => c.program === 'c25k';

/** "Couch-to-5K" or "Build a base · Cycling". */
export function programName(c: Pick<CardioCycle, 'program' | 'goal' | 'sessions'>): string {
  if (isC25k(c)) return 'Couch-to-5K';
  const m = c.sessions[0]?.modality ?? 'run';
  const label = CARDIO_GOAL_LABELS[c.goal as CardioGoal] ?? 'Cardio';
  return m === 'run' ? label : `${label} · ${m === 'cycle' ? 'Cycling' : 'Incline walking'}`;
}

/** "Week 1 · Run 3" (Couch to 5K) or "Week 2 · Tempo run". */
export function sessionLabel(c: Pick<CardioCycle, 'program'>, s: Pick<PlannedCardioSession, 'week' | 'slot' | 'type' | 'modality'>, type: CardioSessionType = s.type): string {
  return isC25k(c) ? `Week ${s.week} · Run ${s.slot}` : `Week ${s.week} · ${sessionTitle(type, s.modality)}`;
}

export const rxLabel = (c: Pick<CardioCycle, 'program'>, rx: CardioPrescription) => sessionLabel(c, rx, rx.type);

const ZONE_WORD: Record<CardioZone, string> = { 1: 'easy', 2: 'steady', 3: 'hard' };

/** The work label for the timer and the phase list: run/walk "Run", hard intervals "Hard", rides "Ride". */
export function workName(modality: CardioModality, type: CardioSessionType | undefined, zone: CardioZone | undefined): string {
  if (!type || type === 'runwalk') return 'Run';
  if (modality === 'incline-walk') return 'Uphill';
  const z = zone ?? 1;
  if (type === 'tempo' || type === 'intervals') return z >= 3 ? 'Hard' : 'Steady';
  return modality === 'cycle' ? 'Ride' : 'Run';
}

export function recoverName(modality: CardioModality, type: CardioSessionType | undefined): string {
  if (!type || type === 'runwalk') return 'Walk';
  if (modality === 'cycle') return 'Easy spin';
  return modality === 'incline-walk' ? 'Easy walk' : 'Easy';
}

/** What a timer draft calls its work and recovery, for the one-line structure ("30' ride"). */
export function draftWords(d: { modality?: CardioModality; sessionType?: CardioSessionType; plan?: Segment[] }): { run: string; walk: string } {
  const m = d.modality ?? 'run';
  return { run: workName(m, d.sessionType, d.plan?.find((x) => x.kind === 'work')?.zone).toLowerCase(), walk: recoverName(m, d.sessionType).toLowerCase() };
}

/** One line: "10' warm-up · 6 × (1' hard + 2' easy) · 10' cool-down", or "35' steady". */
export function segmentsText(segs: Segment[], modality: CardioModality, type: CardioSessionType): string {
  const work = segs.find((s) => s.kind === 'work');
  const s = segmentsToStructure(segs);
  const w = workName(modality, type, work?.zone).toLowerCase();
  const r = recoverName(modality, type).toLowerCase();
  const blocks = s.blocks.map((b) => {
    const one = b.walk ? `${fmtMins(b.run)}' ${w} + ${fmtMins(b.walk)}' ${r}` : `${fmtMins(b.run)}' ${type === 'easy' || type === 'long' ? ZONE_WORD[work?.zone ?? 1] : w}`;
    return b.reps > 1 ? `${b.reps} × (${one})` : one;
  });
  return [s.warmup ? `${fmtMins(s.warmup)}' warm-up` : '', ...blocks, s.cooldown ? `${fmtMins(s.cooldown)}' cool-down` : ''].filter(Boolean).join(' · ');
}

/** "Target RPE 6 · Steady: you can speak in short phrases." */
export function targetText(rx: Pick<CardioPrescription, 'targetRpe' | 'zone'>): string {
  const z = CARDIO_ZONES[rx.zone];
  return `Target RPE ${rx.targetRpe} · ${z.name}: ${z.talk.charAt(0).toLowerCase()}${z.talk.slice(1)}`;
}
