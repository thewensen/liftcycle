import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import backupV6 from './fixtures/backup-v6.json?raw';
import backupV7 from './fixtures/backup-v7.json?raw';
import { DRAFT_KEY, LiftCycleDB, readSnapshot, writeSnapshot } from './db';
import { mergeSnapshots, parseBackup, replayLiftStates, SCHEMA_VERSION, toBackup } from './backup';
import {
  acceptReview, applyCustomPlan, applyRebuild, buildQuick, checkTemplate, completeSession, countsAsSession, deleteCustomExercise, draftReview, finishDraft,
  getActiveMeso, getLogs, getProfile, listCustomExercises, liftStatesFor, nextPlannedSession, onboard, pickQuick, prescribeSession, previewRebuild, quickDraftRef,
  saveCustomExercise, saveLocation, setAdhocCounts, startTemplate, swapForCycle, switchToAppBuilt, temporaryEquipment, weekSetsNow,
} from './app';
import type { SessionDraftRef } from './app';
import { DEFAULT_EQUIPMENT, getExercise, hasExercise, isAdhocId, setCustomExercises } from '../engine';
import type { CustomTemplate, LoggedSet, TemplateExercise } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`ca-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 4 + d, 8)).toISOString(); // day(0) is a Monday
const utcDay = (iso: string) => iso.slice(0, 10);

async function setup() {
  const db = freshDb();
  await onboard(db, {
    experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 3,
    baselines: { squat: { load: 100, reps: 5 }, bench: { load: 80, reps: 5 }, row: { load: 70, reps: 8 }, ohp: { load: 50, reps: 5 }, deadlift: { load: 120, reps: 5 } },
    now: day(0), mesoId: 'm1',
  });
  return db;
}

/** Do the next planned session exactly as prescribed. */
async function logNext(db: LiftCycleDB, d: number) {
  const meso = (await getActiveMeso(db))!;
  const session = nextPlannedSession(meso, await getLogs(db, meso.id))!;
  const rx = await prescribeSession(db, session, { now: day(d) });
  const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));
  await completeSession(db, { id: `log-${session.id}`, meso, session, prescriptions: rx, sets, now: day(d) });
  return session;
}

const asDone = (ref: SessionDraftRef): LoggedSet[] => ref.prescriptions.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));

async function quick(db: LiftCycleDB, d: number, counts: 'instead' | 'extra', id: string, eq = DEFAULT_EQUIPMENT) {
  const built = await buildQuick(db, { equipment: eq, focus: 'upper', minutes: 45, seed: 0, now: day(d), today: day(d).slice(0, 10), dayOf: utcDay });
  if (!built.ok) throw new Error('no build');
  const ref = await quickDraftRef(db, { id, exercises: built.exercises, zones: built.zones, equipment: eq, now: day(d), adhoc: { mode: 'build', counts, focus: 'upper' } });
  if ('error' in ref) throw new Error(ref.error);
  await db.kv.put({ key: DRAFT_KEY, value: ref });
  const res = await finishDraft(db, ref, { id: `adhoc:${id}`, sets: asDone(ref), now: day(d) });
  expect(res).toMatchObject({ ok: true });
  return ref;
}

const auto = (exerciseId: string, extra: Partial<TemplateExercise> = {}): TemplateExercise => ({ exerciseId, sets: null, repMin: null, repMax: null, ...extra });
const template = (): CustomTemplate => ({
  v: 1, weeks: 5, deload: 'auto', derivedFrom: 'blank',
  days: [
    { id: 'a', type: 'upper', exercises: [auto('bench', { sets: 4, repMin: 6, repMax: 8 }), auto('row'), auto('ohp'), auto('pulldown'), auto('lateral_raise')] },
    { id: 'b', type: 'lower', exercises: [auto('squat'), auto('rdl'), auto('leg_curl'), auto('calf_raise')] },
    { id: 'c', type: 'full', exercises: [auto('deadlift'), auto('incline_db'), auto('cable_row'), auto('curl')] },
  ],
});

afterEach(() => setCustomExercises([]));

describe('custom plan (data layer)', () => {
  it('blocks saving while the heavy-hinge rule is broken, then starts from this week keeping logs and lift states', async () => {
    const db = await setup();
    const done = await logNext(db, 0);
    const bad = template();
    bad.days[1].exercises.push(auto('deadlift', { repMin: 10, repMax: 12 })); // heavy hinge for 12 reps: the safety rule
    const refused = await applyCustomPlan(db, bad, 'now', day(1));
    expect(refused.ok).toBe(false);
    expect((await getActiveMeso(db))!.authoring).toBeUndefined();

    const before = await db.lifts.toArray();
    expect(await applyCustomPlan(db, template(), 'now', day(1))).toEqual({ ok: true, when: 'now' });
    const meso = (await getActiveMeso(db))!;
    expect(meso.authoring).toBe('custom');
    expect(meso.sessions.find((s) => s.id === done.id)).toBeDefined(); // logged session kept
    expect(meso.retired!.length).toBeGreaterThan(0);
    const next = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    expect(next.id).toMatch(/^m1-r1-/);
    expect(await db.lifts.toArray()).toEqual(before);
    // Rebuild on a custom plan regenerates from the template and keeps the pinned fields.
    const re = await previewRebuild(db, day(2));
    expect(re.ok).toBe(true);
    if (!re.ok) return;
    await applyRebuild(db, re.preview);
    const bench = (await getActiveMeso(db))!.sessions.filter((s) => s.id.includes('-r2-')).flatMap((s) => s.exercises).find((e) => e.exerciseId === 'bench')!;
    expect([bench.sets, bench.repMin, bench.repMax, bench.pinned]).toEqual([4, 6, 8, { sets: true, reps: true }]);
  });

  it('a swap inside a custom plan keeps the user order and the pinned range, and survives a rebuild', async () => {
    const db = await setup();
    await applyCustomPlan(db, template(), 'now', day(0));
    await swapForCycle(db, 'bench', 'db_bench', day(1));
    const day1 = nextPlannedSession((await getActiveMeso(db))!, [])!;
    expect(day1.exercises[0]).toMatchObject({ exerciseId: 'db_bench', repMin: 6, repMax: 8 });
    const re = await previewRebuild(db, day(2));
    if (!re.ok) throw new Error(re.reason);
    expect(re.preview.meso.sessions.find((s) => s.week === 1 && s.day === 1)!.exercises[0].exerciseId).toBe('db_bench');
  });

  it('switches back to app-built and keeps the custom plan to restore', async () => {
    const db = await setup();
    await applyCustomPlan(db, template(), 'now', day(0));
    expect((await switchToAppBuilt(db, day(1))).ok).toBe(true);
    const meso = (await getActiveMeso(db))!;
    expect(meso.authoring).toBeUndefined();
    expect(meso.template).toBeUndefined();
    expect((await getProfile(db))!.customTemplateDraft).toEqual(template());
  });

  it('"At my next cycle" stores the plan; the next cycle is generated from it and a custom plan carries over', async () => {
    const db = await setup();
    expect(await applyCustomPlan(db, template(), 'next', day(0))).toEqual({ ok: true, when: 'next' });
    expect((await getActiveMeso(db))!.authoring).toBeUndefined();
    const draft = (await draftReview(db, { now: day(40), nextId: 'm2' }))!;
    expect(draft.next.authoring).toBe('custom');
    expect(draft.next.sessions[0].exercises[0].exerciseId).toBe('bench');
    await acceptReview(db, draft, { now: day(40), reviewId: 'r1' });
    expect((await getProfile(db))!.pendingTemplate).toBeUndefined();
    const again = (await draftReview(db, { now: day(80), nextId: 'm3' }))!;
    expect(again.next.authoring).toBe('custom'); // kept by default
    expect((await draftReview(db, { now: day(80), nextId: 'm3', appBuilt: true }))!.next.authoring).toBeUndefined();
  });

  it('starts from the app plan with every field Auto', async () => {
    const db = await setup();
    const t = (await startTemplate(db, 'app', [], (i) => `d${i}`))!;
    expect(t.days).toHaveLength(3);
    expect((await checkTemplate(db, t, day(0)))!.blockers).toEqual([]);
  });
});

describe('custom plan safety (data layer)', () => {
  const pending = (db: LiftCycleDB, t: unknown) => getProfile(db).then((p) => db.kv.put({ key: 'profile', value: { ...p!, pendingTemplate: t, updatedAt: day(1) } }));

  it('a lift state of an unknown or tombstoned custom exercise does not crash the review', async () => {
    const db = await setup();
    const lift = (await db.lifts.toArray())[0];
    await db.lifts.put({ ...lift, exerciseId: 'x_ghost', painFlag: true, graduatedAt: day(1) });
    const draft = await draftReview(db, { now: day(40), nextId: 'm2' });
    expect(draft?.next.id).toBe('m2');
  });

  it('an invalid or unsafe pending template falls back to the app plan with a notice', async () => {
    const db = await setup();
    const huge = template();
    huge.days[0].exercises[0].sets = 99;
    await pending(db, huge);
    let draft = (await draftReview(db, { now: day(40), nextId: 'm2' }))!;
    expect(draft.next.authoring).toBeUndefined();
    expect(draft.notice).toBeTruthy();
    // well formed but breaks a safety rule (a heavy hinge for 12 reps)
    const heavy = template();
    heavy.days[1].exercises = [auto('squat'), auto('deadlift', { repMin: 10, repMax: 12 }), auto('leg_curl')];
    await pending(db, heavy);
    draft = (await draftReview(db, { now: day(40), nextId: 'm2' }))!;
    expect(draft.next.authoring).toBeUndefined();
    expect(draft.notice).toBeTruthy();
    await pending(db, template());
    draft = (await draftReview(db, { now: day(40), nextId: 'm2' }))!;
    expect(draft.next.authoring).toBe('custom');
    expect(draft.notice).toBeUndefined();
  });

  it('Rebuild falls back to the app plan when the stored template is unsafe', async () => {
    const db = await setup();
    await applyCustomPlan(db, template(), 'now', day(0));
    const bad = template();
    bad.days[0].exercises[0].sets = 99;
    const res = await previewRebuild(db, day(1), 't', { template: bad });
    expect(res.ok && res.preview.notice).toBeTruthy();
    expect(res.ok && res.preview.meso.authoring).toBeUndefined();
  });

  it('parseBackup drops an invalid template and pendingTemplate; merge leaves the registry alone', async () => {
    const raw = JSON.parse(backupV7);
    raw.mesocycles[0].template.days[0].exercises[0].sets = 99;
    raw.profile = { ...(raw.profile ?? {}), pendingTemplate: { v: 1, weeks: 5, deload: 'auto', days: 'x' } };
    const file = parseBackup(JSON.stringify(raw));
    expect(file.mesocycles[0].template).toBeUndefined();
    expect(file.mesocycles[0].authoring).toBeUndefined();
    expect(file.profile?.pendingTemplate).toBeUndefined();
    setCustomExercises([]);
    mergeSnapshots({ ...file, customExercises: [], mesocycles: [], logs: [], lifts: [], reviews: [] }, file);
    expect(hasExercise('x_3f2c1a')).toBe(false);
  });
});

describe('Quick workout (data layer)', () => {
  it("as today's session: logs normally, the planned session slides to the next training day, the ring counts planned only", async () => {
    const db = await setup();
    const planned = nextPlannedSession((await getActiveMeso(db))!, [])!;
    const ref = await quick(db, 0, 'instead', 'q1');
    expect(ref.adhoc!.basis).toBe(planned.id);
    const logs = await getLogs(db, 'm1');
    expect(logs).toHaveLength(1);
    expect(isAdhocId(logs[0].plannedSessionId)).toBe(true);
    expect(logs[0].adhoc!.counts).toBe('instead');
    expect(logs[0].adhoc!.planned).toEqual(ref.session.exercises);
    expect(countsAsSession(logs[0])).toBe(true);
    // Not done and not skipped: still the next session.
    expect(nextPlannedSession((await getActiveMeso(db))!, logs)!.id).toBe(planned.id);
  });

  it('as an extra: the plan is untouched; the counts toggle works for 10 minutes only', async () => {
    const db = await setup();
    await logNext(db, 0);
    await quick(db, 0, 'extra', 'q2');
    const log = (await db.logs.get('adhoc:q2'))!;
    expect(countsAsSession(log)).toBe(false);
    const at = (ms: number) => new Date(Date.parse(log.date) + ms).toISOString();
    expect(await setAdhocCounts(db, log.id, 'instead', at(5 * 60_000))).toBe(true);
    expect((await db.logs.get('adhoc:q2'))!.adhoc!.counts).toBe('instead');
    expect(await setAdhocCounts(db, log.id, 'extra', at(11 * 60_000))).toBe(false);
  });

  it('weekSetsNow puts an early Monday session in the week it was done in, by local day', async () => {
    const db = await setup();
    const sydney = (iso: string) => new Date(Date.parse(iso) + 11 * 3600000).toISOString().slice(0, 10);
    const date = '2027-01-03T21:00:00.000Z'; // Monday 4 Jan, 8 am in Sydney; still Sunday in UTC
    await db.logs.put({ id: 'mon', mesoId: 'm', plannedSessionId: 'mon', date, updatedAt: date, sets: [{ exerciseId: 'bench', load: 55, reps: 8 }] });
    expect((await weekSetsNow(db, '2027-01-04', sydney)).chest).toBe(1);
    expect((await weekSetsNow(db, '2027-01-03', sydney)).chest).toBe(0);
  });

  it('counts toward weekly volume and progression, and replay equals live (planned and ad hoc mixed)', async () => {
    const db = await setup();
    const hotel = temporaryEquipment(DEFAULT_EQUIPMENT, ['dumbbell', 'flat_bench', 'cable']);
    await logNext(db, 0);
    const ref = await quick(db, 1, 'extra', 'q3', hotel);
    const done = ref.session.exercises.map((e) => e.exerciseId);
    const vol = await weekSetsNow(db, day(1).slice(0, 10), utcDay);
    const chestOrBack = vol.chest + vol.back;
    expect(chestOrBack).toBeGreaterThan(0);
    for (const id of done) {
      const s = (await db.lifts.get(id))!;
      expect(s).toBeDefined();
      expect(s.lastSets).toBeDefined();
    }
    expect((await db.logs.get('adhoc:q3'))!.equipment!.available).toEqual(hotel.available);
    await logNext(db, 2);
    await quick(db, 3, 'instead', 'q4');
    await logNext(db, 4);
    const snap = await readSnapshot(db);
    const replayed = replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile);
    const strip = (xs: typeof snap.lifts) => xs.map((l) => ({ ...l, updatedAt: '' })).sort((a, b) => (a.exerciseId < b.exerciseId ? -1 : 1));
    expect(strip(replayed)).toEqual(strip(snap.lifts));
  });

  it("I'll pick with a custom exercise: double progression, and replay does not throw before the exercise arrives", async () => {
    const db = await setup();
    const saved = await saveCustomExercise(db, 'x_fly', { name: 'Hotel Fly', primary: 'chest', loadType: 'stack', equipment: ['cable'], pattern: 'isolation' }, day(0));
    expect(saved.ok).toBe(true);
    const picked = await pickQuick(db, ['x_fly', 'bench', 'row']);
    expect(picked.exercises.find((e) => e.exerciseId === 'x_fly')!.scheme).toBe('dp');
    const ref = await quickDraftRef(db, { id: 'q5', exercises: picked.exercises, zones: picked.zones, equipment: DEFAULT_EQUIPMENT, now: day(0), adhoc: { mode: 'pick', counts: 'extra', focus: 'pick' } });
    if ('error' in ref) throw new Error(ref.error);
    await db.kv.put({ key: DRAFT_KEY, value: ref });
    await finishDraft(db, ref, { id: 'adhoc:q5', sets: asDone(ref), now: day(0) });
    expect((await db.lifts.get('x_fly'))!.lastSets).toBeDefined();
    expect(await deleteCustomExercise(db, 'x_fly', day(1))).toBe('archived'); // in use
    expect((await listCustomExercises(db)).map((c) => c.id)).toEqual([]);
    expect(hasExercise('x_fly')).toBe(true); // archived ones still resolve for history
    // Another device without the record yet: replay skips it.
    setCustomExercises([]);
    const snap = await readSnapshot(db);
    expect(() => replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile)).not.toThrow();
  });

  it('refuses to start while a session draft exists', async () => {
    const db = await setup();
    await db.kv.put({ key: DRAFT_KEY, value: { mesoId: 'm1' } });
    const ref = await quickDraftRef(db, { id: 'x', exercises: [], zones: { primary: [6, 10], secondary: [8, 12], isolation: [10, 15] }, equipment: DEFAULT_EQUIPMENT, now: day(0), adhoc: { mode: 'pick', counts: 'extra', focus: 'pick' } });
    expect(ref).toEqual({ error: 'Finish or discard your current session first' });
  });

  it('a new exercise in a Quick workout starts from its related-lift estimate', async () => {
    const db = await setup();
    const states = await liftStatesFor(db, ['incline_db'], day(0));
    expect(states.get('incline_db')!.origin?.seed).not.toBeNull();
  });
});

describe('schema v7', () => {
  it('the v7 fixture parses, imports, replays and round-trips', async () => {
    const raw = JSON.parse(backupV7);
    expect(raw.schemaVersion).toBe(7);
    const file = parseBackup(backupV7);
    expect(file).toEqual(raw);
    const db = freshDb();
    await writeSnapshot(db, file);
    expect(getExercise('x_3f2c1a').name).toBe('Hotel Cable Fly');
    const snap = await readSnapshot(db);
    expect(snap.customExercises).toEqual(raw.customExercises);
    expect(snap.locations).toEqual(raw.locations);
    expect((await getActiveMeso(db))!.template).toEqual(raw.mesocycles[0].template);
    expect(snap.logs.find((l) => l.adhoc)!.adhoc!.locationName).toBe('Hotel gym');
    expect(parseBackup(JSON.stringify(toBackup(snap, file.exportedAt)))).toEqual(file);
    // Merge is idempotent and unions the new tables.
    const { result } = mergeSnapshots(snap, file);
    expect(result.customExercises).toEqual(snap.customExercises);
    expect(result.locations).toEqual(snap.locations);
  });

  it('older backups get empty custom exercise and location lists', () => {
    const file = parseBackup(backupV6);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.customExercises).toEqual([]);
    expect(file.locations).toEqual([]);
  });

  it('Dexie v6 -> v7 adds the two tables and keeps everything else', async () => {
    const name = `v7-upgrade-${++n}`;
    const old = new Dexie(name);
    const stores = { kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId', runs: 'id, date', cardioCycles: 'id, status, index' };
    for (let v = 1; v <= 6; v++) old.version(v).stores(stores);
    const v6 = JSON.parse(backupV6);
    await old.table('kv').put({ key: 'profile', value: v6.profile });
    await old.table('mesocycles').bulkPut(v6.mesocycles);
    await old.table('logs').bulkPut(v6.logs);
    await old.table('lifts').bulkPut(v6.lifts);
    await old.table('runs').bulkPut(v6.runs);
    await old.table('cardioCycles').bulkPut(v6.cardioCycles);
    old.close();
    const db = new LiftCycleDB(name);
    const snap = await readSnapshot(db);
    expect(db.verno).toBe(7);
    expect(snap.customExercises).toEqual([]);
    expect(snap.locations).toEqual([]);
    expect(snap.mesocycles).toEqual(v6.mesocycles);
    expect(snap.lifts).toEqual(v6.lifts);
    expect(snap.runs).toHaveLength(v6.runs.length);
  });

  it('saved locations: name required, equipment sanitised', async () => {
    const db = freshDb();
    expect(await saveLocation(db, 'l1', '  ', DEFAULT_EQUIPMENT, day(0))).toEqual({ ok: false, message: 'Give it a name' });
    const r = await saveLocation(db, 'l1', 'Hotel', temporaryEquipment(DEFAULT_EQUIPMENT, ['dumbbell']), day(0));
    expect(r.ok && r.location.equipment.available).toEqual(['dumbbell', 'bodyweight']);
  });
});
