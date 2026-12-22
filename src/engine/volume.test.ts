import { describe, expect, it } from 'vitest';
import { EMPTY_ADJUSTMENTS, generateMesocycle } from './cycle';
import { DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import { getExercise } from './exercises';
import { ALL_GROUPS } from './exercises';
import { normaliseGoals } from './goals';
import { HARD_CAP_FACTOR, MAX_SETS, unplannedMuscles } from './volume';
import type { MuscleGroup } from './types';

const weekSets = (m: ReturnType<typeof generateMesocycle>) => m.sessions.filter((s) => s.week === 1).reduce((a, s) => a + s.exercises.reduce((b, e) => b + e.sets, 0), 0);
const maxFor = (id: string) => (id === 'deadlift' ? MAX_SETS.deadlift : getExercise(id).main ? MAX_SETS.main : MAX_SETS.accessory);

describe('volume balancer sweep: caps always hold', () => {
  const goalsList = [{ hyp: 1 }, { hyp: 0.6, str: 0.4 }, { str: 0.5, fit: 0.5 }];
  const prioList: MuscleGroup[][] = [[], ['chest', 'triceps', 'calves'], [...ALL_GROUPS]];
  for (const days of [2, 3, 4, 5, 6]) {
    for (const goals of goalsList) {
      for (const priorities of prioList) {
        for (const [gym, equipment] of [['commercial', DEFAULT_EQUIPMENT], ['home', HOME_DEFAULT]] as const) {
          it(`${days} days, ${JSON.stringify(goals)}, ${priorities.length} priorities, ${gym}`, () => {
            const base = { id: 'm', index: 1, goals: normaliseGoals(goals), daysPerWeek: days, liftTracks: {}, defaultTrack: 'main' as const, adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01', equipment };
            const template = generateMesocycle(base);
            const meso = generateMesocycle({ ...base, priorities });
            expect(weekSets(meso)).toBeLessThanOrEqual(Math.floor(weekSets(template) * HARD_CAP_FACTOR));
            for (const s of meso.sessions) for (const e of s.exercises) {
              expect(e.sets, `${e.exerciseId} w${s.week}d${s.day}`).toBeLessThanOrEqual(maxFor(e.exerciseId));
              if (!s.deload) expect(e.sets, `${e.exerciseId} w${s.week}d${s.day}`).toBeGreaterThanOrEqual(2);
            }
          });
        }
      }
    }
  }
});

describe('volume balancer is idempotent across regenerations', () => {
  it('does not store its own additions in the cycle adjustments', () => {
    const base = { id: 'm', index: 1, goals: normaliseGoals({ hyp: 1 }), daysPerWeek: 3, liftTracks: {}, defaultTrack: 'main' as const, adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01' };
    const a = generateMesocycle({ ...base, priorities: ['calves'] });
    expect(a.adjustments).toEqual(EMPTY_ADJUSTMENTS);
    const b = generateMesocycle({ ...base, adjustments: a.adjustments, priorities: ['calves'] });
    expect(b.sessions).toEqual(a.sessions);
  });
});

describe('unplannedMuscles', () => {
  const day = (week: number, ...ids: string[]) => ({ week, exercises: ids.map((exerciseId) => ({ exerciseId, sets: 3 })) });
  const meso = (...sessions: ReturnType<typeof day>[]) => ({ sessions }) as unknown as Parameters<typeof unplannedMuscles>[0];
  it('lists only tracked muscles with no sets in any week', () => {
    const none = unplannedMuscles(meso(day(1, 'bench'), day(2, 'bench')));
    expect(none).toContain('calves');
    expect(none).toContain('quads');
    expect(none).not.toContain('chest');
  });
  it('a muscle added later in the cycle (a rebuild) is planned', () => {
    expect(unplannedMuscles(meso(day(1, 'bench'), day(2, 'bench', 'squat')))).not.toContain('quads');
  });
});
