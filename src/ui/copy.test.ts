import { describe, expect, it } from 'vitest';
import { EMPTY_ADJUSTMENTS, generateMesocycle, initLiftState, MAX_EXTRA_REPS, prescribe } from '../engine';
import { explain, goalBlend, phaseName, setsReps } from './copy';

describe('copy', () => {
  it('rewrites every engine reason a plan produces into a sentence', () => {
    const meso = generateMesocycle({
      id: 'm', index: 1, goals: { hyp: 0.6, str: 0.4, fit: 0, fat: 0 }, daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main',
      adjustments: { ...EMPTY_ADJUSTMENTS, extraSets: { curl: 1 } }, liftStates: [], now: '2027-01-01',
    });
    const reasons = new Set<string>();
    for (const s of meso.sessions) {
      for (const e of s.exercises) {
        for (const st of [initLiftState(e.exerciseId, 'main', { load: 60, reps: 5 }, 'x'), { ...initLiftState(e.exerciseId, 'main', null, 'x'), painFlag: true, extraReps: MAX_EXTRA_REPS }]) {
          for (const opts of [{}, { deload: true }, { lightDay: true }]) prescribe(e, st, opts).reasons.forEach((r) => reasons.add(r));
        }
      }
    }
    for (const r of reasons) {
      if (/smallest jump|adding reps|heaviest weight/.test(r)) continue; // already plain English
      expect(explain(r), r).not.toBe(r);
    }
  });
  it('formats goals, phases and set schemes', () => {
    expect(goalBlend({ hyp: 0.6, str: 0.4, fit: 0, fat: 0 })).toBe('Muscle 60 / Strength 40');
    const meso = { model: 'dup' as const, weeks: 5, sessions: [{ week: 5, deload: true }, { week: 1, deload: false }] as never };
    expect([1, 2, 3, 4, 5].map((w) => phaseName(meso, w))).toEqual(['Building', 'Building', 'Heavier', 'Peak', 'Deload']);
    expect(setsReps({ sets: 3, reps: 10, repMin: 10, repMax: 12, scheme: 'dp' })).toBe('3 × 10–12');
    expect(setsReps({ sets: 3, reps: 7, repMin: 6, repMax: 8, scheme: 'dup' })).toBe('3 × 7');
  });
});
