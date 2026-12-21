import { describe, expect, it } from 'vitest';
import { afterSet, partnerOf, togglePair, entriesFor, normaliseDraft, rampKey, rootOf, warmupSetsToLog, withGeneralTick, withRampState, withSwap } from './draft';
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
  it('prefills today\'s aim, ahead of last time\'s reps; an older draft without aimReps still loads', () => {
    expect(entriesFor({ ...rx, startReps: 6, aimReps: 8 }).map((e) => e.reps)).toEqual([8, 8, 8]);
    expect(entriesFor({ ...rx, startReps: 7 })[0].reps).toBe(7);
    expect(entriesFor({ ...rx, aimReps: 7 })[0].targetReps).toBe(6);
  });
  it('a draft saved before rep ranges (no startReps) still prefills', () => {
    expect(entriesFor(rx)[0].reps).toBe(6);
    expect(entriesFor({ ...rx, scheme: 'dp' })[0].reps).toBe(8);
  });
});

describe('reorderDraft (R3.8)', () => {
  it('re-sorts after a swap but never moves an exercise with a logged set, and stays on the same exercise', async () => {
    const { generateMesocycle, EMPTY_ADJUSTMENTS, normaliseGoals } = await import('../../engine');
    const { reorderDraft } = await import('./draft');
    const m = generateMesocycle({ id: 'm', index: 1, goals: normaliseGoals({ hyp: 0.6, str: 0.4 }), daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main', adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: 'x' });
    const session = { ...m.sessions[0], exercises: [...m.sessions[0].exercises].reverse() };
    const rx = session.exercises.map((e) => ({ ...e, load: 10, reps: e.repMin, reasons: [] })) as never[];
    const ids = session.exercises.map((e) => e.exerciseId);
    const entries = ids.map((exerciseId, i) => ({ exerciseId, target: 10, targetReps: 8, load: 10, reps: 8, done: i === 0 }));
    const d = { mesoId: 'm', session, prescriptions: rx, readiness: 3, entries, startedAt: 'x', current: 2 };
    const out = reorderDraft(d);
    expect(out.session.exercises[0].exerciseId).toBe(ids[0]); // logged: stays first
    expect(out.prescriptions.map((p: { exerciseId: string }) => p.exerciseId)).toEqual(out.session.exercises.map((e) => e.exerciseId));
    expect((out.prescriptions[out.current] as { exerciseId: string }).exerciseId).toBe(ids[2]);
    expect(out.entries.map((e) => e.exerciseId)).toEqual(out.session.exercises.map((e) => e.exerciseId));
  });
});

describe('supersets', () => {
  const rx = (id: string) => ({ exerciseId: id, scheme: 'dp', sets: 2, reps: 8, repMin: 8, repMax: 12, targetRir: 2, load: 20, reasons: [] });
  const base = { mesoId: 'm', session: {} as Draft['session'], prescriptions: ['a', 'b', 'c'].map(rx), readiness: 3, startedAt: '', current: 0,
    entries: ['a', 'a', 'b', 'b'].map((id) => ({ exerciseId: id, target: 20, targetReps: 8, load: 20, reps: 8, done: false })) } as unknown as Draft;
  it('pairs with the next exercise, unpairs, and never double-pairs', () => {
    const d = togglePair(base, 'a');
    expect(d.pairs).toEqual([['a', 'b']]);
    expect(partnerOf(d, 'b')).toBe('a');
    expect(togglePair(d, 'b').pairs).toEqual([]);
    expect(togglePair(d, 'c')).toBe(d); // last exercise: nothing to pair with
  });
  it('goes A -> B without rest, then back to A with rest; unpaired stays and rests', () => {
    const d = togglePair(base, 'a');
    const e1 = d.entries.map((x, i) => (i === 0 ? { ...x, done: true } : x));
    expect(afterSet(d, 'a', e1)).toEqual({ current: 1, rest: false });
    const e2 = e1.map((x, i) => (i === 2 ? { ...x, done: true } : x));
    expect(afterSet({ ...d, current: 1 }, 'b', e2)).toEqual({ current: 0, rest: true });
    expect(afterSet(base, 'a', e1)).toEqual({ current: 0, rest: true });
  });
});
