import { describe, expect, it } from 'vitest';
import fixture from './fixtures/iron-ledger-export.json?raw';
import { convertIronLedger, IMPORT_MESO_ID, ImportError, isIronLedger, mapExercise, parseIronLedger, recentBest } from './ironLedger';
import { mergeSnapshots } from '../backup';
import type { Snapshot } from '../backup';
import { CALIBRATION_E1RM_GROWTH, loadJumpCap } from '../../engine';

const NOW = '2026-12-10T00:00:00.000Z';
const file = parseIronLedger(fixture);
const imp = convertIronLedger(file, NOW);
const empty: Snapshot = { profile: null, mesocycles: [], logs: [], lifts: [], reviews: [] };

describe('Iron Ledger importer: format', () => {
  it('detects the export and rejects other files', () => {
    expect(isIronLedger(JSON.parse(fixture))).toBe(true);
    expect(isIronLedger({ app: 'liftcycle', docs: {} })).toBe(false);
    expect(() => parseIronLedger('nope')).toThrow(ImportError);
    expect(() => parseIronLedger('{"app":"liftcycle"}')).toThrow(/FitRPG/);
  });
});

describe('Iron Ledger importer: exercise mapping', () => {
  it('maps the explicit FitRPG names', () => {
    expect(mapExercise('Barbell squat')).toBe('squat');
    expect(mapExercise('Barbell bench press')).toBe('bench');
    expect(mapExercise('Barbell Bench Press - Medium Grip')).toBe('bench');
    expect(mapExercise('Pull-ups')).toBe('pull_up');
    expect(mapExercise('Conventional deadlift')).toBe('deadlift');
    expect(mapExercise('Seated cable row')).toBe('cable_row');
  });
  it('maps the five exercises the live import could not match', () => {
    expect(mapExercise('Cable crunch')).toBe('cable_crunch');
    expect(mapExercise('Incline barbell bench press')).toBe('incline_bench');
    expect(mapExercise('Cable crossover fly')).toBe('cable_fly');
    expect(mapExercise('Low-to-high cable fly')).toBe('low_high_fly');
    expect(mapExercise('Cable rope hammer curl')).toBe('rope_hammer_curl');
  });
  it('falls back to a fuzzy match that respects equipment and variation words', () => {
    expect(mapExercise('DB Bench Press')).toBe('db_bench');
    expect(mapExercise('Romanian Deadlifts')).toBe('rdl');
    expect(mapExercise('Lat pull-down')).toBe('pulldown');
    expect(mapExercise('Zercher carry')).toBe(null); // nothing close: reported, not guessed
    expect(mapExercise('Dumbbell Romanian Deadlift')).not.toBe('rdl'); // never barbell for a dumbbell name
    expect(mapExercise('Decline barbell bench press')).toBe(null); // not folded into flat bench
    expect(mapExercise('Incline barbell bench press')).toBe('incline_bench');
    expect(mapExercise('')).toBe(null);
  });
});

describe('Iron Ledger importer: conversion', () => {
  it('previews sessions, date range, mapped and unmapped exercises', () => {
    const p = imp.preview;
    expect(p.sessions).toBe(25);
    expect(p.from).toBe('2026-10-26');
    expect(p.to).toBe('2026-12-08');
    expect(p.mapped.map((m) => m.id)).toEqual(expect.arrayContaining(['squat', 'bench', 'ohp', 'deadlift', 'rdl', 'pull_up', 'cable_row', 'smith_calf_raise']));
    expect(p.unmapped).toEqual([]); // every exercise in the fixture now has a LiftCycle equivalent
    expect(p.ignored).toBeGreaterThan(0); // cardio and skipped entries
  });

  it('converts dates, sets, load, reps and RIR; runs and cardio are not logs', () => {
    expect(imp.logs).toHaveLength(25);
    const first = imp.logs[0];
    expect(first.date).toBe('2026-10-26T12:00:00.000Z');
    expect(first.mesoId).toBe(IMPORT_MESO_ID);
    expect(first.sets[0]).toEqual({ exerciseId: 'bench', load: 60, reps: 8, rir: 2 });
    expect(first.sets.find((s) => s.exerciseId === 'pull_up')!.load).toBe(0);
    expect(imp.logs.flatMap((l) => l.sets).some((s) => s.rir === undefined)).toBe(true); // RIR only where logged
    // Each log has a planned session in the archived import cycle, so replay can find it.
    for (const l of imp.logs) expect(imp.meso!.sessions.some((s) => s.id === l.plannedSessionId)).toBe(true);
    expect(imp.meso!.status).toBe('archived');
  });

  it('marks the routine deload week and reads RPE when there is no RIR', () => {
    expect(imp.logs.filter((l) => l.deload).map((l) => l.date.slice(0, 10))).toEqual(['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-04']);
    const rpe = convertIronLedger({ app: 'Iron Ledger', exported: NOW, docs: {
      'sessions/2026-01-05_UpperA': { date: '2026-01-05', session: 'Upper A', sets: [{ exercise: 'Bench press', load_kg: 80, reps: 5, rpe: 8.5 }] },
    } }, NOW);
    expect(rpe.logs[0].sets[0].rir).toBe(1.5);
  });

  it('seeds lift states through the normal replay, which keeps the safety rules', () => {
    const { result } = mergeSnapshots(empty, { ...empty, mesocycles: [imp.meso!], logs: imp.logs, lifts: imp.lifts });
    const squat = result.lifts.find((l) => l.exerciseId === 'squat')!;
    const bench = result.lifts.find((l) => l.exerciseId === 'bench')!;
    expect(squat.e1rm).toBeGreaterThan(90);
    expect(bench.e1rmHistory.length).toBeGreaterThan(3);
    // Per-session growth never exceeds the calibration cap, then the trend cap.
    for (const lift of [squat, bench]) {
      const h = lift.e1rmHistory.map((x) => x.value);
      for (let i = 1; i < h.length; i++) expect(h[i] / h[i - 1]).toBeLessThanOrEqual(CALIBRATION_E1RM_GROWTH + 1e-9);
      for (let i = 4; i < h.length; i++) expect(h[i] / h[i - 1]).toBeLessThanOrEqual(1 + loadJumpCap(lift.exerciseId === 'squat') + 0.05);
    }
  });

  it('an outlier set flagged as override does not move the estimated max', () => {
    const base = convertIronLedger(file, NOW);
    const big = structuredClone(base);
    big.logs.at(-1)!.sets.push({ exerciseId: 'bench', load: 200, reps: 5, rir: 0, override: true });
    const a = mergeSnapshots(empty, { ...empty, mesocycles: [base.meso!], logs: base.logs, lifts: base.lifts }).result.lifts.find((l) => l.exerciseId === 'bench')!;
    const b = mergeSnapshots(empty, { ...empty, mesocycles: [big.meso!], logs: big.logs, lifts: big.lifts }).result.lifts.find((l) => l.exerciseId === 'bench')!;
    expect(b.e1rm).toBeCloseTo(a.e1rm!, 6);
  });

  it('is idempotent: importing the same file twice adds nothing', () => {
    const inc = { ...empty, mesocycles: [imp.meso!], logs: imp.logs, lifts: imp.lifts };
    const once = mergeSnapshots(empty, inc).result;
    const twice = mergeSnapshots(once, inc);
    expect(twice.summary.added).toBe(0);
    expect(twice.result.logs).toHaveLength(once.logs.length);
  });

  it('gives recent best sets for onboarding baselines', () => {
    const b = recentBest(imp, ['squat', 'bench', 'front_squat']);
    expect(b.squat!.load).toBeGreaterThanOrEqual(80);
    expect(b.front_squat).toBeNull();
  });

  it('log ids come from the full doc path, so similar session names on one day never collide', () => {
    const two = convertIronLedger({ app: 'Iron Ledger', exported: NOW, docs: {
      'sessions/2026-04-01_PushA': { date: '2026-04-01', session: 'Push A', sets: [{ exercise: 'Bench press', load_kg: 60, reps: 8 }] },
      'sessions/2026-04-01_Push-A': { date: '2026-04-01', session: 'Push-A', sets: [{ exercise: 'Overhead press', load_kg: 40, reps: 8 }] },
    } }, NOW);
    expect(two.logs).toHaveLength(2);
    expect(new Set(two.logs.map((l) => l.id)).size).toBe(2);
    expect(new Set(two.meso!.sessions.map((x) => x.id)).size).toBe(2);
    expect(two.logs.map((l) => l.id).sort()).toEqual(['il:sessions/2026-04-01_Push-A', 'il:sessions/2026-04-01_PushA']);
  });

  it('handles an export with no workouts', () => {
    const none = convertIronLedger({ app: 'Iron Ledger', exported: NOW, docs: { 'runs/x': {} } }, NOW);
    expect(none.preview.sessions).toBe(0);
    expect(none.meso).toBeNull();
  });
});
