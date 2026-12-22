import { describe, expect, it } from 'vitest';
import { activeSplit, dayDirection, dayRegion, generateMesocycle } from './cycle';
import { HOME_DEFAULT } from './equipment';
import { planNextCycle } from './nextCycle';
import { sweepInput } from './quality.sweep';
import { weekVolume } from './volume';
import type { MuscleGroup, SplitId } from './types';

const PUSH: MuscleGroup[] = ['chest', 'shoulders', 'triceps'];
const input = (split?: SplitId, days = 4) =>
  sweepInput({ days, goals: { hyp: 1 }, priorities: PUSH, equipment: HOME_DEFAULT, minutes: 60, track: 'main', split });
const week1 = (m: ReturnType<typeof generateMesocycle>) => m.sessions.filter((s) => s.week === 1).map((s) => s.exercises.map((e) => e.exerciseId));

describe('Push / Legs / Pull / Upper split', () => {
  it('builds the four days in order', () => {
    const [push, legs, pull, upper] = week1(generateMesocycle(input('pplu')));
    expect(dayDirection(push)).toBe('push');
    expect(dayRegion(legs)).toBe('lower');
    expect(dayDirection(pull)).toBe('pull');
    expect(dayRegion(upper)).toBe('upper');
    expect(dayDirection(upper)).toBeNull();
  });

  it('gives chest and shoulders more weekly sets than the standard split', () => {
    const std = weekVolume(generateMesocycle(input()));
    const v = weekVolume(generateMesocycle(input('pplu')));
    expect(v.chest).toBeGreaterThan(std.chest);
    expect(v.shoulders).toBeGreaterThan(std.shoulders);
  });

  it('only counts at 4 days; an unknown split (newer or damaged file) is ignored', () => {
    expect(activeSplit(3, 'pplu')).toBeUndefined();
    expect(week1(generateMesocycle(input('pplu', 3)))).toEqual(week1(generateMesocycle(input(undefined, 3))));
    for (const bad of ['nope', 'toString']) {
      expect(week1(generateMesocycle(input(bad as SplitId)))).toEqual(week1(generateMesocycle(input())));
    }
  });

  it('the next cycle takes the split', () => {
    const { id: _i, index: _x, liftTracks: _t, adjustments: _a, ...rest } = input('pplu');
    const { meso } = planNextCycle({ ...rest, id: 'm2', prev: generateMesocycle(input()), weaknesses: [] });
    expect(dayDirection(week1(meso)[0])).toBe('push');
  });
});
