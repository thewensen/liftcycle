import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots } from './backup';
import {
  applyBackfill, applyRebuild, completeSession, draftFromPrescription, getActiveMeso, getRunDraft, linkRunToProgram, moveCardioSession,
  nextRun, onboard, prescribeSession, previewBackfill, previewRebuild, repeatRunWeek, saveRun, saveRunPlan, setRunDraft, skipRun, swapForCycle,
  applyCardioSetup, previewCardioSetup, getRunPlan,
} from './app';
import type { CardioSetup } from './app';
import { cycleProgress, liftingNow, nextCardioSession, weekCalendar } from './selectors';
import { IMPORT_MESO_ID, IMPORT_SOURCE } from './importers/ironLedger';
import { EXERCISES, getExercise, USER_WEEK1 } from '../engine';
import type { LoggedSession, Mesocycle, PlannedSession } from '../engine';

// Every adjustment to the plan, then the same questions Today, Plan and the week calendar ask: they must agree.
const TODAY = '2027-01-07'; // Thursday
const NOW = `${TODAY}T09:00:00.000Z`;
const prog = (week: number, run: number) => ({ program: 'c25k' as const, week, run });
let n = 0;

async function seed() {
  const db = new LiftCycleDB(`plan-consistency-${++n}`);
  await onboard(db, { experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4, baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: '2027-01-01T00:00:00.000Z', mesoId: 'm1' });
  for (const [i, r] of [1, 2].entries()) {
    await saveRun(db, { id: `r${r}`, date: `2027-01-0${3 + i}T06:00:00.000Z`, structure: USER_WEEK1, durationSecs: 2280, source: 'timer', planned: prog(1, r) }, `2027-01-0${3 + i}T07:00:00.000Z`);
  }
  // An unlinked run to link later, and the "ready" draft the timer saves just by opening W1R3.
  await saveRun(db, { id: 'loose', date: '2027-01-06T06:00:00.000Z', structure: USER_WEEK1, durationSecs: 2280, source: 'import' }, '2027-01-06T07:00:00.000Z');
  const now = await nextCardioSession(db, TODAY);
  await setRunDraft(db, draftFromPrescription(now.cycle, now.rx!, 'ready'));
  expect(now.rx!.sessionId).toBe('c25k-legacy-w1r3');
  return db;
}

const BASE: CardioSetup = { goal: 'base', modality: 'run', sessionsPerWeek: 3, days: [2, 4, 6] };
async function setup(db: LiftCycleDB, s: CardioSetup, at: string, token: string) {
  const p = await previewCardioSetup(db, s, at, at.slice(0, 10), undefined, token);
  if (!p.ok) throw new Error(p.reason);
  await applyCardioSetup(db, p.preview, at);
}

/** Days 1-3 of week 1 imported from the old app, for the backfill case. */
async function importWeekOne(db: LiftCycleDB) {
  const meso = (await getActiveMeso(db))!;
  const w1 = meso.sessions.filter((s) => s.week === 1 && s.day <= 3);
  const dates = ['2027-01-04T12:00:00.000Z', '2027-01-05T12:00:00.000Z', '2027-01-06T12:00:00.000Z'];
  const imported: LoggedSession[] = w1.map((s, i) => ({
    id: `il:${i}`, mesoId: IMPORT_MESO_ID, plannedSessionId: `il:${i}`, date: dates[i], source: IMPORT_SOURCE, updatedAt: dates[i], sourceUpdatedAt: dates[i],
    sets: s.exercises.flatMap((e) => [0, 1, 2].map(() => ({ exerciseId: e.exerciseId, load: 50, reps: 8, rir: 2 }))),
  }));
  const importMeso: Mesocycle = {
    ...meso, id: IMPORT_MESO_ID, index: 0, status: 'archived', source: IMPORT_SOURCE, weeks: 1, retired: undefined, createdAt: dates[0], updatedAt: dates[2],
    sessions: imported.map((l, i): PlannedSession => ({ id: l.id, week: 1, day: i + 1, deload: false, exercises: w1[i].exercises })),
  };
  const snap = await readSnapshot(db);
  await writeSnapshot(db, { ...snap, mesocycles: [...snap.mesocycles, importMeso], logs: [...snap.logs, ...imported] });
}

/** What Today, Plan and the calendar each ask, compared. */
async function expectAgreement(db: LiftCycleDB) {
  const [next, cal, lift, nowRun] = await Promise.all([nextCardioSession(db, TODAY), weekCalendar(db, TODAY), liftingNow(db), nextRun(db)]);
  const rx = next.rx;
  // Next cardio: Today's card, Plan's hero and the calendar read the same session.
  expect(cal.now.rx?.sessionId).toBe(rx?.sessionId);
  if (next.cycle.program === 'c25k') expect(rx ? [nowRun.week, nowRun.run] : [9, 3]).toEqual(rx ? [rx.week, rx.slot] : [nowRun.week, nowRun.run]);
  const planned = cal.days.flatMap((d) => d.planned);
  if (rx && planned.length) {
    expect(planned.map((p) => p.session.id)).toContain(rx.sessionId);
    expect(planned.filter((p) => p.next).map((p) => p.session.id)).toEqual([rx.sessionId]);
  }
  for (const p of planned) expect(p.session.week * 100 + p.session.slot).toBeGreaterThanOrEqual(rx ? rx.week * 100 + rx.slot : 0); // never a skipped or done one
  // A saved timer draft is shown only while it still is the next session (or a started or free run).
  const draft = await getRunDraft(db);
  if (draft && !draft.clock) expect(draft.plannedSessionId).toBe(rx?.sessionId);
  expect(cal.now.draft?.id).toBe(draft?.id);
  // Lifting: the calendar's lifting days are the days of the week of the next session; progress counts match.
  if (lift.meso && lift.week) {
    const days = new Set(lift.meso.sessions.filter((s) => s.week === lift.week).map((s) => s.day));
    for (const d of cal.days) if (d.lift) expect(days.has(d.lift.day)).toBe(true);
    if (lift.next) expect(lift.next.week).toBe(lift.week);
    const prog = cycleProgress(lift, next);
    expect(prog.lifting.done).toBe(new Set(lift.logs.map((l) => l.plannedSessionId)).size);
    expect(prog.lifting.complete).toBe(!lift.next);
    expect(prog.cardio.complete).toBe(!rx);
  }
  return { next, cal, lift };
}

const CASES: [string, (db: LiftCycleDB) => Promise<void>, (r: Awaited<ReturnType<typeof expectAgreement>>) => void][] = [
  ['skip a cardio run (W1R3)', async (db) => { await skipRun(db, NOW); }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w2r1')],
  ['repeat a week', async (db) => { await repeatRunWeek(db, NOW); }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w1r1')],
  ['skip twice', async (db) => { await skipRun(db, NOW); await skipRun(db, `${TODAY}T09:01:00.000Z`); }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w2r2')],
  ['move a session on the calendar', async (db) => { await moveCardioSession(db, 3, 6, NOW); }, (r) => {
    expect(r.cal.days.find((d) => d.weekday === 6)!.planned.map((p) => p.session.id)).toContain('c25k-legacy-w1r3');
  }],
  ['swap a lift for today only (nothing is written to the plan)', async () => { /* draft-only */ }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w1r3')],
  ['swap a lift for the rest of the cycle', async (db) => {
    const meso = (await getActiveMeso(db))!;
    const from = meso.sessions[3].exercises[0].exerciseId;
    const to = EXERCISES.find((e) => e.id !== from && e.movement === getExercise(from).movement && !meso.sessions.some((s) => s.exercises.some((x) => x.exerciseId === e.id)))!.id;
    await swapForCycle(db, from, to, NOW);
  }, (r) => expect(r.lift.next).not.toBeNull()],
  ['rebuild the lifting plan', async (db) => {
    const p = await previewRebuild(db, NOW, 'tok');
    if (!p.ok) throw new Error(p.reason);
    await applyRebuild(db, p.preview);
  }, () => {}],
  ['rebuild the lifting plan to start next week', async (db) => {
    const p = await previewRebuild(db, NOW, 'tok', { startsOn: '2027-01-11' });
    if (!p.ok) throw new Error(p.reason);
    await applyRebuild(db, p.preview);
  }, (r) => { expect(r.cal.startsOn).toBe('2027-01-11'); expect(r.cal.days.some((d) => d.lift)).toBe(false); }],
  ['rebuild the cardio plan', async (db) => {
    await setup(db, BASE, NOW, 'tok');
    await setup(db, { ...BASE, sessionsPerWeek: 4, days: [1, 2, 4, 6] }, `${TODAY}T10:00:00.000Z`, 'tok');
  }, (r) => expect(r.next.cycle.id).toBe('cardio-tok')],
  ['change the schedule and lifting days', async (db) => {
    await saveRunPlan(db, { ...(await getRunPlan(db)), runsPerWeek: 2, runDays: [2, 5], liftDays: [1, 3, 4, 6] }, NOW);
  }, (r) => expect(r.cal.days.filter((d) => d.lift).map((d) => d.weekday).sort()).toEqual([1, 3, 4, 6])],
  ['change the cardio program', async (db) => { await setup(db, BASE, NOW, 'tok'); }, (r) => expect(r.next.cycle.id).toBe('cardio-tok')],
  ['link an imported run to W1R3', async (db) => { await linkRunToProgram(db, 'loose', prog(1, 3), NOW); }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w2r1')],
  ['fill in earlier days (backfill)', async (db) => {
    const meso = (await getActiveMeso(db))!;
    const day4 = meso.sessions.find((x) => x.week === 1 && x.day === 4)!;
    const rx = await prescribeSession(db, day4, { now: NOW });
    await completeSession(db, { id: 'real-d4', meso, session: day4, prescriptions: rx, now: NOW, sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir }))) });
    await importWeekOne(db);
    const p = await previewBackfill(db, NOW);
    if (!p.ok) throw new Error(p.reason);
    await applyBackfill(db, p.preview.days.map((d) => ({ sessionId: d.session.id, logId: d.log!.id })), NOW);
  }, (r) => expect(r.lift.logs.filter((l) => l.source === 'backfill').length).toBeGreaterThan(0)],
  ['a sync pull that moves the cardio position', async (db) => {
    const local = await readSnapshot(db);
    const cycle = (await db.cardioCycles.get('c25k-legacy')) ?? { ...(await (async () => (await nextCardioSession(db, TODAY)).cycle)()) };
    const remote = { ...local, cardioCycles: [{ ...cycle, cursor: { ref: prog(2, 2), at: '2027-01-06T12:00:00.000Z' }, updatedAt: '2027-01-06T12:00:00.000Z' }] };
    await writeSnapshot(db, mergeSnapshots(local, remote).result);
  }, (r) => expect(r.next.rx!.sessionId).toBe('c25k-legacy-w2r2')],
  ['a sync pull that replaces everything with the other device', async (db) => {
    const local = await readSnapshot(db);
    await writeSnapshot(db, { ...local, runs: local.runs!.filter((x) => x.id !== 'r2'), cardioCycles: [] });
  }, () => {}],
];

describe('every plan adjustment shows the same plan on Today, Plan and the calendar', () => {
  it('agrees before any adjustment (with a ready timer draft for W1R3)', async () => {
    const db = await seed();
    const r = await expectAgreement(db);
    expect(r.next.rx!.sessionId).toBe('c25k-legacy-w1r3');
    expect(r.next.draft?.id).toBe('ready');
  });

  it.each(CASES)('%s', async (_name, act, check) => {
    const db = await seed();
    await act(db);
    check(await expectAgreement(db));
  });

  it('the ready draft for a skipped run is dropped, a started one is kept', async () => {
    const db = await seed();
    await skipRun(db, NOW);
    expect((await nextCardioSession(db, TODAY)).draft).toBeNull();
    expect(await getRunDraft(db)).toBeNull();
    const now = await nextCardioSession(db, TODAY);
    await setRunDraft(db, { ...draftFromPrescription(now.cycle, now.rx!, 'live'), clock: { startedAt: 1, pausedMs: 0, pausedAt: null } });
    await skipRun(db, `${TODAY}T09:05:00.000Z`);
    expect((await nextCardioSession(db, TODAY)).draft?.id).toBe('live');
  });

  it('a completed lifting session moves the next lifting session and the progress', async () => {
    const db = await seed();
    const meso = (await getActiveMeso(db))!;
    const s = meso.sessions[0];
    const rx = await prescribeSession(db, s, { now: NOW });
    await completeSession(db, { id: 'l1', meso, session: s, prescriptions: rx, now: NOW, sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir }))) });
    const r = await expectAgreement(db);
    expect(r.lift.next!.id).toBe(meso.sessions[1].id);
  });
});
