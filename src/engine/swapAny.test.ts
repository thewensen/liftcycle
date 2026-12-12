import { describe, expect, it } from 'vitest';
import { DEFAULT_EQUIPMENT, HOME_DEFAULT, canDo, isLoadable, missingFor, normaliseEquipment, rampSets, snapLoad } from './index';
import { swapPlanned } from './cycle';
import { EXERCISES, getExercise } from './exercises';
import { estimateFromRelated, knownLifts, seedLiftState, hasOwnData } from './related';
import { initLiftState, prescribe } from './progression';
import { howToFor } from './howto';
import { weekVolumeChange } from './volume';
import type { EquipmentProfile, Mesocycle, PlannedExercise } from './types';

const NOW = '2027-01-01T00:00:00.000Z';
const BARE: EquipmentProfile = normaliseEquipment({ ...HOME_DEFAULT, gymType: 'home', available: ['bodyweight'] });
const NOTHING: EquipmentProfile = { ...BARE, available: [] };
const BANDS: EquipmentProfile = normaliseEquipment({ ...HOME_DEFAULT, available: ['band', 'bodyweight'] });
const PROFILES: [string, EquipmentProfile][] = [['commercial', DEFAULT_EQUIPMENT], ['home', HOME_DEFAULT], ['bodyweight', BARE], ['nothing', NOTHING], ['bands', BANDS]];

const planned = (id: string): PlannedExercise => ({ exerciseId: id, scheme: getExercise(id).main ? 'dup' : 'dp', sets: 4, repMin: 6, repMax: 10, targetRir: 2, reasons: [] });

describe('swap to any library exercise', () => {
  it('every exercise x every equipment profile x every replaced exercise type prescribes sanely, warms up and has how-to cues', () => {
    expect(EXERCISES.length).toBe(123);
    // The replaced exercise: a heavy main lift and a light accessory.
    const known = knownLifts([{ ...initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW, DEFAULT_EQUIPMENT) }, { ...initLiftState('squat', 'main', { load: 140, reps: 5 }, NOW, DEFAULT_EQUIPMENT) }]);
    for (const [name, eq] of PROFILES) {
      for (const ex of EXERCISES) {
        for (const from of ['bench', 'lateral_raise']) {
          const swapped = swapPlanned(planned(from), ex.id);
          const state0 = initLiftState(ex.id, 'main', null, NOW, eq);
          const state = seedLiftState(state0, hasOwnData(state0) ? null : estimateFromRelated(ex.id, known), eq);
          const rx = prescribe(swapped, state, {}, eq);
          const where = `${ex.id} on ${name} replacing ${from}`;
          expect(rx.exerciseId, where).toBe(ex.id);
          expect(Number.isFinite(rx.load), where).toBe(true);
          expect(rx.load, where).toBeGreaterThanOrEqual(0);
          expect(rx.sets, where).toBeGreaterThan(0);
          if (isLoadable(ex)) expect(rx.load, where).toBeGreaterThanOrEqual(snapLoad(ex, eq, 0, 'floor') - 1e-9);
          for (const s of rampSets(ex, eq, rx.load)) expect(Number.isFinite(s.load), where).toBe(true);
          expect(howToFor(ex.id).execution.length, where).toBeGreaterThan(0);
        }
      }
    }
  });

  it('never carries the replaced exercise load: the swap starts from the chosen exercise own state', () => {
    const bench = initLiftState('bench', 'main', { load: 100, reps: 5 }, NOW, DEFAULT_EQUIPMENT);
    const fly = initLiftState('db_fly', 'main', null, NOW, DEFAULT_EQUIPMENT);
    const rx = prescribe(swapPlanned(planned('bench'), 'db_fly'), fly, {}, DEFAULT_EQUIPMENT);
    expect(rx.load).toBeLessThan(bench.workingLoad / 2);
    expect(rx.load).toBeLessThanOrEqual(fly.workingLoad + 1e-9);
  });

  it('missingFor names what the user lacks; empty when the exercise is possible', () => {
    for (const ex of EXERCISES) {
      const missing = missingFor(ex.id, HOME_DEFAULT);
      expect(canDo(ex, HOME_DEFAULT), ex.id).toBe(missing.length === 0);
    }
  });
});

describe('weekVolumeChange', () => {
  const meso = (sessions: Mesocycle['sessions']) => ({ sessions } as Pick<Mesocycle, 'sessions'>);
  const s = (id: string, week: number, ex: [string, number][]) => ({ id, week, day: 1, deload: false, name: id, exercises: ex.map(([e, sets]) => ({ ...planned(e), sets })) }) as Mesocycle['sessions'][number];
  it('reports muscles whose weekly sets change by 2 or more, by the chosen exercise own muscles', () => {
    const m = meso([s('a', 1, [['bench', 4], ['lateral_raise', 3]]), s('b', 1, [['bench', 4]])]);
    const ch = weekVolumeChange(m, 1, [{ sessionId: 'a', from: 'bench', to: 'leg_press' }]);
    const chest = ch.find((c) => c.group === 'chest')!;
    expect(chest.before).toBe(8 + 0);
    expect(chest.after).toBe(4);
    expect(ch.find((c) => c.group === 'quads')!.after).toBeGreaterThan(0);
  });
  it('ignores small changes and swapping an exercise for itself', () => {
    const m = meso([s('a', 1, [['bench', 3]])]);
    expect(weekVolumeChange(m, 1, [{ sessionId: 'a', from: 'bench', to: 'bench' }])).toEqual([]);
  });
});

describe('searchLibrary', () => {
  it('no filter lists all 123 exercises; exclusions, muscle, pattern, equipment and words narrow it', async () => {
    const { searchLibrary } = await import('./picker');
    expect(searchLibrary()).toHaveLength(123);
    expect(searchLibrary({ exclude: ['bench'] })).toHaveLength(122);
    expect(searchLibrary({ query: 'db press' }).every((e) => /db/i.test(e.name) && /press/i.test(e.name))).toBe(true);
    expect(searchLibrary({ muscle: 'calves' }).every((e) => e.muscles.some((m) => m.group === 'calves'))).toBe(true);
    expect(searchLibrary({ pattern: 'hinge' }).every((e) => e.pattern === 'hinge')).toBe(true);
    const cable = searchLibrary({ equipment: 'cable' });
    expect(cable.length).toBeGreaterThan(3);
    expect(cable.every((e) => e.requires.some((g) => g.includes('cable')))).toBe(true);
    expect(searchLibrary({ query: 'zzzz' })).toEqual([]);
  });
});
