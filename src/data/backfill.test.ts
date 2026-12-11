import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots, parseBackup, replayLiftStates, toBackup } from './backup';
import { applyBackfill, backfillOffer, completeSession, deleteLog, getActiveMeso, getLogs, nextPlannedSession, onboard, previewBackfill, prescribeSession, weekChoices } from './app';
import { IMPORT_MESO_ID, IMPORT_SOURCE } from './importers/ironLedger';
import { EXERCISES, matchBackfill } from '../engine';
import type { LoggedSession, Mesocycle, PlannedSession } from '../engine';

let n = 0;
const NOW = '2027-01-07T09:00:00.000Z'; // Thursday: Day 4 of week 1
const WED = '2027-01-06T12:00:00.000Z';

/** A cycle started on Day 4, with Days 1-3 imported (Mon-Wed) from the old app. */
async function scenario(opts: { unrelated?: boolean } = {}) {
  const db = new LiftCycleDB(`backfill-${++n}`);
  await onboard(db, {
    experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4, healthFlag: false,
    baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: '2027-01-01T00:00:00.000Z', mesoId: 'm1',
  });
  const meso = (await getActiveMeso(db))!;
  const w1 = meso.sessions.filter((s) => s.week === 1);
  // Real Day 4, logged now.
  const day4 = w1.find((s) => s.day === 4)!;
  const rx = await prescribeSession(db, day4, { now: NOW });
  await completeSession(db, {
    id: 'real-d4', meso, session: day4, prescriptions: rx, now: NOW,
    sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir }))),
  });
  // Imported workouts for Days 1-3 on Mon-Wed; they were already counted in the lift states.
  const used = new Set(w1.flatMap((s) => s.exercises.map((e) => EXERCISES.find((x) => x.id === e.exerciseId)!.movement ?? e.exerciseId)));
  const other = EXERCISES.find((x) => !used.has(x.movement ?? x.id))!.id; // shares no exercise or movement with week 1
  const dates = ['2027-01-04T12:00:00.000Z', '2027-01-05T12:00:00.000Z', WED];
  const imported: LoggedSession[] = w1.filter((s) => s.day <= 3).map((s, i) => {
    const ex = opts.unrelated ? [other] : s.exercises.map((e) => e.exerciseId);
    return {
      id: `il:${i}`, mesoId: IMPORT_MESO_ID, plannedSessionId: `il:${i}`, date: dates[i], source: IMPORT_SOURCE, updatedAt: dates[i], sourceUpdatedAt: dates[i],
      sets: ex.flatMap((exerciseId) => [0, 1, 2].map(() => ({ exerciseId, load: 50, reps: 8, rir: 2 }))),
    };
  });
  const importMeso: Mesocycle = {
    ...meso, id: IMPORT_MESO_ID, index: 0, status: 'archived', source: IMPORT_SOURCE, weeks: 1, retired: undefined, createdAt: dates[0], updatedAt: WED,
    sessions: imported.map((l, i): PlannedSession => ({ id: l.id, week: 1, day: i + 1, deload: false, exercises: w1[i].exercises })),
  };
  const snap = await readSnapshot(db);
  await writeSnapshot(db, { ...snap, mesocycles: [...snap.mesocycles, importMeso], logs: [...snap.logs, ...imported] });
  return { db, meso, w1, imported };
}

const doneIds = async (db: LiftCycleDB) => (await getLogs(db, 'm1')).map((l) => l.plannedSessionId).sort();

describe('fill in earlier days from imported history', () => {
  it('marks Days 1-3 done, leaves Day 4 alone, and keeps cycle progress right', async () => {
    const { db, meso, w1, imported } = await scenario();
    const res = await previewBackfill(db, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error();
    expect(res.preview.days.map((d) => [d.session.day, d.log?.id])).toEqual([[1, 'il:0'], [2, 'il:1'], [3, 'il:2']]);
    const day4Before = (await db.logs.get('real-d4'))!;
    const n = await applyBackfill(db, res.preview.days.map((d) => ({ sessionId: d.session.id, logId: d.log!.id })), NOW);
    expect(n).toBe(3);
    const logs = await getLogs(db, 'm1');
    expect(new Set(logs.map((l) => l.plannedSessionId))).toEqual(new Set(w1.map((s) => s.id)));
    expect(await db.logs.get('real-d4')).toEqual(day4Before);
    // Week 1 is complete, so the next session is week 2 day 1 and week choices show it.
    expect(nextPlannedSession(meso, logs)!.week).toBe(2);
    expect(weekChoices(meso, logs).every((c) => c.session.week === 2 && !c.done)).toBe(true);
    // Markers carry the link and no sets.
    const markers = logs.filter((l) => l.source === 'backfill');
    expect(markers.map((l) => l.backfillOf).sort()).toEqual(imported.map((l) => l.id).sort());
    expect(markers.every((l) => l.sets.length === 0)).toBe(true);
    expect((await backfillOffer(db, NOW)).gaps).toBe(0);
  });

  it('does not change lift states, and replay gives the same states (no double counting)', async () => {
    const { db } = await scenario();
    const before = await readSnapshot(db);
    const res = await previewBackfill(db, NOW);
    if (!res.ok) throw new Error();
    await applyBackfill(db, res.preview.days.map((d) => ({ sessionId: d.session.id, logId: d.log!.id })), NOW);
    const after = await readSnapshot(db);
    expect(after.lifts).toEqual(before.lifts);
    const strip = (xs: typeof after.lifts) => xs.map(({ updatedAt: _u, ...l }) => l);
    expect(strip(replayLiftStates(after.lifts, after.logs, after.mesocycles, after.profile)))
      .toEqual(strip(replayLiftStates(before.lifts, before.logs, before.mesocycles, before.profile)));
    // A merge of the backfilled data into itself or into the old data gives the same lifts.
    const merged = mergeSnapshots(before, after).result;
    expect(strip(merged.lifts)).toEqual(strip(replayLiftStates(after.lifts, after.logs, after.mesocycles, after.profile)));
    expect(mergeSnapshots(after, after).summary.added).toBe(0);
  });

  it('is idempotent and survives a backup round trip', async () => {
    const { db } = await scenario();
    const res = await previewBackfill(db, NOW);
    if (!res.ok) throw new Error();
    const links = res.preview.days.map((d) => ({ sessionId: d.session.id, logId: d.log!.id }));
    expect(await applyBackfill(db, links, NOW)).toBe(3);
    const once = await readSnapshot(db);
    expect(await applyBackfill(db, links, '2027-01-08T00:00:00.000Z')).toBe(0);
    expect(await readSnapshot(db)).toEqual(once);
    expect((await previewBackfill(db, NOW)).ok).toBe(false);
    const parsed = parseBackup(JSON.stringify(toBackup(once, NOW)));
    expect(parsed.logs).toEqual(once.logs);
    const fresh = new LiftCycleDB(`backfill-${++n}`);
    await writeSnapshot(fresh, { profile: parsed.profile, mesocycles: parsed.mesocycles, logs: parsed.logs, lifts: parsed.lifts, reviews: parsed.reviews });
    expect(await doneIds(fresh)).toEqual(await doneIds(db));
  });

  it('skips a day, and refuses one workout used twice', async () => {
    const { db, w1 } = await scenario();
    const d1 = w1.find((s) => s.day === 1)!.id;
    const d2 = w1.find((s) => s.day === 2)!.id;
    expect(await applyBackfill(db, [{ sessionId: d1, logId: 'il:0' }, { sessionId: d2, logId: 'il:0' }], NOW)).toBe(1);
    expect(await doneIds(db)).toContain(d1);
    expect(await doneIds(db)).not.toContain(d2);
    expect((await backfillOffer(db, NOW)).gaps).toBe(2);
  });

  it('says so clearly when nothing matches, and changes nothing', async () => {
    const { db } = await scenario({ unrelated: true });
    const before = await readSnapshot(db);
    const res = await previewBackfill(db, NOW);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error();
    expect(res.reason).toMatch(/No imported workouts/);
    expect(await readSnapshot(db)).toEqual(before);
  });

  it('ignores imported workouts from before the week or after now, and deleting a marker undoes it', async () => {
    const { db, w1 } = await scenario();
    await db.logs.update('il:0', { date: '2026-12-20T12:00:00.000Z' }); // last week
    await db.logs.update('il:2', { date: '2027-01-09T12:00:00.000Z' }); // after now
    const res = await previewBackfill(db, NOW);
    if (!res.ok) throw new Error();
    expect(res.preview.candidates.map((c) => c.id)).toEqual(['il:1']);
    const d2 = w1.find((s) => s.day === 2)!.id;
    expect(await applyBackfill(db, [{ sessionId: d2, logId: 'il:1' }], NOW)).toBe(1);
    await deleteLog(db, `backfill:m1:${d2}`, NOW);
    expect(await doneIds(db)).not.toContain(d2);
  });
});

describe('matchBackfill', () => {
  const ps = (day: number, ids: string[]): PlannedSession => ({ id: `s${day}`, week: 1, day, deload: false, exercises: ids.map((exerciseId) => ({ exerciseId, scheme: 'dp', sets: 3, repMin: 8, repMax: 12, targetRir: 2, reasons: [] })) });
  const lg = (id: string, date: string, ids: string[]): LoggedSession => ({ id, mesoId: 'x', plannedSessionId: id, date, source: 'iron-ledger', updatedAt: date, sets: ids.map((exerciseId) => ({ exerciseId, load: 20, reps: 8 })) });

  it('picks the best overlap per day and keeps date order', () => {
    const out = matchBackfill([ps(1, ['squat', 'bench']), ps(2, ['deadlift', 'row'])], [lg('a', '2027-01-04', ['squat', 'bench', 'curl']), lg('b', '2027-01-05', ['deadlift', 'row'])]);
    expect(out.map((m) => m.log?.id)).toEqual(['a', 'b']);
    const swapped = matchBackfill([ps(1, ['squat']), ps(2, ['deadlift'])], [lg('x', '2027-01-04', ['deadlift']), lg('y', '2027-01-05', ['squat'])]);
    expect(swapped.filter((m) => m.log)).toHaveLength(1); // crossing matches are not allowed
  });
  it('leaves a day unmatched when nothing overlaps', () => {
    expect(matchBackfill([ps(1, ['squat'])], [lg('a', '2027-01-04', ['curl'])])[0].log).toBeNull();
  });
});
