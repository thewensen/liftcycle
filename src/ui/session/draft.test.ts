import { describe, expect, it } from 'vitest';
import { entriesFor, normaliseDraft, rampKey, rootOf, warmupSetsToLog, withGeneralTick, withRampState, withSwap } from './draft';
import type { Draft } from './draft';

describe('session swaps', () => {
  it('chained same-day swaps A -> B -> C store the final mapping A -> C', () => {
    let d = withSwap({}, rootOf({}, 'bench'), 'db_bench', 'today');
    expect(d).toEqual({ swapsToday: { bench: 'db_bench' }, swapsCycle: {} });
    d = withSwap(d, rootOf(d, 'db_bench'), 'incline_db', 'today');
    expect(d).toEqual({ swapsToday: { bench: 'incline_db' }, swapsCycle: {} });
  });
  it('moving a chain to the cycle scope keeps one mapping, keyed on the planned exercise', () => {
    let d = withSwap({}, 'bench', 'db_bench', 'today');
    d = withSwap(d, rootOf(d, 'db_bench'), 'incline_db', 'cycle');
    expect(d).toEqual({ swapsToday: {}, swapsCycle: { bench: 'incline_db' } });
  });
  it('swapping back to the planned exercise clears the mapping', () => {
    const d = withSwap({ swapsToday: { bench: 'db_bench' } }, rootOf({ swapsToday: { bench: 'db_bench' } }, 'db_bench'), 'bench', 'today');
    expect(d).toEqual({ swapsToday: {}, swapsCycle: {} });
  });
});

describe('warm-up state on a draft', () => {
  const base = { entries: [], prescriptions: [], startedAt: '2027-01-01T00:00:00.000Z', current: 0 } as unknown as Draft;

  it('a draft saved before warm-ups existed loads unchanged', () => {
    const d = normaliseDraft(base);
    expect(d.warm).toBeUndefined();
    expect(warmupSetsToLog(d)).toEqual([]);
  });

  it('only ramp sets marked done are logged, flagged as warm-ups', () => {
    let d = withRampState(base, rampKey('squat', 0), { exerciseId: 'squat', load: 20, reps: 10 }, 'done');
    d = withRampState(d, rampKey('squat', 1), { exerciseId: 'squat', load: 50, reps: 5 }, 'skipped');
    d = withRampState(d, rampKey('squat', 2), { exerciseId: 'squat', load: 70, reps: 3 }, 'done');
    d = withRampState(d, rampKey('squat', 2), { exerciseId: 'squat', load: 70, reps: 3 }, null); // undo
    expect(warmupSetsToLog(d)).toEqual([{ exerciseId: 'squat', load: 20, reps: 10, warmup: true }]);
  });

  it('general ticks are kept without touching ramp sets', () => {
    let d = withRampState(base, rampKey('squat', 0), { exerciseId: 'squat', load: 20, reps: 10 }, 'done');
    d = withGeneralTick(d, 'cardio', true);
    expect(d.warm?.general).toEqual({ cardio: true });
    expect(warmupSetsToLog(d)).toHaveLength(1);
    expect(withGeneralTick(d, 'cardio', false).warm?.general).toEqual({ cardio: false });
  });
});

describe('logging prefill with rep ranges', () => {
  const rx = { exerciseId: 'bench', scheme: 'dup' as const, sets: 3, reps: 6, repMin: 6, repMax: 8, targetRir: 2, load: 80, reasons: [] };
  it('prefills the bottom of the range, or last time\'s reps when given', () => {
    expect(entriesFor({ ...rx, startReps: 6 }).map((e) => e.reps)).toEqual([6, 6, 6]);
    expect(entriesFor({ ...rx, startReps: 7 }).map((e) => e.reps)).toEqual([7, 7, 7]);
    // Autoregulation still compares against the bottom of the range.
    expect(entriesFor({ ...rx, startReps: 7 })[0].targetReps).toBe(6);
  });
  it('a draft saved before rep ranges (no startReps) still prefills', () => {
    expect(entriesFor(rx)[0].reps).toBe(6);
    expect(entriesFor({ ...rx, scheme: 'dp' })[0].reps).toBe(8);
  });
});
