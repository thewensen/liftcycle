import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots, parseBackup, runsToCsv, toBackup } from './backup';
import {
  accessoryTrimPlan, applyCardioSetup, applyIronLedger, applyRebuild, cardioNow, cardioWeek, completeSession, draftFromPrescription, getActiveMeso, getLogs,
  getProfile, getRunPlan, linkRunToProgram, listRuns, moveCardioSession, nextPlannedSession, nextRun, onboard, prescribeCycle, prescribeSession,
  previewCardioSetup, previewRebuild, readIronLedger, saveRun, saveTimeBudget, setRunDraft, suggestRunLink,
} from './app';
import type { CardioSetup } from './app';
import { getExercise, programRun, segmentsToStructure, USER_WEEK1 } from '../engine';
import type { RunLog, Segment } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`cardio-wiring-${++n}`);
const prog = (week: number, run: number) => ({ program: 'c25k' as const, week, run });

// ---- The user's exact Couch-to-5K state (see linkRuns.test.ts): Wednesday's run imported, today's timer run. ----
const WED = '2026-12-09';
const TODAY = '2026-12-11';
const EXPORT = JSON.stringify({ app: 'Iron Ledger', exported: '2026-12-09T21:00:00.000Z', docs: {
  [`runs/${WED}_W1S1`]: { date: WED, detail: '4 × (5 run / 2 walk)', minutes: 38, dist_km: 5, updated: '2026-12-09T21:00:00.000Z' },
} });

async function userC25k(extra: Partial<RunLog> = {}) {
  const db = freshDb();
  await onboard(db, { experienceMonths: 18, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 80, reps: 5 }, bench: { load: 60, reps: 5 } }, now: '2026-12-01T00:00:00.000Z', mesoId: 'm1' });
  await applyIronLedger(db, readIronLedger(EXPORT, '2026-12-10T00:00:00.000Z'), '2026-12-10T00:00:00.000Z');
  await saveRun(db, { id: 'today', date: `${TODAY}T06:00:00.000Z`, structure: USER_WEEK1, durationSecs: 2280, source: 'timer', planned: prog(1, 1), ...extra }, `${TODAY}T07:00:00.000Z`);
  const s = await suggestRunLink(db);
  await linkRunToProgram(db, s!.log.id, s!.ref, `${TODAY}T08:00:00.000Z`);
  return db;
}

describe("the user's Couch-to-5K state", () => {
  it('linked W1R1 and W1R2: the Cardio tab prescribes Week 1 · Run 3 from the c25k-legacy cycle', async () => {
    const db = await userC25k();
    const runs = await listRuns(db);
    expect(runs.map((r) => r.plannedSessionId).sort()).toEqual(['c25k-legacy-w1r1', 'c25k-legacy-w1r2']);
    const now = await cardioNow(db, TODAY);
    expect(now.cycle.id).toBe('c25k-legacy');
    expect(now.rx).toMatchObject({ sessionId: 'c25k-legacy-w1r3', week: 1, slot: 3, type: 'runwalk', targetRpe: 5 });
    expect(now.rx!.structure).toEqual(programRun(1, 3));
    expect(now.rx!.segments.length).toBeGreaterThan(2); // phases and intervals for the card
    expect(await nextRun(db)).toEqual(prog(1, 3)); // the old derivation agrees
  });

  it('keeps Week 1 · Run 3 when the last run was rated hard or after a long gap (the links decide the position)', async () => {
    const hard = await userC25k({ rpe: 9 });
    const rx = (await cardioNow(hard, TODAY)).rx!;
    expect(rx.sessionId).toBe('c25k-legacy-w1r3');
    expect(rx.reasons.join(' ')).not.toMatch(/repeat this session/i); // the week rule repeats, not one run
    const gap = await userC25k();
    expect((await cardioNow(gap, '2027-01-20')).rx!.sessionId).toBe('c25k-legacy-w1r3');
  });

  it('finishing W1R3 with the timer keeps the plan reference and moves on to W2R1', async () => {
    const db = await userC25k();
    const now = await cardioNow(db, '2026-12-13');
    const draft = draftFromPrescription(now.cycle, now.rx!, 'w1r3');
    expect(draft).toMatchObject({ planned: prog(1, 3), cycleId: 'c25k-legacy', plannedSessionId: 'c25k-legacy-w1r3', sessionType: 'runwalk' });
    const r = await saveRun(db, { id: draft.id, date: '2026-12-13T06:00:00.000Z', structure: draft.structure, planned: draft.planned, sessionType: draft.sessionType, durationSecs: 2280, rpe: 5, source: 'timer' }, '2026-12-13T07:00:00.000Z');
    expect(r.ok && r.run).toMatchObject({ cycleId: 'c25k-legacy', plannedSessionId: 'c25k-legacy-w1r3' });
    expect((await cardioNow(db, '2026-12-14')).rx!.sessionId).toBe('c25k-legacy-w2r1');
  });

  it('a late-logged run (dated before the last one) replays to the same next session as logging in order', async () => {
    const db = await userC25k();
    // Thursday's run is logged on Saturday, after Friday's: the program position and state equal an in-order log.
    await saveRun(db, { id: 'late', date: '2026-12-10T06:00:00.000Z', structure: programRun(1, 3), durationSecs: 2280, planned: prog(1, 3), source: 'manual' }, '2026-12-12T07:00:00.000Z');
    const late = await cardioNow(db, '2026-12-12');
    expect(late.rx!.sessionId).toBe('c25k-legacy-w2r1');
    expect(late.state.outcomes.map((o) => o.day)).toEqual([...late.state.outcomes.map((o) => o.day)].sort());
  });
});

// ---- Program setup and rebuild ----

const BASE: CardioSetup = { goal: 'base', modality: 'run', sessionsPerWeek: 3, days: [2, 4, 6] };
const at = (d: string, h = 7) => `${d}T0${h}:00:00.000Z`;

async function logRx(db: LiftCycleDB, day: string, id: string, rpe = 4) {
  const now = await cardioNow(db, day);
  const d = draftFromPrescription(now.cycle, now.rx!, id);
  const r = await saveRun(db, {
    id, date: at(day), structure: d.structure, ...(d.planned ? { planned: d.planned } : {}), cycleId: d.cycleId, plannedSessionId: d.plannedSessionId,
    sessionType: d.sessionType, ...(d.plan ? { plan: d.plan } : {}), durationSecs: now.rx!.totalSecs, rpe, source: 'timer',
  }, at(day, 8));
  if (!r.ok) throw new Error(r.message);
  return r.run;
}

describe('program setup', () => {
  it('creates a base cycle, shows notes, saves the schedule; a timer session keeps its plan and feeds replay', async () => {
    const db = await userC25k();
    const p = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14', undefined, 'tok');
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.preview).toMatchObject({ kind: 'new', archive: { id: 'c25k-legacy' } });
    expect(p.preview.after!.sessions.map((s) => s.type)).toEqual(['easy', 'easy', 'long']);
    await applyCardioSetup(db, p.preview, at('2026-12-14'));
    expect((await getRunPlan(db))).toMatchObject({ runsPerWeek: 3, runDays: [2, 4, 6] });
    const first = await logRx(db, '2026-12-15', 'b1');
    expect(first).toMatchObject({ cycleId: 'cardio-tok', plannedSessionId: 'cardio-tok-w1s1', sessionType: 'easy' });
    expect(first.plan!.length).toBeGreaterThan(0);
    expect((await cardioNow(db, '2026-12-16')).rx!.sessionId).toBe('cardio-tok-w1s2');
  });

  it('never resets Couch-to-5K progress: switch to base and back, still Week 1 · Run 3', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    const b = await previewCardioSetup(db, { goal: 'c25k', modality: 'run', sessionsPerWeek: 3, days: [] }, at('2026-12-15'), '2026-12-15');
    if (!b.ok) throw new Error(b.reason);
    expect(b.preview).toMatchObject({ kind: 'c25k-resume', keepAt: 'Week 1 · Run 3' });
    await applyCardioSetup(db, b.preview, at('2026-12-15'));
    expect((await cardioNow(db, '2026-12-15')).rx!.sessionId).toBe('c25k-legacy-w1r3');
    expect((await db.cardioCycles.toArray()).filter((c) => c.status === 'active').map((c) => c.id)).toEqual(['c25k-legacy']);
    // Choosing Couch to 5K again is a no-op for the program.
    const c = await previewCardioSetup(db, { goal: 'c25k', modality: 'run', sessionsPerWeek: 2, days: [1, 4] }, at('2026-12-15'), '2026-12-15');
    expect(c.ok && c.preview.kind).toBe('c25k-keep');
  });

  it('rebuild keeps logged sessions, retires replaced ones and stays blocked while a session runs', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14', undefined, 'tok');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    await logRx(db, '2026-12-15', 'b1');
    const r = await previewCardioSetup(db, { ...BASE, sessionsPerWeek: 4, days: [1, 2, 4, 6] }, at('2026-12-16'), '2026-12-16', undefined, 'r1');
    if (!r.ok) throw new Error(r.reason);
    expect(r.preview.kind).toBe('rebuild');
    const ids = r.preview.cycle.sessions.map((s) => s.id);
    expect(ids).toContain('cardio-tok-w1s1'); // logged: kept
    expect(ids).not.toContain('cardio-tok-w1s2');
    expect(ids).toContain('cardio-tok-r1-r1-w1s2');
    expect(r.preview.cycle.retired!.map((s) => s.id)).toContain('cardio-tok-w1s2');
    await setRunDraft(db, { id: 'x', structure: USER_WEEK1, clock: { startedAt: 1, pausedMs: 0, pausedAt: null } });
    expect((await previewCardioSetup(db, BASE, at('2026-12-16'), '2026-12-16')).ok).toBe(false);
    expect((await applyCardioSetup(db, r.preview, at('2026-12-16'))).ok).toBe(false);
  });
});

// ---- Calendar ----

describe('shared week calendar', () => {
  it('places cardio beside lifting, never hard on heavy legs, and remembers a moved session', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, { goal: '10k', modality: 'run', sessionsPerWeek: 3, days: [] }, at('2026-12-14'), '2026-12-14');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    const w = await cardioWeek(db, '2026-12-14'); // a Monday
    expect(w.days.map((d) => d.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    const placed = w.days.flatMap((d) => d.planned);
    expect(placed).toHaveLength(3);
    for (const d of w.days) for (const p of d.planned) if (p.placement.hardness !== 'easy') expect(d.lift?.heavyLower ?? false).toBe(false);
    const target = w.freeDays.find((d) => !placed.some((p) => p.placement.weekday === d))!;
    await moveCardioSession(db, placed[0].session.slot, target, at('2026-12-14', 9));
    const moved = await cardioWeek(db, '2026-12-14');
    expect(moved.days.find((d) => d.weekday === target)!.planned.map((p) => p.session.id)).toContain(placed[0].session.id);
    expect((await getRunPlan(db)).pins).toEqual([{ slot: placed[0].session.slot, weekday: target }]);
    await moveCardioSession(db, placed[0].session.slot, null, at('2026-12-14', 9));
    expect((await getRunPlan(db)).pins).toBeUndefined();
    expect(w.load.thisWeek.total).toBeGreaterThanOrEqual(0);
  });

  it('suggests lining the cardio recovery week up with the lifting deload when they are a week apart', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    const w = await cardioWeek(db, '2026-12-14');
    const meso = (await getActiveMeso(db))!;
    const deload = meso.sessions.find((s) => s.deload)!.week;
    expect(w.recovery).not.toBeNull();
    // Cardio recovery is week 4 of the block; the lifting deload is week `deload` from week 1.
    if (Math.abs(deload - 4) === 1) expect(w.recovery!.moved).toBe(true);
    else expect(w.recovery!.moved).toBe(false);
  });
});

// ---- Trims and lifting ----

async function liftingRx(db: LiftCycleDB, day: string) {
  const meso = (await getActiveMeso(db))!;
  const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
  return { s, rx: await prescribeSession(db, s, { now: at(day), today: day }) };
}

describe('accessory trims and lifting prescriptions', () => {
  it('cardio leaves lifting prescriptions unchanged without a budget, with the switch off, and within budget', async () => {
    const db = await userC25k();
    const before = await liftingRx(db, '2026-12-14');
    const cycleBefore = await prescribeCycle(db, (await getActiveMeso(db))!, at('2026-12-14'));
    const a = await previewCardioSetup(db, { goal: '10k', modality: 'run', sessionsPerWeek: 5, days: [] }, at('2026-12-14'), '2026-12-14');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    expect((await liftingRx(db, '2026-12-14')).rx).toEqual(before.rx); // no budget set
    expect(await prescribeCycle(db, (await getActiveMeso(db))!, at('2026-12-14'))).toEqual(cycleBefore);
    await saveTimeBudget(db, { weeklyBudgetMins: 60, trimAccessories: false }, at('2026-12-14'));
    expect((await liftingRx(db, '2026-12-14')).rx).toEqual(before.rx); // switch off
    expect((await accessoryTrimPlan(db, '2026-12-14'))!.reason).toMatch(/trimming is off/);
    await saveTimeBudget(db, { weeklyBudgetMins: 2000, trimAccessories: true }, at('2026-12-14'));
    expect((await liftingRx(db, '2026-12-14')).rx).toEqual(before.rx); // within budget
  });

  it('switch on and over budget: accessories lose sets with a visible reason, main lifts never', async () => {
    const db = await userC25k();
    const before = await liftingRx(db, '2026-12-14');
    await saveTimeBudget(db, { weeklyBudgetMins: 120 }, at('2026-12-14'));
    expect((await getProfile(db))!.trimAccessories).toBeUndefined(); // default on
    const after = await liftingRx(db, '2026-12-14');
    const plan = (await accessoryTrimPlan(db, '2026-12-14'))!;
    expect(plan.overByMinutes).toBeGreaterThan(0);
    let trimmed = 0;
    after.rx.forEach((p, i) => {
      const was = before.rx[i];
      if (getExercise(p.exerciseId).main) expect(p).toEqual(was);
      else if (p.sets < was.sets) { trimmed++; expect(p.reasons.join(' ')).toMatch(/over your 120-min budget/); }
      expect(p.sets).toBeGreaterThanOrEqual(1);
    });
    expect(trimmed + plan.trims.filter((t) => t.sessionId !== before.s.id).length).toBe(plan.trims.length);
  });

  it('the lifting Rebuild plan still works with a cardio cycle and never writes cardio records', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    const cardioBefore = { runs: await db.runs.toArray(), cycles: await db.cardioCycles.toArray() };
    const r = await previewRebuild(db, at('2026-12-14'), 'tok');
    if (!r.ok) throw new Error(r.reason);
    await applyRebuild(db, r.preview);
    expect({ runs: await db.runs.toArray(), cycles: await db.cardioCycles.toArray() }).toEqual(cardioBefore);
    const meso = (await getActiveMeso(db))!;
    const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    const rx = await prescribeSession(db, s, { now: at('2026-12-14') });
    await completeSession(db, { id: 'L1', meso, session: s, prescriptions: rx, sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir }))), now: at('2026-12-14') });
    expect((await cardioNow(db, '2026-12-15')).rx!.sessionId).toMatch(/-w1s1$/); // lifting logs never move cardio
  });
});

// ---- Data: backup, CSV, merge ----

describe('cardio wiring data', () => {
  it('backup round-trips the cycle, the plan reference, moved sessions and the budget; CSV keeps working', async () => {
    const db = await userC25k();
    const a = await previewCardioSetup(db, BASE, at('2026-12-14'), '2026-12-14', undefined, 'tok');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(db, a.preview, at('2026-12-14'));
    await logRx(db, '2026-12-15', 'b1');
    await moveCardioSession(db, 3, 0, at('2026-12-15', 9));
    await saveTimeBudget(db, { weeklyBudgetMins: 300, trimAccessories: false }, at('2026-12-15', 9));
    const snap = await readSnapshot(db);
    const file = parseBackup(JSON.stringify(toBackup(snap, at('2026-12-16'))));
    const db2 = freshDb();
    await writeSnapshot(db2, file);
    expect(await readSnapshot(db2)).toEqual(snap);
    expect((await cardioNow(db2, '2026-12-16')).rx).toEqual((await cardioNow(db, '2026-12-16')).rx);
    expect(runsToCsv(await listRuns(db))).toContain('cardio-tok-w1s1');
  });

  it('two devices converge: a rebuild on one and a log on the other merge to the same next session either way', async () => {
    const base = await userC25k();
    const a = await previewCardioSetup(base, BASE, at('2026-12-14'), '2026-12-14', undefined, 'tok');
    if (!a.ok) throw new Error(a.reason);
    await applyCardioSetup(base, a.preview, at('2026-12-14'));
    const start = await readSnapshot(base);
    const devA = freshDb(); await writeSnapshot(devA, start);
    const devB = freshDb(); await writeSnapshot(devB, start);
    await logRx(devA, '2026-12-15', 'fromA');
    const r = await previewCardioSetup(devB, { ...BASE, sessionsPerWeek: 4, days: [] }, at('2026-12-15', 9), '2026-12-15', undefined, 'B');
    if (!r.ok) throw new Error(r.reason);
    await applyCardioSetup(devB, r.preview, at('2026-12-15', 9));
    const [sa, sb] = [await readSnapshot(devA), await readSnapshot(devB)];
    const ab = mergeSnapshots(sa, sb).result;
    const ba = mergeSnapshots(sb, sa).result;
    expect(ab.cardioCycles).toEqual(ba.cardioCycles);
    const byId = (x: RunLog, y: RunLog) => (x.id < y.id ? -1 : 1);
    expect([...(ab.runs ?? [])].sort(byId)).toEqual([...(ba.runs ?? [])].sort(byId));
    const d1 = freshDb(); await writeSnapshot(d1, ab);
    const d2 = freshDb(); await writeSnapshot(d2, ba);
    expect((await cardioNow(d1, '2026-12-16')).rx).toEqual((await cardioNow(d2, '2026-12-16')).rx);
    // The log from device A still finds what it followed (kept in `retired` if the rebuild replaced it).
    const log = (ab.runs ?? []).find((x) => x.id === 'fromA')!;
    const c = (ab.cardioCycles ?? []).find((x) => x.id === log.cycleId)!;
    expect([...c.sessions, ...(c.retired ?? [])].some((s) => s.id === log.plannedSessionId)).toBe(true);
  });
});

describe('segmentsToStructure (the timer for any structured session)', () => {
  const seg = (kind: Segment['kind'], secs: number): Segment => ({ kind, secs, zone: kind === 'work' ? 3 : 1 });
  it('keeps total time and turns work/recover pairs into repeats', () => {
    const segs = [seg('warmup', 600), seg('work', 60), seg('recover', 120), seg('work', 60), seg('recover', 120), seg('work', 60), seg('cooldown', 600)];
    const s = segmentsToStructure(segs);
    expect(s).toEqual({ warmup: 600, blocks: [{ run: 60, walk: 120, reps: 2 }, { run: 60, walk: 0, reps: 1 }], cooldown: 600 });
    expect(segmentsToStructure([seg('work', 1800)])).toEqual({ warmup: 0, blocks: [{ run: 1800, walk: 0, reps: 1 }], cooldown: 0 });
  });
});
