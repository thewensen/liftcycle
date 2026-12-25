// Generated-profile sweep for the plan quality tests (quality.sweep-*.test.ts). Test support only.
import { expect } from 'vitest';
import { auditPlan, auditScore, HARD_RULES, SOFT_RULES, type AuditRule } from './audit';
import { EMPTY_ADJUSTMENTS, generateMesocycle, type GenerateInput } from './cycle';
import { DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import { normaliseGoals } from './goals';
import { profileOf, sessionLengthAdvice } from './quality';
import type { EquipmentProfile, Goals, MuscleGroup, SplitId, Track } from './types';

export const MINIMAL: EquipmentProfile = { ...HOME_DEFAULT, available: ['bodyweight', 'dumbbell', 'band'] };
export const SWEEP_GOALS: [string, Partial<Goals>][] = [
  ['muscle', { hyp: 1 }], ['strength', { str: 1 }], ['fitness', { fit: 1 }], ['60/40', { hyp: 0.6, str: 0.4 }], ['50/30/20', { hyp: 0.5, str: 0.3, fit: 0.2 }],
];
/** 0-3 priorities, small muscles included. */
export const SWEEP_PRIORITIES: MuscleGroup[][] = [[], ['biceps'], ['chest', 'triceps'], ['back', 'biceps', 'calves']];
export const SWEEP_EQUIPMENT: [string, EquipmentProfile][] = [['commercial', DEFAULT_EQUIPMENT], ['home', HOME_DEFAULT], ['minimal', MINIMAL]];
export const SWEEP_LENGTHS = [45, 60, 75, 90];
export const SWEEP_TRACKS: Track[] = ['main', 'novice'];

export const sweepInput = (o: { days: number; goals: Partial<Goals>; priorities: MuscleGroup[]; equipment: EquipmentProfile; minutes?: number; track: Track; split?: SplitId }): GenerateInput => ({
  id: 'm', index: 1, goals: normaliseGoals(o.goals), daysPerWeek: o.days, liftTracks: {}, defaultTrack: o.track, adjustments: EMPTY_ADJUSTMENTS,
  liftStates: [], now: '2027-01-01', equipment: o.equipment, priorities: o.priorities, sessionMinutes: o.minutes, split: o.split,
});

const RULE_IDS: AuditRule[] = [...HARD_RULES, ...SOFT_RULES];

/**
 * Every profile for one day count: hard findings are zero, every soft finding has a plain message, the
 * repair and the spare-time fill never make a plan worse, and the recommended length covers the plan made at that length (+10%).
 * Returns a text summary: profiles with remaining soft findings, by type.
 */
export function runSweep(days: number, split?: SplitId): string {
  const remaining: Record<string, number> = {};
  let profiles = 0;
  let repaired = 0;
  const bad: string[] = [];
  for (const [gname, goals] of SWEEP_GOALS) for (const priorities of SWEEP_PRIORITIES) for (const [ename, equipment] of SWEEP_EQUIPMENT) for (const track of SWEEP_TRACKS) {
    const base = { days, goals, priorities, equipment, track, split };
    for (const minutes of SWEEP_LENGTHS) {
      profiles++;
      const name = `${days}d ${gname} [${priorities}] ${ename} ${minutes}min ${track}`;
      const input = sweepInput({ ...base, minutes });
      const meso = generateMesocycle(input);
      // The recommended length (never below the user's, at most 1.5x it) covers the plan made at that length:
      // within 10%, or within the hard 20% when the 1.5x limit held the recommendation down.
      const rec = sessionLengthAdvice(input, generateMesocycle).recommendedSessionMins;
      if (rec < minutes || rec > minutes * 1.5) bad.push(`${name}: recommended ${rec} min`);
      const atRec = generateMesocycle(sweepInput({ ...base, minutes: rec }));
      const longest = Math.max(...atRec.sessions.filter((s) => s.week === 1).map((s) => s.minutes ?? 0));
      if (longest > rec * (rec >= minutes * 1.5 - 15 ? 1.2 : 1.1)) bad.push(`${name}: recommended ${rec} min, longest session ${longest} min`);
      const a = auditPlan(meso, profileOf(input));
      for (const f of a.hard) bad.push(`${name}: HARD ${f.rule}: ${f.message}`);
      for (const f of a.soft) {
        if (!f.message || RULE_IDS.some((r) => f.message.includes(r))) bad.push(`${name}: no plain message for ${f.rule}`);
      }
      // The repair and the spare-time fill are separate steps: neither may make a plan worse.
      const plain = auditPlan(generateMesocycle({ ...input, repair: false, fill: false }), profileOf(input));
      const unfilled = auditPlan(generateMesocycle({ ...input, fill: false }), profileOf(input));
      if (auditScore(unfilled) > auditScore(plain) + 1e-9) bad.push(`${name}: repair made it worse (${auditScore(plain)} -> ${auditScore(unfilled)})`);
      if (auditScore(a) > auditScore(unfilled) + 1e-9) bad.push(`${name}: the fill made it worse (${auditScore(unfilled)} -> ${auditScore(a)})`);
      if (auditScore(unfilled) < auditScore(plain) - 1e-9) repaired++;
      for (const r of new Set(a.soft.map((f) => f.rule))) remaining[r] = (remaining[r] ?? 0) + 1;
    }
  }
  expect(bad).toEqual([]);
  const lines = [`${days} days: ${profiles} profiles, ${repaired} improved by the repair, 0 hard findings.`, 'Profiles with remaining soft findings (reported in the app with a message):'];
  for (const r of SOFT_RULES) lines.push(`  ${r}: ${remaining[r] ?? 0}`);
  return lines.join('\n') + '\n';
}
