import { describe, expect, it } from 'vitest';
import { EMPTY_ADJUSTMENTS, generateMesocycle } from './cycle';
import { DEFAULT_EQUIPMENT } from './equipment';
import { normaliseGoals } from './goals';
import { estimateMinutes } from './session';

const gen = (hardLimit?: boolean) => generateMesocycle({
  id: 'm', index: 1, goals: normaliseGoals({ hyp: 1 }), daysPerWeek: 2, liftTracks: {}, defaultTrack: 'main',
  adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01', equipment: DEFAULT_EQUIPMENT,
  priorities: ['chest', 'back', 'quads'], sessionMinutes: 30, hardLimit,
});

describe('hard session limit', () => {
  it('keeps every session within the length', () => {
    for (const s of gen(true).sessions) expect(estimateMinutes(s.exercises, s.intent)).toBeLessThanOrEqual(30);
  });
  it('soft (default) is unchanged and may run over', () => {
    expect(gen(false)).toEqual(gen());
    expect(gen().sessions.some((s) => estimateMinutes(s.exercises, s.intent) > 30)).toBe(true);
  });
});
