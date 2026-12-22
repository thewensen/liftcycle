import { describe, expect, it } from 'vitest';
import { repPrs, liftWeeklyVolume, topSet } from './trends';
import type { LoggedSession } from './types';

const log = (date: string, sets: LoggedSession['sets']): LoggedSession =>
  ({ id: date, mesoId: 'm', plannedSessionId: 'p', date, sets, updatedAt: date });

const logs = [
  log('2026-12-01T10:00:00Z', [
    { exerciseId: 'squat', load: 100, reps: 5 },
    { exerciseId: 'squat', load: 60, reps: 10, warmup: true },
  ]),
  log('2026-12-03T10:00:00Z', [{ exerciseId: 'squat', load: 100, reps: 6 }, { exerciseId: 'squat', load: 90, reps: 8 }]),
  log('2026-12-10T10:00:00Z', [{ exerciseId: 'squat', load: 100, reps: 6 }]),
];

describe('trends', () => {
  it('keeps the best reps per load, ignores warm-ups, earliest wins ties', () => {
    expect(repPrs(logs, 'squat')).toEqual([
      { load: 100, reps: 6, date: '2026-12-03T10:00:00Z' },
      { load: 90, reps: 8, date: '2026-12-03T10:00:00Z' },
    ]);
  });
  it('sums sets and tonnage per Monday-start week', () => {
    expect(liftWeeklyVolume(logs, 'squat')).toEqual([
      { week: '2026-11-30', sets: 3, tonnage: 500 + 600 + 720 },
      { week: '2026-12-07', sets: 1, tonnage: 600 },
    ]);
  });
  it('topSet prefers the heaviest main-lift set, then reps, and skips warm-ups', () => {
    expect(topSet(log('d', [
      { exerciseId: 'leg_press', load: 200, reps: 10 }, { exerciseId: 'squat', load: 140, reps: 1, warmup: true },
      { exerciseId: 'squat', load: 100, reps: 5 }, { exerciseId: 'squat', load: 100, reps: 6 },
    ]))).toMatchObject({ exerciseId: 'squat', load: 100, reps: 6 });
    expect(topSet(log('d', [{ exerciseId: 'leg_press', load: 80, reps: 10 }]))).toMatchObject({ exerciseId: 'leg_press' });
    expect(topSet(log('d', []))).toBeNull();
  });
});
