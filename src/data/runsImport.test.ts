import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import fixture from './importers/fixtures/iron-ledger-export.json?raw';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { parseBackup, toBackup } from './backup';
import {
  applyIronLedger, getRunPlan, listRuns, nextRun, onboard, previewIronLedgerRuns, readIronLedger, repeatRunWeek, saveRun, saveRunPlan, skipRun,
} from './app';
import { convertIronLedger, parseIronLedger, resolveRuns } from './importers/ironLedger';
import { USER_WEEK1 } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`runs-import-${++n}`);
const NOW = '2026-12-10T00:00:00.000Z';
const base = JSON.parse(fixture) as { app: string; exported: string; docs: Record<string, any> };
const exportOf = (docs: Record<string, unknown>, exported = '2026-12-09T21:14:03.512Z') => JSON.stringify({ app: 'Iron Ledger', exported, docs });
const runDocs = (extra: Record<string, unknown> = {}) => ({
  'runs/2026-10-28_W1S1': { date: '2026-10-28', plan_week: 1, session: 1, source: 'app', done: true, dist_km: 3.1 },
  'runs/2026-11-04_watch_free': { date: '2026-11-04', plan_week: null, session: null, source: 'watch', minutes: 25, dist_km: 4.2 },
  ...extra,
});

describe('FitRPG run import: conversion', () => {
  const imp = convertIronLedger(parseIronLedger(fixture), NOW);

  it('turns the export\'s run docs into Run logs with stable ids, not lifting sessions', () => {
    const running = imp.runs.filter((r) => !r.modality);
    expect(running.map((r) => r.id)).toEqual(['il-run:runs/2026-10-28_W1S1', 'il-run:runs/2026-11-04_watch_free']);
    const [w1, free] = running;
    // FitRPG's plan week 1 is 8 x (1' run + 2' walk) between 5' walks: 5 + 8 + 14 + 5 = 32 minutes.
    expect(w1).toMatchObject({ source: 'import', durationSecs: 32 * 60, distanceKm: 3.1, date: '2026-10-28T12:00:00.000Z' });
    expect(w1.planned).toBeUndefined(); // FitRPG's plan is not LiftCycle's Couch-to-5K: never moves the program position
    expect(w1.structure.blocks).toEqual([{ run: 60, walk: 120, reps: 7 }, { run: 60, walk: 0, reps: 1 }]);
    expect(free).toMatchObject({ durationSecs: 25 * 60, distanceKm: 4.2 });
    expect(free.structure.blocks).toEqual([{ run: 1500, walk: 0, reps: 1 }]);
    expect(imp.preview.runs).toMatchObject({ count: 2, km: 7.3, minutes: 57, from: '2026-10-28', to: '2026-11-04', fromRunDocs: 2, fromCardio: 0 });
    expect(imp.logs.every((l) => !l.id.includes('run'))).toBe(true);
  });

  it('imports the incline walks as logged-only cardio logs with stable ids (schema v6)', () => {
    const walks = imp.runs.filter((r) => r.modality);
    expect(walks.map((r) => r.id)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].map((d) => `il-cardio:sessions/${d}_UpperA#0`));
    expect(walks[0]).toMatchObject({ modality: 'incline-walk', durationSecs: 600, source: 'import', structure: { warmup: 0, blocks: [{ run: 600, walk: 0, reps: 1 }], cooldown: 0 } });
    expect(walks.every((r) => !r.planned && !r.cycleId && !r.plannedSessionId)).toBe(true);
    expect(imp.preview.otherCardio).toEqual({ inclineWalks: 7, rides: 0, minutes: 70 });
    expect(imp.preview.runs.count).toBe(2); // runs are counted apart
    expect(imp.runs.some((r) => r.id.startsWith('il-run:sessions/'))).toBe(false);
  });

  it('imports running cardio sets from sessions, with a stable id per position, and skips unusable ones', () => {
    const file = parseIronLedger(exportOf({
      'sessions/2026-11-10_Cardio': {
        date: '2026-11-10', session: 'Cardio', updated: '2026-11-10T09:00:00.000Z', sets: [
          { exercise: 'Treadmill run', cardio: true, minutes: 20, km: 3.2, reps: 20, load_kg: 0 },
          { exercise: 'Running', cardio: true, minutes: 0, reps: 0, load_kg: 0 },
          { exercise: 'Interval run', cardio: true, minutes: 30, reps: 30, load_kg: 0, iv: { wk: 2, done: true, work_min: 12 } },
          { exercise: 'Cycling', cardio: true, minutes: 40, km: 15, reps: 40, load_kg: 0 },
          { exercise: 'Rowing', cardio: true, minutes: 15, reps: 15, load_kg: 0 },
          { exercise: 'Treadmill walk', cardio: true, minutes: 25, km: 2.1, reps: 25, load_kg: 0 },
        ],
      },
    }));
    const r = convertIronLedger(file, NOW);
    // Running ids count only running sets (as before v6), so re-importing an old file never duplicates a run.
    expect(r.runs.map((x) => x.id)).toEqual(['il-cardio:sessions/2026-11-10_Cardio#0', 'il-cardio:sessions/2026-11-10_Cardio#1', 'il-run:sessions/2026-11-10_Cardio#0', 'il-run:sessions/2026-11-10_Cardio#2']);
    const byId = new Map(r.runs.map((x) => [x.id, x]));
    expect(byId.get('il-run:sessions/2026-11-10_Cardio#0')).toMatchObject({ durationSecs: 1200, distanceKm: 3.2, sourceUpdatedAt: '2026-11-10T09:00:00.000Z' });
    expect(byId.get('il-run:sessions/2026-11-10_Cardio#0')!.modality).toBeUndefined();
    expect(byId.get('il-run:sessions/2026-11-10_Cardio#2')!.mixed).toBe(true); // interval breakdown unknown
    expect(byId.get('il-cardio:sessions/2026-11-10_Cardio#0')).toMatchObject({ modality: 'cycle', durationSecs: 2400, distanceKm: 15 });
    expect(byId.get('il-cardio:sessions/2026-11-10_Cardio#1')).toMatchObject({ modality: 'incline-walk', durationSecs: 1500, distanceKm: 2.1 });
    expect(r.preview.runs).toMatchObject({ count: 2, fromCardio: 2, fromRunDocs: 0 });
    expect(r.preview.otherCardio).toEqual({ inclineWalks: 1, rides: 1, minutes: 65 });
    expect(r.preview.ignored).toBe(2); // the empty run and the rowing
    expect(r.meso).toBeNull(); // no lifting in this file
  });

  it('does not change the lifting import at all', () => {
    const noRuns = { ...base, docs: Object.fromEntries(Object.entries(base.docs).filter(([k]) => !k.startsWith('runs/'))) };
    const a = convertIronLedger(parseIronLedger(JSON.stringify(noRuns)), NOW);
    expect(a.runs.every((r) => r.modality === 'incline-walk')).toBe(true);
    expect({ logs: a.logs, lifts: a.lifts, meso: a.meso }).toEqual({ logs: imp.logs, lifts: imp.lifts, meso: imp.meso });
  });
});

describe('FitRPG run import: older vs newer, idempotent', () => {
  const local = (over: object = {}) => ({ id: 'il-run:runs/x', date: '2026-10-28T12:00:00.000Z', structure: USER_WEEK1, durationSecs: 1800, source: 'import' as const, sourceUpdatedAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z', ...over });

  it('adds new runs, leaves the same source time alone, skips older, and updates from newer keeping effort and notes', () => {
    const stored = local({ rpe: 7, notes: 'windy' });
    expect(resolveRuns([], [local()], NOW)).toMatchObject({ counts: { added: 1 }, runs: [{ updatedAt: NOW }] });
    expect(resolveRuns([stored], [local()], NOW)).toEqual({ runs: [], counts: { added: 0, updated: 0, unchanged: 1, skippedOlder: 0 } });
    expect(resolveRuns([stored], [local({ sourceUpdatedAt: '2026-10-01T00:00:00.000Z', durationSecs: 999 })], NOW).counts.skippedOlder).toBe(1);
    const newer = resolveRuns([stored], [local({ sourceUpdatedAt: '2026-11-05T00:00:00.000Z', durationSecs: 2100 })], NOW);
    expect(newer.counts.updated).toBe(1);
    expect(newer.runs[0]).toMatchObject({ durationSecs: 2100, rpe: 7, notes: 'windy', updatedAt: NOW, sourceUpdatedAt: '2026-11-05T00:00:00.000Z' });
    // A newer export that changes nothing in the run is unchanged, not "updated".
    expect(resolveRuns([stored], [local({ sourceUpdatedAt: '2026-11-05T00:00:00.000Z' })], NOW).counts.unchanged).toBe(1);
  });

  it('importing the same file twice changes nothing (runs, lifting logs and lift states)', async () => {
    const db = freshDb();
    const imp = readIronLedger(fixture, NOW);
    expect(await previewIronLedgerRuns(db, imp)).toEqual({ added: 9, updated: 0, unchanged: 0, skippedOlder: 0 }); // 2 runs, 7 incline walks
    const first = await applyIronLedger(db, imp, NOW);
    expect(first.runs).toEqual({ added: 9, updated: 0, unchanged: 0, skippedOlder: 0 });
    const snap1 = await readSnapshot(db);
    expect(snap1.runs).toHaveLength(9);
    expect(snap1.logs.length).toBeGreaterThan(0);
    expect(snap1.cardioCycles).toEqual([]); // imported cardio never creates or moves a program

    expect(await previewIronLedgerRuns(db, imp)).toEqual({ added: 0, updated: 0, unchanged: 9, skippedOlder: 0 });
    await applyIronLedger(db, readIronLedger(fixture, '2026-12-11T00:00:00.000Z'), '2026-12-11T00:00:00.000Z');
    const snap2 = await readSnapshot(db);
    expect(snap2.runs).toEqual(snap1.runs);
    expect(snap2.logs).toEqual(snap1.logs);
    expect(snap2.lifts).toEqual(snap1.lifts);
  });

  it('a runs-only file adds runs and does not touch lifting data or the program position', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
    const before = await readSnapshot(db);
    const res = await applyIronLedger(db, readIronLedger(exportOf(runDocs()), NOW), NOW);
    expect(res.runs.added).toBe(2);
    const after = await readSnapshot(db);
    expect({ ...after, runs: [] }).toEqual({ ...before, runs: [] });
    expect(after.runs).toHaveLength(2);
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 1 });
  });

  it('a newer export updates a run, an older one is skipped, and the user\'s edits survive', async () => {
    const db = freshDb();
    const doc = (min: number, updated: string) => ({ 'runs/2026-11-04_watch_free': { date: '2026-11-04', source: 'watch', minutes: min, dist_km: 4, updated } });
    await applyIronLedger(db, readIronLedger(exportOf(doc(25, '2026-11-04T08:00:00.000Z')), NOW), NOW);
    const [stored] = await listRuns(db);
    await saveRun(db, { ...stored, rpe: 8, notes: 'hot' }, '2026-11-06T00:00:00.000Z'); // the user's own edit
    await applyIronLedger(db, readIronLedger(exportOf(doc(20, '2026-11-03T08:00:00.000Z')), NOW), NOW); // older: skipped
    expect((await listRuns(db))[0]).toMatchObject({ durationSecs: 1500, rpe: 8 });
    await applyIronLedger(db, readIronLedger(exportOf(doc(30, '2026-11-05T08:00:00.000Z')), NOW), '2026-11-07T00:00:00.000Z'); // newer: updated
    expect((await listRuns(db))[0]).toMatchObject({ durationSecs: 1800, rpe: 8, notes: 'hot' });
  });
});

describe('run plan, skip and repeat (stored on the profile)', () => {
  it('defaults, saves, and follows skip / repeat until the next program run is saved', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
    expect(await getRunPlan(db)).toEqual({ runsPerWeek: 3, runDays: [], liftDays: [] });
    const saved = await saveRunPlan(db, { runsPerWeek: 2, runDays: [6, 2, 2], liftDays: [1, 3, 5] }, '2026-12-02T00:00:00.000Z');
    expect(saved).toEqual({ runsPerWeek: 2, runDays: [2, 6], liftDays: [1, 3, 5] });
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 1 });
    expect(await skipRun(db, '2026-12-03T00:00:00.000Z')).toEqual({ program: 'c25k', week: 1, run: 2 });
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 2 });
    expect((await getRunPlan(db)).runDays).toEqual([2, 6]); // skipping keeps the schedule
    await saveRun(db, { id: 'a', date: '2026-12-04T06:00:00.000Z', planned: { program: 'c25k', week: 1, run: 2 }, structure: USER_WEEK1, durationSecs: 2280, source: 'manual' }, '2026-12-04T07:00:00.000Z');
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 2, run: 1 }); // 2 a week: the skip counted Run 1, this log is Run 2, so week 2
    expect(await repeatRunWeek(db, '2026-12-05T00:00:00.000Z')).toEqual({ program: 'c25k', week: 1, run: 1 });
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 1 });
    await saveRun(db, { id: 'b', date: '2026-12-06T06:00:00.000Z', planned: { program: 'c25k', week: 1, run: 1 }, structure: USER_WEEK1, durationSecs: 2280, source: 'manual' }, '2026-12-06T07:00:00.000Z');
    expect(await nextRun(db)).toEqual({ program: 'c25k', week: 1, run: 2 });
  });

  it('saveRunPlan does nothing before onboarding', async () => {
    expect(await saveRunPlan(freshDb(), { runsPerWeek: 3, runDays: [], liftDays: [] }, NOW)).toBeNull();
  });
});

describe('backup round trip with runs', () => {
  it('keeps runs, imported run fields and the run plan through export, parse and replace-import', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
    await applyIronLedger(db, readIronLedger(exportOf(runDocs({ 'runs/2026-11-09_IV2': { date: '2026-11-09', plan_week: 2, session: 1, run_min: 10, walk_min: 4, total_min: 14, detail: 'week 2' } })), NOW), NOW);
    await saveRun(db, { id: 'mine', date: '2026-12-04T06:00:00.000Z', planned: { program: 'c25k', week: 1, run: 1 }, structure: USER_WEEK1, durationSecs: 2280, distanceKm: 4.1, rpe: 6, source: 'timer' }, '2026-12-04T07:00:00.000Z');
    await saveRunPlan(db, { runsPerWeek: 4, runDays: [2, 4, 6], liftDays: [1, 3, 5], cursor: { ref: { program: 'c25k', week: 2, run: 1 }, at: '2026-12-05T00:00:00.000Z' } }, '2026-12-05T00:00:00.000Z');
    const snap = await readSnapshot(db);
    expect(snap.runs).toHaveLength(4);
    expect(snap.runs!.find((r) => r.id.endsWith('IV2'))!.mixed).toBe(true);

    const file = parseBackup(JSON.stringify(toBackup(snap, '2026-12-06T00:00:00.000Z')));
    const db2 = freshDb();
    await writeSnapshot(db2, file);
    const back = await readSnapshot(db2);
    expect(back.runs).toEqual(snap.runs);
    expect(back.profile!.runPlan).toEqual(snap.profile!.runPlan);
    expect(await getRunPlan(db2)).toEqual({ runsPerWeek: 4, runDays: [2, 4, 6], liftDays: [1, 3, 5], cursor: { ref: { program: 'c25k', week: 2, run: 1 }, at: '2026-12-05T00:00:00.000Z' } });
    expect(await nextRun(db2)).toEqual({ program: 'c25k', week: 2, run: 1 });
    // Lifting data comes back untouched by the runs riding along.
    expect(back.logs).toEqual(snap.logs);
    expect(back.lifts).toEqual(snap.lifts);
    expect(back.mesocycles).toEqual(snap.mesocycles);
  });
});
