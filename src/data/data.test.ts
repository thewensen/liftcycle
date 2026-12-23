import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import backupV1 from './fixtures/backup-v1.json?raw';
import backupV2 from './fixtures/backup-v2.json?raw';
import backupV3 from './fixtures/backup-v3.json?raw';
import backupV4 from './fixtures/backup-v4.json?raw';
import ironLedgerFixture from './importers/fixtures/iron-ledger-export.json?raw';
import { recentBest } from './importers/ironLedger';
import { DEFAULT_SETTINGS, DRAFT_KEY, getMeta, LiftCycleDB, readSnapshot, setMeta, SETTINGS_KEY, writeSnapshot } from './db';
import { BackupError, logsToCsv, mergeSnapshots, parseBackup, replayLiftStates, SCHEMA_VERSION, toBackup } from './backup';
import type { Snapshot } from './backup';
import {
  acceptReview, applyRebuild, isPlanStale, previewRebuild, updateProfile, weaknessesFromImport, equipmentSwaps, daysOffFor, restoreEquipmentSwap, applyIronLedger, previewIronLedgerAgainst, readIronLedger, baselineLifts, completeSession, deleteLog, draftReview, findPRs, logsWithBests, finishDraft, lastLoads, prescribeCycle,
  restoreLog, setsTarget, latestSetsByMuscle, weeklySetsByMuscle, getActiveMeso, getEquipment, getLogs, getProfile,
  getSettings, impossibleInActive, nextPlannedSession, pickSession, weekChoices, onboard, prescribeSession, prescribeSwap, saveSettings, swapForCycle,
  updateEquipment,
} from './app';
import { ALL_GROUPS, blendParams, canDo, DEFAULT_EQUIPMENT, isMachine, MACHINES, EMPTY_ADJUSTMENTS, generateMesocycle, getExercise, HARD_CAP_FACTOR, HOME_DEFAULT, initLiftState, LEGACY_DEFAULT_EQUIPMENT, MAX_SETS, plateBreakdown, plateInventory, plateStock, barWeightFor, normaliseGoals, PRIORITY_BONUS, substitute, weeklySets, weekVolume } from '../engine';
import type { EquipmentProfile, LoggedSession, LoggedSet, MuscleGroup } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`test-${++n}`);
const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString();

async function setup(months = 2, daysPerWeek = 3) {
  const db = freshDb();
  await onboard(db, {
    experienceMonths: months, goals: { hyp: 1 }, daysPerWeek,
    baselines: { squat: { load: 60, reps: 5 }, bench: { load: 40, reps: 5 } }, now: day(0), mesoId: 'm1',
  });
  return db;
}

/** Run every remaining session of the active cycle, doing exactly what was prescribed. */
async function runCycle(db: LiftCycleDB, start: number) {
  let d = start;
  for (;;) {
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, await getLogs(db, meso.id));
    if (!session) return d;
    const rx = await prescribeSession(db, session, { now: day(d) });
    const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));
    await completeSession(db, { id: `log-${session.id}`, meso, session, prescriptions: rx, sets, now: day(d) });
    d += 2;
  }
}

describe('app flow', () => {
  it('onboards a novice onto linear progression and progresses loads', async () => {
    const db = await setup();
    const meso = (await getActiveMeso(db))!;
    expect(meso.model).toBe('lp');
    const s1 = nextPlannedSession(meso, [])!;
    const rx1 = await prescribeSession(db, s1, { now: day(0) });
    expect(rx1.find((p) => p.exerciseId === 'squat')!.load).toBe(47.5); // 80% of 60, floored
    await runCycle(db, 1);
    const sq = await db.lifts.get('squat');
    expect(sq!.workingLoad).toBeGreaterThan(47.5);
  });

  it('completes a full cycle, drafts a review and starts the next cycle', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    expect(meso.model).toBe('dup');
    await runCycle(db, 1);
    const draft = (await draftReview(db, { now: day(60), nextId: 'm2' }))!;
    expect(draft.next.index).toBe(2);
    expect(draft.weaknesses.length).toBeGreaterThan(0); // e.g. calves untrained in the 3-day template
    await acceptReview(db, draft, { now: day(60), reviewId: 'r1' });
    const active = (await getActiveMeso(db))!;
    expect(active.id).toBe('m2');
    expect((await db.mesocycles.get('m1'))!.status).toBe('complete');
    expect(await db.reviews.count()).toBe(1);
  });

  it('deload sessions prescribe fewer sets', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const deload = meso.sessions.find((s) => s.deload)!;
    const normal = meso.sessions[0];
    const a = await prescribeSession(db, deload, { now: day(1) });
    const b = await prescribeSession(db, normal, { now: day(1) });
    expect(a[0].sets).toBeLessThan(b[0].sets);
  });
});

describe('backup', () => {
  it('round-trips through export and import', async () => {
    const db = await setup();
    await runCycle(db, 1);
    const snap = await readSnapshot(db);
    const file = JSON.stringify(toBackup(snap, day(30)));
    const parsed = parseBackup(file);
    const other = freshDb();
    await writeSnapshot(other, mergeSnapshots(await readSnapshot(other), parsed).result);
    const copy = await readSnapshot(other);
    expect(copy.logs).toHaveLength(snap.logs.length);
    expect(copy.lifts).toHaveLength(snap.lifts.length);
    expect(copy.profile).toEqual(snap.profile);
  });

  it('rejects bad files with friendly messages', () => {
    expect(() => parseBackup('nope')).toThrow(BackupError);
    expect(() => parseBackup('{"app":"other"}')).toThrow(/not a LiftCycle/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 99 }))).toThrow(/newer version/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 1, mesocycles: [] }))).toThrow(/incomplete/);
    expect(() => parseBackup(JSON.stringify({ app: 'liftcycle', schemaVersion: 1, mesocycles: [{}], logs: [], lifts: [], reviews: [] }))).toThrow(/damaged/);
  });

  it('merge: newer wins, merge is idempotent, and only the plan with the training stays active', () => {
    const meso = (id: string, createdAt: string) => ({ id, createdAt, updatedAt: createdAt, status: 'active', sessions: [] }) as unknown as Snapshot['mesocycles'][number];
    const log = (id: string, updatedAt: string, reps: number) => ({ id, mesoId: 'a', plannedSessionId: id, date: updatedAt, updatedAt, sets: [{ exerciseId: 'squat', load: 50, reps }] });
    const local: Snapshot = { profile: null, mesocycles: [meso('a', day(1))], logs: [log('l1', day(1), 5)], lifts: [], reviews: [] };
    const incoming: Snapshot = { profile: null, mesocycles: [meso('b', day(5))], logs: [log('l1', day(2), 6), log('l2', day(2), 5)], lifts: [], reviews: [] };
    const { result, summary } = mergeSnapshots(local, incoming);
    expect(result.logs.find((l) => l.id === 'l1')!.sets[0].reps).toBe(6);
    expect(result.logs).toHaveLength(2);
    expect(result.mesocycles.filter((m) => m.status === 'active').map((m) => m.id)).toEqual(['a']); // 'b' is newer but has no sessions
    expect(summary.archivedPlans).toBe(1);
    const again = mergeSnapshots(result, incoming);
    expect(again.summary.added + again.summary.updated).toBe(0);
    expect(again.result).toEqual(result);
  });

  describe('merge: which plan stays active', () => {
    const meso = (id: string, createdAt: string, index = 1, status = 'active') => ({ id, index, createdAt, updatedAt: createdAt, status, sessions: [] }) as unknown as Snapshot['mesocycles'][number];
    const log = (mesoId: string, date: string, extra = {}) => ({ id: `${mesoId}-${date}`, mesoId, plannedSessionId: 's', date, updatedAt: date, sets: [], ...extra });
    const side = (mesocycles: Snapshot['mesocycles'], logs: Snapshot['logs'] = [], profile: Snapshot['profile'] = null): Snapshot => ({ profile, mesocycles, logs, lifts: [], reviews: [] });
    const active = (a: Snapshot, b: Snapshot) => {
      const [x, y] = [mergeSnapshots(a, b).result, mergeSnapshots(b, a).result].map((r) => r.mesocycles.filter((m) => m.status === 'active').map((m) => m.id));
      expect(y).toEqual(x); // the same from either side
      return x;
    };
    it('two trained plans: the one trained last', () => {
      expect(active(side([meso('a', day(1))], [log('a', day(9))]), side([meso('b', day(5))], [log('b', day(6))]))).toEqual(['a']);
    });
    it('days ticked off from imported history are not training on the plan', () => {
      expect(active(side([meso('a', day(1))], [log('a', day(3))]), side([meso('b', day(5))], [log('b', day(6), { source: 'backfill' })]))).toEqual(['a']);
    });
    it('the next cycle after a review beats the old one, trained yet or not', () => {
      expect(active(side([meso('a', day(1))], [log('a', day(3))]), side([meso('b', day(5), 2)]))).toEqual(['b']);
    });
    it('never ends without a plan when each side archived the other', () => {
      const logs = [log('a', day(3))];
      expect(active(
        side([meso('a', day(1)), { ...meso('b', day(5), 1, 'archived'), updatedAt: day(8) }], logs),
        side([{ ...meso('a', day(1), 1, 'archived'), updatedAt: day(8) }, meso('b', day(5))]),
      )).toEqual(['a']);
    });
    it('the profile follows the plan that stays, but later edits to it still win', () => {
      const p = (createdAt: string, updatedAt: string, daysPerWeek: number) => ({ createdAt, updatedAt, daysPerWeek }) as NonNullable<Snapshot['profile']>;
      const real = side([meso('a', day(1))], [log('a', day(3))], p(day(1), day(1), 4));
      const again = side([meso('b', day(5))], [], p(day(5), day(5), 2));
      expect(mergeSnapshots(real, again).result.profile!.daysPerWeek).toBe(4);
      expect(mergeSnapshots(again, real).result.profile!.daysPerWeek).toBe(4);
      expect(mergeSnapshots(real, side([], [], p(day(1), day(6), 5))).result.profile!.daysPerWeek).toBe(5);
    });
  });

  it('exports CSV', () => {
    const csv = logsToCsv([{ id: 'x', mesoId: 'm', plannedSessionId: 'p', date: '2027-01-01', updatedAt: '', sets: [{ exerciseId: 'squat', load: 60, reps: 5, rir: 2 }] }]);
    expect(csv.split('\n')).toEqual(['date,session,exercise,load_kg,reps,rir,warmup,pain', '2027-01-01,p,squat,60,5,2,0,0']);
  });
});

const fixedSets = (ids: string[], load: number, reps: number): LoggedSet[] =>
  ids.flatMap((exerciseId) => [0, 1, 2].map(() => ({ exerciseId, load, reps, rir: 2 })));

describe('session completion and review (data layer)', () => {
  it('completeSession stores the log and updated lift states together', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const before = (await db.lifts.get('squat'))!;
    await completeSession(db, { id: 'c1', meso, session, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 7), now: day(1) });
    expect((await db.logs.get('c1'))!.mesoId).toBe('m1');
    const after = (await db.lifts.get('squat'))!;
    expect(after.updatedAt).toBe(day(1));
    expect(after.e1rmHistory.length).toBe(before.e1rmHistory.length + 1);
  });

  it('acceptReview completes the old cycle, activates the new one and saves new goals', async () => {
    const db = await setup(24);
    const draft = (await draftReview(db, { now: day(30), nextId: 'm2' }))!;
    await acceptReview(db, draft, { now: day(30), reviewId: 'r1', goals: { str: 1 } as never });
    expect((await getActiveMeso(db))!.id).toBe('m2');
    expect((await db.mesocycles.get('m1'))!.status).toBe('complete');
    expect((await db.reviews.get('r1'))!.nextMesoId).toBe('m2');
    expect((await getProfile(db))!.updatedAt).toBe(day(30));
  });

  it('finishDraft saves to the draft cycle and deletes the draft', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const draft = { mesoId: meso.id, session, prescriptions: rx, readiness: 3, entries: [] };
    await setMeta(db, DRAFT_KEY, draft);
    const res = await finishDraft(db, draft, { id: 'f1', sets: fixedSets([rx[0].exerciseId], 60, 7), now: day(1) });
    expect(res.ok).toBe(true);
    expect((await db.logs.get('f1'))!.mesoId).toBe(meso.id);
    expect(await getMeta(db, DRAFT_KEY)).toBeUndefined();
  });

  it('finishDraft keeps the draft and saves nothing when its cycle is no longer active', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const session = nextPlannedSession(meso, [])!;
    const rx = await prescribeSession(db, session, { now: day(1) });
    const draft = { mesoId: meso.id, session, prescriptions: rx, readiness: 3, entries: [] };
    await setMeta(db, DRAFT_KEY, draft);
    const review = (await draftReview(db, { now: day(2), nextId: 'm2' }))!;
    await acceptReview(db, review, { now: day(2), reviewId: 'r1' });
    const res = await finishDraft(db, draft, { id: 'f1', sets: fixedSets([rx[0].exerciseId], 60, 7), now: day(3) });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/no longer active/);
    expect(await db.logs.count()).toBe(0);
    expect(await getMeta(db, DRAFT_KEY)).toEqual(draft);
  });
});

describe('import', () => {
  it('replace-import discards a draft whose cycle is not in the imported data', async () => {
    const db = await setup(24);
    await setMeta(db, DRAFT_KEY, { mesoId: 'm1', entries: [] });
    const snap = await readSnapshot(db);
    await writeSnapshot(db, { ...snap, mesocycles: snap.mesocycles.map((m) => ({ ...m, id: 'other' })) });
    expect(await getMeta(db, DRAFT_KEY)).toBeUndefined();
    expect((await readSnapshot(db)).mesocycles.map((m) => m.id)).toEqual(['other']);
  });

  it('replace-import keeps a draft whose cycle is still active in the imported data', async () => {
    const db = await setup(24);
    await setMeta(db, DRAFT_KEY, { mesoId: 'm1', entries: [] });
    await writeSnapshot(db, await readSnapshot(db));
    expect(await getMeta(db, DRAFT_KEY)).toEqual({ mesoId: 'm1', entries: [] });
  });

  it('migration: a schema v1 backup still parses and imports', async () => {
    expect(JSON.parse(backupV1).schemaVersion).toBe(1);
    const file = parseBackup(backupV1);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION); // upgraded on parse
    expect(file.profile!.equipment).toEqual(LEGACY_DEFAULT_EQUIPMENT); // v1 users get commercial-gym defaults (every bar 20 kg, as before)
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(snap.profile!.daysPerWeek).toBe(3);
    expect(snap.logs).toHaveLength(1);
    expect((await getActiveMeso(db))!.id).toBe('m1');
    expect((await db.lifts.get('bench'))!.e1rm).toBe(100); // v1 lifts have no origin and are kept as-is
  });
});

describe('health answers removed', () => {
  it('a plan is generated with no health input', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    expect(meso.sessions.length).toBeGreaterThan(0);
    expect((await getProfile(db))!.healthFlag).toBeUndefined();
  });

  it('an old backup carrying healthFlag still parses, imports, merges and exports', async () => {
    const raw = JSON.parse(backupV1);
    expect(raw.profile.healthFlag).toBe(false);
    raw.profile.healthFlag = true;
    const file = parseBackup(JSON.stringify(raw));
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(snap.profile!.daysPerWeek).toBe(3);
    expect(() => JSON.parse(JSON.stringify(snap))).not.toThrow();
    const merged = parseBackup(JSON.stringify(raw));
    expect(merged.profile!.healthFlag).toBe(true); // tolerated and carried, never read
  });
});

describe('multi-device merge', () => {
  it('recomputes lift state from merged logs to match training on one device', async () => {
    const a = await setup(24);
    const base = await readSnapshot(a);
    const b = freshDb();
    await writeSnapshot(b, base);
    const seq = freshDb();
    await writeSnapshot(seq, base);

    const meso = (await getActiveMeso(a))!;
    const [s1, s2] = meso.sessions;
    const log = async (db: LiftCycleDB, s: typeof s1, id: string, d: number, load: number) => {
      const rx = await prescribeSession(db, s, { now: day(d) });
      await completeSession(db, { id, meso, session: s, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), load, 6), now: day(d) });
    };
    await log(a, s1, 'x1', 1, 70);
    await log(b, s2, 'x2', 3, 75);
    await log(seq, s1, 'x1', 1, 70);
    await log(seq, s2, 'x2', 3, 75);

    const { result } = mergeSnapshots(await readSnapshot(a), await readSnapshot(b));
    const expected = await readSnapshot(seq);
    const byId = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
    expect(byId(result.lifts)).toEqual(byId(expected.lifts));
    // Naive newest-wins would have taken device B's squat, which never saw session 1.
    expect(result.lifts.find((l) => l.exerciseId === 'squat')!.e1rmHistory.length).toBe(
      (await b.lifts.get('squat'))!.e1rmHistory.length + (s1.exercises.some((e) => e.exerciseId === 'squat') ? 1 : 0),
    );
    // Merging again is a no-op.
    expect(mergeSnapshots(result, await readSnapshot(b)).result).toEqual(result);
  });
});

describe('schema v2', () => {
  it('SCHEMA_VERSION is 7', () => expect(SCHEMA_VERSION).toBe(7));

  it('a v2 backup parses, imports and round-trips with its equipment and light day', async () => {
    expect(JSON.parse(backupV2).schemaVersion).toBe(2);
    const file = parseBackup(backupV2);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION); // upgraded on parse; a home gym without machines is unchanged
    expect(file.profile!.equipment!.gymType).toBe('home');
    expect(file.logs[0].lightDay).toBe(true);
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(snap.profile).toEqual(file.profile);
    expect(parseBackup(JSON.stringify(toBackup(snap, file.exportedAt)))).toEqual(file);
    // The imported plan only uses exercises the home gym allows.
    const meso = (await getActiveMeso(db))!;
    for (const s of meso.sessions) for (const e of s.exercises) expect(canDo(e.exerciseId, HOME_DEFAULT)).toBe(true);
  });

  it('rejects a backup from a newer schema', () => {
    const v7 = { ...JSON.parse(backupV3), schemaVersion: SCHEMA_VERSION + 1 };
    expect(() => parseBackup(JSON.stringify(v7))).toThrow(/newer version/);
  });

  it('Dexie v1 -> v2 upgrade defaults equipment and adds settings', async () => {
    const name = `upgrade-${++n}`;
    const old = new Dexie(name);
    old.version(1).stores({ kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' });
    const v1Profile = JSON.parse(backupV1).profile;
    await old.table('kv').put({ key: 'profile', value: v1Profile });
    old.close();
    const db = new LiftCycleDB(name);
    const profile = (await getProfile(db))!;
    expect(profile.equipment).toEqual(LEGACY_DEFAULT_EQUIPMENT);
    expect(profile.daysPerWeek).toBe(v1Profile.daysPerWeek);
    expect(await getMeta(db, SETTINGS_KEY)).toEqual(DEFAULT_SETTINGS);
    expect(db.verno).toBe(SCHEMA_VERSION);
  });

  it('Dexie v2 -> v3 upgrade splits "machines" and leaves the active plan unswapped', async () => {
    const name = `upgrade-${++n}`;
    const old = new Dexie(name);
    old.version(1).stores({ kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' });
    old.version(2).stores({ kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' });
    const oldAvailable = ['barbell', 'rack', 'flat_bench', 'adj_bench', 'dumbbell', 'cable', 'machine', 'pullup_bar', 'band', 'bodyweight'];
    const legacyCommercial = { ...DEFAULT_EQUIPMENT, available: oldAvailable };
    const legacyHome = { ...HOME_DEFAULT, available: ['barbell', 'rack', 'flat_bench', 'dumbbell', 'machine', 'bodyweight'] };
    const v1Profile = JSON.parse(backupV1).profile;
    await old.table('kv').put({ key: 'profile', value: { ...v1Profile, equipment: legacyCommercial } });
    // The plan was made when the legacy kit could do everything: no substitutions.
    const meso = generateMesocycle({
      id: 'm1', index: 1, goals: { hyp: 1, str: 0, fit: 0, fat: 0 }, daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main',
      adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: day(0), equipment: DEFAULT_EQUIPMENT,
    });
    await old.table('mesocycles').put({ ...meso, status: 'active', equipmentSnapshot: legacyHome });
    await old.table('logs').put({ id: 'l1', mesoId: 'm1', plannedSessionId: meso.sessions[0].id, date: day(1), sets: [], updatedAt: day(1), equipment: legacyHome });
    old.close();
    const db = new LiftCycleDB(name);
    const eq = getEquipment(await getProfile(db));
    expect([...eq.available].sort()).toEqual([...DEFAULT_EQUIPMENT.available].sort()); // commercial gets everything
    expect(eq.available).not.toContain('machine' as never);
    expect(await impossibleInActive(db, eq)).toEqual([]);
    expect(await equipmentSwaps(db)).toEqual([]);
    const snap = await db.mesocycles.get('m1');
    expect(snap!.equipmentSnapshot!.available).toEqual(expect.arrayContaining(['m_leg_press', 'm_calf', 'dumbbell']));
    expect(snap!.equipmentSnapshot!.available).not.toContain('smith'); // a home gym only gets what it had
    expect((await db.logs.get('l1'))!.equipment!.available).toEqual(expect.arrayContaining(MACHINES));
    for (const sess of snap!.sessions) for (const e of sess.exercises) expect(canDo(e.exerciseId, eq), e.exerciseId).toBe(true);
    expect(db.verno).toBe(SCHEMA_VERSION);
  });

  it('a v3 backup parses, imports and round-trips with the new equipment', async () => {
    expect(JSON.parse(backupV3).schemaVersion).toBe(3);
    const file = parseBackup(backupV3);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.profile!.equipment!.available).toEqual(expect.arrayContaining(['smith', 'ez_bar', 'm_calf']));
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(parseBackup(JSON.stringify(toBackup(snap, file.exportedAt)))).toEqual(file);
  });

  it('a v2 backup with "machines" is migrated on parse (commercial gets all, others get every machine)', () => {
    const v2 = JSON.parse(backupV2);
    const oldCommercial = { ...v2.profile.equipment, gymType: 'commercial', available: ['barbell', 'rack', 'flat_bench', 'adj_bench', 'dumbbell', 'cable', 'machine', 'pullup_bar', 'band', 'bodyweight'] };
    const file = parseBackup(JSON.stringify({ ...v2, profile: { ...v2.profile, equipment: oldCommercial } }));
    expect([...file.profile!.equipment!.available].sort()).toEqual([...DEFAULT_EQUIPMENT.available].sort());
    const custom = parseBackup(JSON.stringify({ ...v2, profile: { ...v2.profile, equipment: { ...oldCommercial, gymType: 'custom' } } }));
    expect(custom.profile!.equipment!.available).toEqual(expect.arrayContaining(MACHINES));
    expect(custom.profile!.equipment!.available).not.toContain('smith');
  });

  it('getEquipment falls back to commercial defaults', () => {
    expect(getEquipment(null)).toEqual(DEFAULT_EQUIPMENT);
    expect(getEquipment({ equipment: HOME_DEFAULT })).toEqual(HOME_DEFAULT);
  });

  it('a v3 backup gets a plate inventory from its smallest plate and the gym type, with every bar at the old weight', () => {
    const file = parseBackup(backupV3);
    const eq = file.profile!.equipment!;
    expect(JSON.parse(backupV3).profile.equipment.plates).toEqual([25, 20, 15, 10, 5, 2.5, 1.25]);
    expect(eq.plates).toEqual(plateStock([20, 15, 10, 5, 2.5, 1.25])); // a home gym: no 25s (20 + 5 makes the same totals)
    expect(eq.bars).toEqual({ ez: 20, smith: 20, trap: 20 });
    for (const m of file.mesocycles) if (m.equipmentSnapshot) expect(m.equipmentSnapshot.bars).toBeDefined();
  });

  it('a v4 backup (plate inventory, pair counts, bar weights) parses, imports and round-trips', async () => {
    expect(JSON.parse(backupV4).schemaVersion).toBe(4);
    const file = parseBackup(backupV4);
    expect(file).toEqual({ ...JSON.parse(backupV4), schemaVersion: SCHEMA_VERSION, runs: [], cardioCycles: [], customExercises: [], locations: [] }); // v4 -> v7 only adds empty lists (no runs: no Couch-to-5K cycle)
    const eq = file.profile!.equipment!;
    expect(eq.plates[0]).toEqual({ kg: 20, pairs: 1 });
    expect(eq.bars.ez).toBe(7.5);
    const db = freshDb();
    await writeSnapshot(db, file);
    const snap = await readSnapshot(db);
    expect(parseBackup(JSON.stringify(toBackup(snap, file.exportedAt)))).toEqual(file);
    // Everything prescribed from it can be built from the plates the user owns.
    const meso = (await getActiveMeso(db))!;
    const inv = plateInventory(eq);
    for (const session of meso.sessions.slice(0, 6)) {
      for (const p of await prescribeSession(db, session, { now: '2026-12-12T08:00:00.000Z' })) {
        if (getExercise(p.exerciseId).loadType !== 'barbell') continue;
        const b = plateBreakdown(eq, p.load, barWeightFor(p.exerciseId, eq));
        expect(b.exact, `${p.exerciseId} ${p.load}`).toBe(true);
        expect(b.perSide.filter((x) => x === 20).length).toBeLessThanOrEqual(1);
        expect(b.perSide.every((kg) => inv.some((i) => i.kg === kg))).toBe(true);
      }
    }
  });

  it('Dexie v3 -> v4 upgrade migrates plates and bars on the profile, plans and logs', async () => {
    const name = `upgrade-${++n}`;
    const old = new Dexie(name);
    const stores = { kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' };
    old.version(1).stores(stores);
    old.version(2).stores(stores);
    old.version(3).stores(stores);
    const v3 = JSON.parse(backupV3);
    const legacyHome = { ...v3.profile.equipment, barWeight: 15, plates: [25, 20, 15, 10, 5, 2.5] };
    delete legacyHome.bars;
    await old.table('kv').put({ key: 'profile', value: { ...v3.profile, equipment: legacyHome } });
    await old.table('mesocycles').put({ ...v3.mesocycles[0], equipmentSnapshot: legacyHome });
    await old.table('logs').put({ id: 'l1', mesoId: v3.mesocycles[0].id, plannedSessionId: v3.mesocycles[0].sessions[0].id, date: day(1), sets: [], updatedAt: day(1), equipment: legacyHome });
    old.close();
    const db = new LiftCycleDB(name);
    const eq = getEquipment(await getProfile(db));
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(eq.plates).toEqual(plateStock([20, 15, 10, 5, 2.5]));
    expect(eq.barWeight).toBe(15);
    expect(eq.bars).toEqual({ ez: 15, smith: 15, trap: 15 });
    expect((await db.mesocycles.get(v3.mesocycles[0].id))!.equipmentSnapshot!.plates).toEqual(eq.plates);
    expect((await db.logs.get('l1'))!.equipment!.bars).toEqual({ ez: 15, smith: 15, trap: 15 });
  });

  it('settings default and merge', async () => {
    const db = freshDb();
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
    await saveSettings(db, { theme: 'dark' });
    expect((await getSettings(db)).theme).toBe('dark');
    expect((await getSettings(db)).units).toBe('kg');
  });
});

describe('equipment in the app', () => {
  const homeSetup = async () => {
    const db = freshDb();
    await onboard(db, {
      experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 3, equipment: HOME_DEFAULT,
      baselines: { squat: { load: 80, reps: 5 } }, now: day(0), mesoId: 'm1',
    });
    return db;
  };

  it('onboarding with a home gym plans only possible exercises and lists possible baseline lifts', async () => {
    const noRack: EquipmentProfile = { ...HOME_DEFAULT, available: ['barbell', 'dumbbell', 'flat_bench', 'bodyweight'] };
    expect(baselineLifts(noRack)).toEqual(['goblet_squat', 'deadlift', 'db_bench', 'db_ohp', 'row']);
    expect(baselineLifts(DEFAULT_EQUIPMENT)).toEqual(['squat', 'deadlift', 'bench', 'ohp', 'row']);
    const db = await homeSetup();
    expect((await getProfile(db))!.equipment).toEqual(HOME_DEFAULT);
    const meso = (await getActiveMeso(db))!;
    expect(meso.sessions.flatMap((s) => s.exercises).every((e) => canDo(e.exerciseId, HOME_DEFAULT))).toBe(true);
  });

  it('prescribes loads the equipment can make', async () => {
    const db = freshDb();
    const bigPlates: EquipmentProfile = { ...HOME_DEFAULT, plates: plateStock([20, 10, 5, 2.5]) };
    await onboard(db, {
      experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 3, equipment: bigPlates,
      baselines: { squat: { load: 83, reps: 5 }, bench: { load: 61, reps: 5 } }, now: day(0), mesoId: 'm1',
    });
    const meso = (await getActiveMeso(db))!;
    for (const s of meso.sessions.slice(0, 3)) {
      for (const p of await prescribeSession(db, s, { now: day(1) })) {
        if (p.exerciseId === 'squat' || p.exerciseId === 'bench') expect(p.load % 5).toBe(0);
        if (p.exerciseId === 'curl') expect(p.load).toBeLessThanOrEqual(20);
      }
    }
  });

  it('stores lightDay on the log and merge replay honours it', async () => {
    const a = await homeSetup();
    const base = await readSnapshot(a);
    const b = freshDb();
    await writeSnapshot(b, base);
    const meso = (await getActiveMeso(a))!;
    const s1 = meso.sessions[0];
    const rx = await prescribeSession(a, s1, { now: day(1), lightDay: true });
    const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: p.targetRir })));
    await completeSession(a, { id: 'x1', meso, session: s1, prescriptions: rx, sets, lightDay: true, now: day(1) });
    expect((await a.logs.get('x1'))!.lightDay).toBe(true);
    // Merging into a device that never saw the session must reproduce device A's lift states.
    const { result } = mergeSnapshots(await readSnapshot(b), await readSnapshot(a));
    const sort = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
    expect(sort(result.lifts)).toEqual(sort((await readSnapshot(a)).lifts));
  });

  it('updateEquipment can swap now-impossible exercises for the rest of the cycle', async () => {
    const db = await setup(24);
    expect(await impossibleInActive(db, HOME_DEFAULT)).toContain('pulldown');
    const swapped = await updateEquipment(db, HOME_DEFAULT, { now: day(2), swapActive: true });
    expect(swapped.pulldown).toBeDefined();
    expect(await impossibleInActive(db, HOME_DEFAULT)).toEqual([]);
    const meso = (await getActiveMeso(db))!;
    expect(meso.adjustments.swaps.pulldown).toBe(swapped.pulldown);
    expect((await getProfile(db))!.equipment).toEqual(HOME_DEFAULT);
  });

  it('updateEquipment without swapping only saves the profile', async () => {
    const db = await setup(24);
    await updateEquipment(db, HOME_DEFAULT, { now: day(2), swapActive: false });
    expect(await impossibleInActive(db, HOME_DEFAULT)).toContain('pulldown');
  });

  it('swapForCycle leaves logged sessions alone', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const s1 = meso.sessions[0];
    const rx = await prescribeSession(db, s1, { now: day(1) });
    await completeSession(db, { id: 'c1', meso, session: s1, prescriptions: rx, sets: [], now: day(1) });
    await swapForCycle(db, 'bench', 'db_bench', day(2));
    const after = (await getActiveMeso(db))!;
    expect(after.sessions[0].exercises.map((e) => e.exerciseId)).toContain('bench');
    expect(after.sessions.slice(1).flatMap((s) => s.exercises.map((e) => e.exerciseId))).not.toContain('bench');
  });

  it('prescribeSwap prescribes the new exercise with the session options', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const pe = meso.sessions[0].exercises.find((e) => e.exerciseId === 'bench')!;
    const rx = await prescribeSwap(db, pe, 'db_bench', { now: day(1), lightDay: true });
    expect(rx.exerciseId).toBe('db_bench');
    expect(rx.scheme).toBe('dp');
    expect(rx.sets).toBe(pe.sets - 1);
  });
});

describe('read models', () => {
  const L = (id: string, date: string, sets: LoggedSet[]) => ({ id, mesoId: 'm', plannedSessionId: id, date, updatedAt: date, sets });

  it('findPRs reports new best estimated max and load, not first sessions', () => {
    const prev = [L('a', day(1), [{ exerciseId: 'squat', load: 100, reps: 5, rir: 2 }])];
    const prs = findPRs(prev, [{ exerciseId: 'squat', load: 102.5, reps: 5, rir: 2 }, { exerciseId: 'bench', load: 80, reps: 5 }]);
    expect(prs.map((p) => [p.exerciseId, p.kind])).toEqual([['squat', 'e1rm'], ['squat', 'load']]);
    expect(findPRs(prev, [{ exerciseId: 'squat', load: 100, reps: 4, rir: 2 }])).toEqual([]);
    expect(findPRs(prev, [{ exerciseId: 'squat', load: 150, reps: 5, override: true }])).toEqual([]);
  });

  it('logsWithBests flags the same sessions as findPRs against everything before them', () => {
    const mk = (n: number, sets: LoggedSession['sets']): LoggedSession => ({ id: `b${n}`, mesoId: 'm', plannedSessionId: `p${n}`, date: day(n), sets, updatedAt: day(n) });
    const all = [
      mk(0, [{ exerciseId: 'squat', load: 100, reps: 5, rir: 2 }]),
      mk(1, [{ exerciseId: 'squat', load: 100, reps: 4, rir: 2 }]),
      mk(2, [{ exerciseId: 'squat', load: 100, reps: 7, rir: 2 }, { exerciseId: 'bench', load: 60, reps: 5 }]),
      mk(3, [{ exerciseId: 'squat', load: 150, reps: 5, override: true }, { exerciseId: 'bench', load: 200, reps: 1, warmup: true }]),
      mk(4, [{ exerciseId: 'squat', load: 120, reps: 5, rir: 2 }]),
      mk(5, [{ exerciseId: 'bench', load: 62.5, reps: 3 }]),
    ];
    const slow = all.filter((l, i) => findPRs(all.slice(0, i), l.sets).length > 0).map((l) => l.id);
    expect([...logsWithBests([...all].reverse())].sort()).toEqual(slow);
    expect(slow).toEqual(['b2', 'b4', 'b5']);
  });

  it('weeklySetsByMuscle counts primary 1, secondary 0.5, skips easy and warm-up sets', () => {
    const logs = [
      L('a', day(1), [{ exerciseId: 'bench', load: 60, reps: 8, rir: 2 }, { exerciseId: 'bench', load: 20, reps: 10, warmup: true }, { exerciseId: 'curl', load: 10, reps: 10, rir: 6 }]),
      L('b', day(20), [{ exerciseId: 'bench', load: 60, reps: 8 }]),
    ];
    const v = weeklySetsByMuscle(logs, day(0), day(7));
    expect(v.chest).toBe(1);
    expect(v.triceps).toBe(0.5);
    expect(v.biceps).toBe(0);
    expect(setsTarget({ hyp: 1, str: 0, fit: 0, fat: 0 })).toEqual([10, 20]);
  });

  it('latestSetsByMuscle covers whole local days, whatever time of day each session was', () => {
    // Sydney (UTC+11): Thu 17 Dec 11:18 am, then Wed 23 Dec 2 pm. Both are in the 7 days 17-23 Dec.
    const sydney = (iso: string) => new Date(Date.parse(iso) + 11 * 3600000).toISOString().slice(0, 10);
    const bench = [{ exerciseId: 'bench', load: 55, reps: 8 }];
    const logs = [
      L('wed16', '2026-12-16T12:59:00.000Z', bench), // 11:59 pm on the 16th: outside
      L('thu17', '2026-12-17T00:18:20.900Z', bench),
      L('wed23', '2026-12-23T03:00:00.000Z', bench),
    ];
    expect(latestSetsByMuscle(logs, 1, sydney).chest).toBe(2);
    expect(latestSetsByMuscle([...logs].reverse(), 1, sydney).chest).toBe(2);
    expect(latestSetsByMuscle(logs, 4, sydney).chest).toBe(0.8); // 3 sets over 4 weeks
    expect(latestSetsByMuscle([], 1, sydney).chest).toBe(0);
  });

  it('lastLoads keeps the heaviest working load of the latest session per exercise', () => {
    expect(lastLoads([L('b', day(2), [{ exerciseId: 'squat', load: 60, reps: 5 }]), L('a', day(1), [{ exerciseId: 'squat', load: 80, reps: 5 }])])).toEqual({ squat: 60 });
  });

  it('deleteLog recomputes lift state and restoreLog undoes it', async () => {
    const db = await setup(24);
    const before = (await db.lifts.get('squat'))!;
    const meso = (await getActiveMeso(db))!;
    const s1 = meso.sessions[0];
    const rx = await prescribeSession(db, s1, { now: day(1) });
    await completeSession(db, { id: 'd1', meso, session: s1, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 7), now: day(1) });
    const after = (await db.lifts.get('squat'))!;
    expect(after.e1rmHistory.length).toBe(before.e1rmHistory.length + 1);
    const removed = (await deleteLog(db, 'd1', day(2)))!;
    expect(await db.logs.count()).toBe(0);
    expect((await db.lifts.get('squat'))!.e1rmHistory).toEqual(before.e1rmHistory);
    await restoreLog(db, removed, day(3));
    expect((await db.lifts.get('squat'))!.e1rmHistory).toEqual(after.e1rmHistory);
  });

  it('prescribeCycle covers every session', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const all = await prescribeCycle(db, meso, day(1));
    expect(Object.keys(all)).toHaveLength(meso.sessions.length);
  });

  it('after a break, prescribeCycle lightens the next session exactly as Today does, and only that one', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const s1 = meso.sessions[0];
    const rx = await prescribeSession(db, s1, { now: day(1) });
    await completeSession(db, { id: 'b1', meso, session: s1, prescriptions: rx, sets: rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.reps, rir: p.targetRir }))), now: day(1) });
    const logs = await getLogs(db, meso.id);
    expect(daysOffFor(logs, day(10))).toBeUndefined();
    expect(daysOffFor([], day(10))).toBeUndefined();
    const daysOff = daysOffFor(logs, day(49));
    expect(daysOff).toBe(48);
    const [next, after] = [meso.sessions[1], meso.sessions[2]];
    const all = await prescribeCycle(db, meso, day(49));
    expect(all[next.id]).toEqual(await prescribeSession(db, next, { daysOff, now: day(49) }));
    expect(all[after.id]).toEqual(await prescribeSession(db, after, { now: day(49) }));
    expect(all[next.id].some((p) => p.reasons.some((r) => r.startsWith('Back after 48 days off')))).toBe(true);
    expect(all[after.id].some((p) => p.reasons.some((r) => r.startsWith('Back after')))).toBe(false);
  });

  it('draftReview can skip a weakness the user switched off', async () => {
    const db = await setup(24);
    await runCycle(db, 1);
    const full = (await draftReview(db, { now: day(60), nextId: 'm2' }))!;
    const acted = full.changes.find((c) => c.kind === 'add_sets' || c.kind === 'add_exercise')!;
    expect(acted).toBeDefined();
    const fewer = (await draftReview(db, { now: day(60), nextId: 'm2', skip: [acted.reason] }))!;
    expect(fewer.changes.some((c) => c.reason === acted.reason)).toBe(false);
    expect(fewer.weaknesses).toEqual(full.weaknesses);
  });
});

describe('merge replay with what was actually done (PR #2 review)', () => {
  const sort = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
  const asPrescribed = (rx: { exerciseId: string; sets: number; load: number; reps: number; repMax: number; scheme: string; targetRir: number }[]) =>
    rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps, rir: p.targetRir })));
  async function pair() {
    const a = await setup(24);
    const b = freshDb();
    await writeSnapshot(b, await readSnapshot(a));
    return { a, b, meso: (await getActiveMeso(a))! };
  }
  const merged = async (a: LiftCycleDB, b: LiftCycleDB) => sort(mergeSnapshots(await readSnapshot(b), await readSnapshot(a)).result.lifts);

  it('a today-only swap is saved on the log and replayed on merge', async () => {
    const { a, b, meso } = await pair();
    const s1 = meso.sessions[0];
    const from = s1.exercises.find((e) => e.exerciseId === 'bench')!;
    const swapped = { ...s1, exercises: s1.exercises.map((e) => (e === from ? { ...e, exerciseId: 'db_bench' } : e)) };
    const rx = await prescribeSession(a, s1, { now: day(1) });
    rx[s1.exercises.indexOf(from)] = await prescribeSwap(a, from, 'db_bench', { now: day(1), session: s1 });
    const draft = { mesoId: meso.id, session: swapped, prescriptions: rx, readiness: 3, swapsToday: { bench: 'db_bench' } };
    expect((await finishDraft(a, draft, { id: 'x1', sets: asPrescribed(rx), now: day(1) })).ok).toBe(true);
    expect((await a.logs.get('x1'))!.swaps).toEqual({ bench: 'db_bench' });
    // The cycle itself is unchanged (today only).
    expect((await getActiveMeso(a))!.sessions[0].exercises.some((e) => e.exerciseId === 'bench')).toBe(true);
    const local = sort((await readSnapshot(a)).lifts);
    expect(await merged(a, b)).toEqual(local);
    expect(local.find((l) => l.exerciseId === 'db_bench')!.e1rmHistory.length + local.find((l) => l.exerciseId === 'db_bench')!.outcomes.length).toBeGreaterThan(0);
  });

  it('a chained same-day swap (A -> B -> C) is saved and replayed as A -> C', async () => {
    const { a, b, meso } = await pair();
    const s1 = meso.sessions[0];
    const from = s1.exercises.find((e) => e.exerciseId === 'bench')!;
    const swapped = { ...s1, exercises: s1.exercises.map((e) => (e === from ? { ...e, exerciseId: 'incline_db' } : e)) };
    const rx = await prescribeSession(a, s1, { now: day(1) });
    rx[s1.exercises.indexOf(from)] = await prescribeSwap(a, from, 'incline_db', { now: day(1), session: s1 });
    const draft = { mesoId: meso.id, session: swapped, prescriptions: rx, readiness: 3, swapsToday: { bench: 'incline_db' } };
    await finishDraft(a, draft, { id: 'x1', sets: asPrescribed(rx), now: day(1) });
    expect((await a.logs.get('x1'))!.swaps).toEqual({ bench: 'incline_db' });
    expect(await merged(a, b)).toEqual(sort((await readSnapshot(a)).lifts));
    expect((await a.lifts.get('incline_db'))!.outcomes.length + (await a.lifts.get('incline_db'))!.e1rmHistory.length).toBeGreaterThan(0);
  });

  it('chained cycle swaps A -> B then B -> C rewrite future sessions and replay on merge', async () => {
    const { a, b, meso } = await pair();
    const withBench = meso.sessions.filter((x) => x.exercises.some((e) => e.exerciseId === 'bench'));
    expect(withBench.length).toBeGreaterThan(1);
    await swapForCycle(a, 'bench', 'db_bench', day(1));
    await swapForCycle(a, 'db_bench', 'incline_db', day(1), 'bench'); // root is the planned exercise
    const m = (await getActiveMeso(a))!;
    expect(m.adjustments.swaps).toEqual({ bench: 'incline_db' });
    for (const id of withBench.map((x) => x.id)) {
      const ids = m.sessions.find((x) => x.id === id)!.exercises.map((e) => e.exerciseId);
      expect(ids).toContain('incline_db');
      expect(ids).not.toContain('bench');
      expect(ids).not.toContain('db_bench');
    }
    // Finish the first of those sessions as the session screen would, then merge into device B.
    const session = m.sessions.find((x) => x.id === withBench[0].id)!;
    const rx = await prescribeSession(a, session, { now: day(2) });
    const draft = { mesoId: m.id, session, prescriptions: rx, readiness: 3, swapsCycle: { bench: 'incline_db' } };
    expect((await finishDraft(a, draft, { id: 'c1', sets: asPrescribed(rx), now: day(2) })).ok).toBe(true);
    expect((await a.logs.get('c1'))!.swaps).toEqual({ bench: 'incline_db' });
    expect(await merged(a, b)).toEqual(sort((await readSnapshot(a)).lifts));
    expect((await a.lifts.get('incline_db'))!.updatedAt).toBe(day(2));
  });

  it('a today-only swap A -> B followed by a cycle swap B -> C rewrites the planned A', async () => {
    const { a, meso } = await pair();
    const withBench = meso.sessions.filter((x) => x.exercises.some((e) => e.exerciseId === 'bench')).map((x) => x.id);
    await swapForCycle(a, 'db_bench', 'incline_db', day(1), 'bench'); // meso still holds bench
    const m = (await getActiveMeso(a))!;
    expect(m.adjustments.swaps).toEqual({ bench: 'incline_db' });
    for (const id of withBench) expect(m.sessions.find((x) => x.id === id)!.exercises.map((e) => e.exerciseId)).toContain('incline_db');
  });

  it('a deload chosen on Today is saved on the log and replayed on merge', async () => {
    const { a, b, meso } = await pair();
    const s1 = { ...meso.sessions[0], deload: true };
    expect(meso.sessions[0].deload).toBe(false);
    const rx = await prescribeSession(a, s1, { now: day(1) });
    await completeSession(a, { id: 'x1', meso, session: s1, prescriptions: rx, sets: asPrescribed(rx), now: day(1) });
    expect((await a.logs.get('x1'))!.deload).toBe(true);
    expect(await merged(a, b)).toEqual(sort((await readSnapshot(a)).lifts));
  });

  it('replays each log against the equipment it was done with', async () => {
    const { a, b, meso } = await pair();
    const [s1, s2] = meso.sessions;
    const rx1 = await prescribeSession(a, s1, { now: day(1) });
    await completeSession(a, { id: 'x1', meso, session: s1, prescriptions: rx1, sets: asPrescribed(rx1), now: day(1) });
    await updateEquipment(a, { ...DEFAULT_EQUIPMENT, plates: plateStock([20, 10, 5]), stackStep: 5, dumbbells: { step: 2.5, max: 30 } }, { now: day(2), swapActive: false });
    const rx2 = await prescribeSession(a, s2, { now: day(3) });
    await completeSession(a, { id: 'x2', meso, session: s2, prescriptions: rx2, sets: asPrescribed(rx2), now: day(3) });
    expect((await a.logs.get('x1'))!.equipment).toEqual(DEFAULT_EQUIPMENT);
    expect((await a.logs.get('x2'))!.equipment!.stackStep).toBe(5);
    expect(await merged(a, b)).toEqual(sort((await readSnapshot(a)).lifts));
  });

  it('v1 logs with readiness <= 2 become light days (backup and Dexie upgrade), not misses', async () => {
    const v1 = JSON.parse(backupV1);
    v1.logs.push({ ...v1.logs[0], id: 'l2', readiness: 2, date: '2027-01-04T00:00:00.000Z', updatedAt: '2027-01-04T00:00:00.000Z' });
    v1.logs.push({ ...v1.logs[0], id: 'l3', readiness: 4, date: '2027-01-06T00:00:00.000Z', updatedAt: '2027-01-06T00:00:00.000Z' });
    const file = parseBackup(JSON.stringify(v1));
    expect(file.logs.find((l) => l.id === 'l2')!.lightDay).toBe(true);
    expect(file.logs.find((l) => l.id === 'l3')!.lightDay).toBeUndefined();

    const name = `upgrade-${++n}`;
    const old = new Dexie(name);
    old.version(1).stores({ kv: 'key', mesocycles: 'id, status, index', logs: 'id, mesoId, plannedSessionId, date', lifts: 'exerciseId', reviews: 'id, mesoId' });
    await old.table('mesocycles').bulkPut(v1.mesocycles);
    await old.table('logs').bulkPut(v1.logs);
    old.close();
    const db = new LiftCycleDB(name);
    expect((await db.logs.get('l2'))!.lightDay).toBe(true);
    expect((await db.logs.get('l3'))!.lightDay).toBeUndefined();
  });

  it('parseBackup repairs bad equipment instead of prescribing 0 kg or NaN', async () => {
    const v2 = JSON.parse(backupV2);
    v2.profile.equipment = { ...v2.profile.equipment, barWeight: null, stackStep: 0, plates: [], dumbbells: { step: 0, max: 20, custom: [] } };
    v2.logs[0].equipment = { barWeight: 'x' };
    const file = parseBackup(JSON.stringify(v2));
    const eq = file.profile!.equipment!;
    expect(eq.barWeight).toBe(20);
    expect(eq.stackStep).toBeGreaterThan(0);
    expect(eq.plates.length).toBeGreaterThan(0);
    expect(eq.gymType).toBe('home');
    expect(file.logs[0].equipment!.barWeight).toBe(20);
    const db = freshDb();
    await writeSnapshot(db, file);
    const meso = (await getActiveMeso(db))!;
    const rx = await prescribeSession(db, meso.sessions[0], { now: day(5) });
    for (const p of rx) expect(Number.isFinite(p.load)).toBe(true);
    for (const p of rx.filter((x) => ['barbell', 'dumbbell', 'stack'].includes(getExercise(x.exerciseId).loadType))) expect(p.load).toBeGreaterThan(0);
  });
});

describe('import from FitRPG / Iron Ledger (app services)', () => {
  it('Settings path: merges history into existing data without replacing it', async () => {
    const db = await setup(24);
    const before = await readSnapshot(db);
    const imp = readIronLedger(ironLedgerFixture, day(1));
    const summary = await applyIronLedger(db, imp, day(1));
    expect(summary.added).toBeGreaterThan(25);
    const after = await readSnapshot(db);
    expect(after.logs).toHaveLength(before.logs.length + 25);
    expect((await getActiveMeso(db))!.id).toBe('m1'); // the plan is untouched
    expect(after.mesocycles.find((m) => m.source === 'iron-ledger')!.status).toBe('archived');
    const squat = (await db.lifts.get('squat'))!;
    expect(squat.e1rmHistory.length).toBeGreaterThan(5); // seeded from history
    // Re-importing adds nothing.
    expect((await applyIronLedger(db, readIronLedger(ironLedgerFixture, day(2)), day(2))).added).toBe(0);
    expect((await readSnapshot(db)).logs).toHaveLength(after.logs.length);
  });

  it('keeps the earlier origin: LiftCycle from March, imported history April to June', async () => {
    const db = freshDb();
    const march = '2026-03-02T08:00:00.000Z';
    await onboard(db, {
      experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 3,
      baselines: { squat: { load: 80, reps: 5, rir: 2 } }, now: march, mesoId: 'm1',
    });
    const meso = (await getActiveMeso(db))!;
    const s1 = meso.sessions[0];
    const rx = await prescribeSession(db, s1, { now: '2026-03-04T08:00:00.000Z' });
    await completeSession(db, { id: 'mar1', meso, session: s1, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 80, 5), now: '2026-03-04T08:00:00.000Z' });
    const docs: Record<string, unknown> = {};
    for (const [i, d] of ['2026-04-06', '2026-05-04', '2026-06-01'].entries()) {
      docs[`sessions/${d}_LowerA`] = { date: d, session: 'Lower A', sets: [1, 2, 3].map((n) => ({ exercise: 'Barbell squat', set: n, load_kg: 85 + i * 2.5, reps: 5, rir: 2 })) };
    }
    const imp = readIronLedger(JSON.stringify({ app: 'Iron Ledger', exported: '2026-06-02T00:00:00.000Z', docs }), '2026-06-03T00:00:00.000Z');
    await applyIronLedger(db, imp, '2026-06-03T00:00:00.000Z');
    const squat = (await db.lifts.get('squat'))!;
    expect(squat.origin!.at).toBe(march); // the March baseline survives
    expect(squat.origin!.baseline).toEqual({ load: 80, reps: 5, rir: 2 });
    expect((await db.logs.get('mar1'))).toBeTruthy(); // the March session survives
    // Replay covers March and the imported April-June sessions.
    expect(squat.e1rmHistory.map((h) => h.date.slice(0, 7))).toEqual(expect.arrayContaining(['2026-03', '2026-04', '2026-05', '2026-06']));
  });

  it('onboarding path: baselines from recent history, then history replayed', async () => {
    const db = freshDb();
    const imp = readIronLedger(ironLedgerFixture, day(0));
    const ids = baselineLifts(DEFAULT_EQUIPMENT);
    await onboard(db, {
      experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4,
      baselines: recentBest(imp, ids), now: day(0), mesoId: 'm1',
    });
    await applyIronLedger(db, imp, '2027-01-01T00:00:00.001Z'); // just after onboarding, as the UI does
    const bench = (await db.lifts.get('bench'))!;
    expect(bench.origin!.at < day(0)).toBe(true); // imported origin won
    expect(bench.e1rm).toBeGreaterThan(70);
    const rx = await prescribeSession(db, (await getActiveMeso(db))!.sessions[0], { now: day(1) });
    expect(rx.find((p) => p.exerciseId === 'bench')!.load).toBeGreaterThan(40);
  });
});

describe('re-importing FitRPG history after new exercises were added', () => {
  it('adds the previously skipped sets to the same logs without duplicating anything', async () => {
    const NEW = ['cable_crunch', 'incline_bench', 'cable_fly', 'low_high_fly', 'rope_hammer_curl'];
    const db = await setup(24);
    const full = readIronLedger(ironLedgerFixture, day(1));
    // What an older app version produced: the same ids, without the exercises it could not match.
    const older = structuredClone(full);
    older.logs = older.logs.map((l) => ({ ...l, sets: l.sets.filter((s) => !NEW.includes(s.exerciseId)) })).filter((l) => l.sets.length);
    older.meso!.sessions = older.meso!.sessions.map((s) => ({ ...s, exercises: s.exercises.filter((e) => !NEW.includes(e.exerciseId)) }));
    older.lifts = older.lifts.filter((l) => !NEW.includes(l.exerciseId));
    await applyIronLedger(db, older, day(1));
    const before = await readSnapshot(db);
    const setsIn = (logs: LoggedSession[]) => logs.filter((l) => l.source === 'iron-ledger').reduce((n, l) => n + l.sets.length, 0);
    const skipped = full.logs.flatMap((l) => l.sets).filter((s) => NEW.includes(s.exerciseId)).length;
    expect(skipped).toBeGreaterThan(0);

    await applyIronLedger(db, full, day(2));
    const after = await readSnapshot(db);
    expect(after.logs).toHaveLength(before.logs.length); // same ids, no new or duplicate logs
    expect(setsIn(after.logs)).toBe(setsIn(before.logs) + skipped);
    expect(new Set(after.logs.map((l) => l.id)).size).toBe(after.logs.length);
    expect((await db.lifts.get('cable_crunch'))).toBeTruthy(); // the new lifts are seeded by replay
    expect((await db.lifts.get('incline_bench'))!.e1rmHistory.length).toBeGreaterThan(0);

    // Importing the same file again changes nothing.
    const again = await applyIronLedger(db, readIronLedger(ironLedgerFixture, day(3)), day(3));
    expect(again.added).toBe(0);
    expect(setsIn((await readSnapshot(db)).logs)).toBe(setsIn(after.logs));
  });
});

describe('plan fixes (live Cycle tab report)', () => {
  const KEEP = ['leg_press', 'leg_ext', 'leg_curl', 'calf_raise', 'curl', 'lateral_raise', 'cable_fly', 'db_ohp'];
  const onboardWith = async (equipment: EquipmentProfile, baselines: Record<string, { load: number; reps: number; rir?: number } | null> = {}) => {
    const db = freshDb();
    await saveSettings(db, { sessionMinutes: 120 }); // which exercises, not the session-length trim
    await onboard(db, { experienceMonths: 24, goals: { hyp: 0.6, str: 0.4 }, daysPerWeek: 4, baselines, now: day(0), mesoId: 'm1', equipment });
    return db;
  };
  const planned = async (db: LiftCycleDB) => new Set((await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)));

  it('bug 1: commercial-gym and imported-history profiles keep the original exercises', async () => {
    const plain = await onboardWith({ ...DEFAULT_EQUIPMENT });
    const imp = readIronLedger(ironLedgerFixture, day(0));
    const viaImport = await onboardWith({ ...DEFAULT_EQUIPMENT }, recentBest(imp, baselineLifts(DEFAULT_EQUIPMENT)));
    await applyIronLedger(viaImport, imp, '2027-01-01T00:00:00.001Z');
    for (const db of [plain, viaImport]) {
      const ids = await planned(db);
      for (const id of KEEP) expect(ids.has(id), id).toBe(true);
      expect((await getActiveMeso(db))!.substitutions).toEqual({});
      expect((await getProfile(db))!.equipment!.available).toEqual(expect.arrayContaining(['dumbbell', 'm_leg_press', 'cable']));
    }
  });

  it('bug 1: substitutions are explained, and "I have this" restores them and updates the equipment', async () => {
    const lacking = { ...DEFAULT_EQUIPMENT, gymType: 'custom' as const, available: DEFAULT_EQUIPMENT.available.filter((e) => !['dumbbell', 'band'].includes(e) && !isMachine(e)) };
    const db = await onboardWith(lacking);
    const swaps = await equipmentSwaps(db);
    expect(swaps.find((s) => s.from === 'leg_press')).toMatchObject({ missing: ['m_leg_press'] });
    expect(swaps.find((s) => s.from === 'curl')).toMatchObject({ missing: ['dumbbell'] });
    const restored = await restoreEquipmentSwap(db, 'leg_press', day(1));
    // Machines are specific now: "I have this" adds the leg press (and what it makes possible), not every machine.
    expect(restored).toContain('leg_press');
    expect((await getProfile(db))!.equipment!.available).toContain('m_leg_press');
    expect((await getProfile(db))!.equipment!.available).not.toContain('m_leg_ext');
    const ids = await planned(db);
    expect(ids.has('leg_press')).toBe(true);
    expect(ids.has('leg_ext')).toBe(false); // still no leg extension machine: still swapped and explained
    expect((await equipmentSwaps(db)).map((s) => s.from)).toContain('leg_ext');
    expect(ids.has('curl')).toBe(false); // dumbbells still missing: still swapped and still explained
    expect((await equipmentSwaps(db)).map((s) => s.from)).toContain('curl');
    // Restored accessories get accessory reps, not the substitute's main-lift reps.
    const lp = (await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises).find((e) => e.exerciseId === 'leg_press')!;
    expect(lp.scheme).toBe('dp');
    expect(lp.reasons.some((r) => r.startsWith('Equipment swap'))).toBe(false);
  });

  it('bug 2: barbell loads are never below the empty bar on the no-baseline / calibration path', async () => {
    const imp = readIronLedger(ironLedgerFixture, day(0));
    for (const eq of [{ ...DEFAULT_EQUIPMENT }, { ...DEFAULT_EQUIPMENT, barWeight: 15 }]) {
      const fresh = await onboardWith(eq);
      const withImport = await onboardWith(eq, recentBest(imp, baselineLifts(eq)));
      await applyIronLedger(withImport, imp, '2027-01-01T00:00:00.001Z');
      for (const db of [fresh, withImport]) {
        const meso = (await getActiveMeso(db))!;
        const rx = Object.values(await prescribeCycle(db, meso, day(1))).flat();
        for (const p of rx.filter((x) => getExercise(x.exerciseId).loadType === 'barbell')) {
          expect(p.load, `${p.exerciseId} with a ${eq.barWeight} kg bar`).toBeGreaterThanOrEqual(eq.barWeight);
        }
      }
    }
  });

  it('bug 4: a swap never carries the load of a different exercise', async () => {
    const db = await setup(24);
    const now = day(1);
    await db.lifts.put({ ...initLiftState('leg_press', 'main', { load: 200, reps: 10, rir: 2 }, now), updatedAt: now });
    const squat = (await db.lifts.get('squat'))!;
    const pe = { exerciseId: 'leg_press', scheme: 'dp' as const, sets: 3, repMin: 8, repMax: 13, targetRir: 2, reasons: [] };
    const rx = await prescribeSwap(db, pe, 'squat', { now });
    expect(rx.load).toBeLessThan(200 * 0.5);
    expect(rx.load).toBeLessThanOrEqual(Math.max(squat.workingLoad, squat.e1rm ?? 0) * 1.075 + 1e-9);
    // Equipment substitution at plan time uses the substitute's own lift state too.
    const lacking = { ...DEFAULT_EQUIPMENT, available: DEFAULT_EQUIPMENT.available.filter((e) => !isMachine(e)) };
    const db2 = await onboardWith(lacking, { squat: { load: 80, reps: 5, rir: 2 } });
    await db2.lifts.put({ ...initLiftState('leg_press', 'main', { load: 200, reps: 10, rir: 2 }, day(0)), updatedAt: day(0) });
    const meso = (await getActiveMeso(db2))!;
    expect(meso.substitutions!.leg_press).toBeDefined();
    const all = Object.values(await prescribeCycle(db2, meso, day(1))).flat();
    for (const p of all.filter((x) => x.exerciseId === meso.substitutions!.leg_press)) expect(p.load).toBeLessThan(120);
  });
});

describe('equipment variants and the user\'s usual exercises (bug 1 follow-up)', () => {
  const onboardWith = async (equipment: EquipmentProfile, preferred?: string[]) => {
    const db = freshDb();
    await saveSettings(db, { sessionMinutes: 120 }); // which exercises, not the session-length trim
    await onboard(db, { experienceMonths: 24, goals: { hyp: 0.6, str: 0.4 }, daysPerWeek: 4, baselines: {}, now: day(0), mesoId: 'm1', equipment, preferred });
    return db;
  };
  const ids = async (db: LiftCycleDB) => new Set((await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)));

  it('lateral raise with cables only becomes cable lateral raise (same movement first)', async () => {
    const cablesOnly = { ...HOME_DEFAULT, gymType: 'custom' as const, available: ['barbell', 'rack', 'flat_bench', 'cable', 'pullup_bar', 'bodyweight'] as EquipmentProfile['available'] };
    expect(substitute('lateral_raise', cablesOnly)).toBe('cable_lateral');
    expect(substitute('curl', cablesOnly)).toBe('cable_curl');
    expect(substitute('leg_curl', cablesOnly)).toBe('cable_leg_curl');
    expect(substitute('leg_ext', cablesOnly)).toBe('cable_leg_ext');
    const db = await onboardWith(cablesOnly);
    const plan = await ids(db);
    expect(plan.has('cable_lateral')).toBe(true);
    expect(plan.has('face_pull') && !plan.has('cable_lateral')).toBe(false);
    expect((await getActiveMeso(db))!.substitutions!.lateral_raise).toBe('cable_lateral');
    // The note names what is missing.
    expect((await equipmentSwaps(db)).find((s) => s.from === 'lateral_raise')!.missing).toEqual(['dumbbell']);
  });

  it('imported cable lateral raise history keeps that variant, even with dumbbells available', async () => {
    const imp = readIronLedger(ironLedgerFixture, day(0));
    expect(imp.preview.mapped.find((m) => m.name === 'Cable lateral raise')!.id).toBe('cable_lateral');
    const db = await onboardWith({ ...DEFAULT_EQUIPMENT }, imp.preview.mapped.map((m) => m.id));
    const plan = await ids(db);
    expect(plan.has('cable_lateral')).toBe(true);
    expect(plan.has('lateral_raise')).toBe(false);
    const pe = (await getActiveMeso(db))!.sessions.flatMap((s) => s.exercises).find((e) => e.exerciseId === 'cable_lateral')!;
    expect(pe.reasons).toContain('Your usual variant of Lateral Raise');
    expect((await getActiveMeso(db))!.substitutions).toEqual({}); // not an equipment swap
  });

  it('a manual home-gym profile with machines and cables gets no swaps', async () => {
    const manual = { ...HOME_DEFAULT, available: [...HOME_DEFAULT.available, 'adj_bench', 'cable', ...MACHINES, 'pullup_bar'] as EquipmentProfile['available'] };
    const db = await onboardWith(manual);
    expect((await getProfile(db))!.equipment!.available).toEqual(expect.arrayContaining(['dumbbell', 'm_leg_press', 'cable']));
    expect((await getActiveMeso(db))!.substitutions).toEqual({});
    const plan = await ids(db);
    for (const id of ['leg_press', 'leg_ext', 'leg_curl', 'calf_raise', 'curl', 'cable_fly', 'db_ohp', 'lateral_raise']) expect(plan.has(id), id).toBe(true);
  });
});

describe('FitRPG import conflicts: older exports never overwrite newer data', () => {
  type S = { exercise: string; load_kg: number; reps: number; rir?: number };
  const exportOf = (exported: string, updated: string | null, sets: S[], more: Record<string, unknown> = {}) => JSON.stringify({
    app: 'Iron Ledger', exported, docs: {
      'sessions/2026-04-06_LowerA': { date: '2026-04-06', session: 'Lower A', sets, ...(updated ? { updated } : {}) },
      ...more,
    },
  });
  const squat = (load: number, reps: number[]) => reps.map((r) => ({ exercise: 'Barbell squat', load_kg: load, reps: r, rir: 2 }));
  const OLD = exportOf('2026-04-07T00:00:00.000Z', '2026-04-06T09:00:00.000Z', squat(100, [5, 5]));
  const NEW = exportOf('2026-04-20T00:00:00.000Z', '2026-04-06T19:00:00.000Z', [...squat(100, [5, 6]), { exercise: 'Cable crunch', load_kg: 30, reps: 15 }]);
  const ID = 'il:sessions/2026-04-06_LowerA';
  const importText = async (db: LiftCycleDB, text: string, now: string) => {
    const imp = readIronLedger(text, now);
    const counts = await previewIronLedgerAgainst(db, imp);
    await applyIronLedger(db, imp, now);
    return counts;
  };

  it('importing an older export after a newer one changes nothing (skipped as older)', async () => {
    const db = await setup(24);
    await importText(db, NEW, day(1));
    const before = await readSnapshot(db);
    const counts = await importText(db, OLD, day(2));
    expect(counts).toEqual({ added: 0, updated: 0, unchanged: 0, skippedOlder: 1 });
    const after = await readSnapshot(db);
    expect(after.logs.find((l) => l.id === ID)).toEqual(before.logs.find((l) => l.id === ID));
    expect(after.logs.find((l) => l.id === ID)!.sets.map((s) => s.reps)).toEqual([5, 6, 15]);
  });

  it('importing a newer export after an older one updates the session and adds its new sets', async () => {
    const db = await setup(24);
    expect(await importText(db, OLD, day(1))).toEqual({ added: 1, updated: 0, unchanged: 0, skippedOlder: 0 });
    const counts = await importText(db, NEW, day(2));
    expect(counts).toEqual({ added: 0, updated: 1, unchanged: 0, skippedOlder: 0 });
    const log = (await db.logs.get(ID))!;
    expect(log.sets.map((s) => `${s.exerciseId}:${s.reps}`)).toEqual(['squat:5', 'squat:6', 'cable_crunch:15']);
    expect(log.sourceUpdatedAt).toBe('2026-04-06T19:00:00.000Z');
    // The import cycle knows the new exercise, so replay seeds its lift.
    expect((await db.mesocycles.get('iron-ledger-history'))!.sessions[0].exercises.map((e) => e.exerciseId)).toContain('cable_crunch');
    expect(await db.lifts.get('cable_crunch')).toBeTruthy();
  });

  it('importing the same file twice changes nothing', async () => {
    const db = await setup(24);
    await importText(db, NEW, day(1));
    const before = await readSnapshot(db);
    expect(await importText(db, NEW, day(2))).toEqual({ added: 0, updated: 0, unchanged: 1, skippedOlder: 0 });
    const after = await readSnapshot(db);
    expect(after.logs).toEqual(before.logs);
    expect(after.mesocycles).toEqual(before.mesocycles);
  });

  it('a newer file that adds sets adds them; exercises it lacks are kept', async () => {
    const db = await setup(24);
    await importText(db, exportOf('2026-04-07T00:00:00.000Z', '2026-04-06T09:00:00.000Z', [...squat(100, [5, 5]), { exercise: 'Romanian deadlift', load_kg: 80, reps: 8 }]), day(1));
    await importText(db, exportOf('2026-04-20T00:00:00.000Z', '2026-04-06T19:00:00.000Z', [...squat(100, [5, 5, 5]), { exercise: 'Cable crunch', load_kg: 30, reps: 15 }]), day(2));
    const log = (await db.logs.get(ID))!;
    expect(log.sets.filter((s) => s.exerciseId === 'squat')).toHaveLength(3);
    expect(log.sets.filter((s) => s.exerciseId === 'cable_crunch')).toHaveLength(1);
    expect(log.sets.filter((s) => s.exerciseId === 'rdl')).toHaveLength(1); // not in the newer source: kept
    expect((await readSnapshot(db)).logs.filter((l) => l.id === ID)).toHaveLength(1); // no duplicate
  });

  it('a set deleted in FitRPG: a newer export replaces that exercise\'s sets (no shifted, stale set)', async () => {
    const db = await setup(24);
    const loads = (xs: number[]) => xs.map((kg) => ({ exercise: 'Barbell squat', load_kg: kg, reps: 5, rir: 2 }));
    const older = exportOf('2026-04-07T00:00:00.000Z', '2026-04-06T09:00:00.000Z', loads([100, 105, 110]));
    await importText(db, older, day(1));
    // The 105 set was deleted in FitRPG afterwards.
    const counts = await importText(db, exportOf('2026-04-20T00:00:00.000Z', '2026-04-06T19:00:00.000Z', loads([100, 110])), day(2));
    expect(counts.updated).toBe(1);
    expect((await db.logs.get(ID))!.sets.map((s) => s.load)).toEqual([100, 110]); // not [100, 110, 110]
    // Re-importing the older export afterwards removes nothing and changes nothing.
    expect((await importText(db, older, day(3))).skippedOlder).toBe(1);
    expect((await db.logs.get(ID))!.sets.map((s) => s.load)).toEqual([100, 110]);
  });

  it('without per-doc `updated`, the export time decides', async () => {
    const db = await setup(24);
    await importText(db, exportOf('2026-05-01T00:00:00.000Z', null, squat(100, [6, 6])), day(1));
    const counts = await importText(db, exportOf('2026-04-01T00:00:00.000Z', null, squat(100, [3, 3])), day(2));
    expect(counts.skippedOlder).toBe(1);
    expect((await db.logs.get(ID))!.sets.map((s) => s.reps)).toEqual([6, 6]);
  });
});

describe('weakness-first first cycle', () => {
  // Six weeks of FitRPG history: plenty of back, legs and shoulders; little chest, triceps and calves.
  const laggingHistory = () => {
    const docs: Record<string, unknown> = {};
    for (let w = 0; w < 6; w++) {
      // Loads climb ~2.5% a week so nothing reads as a stall; only volume differs.
      const s = (exercise: string, load: number, n: number, reps = 10) => Array.from({ length: n }, (_, i) => ({ exercise, set: i + 1, load_kg: Math.round(load * (1 + 0.025 * w) * 2) / 2, reps, rir: 2 }));
      const d = (k: number) => new Date(Date.UTC(2026, 9, 5 + w * 7 + k)).toISOString().slice(0, 10);
      docs[`sessions/${d(0)}_Pull`] = { date: d(0), session: 'Pull', sets: [...s('Bent over row', 80, 4, 8), ...s('Lat pulldown', 60, 4), ...s('Seated cable row', 55, 4), ...s('Dumbbell curl', 14, 4), ...s('Face pull', 25, 4)] };
      docs[`sessions/${d(1)}_Legs`] = { date: d(1), session: 'Legs', sets: [...s('Barbell squat', 100, 4, 6), ...s('Romanian deadlift', 90, 4, 8), ...s('Leg press', 160, 4), ...s('Leg curl', 45, 4), ...s('Leg extension', 50, 4), ...s('Hip thrust', 100, 4), ...s('Standing calf raise', 60, 2)] };
      docs[`sessions/${d(3)}_Upper`] = { date: d(3), session: 'Upper', sets: [...s('Overhead press', 50, 4, 6), ...s('Lateral raise', 10, 4), ...s('Bench press', 70, 3, 6), ...s('Triceps pushdown', 25, 2), ...s('Lat pulldown', 60, 4), ...s('Hammer curl', 14, 3)] };
      docs[`sessions/${d(4)}_Lower`] = { date: d(4), session: 'Lower', sets: [...s('Deadlift', 140, 3, 5), ...s('Barbell squat', 90, 3, 8), ...s('Leg curl', 45, 4), ...s('Hip thrust', 100, 4)] };
    }
    return JSON.stringify({ app: 'Iron Ledger', exported: '2026-11-20T00:00:00.000Z', docs });
  };
  const GOALS = { hyp: 0.6, str: 0.4 };
  /** Week-1 direct sets per muscle (primary muscle of an exercise only). */
  const direct = (m: { sessions: { week: number; exercises: { exerciseId: string; sets: number }[] }[] }) => {
    const v = Object.fromEntries(ALL_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>;
    for (const s of m.sessions.filter((x) => x.week === 1)) for (const e of s.exercises) for (const x of getExercise(e.exerciseId).muscles) if (x.weight >= 1 && x.group in v) v[x.group] += e.sets;
    return v;
  };
  const onboardWith = async (priorities: MuscleGroup[], days = 4) => {
    const db = freshDb();
    // The balancer on its own: no session-length trim (that has its own tests).
    await saveSettings(db, { sessionMinutes: 120 });
    await onboard(db, { experienceMonths: 24, goals: GOALS, daysPerWeek: days, baselines: {}, now: day(0), mesoId: 'm1', priorities });
    return (await getActiveMeso(db))!;
  };

  it('detects chest, triceps and calves as lagging in imported history', () => {
    const imp = readIronLedger(laggingHistory(), day(0));
    const { priorities, weaknesses } = weaknessesFromImport(imp, GOALS);
    expect(weaknesses.length).toBeGreaterThan(0);
    expect([...priorities].sort()).toEqual(['calves', 'chest', 'triceps']);
  });

  it('the first cycle gives lagging muscles at least as much as the others, none below the floor', async () => {
    const { priorities } = weaknessesFromImport(readIronLedger(laggingHistory(), day(0)), GOALS);
    const meso = await onboardWith(priorities);
    const v = weekVolume(meso, 1);
    const [floor] = blendParams(normaliseGoals(GOALS)).setsBand;
    const others = ALL_GROUPS.filter((g) => !priorities.includes(g));
    // A priority is ahead of every other muscle, or already at its ceiling: every exercise that trains it
    // is at the per-exercise set cap at the peak week (calves: one calf raise per day, R2.4).
    const peak = Math.max(...meso.sessions.filter((s) => !s.deload).map((s) => s.week));
    const maxed = (p: string) => meso.sessions.filter((s) => s.week === peak).flatMap((s) => s.exercises)
      .filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === p && m.weight >= 1)).every((e) => e.sets >= MAX_SETS.accessory);
    for (const p of priorities) {
      expect(v[p], p).toBeGreaterThanOrEqual(floor + PRIORITY_BONUS);
      // Against other muscles' direct sets: presses spill half sets onto shoulders and triceps.
      for (const o of others) if (!maxed(p)) expect(v[p], `${p} vs ${o}`).toBeGreaterThanOrEqual(direct(meso)[o]);
    }
    for (const g of ALL_GROUPS) expect(v[g], g).toBeGreaterThanOrEqual(floor); // ramp from the floor, not below
    expect(meso.priorities).toEqual(priorities);
  });

  it('user priorities override the detected weaknesses', async () => {
    const meso = await onboardWith(['biceps']);
    const v = weekVolume(meso, 1);
    expect(meso.priorities).toEqual(['biceps']);
    for (const g of ALL_GROUPS) if (g !== 'biceps') expect(v.biceps, `biceps vs ${g}`).toBeGreaterThanOrEqual(Math.min(direct(meso)[g], blendParams(normaliseGoals(GOALS)).setsBand[1]));
    // Priorities also weight the next cycle.
    const db = freshDb();
    await onboard(db, { experienceMonths: 24, goals: GOALS, daysPerWeek: 4, baselines: {}, now: day(0), mesoId: 'm1', priorities: ['biceps'] });
    await runCycle(db, 1);
    const review = (await draftReview(db, { now: day(60), nextId: 'm2' }))!;
    expect(review.next.priorities).toEqual(['biceps']);
    expect(weekVolume(review.next, 1).biceps).toBeGreaterThanOrEqual(blendParams(normaliseGoals(GOALS)).setsBand[0] + PRIORITY_BONUS);
  });

  it('the total weekly set count stays within a sane cap', async () => {
    for (const days of [3, 4, 5, 6]) {
      const plain = generateMesocycle({ id: 'x', index: 1, goals: normaliseGoals(GOALS), daysPerWeek: days, liftTracks: {}, defaultTrack: 'main', adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: day(0) });
      const meso = await onboardWith(['chest', 'triceps', 'calves'], days);
      expect(weeklySets(meso), `${days} days`).toBeLessThanOrEqual(Math.floor(weeklySets(plain) * HARD_CAP_FACTOR));
      for (const s of meso.sessions.filter((x) => x.week === 1)) expect(s.exercises.reduce((a, e) => a + e.sets, 0), `${days} days, day ${s.day}`).toBeLessThanOrEqual(26);
    }
  });
});

describe('rebuild plan', () => {
  const sort = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
  const logTwo = async (db: LiftCycleDB) => {
    for (const d of [1, 3]) {
      const meso = (await getActiveMeso(db))!;
      const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
      const rx = await prescribeSession(db, s, { now: day(d) });
      await completeSession(db, { id: `log-${d}`, meso, session: s, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 8), now: day(d) });
    }
  };
  const rebuild = async (db: LiftCycleDB, now: string) => {
    const r = await previewRebuild(db, now);
    if (!r.ok) throw new Error(r.reason);
    await applyRebuild(db, r.preview);
    return r.preview;
  };

  it('keeps logged sessions, lift states and the place in the cycle; replaces only what is not done', async () => {
    const db = await setup(24);
    await logTwo(db);
    const before = await readSnapshot(db);
    const meso0 = (await getActiveMeso(db))!;
    const next0 = nextPlannedSession(meso0, await getLogs(db, meso0.id))!;
    await updateProfile(db, { priorities: ['biceps'] }, day(4));
    expect(await isPlanStale(db)).toBe(true);
    await rebuild(db, day(5));
    expect(await isPlanStale(db)).toBe(false);
    const after = await readSnapshot(db);
    expect(after.logs).toEqual(before.logs);
    expect(sort(after.lifts)).toEqual(sort(before.lifts));
    const meso = (await getActiveMeso(db))!;
    expect(meso.id).toBe(meso0.id);
    for (const l of before.logs) expect(meso.sessions.some((s) => s.id === l.plannedSessionId)).toBe(true); // done sessions kept
    expect(nextPlannedSession(meso, await getLogs(db, meso.id))!.week).toBe(next0.week); // same place
    expect(meso.retired!.length).toBeGreaterThan(0);
    expect(meso.rebuilds).toBe(1);
  });

  it('priorities change the volume after a rebuild', async () => {
    const db = await setup(24);
    await logTwo(db);
    await updateProfile(db, { priorities: ['biceps', 'calves'] }, day(4));
    const p = await rebuild(db, day(5));
    expect(p.after.biceps).toBeGreaterThan(p.before.biceps);
    expect(p.after.calves).toBeGreaterThan(p.before.calves);
    expect((await getActiveMeso(db))!.priorities).toEqual(['biceps', 'calves']);
  });

  it('an in-progress session blocks the rebuild', async () => {
    const db = await setup(24);
    const meso = (await getActiveMeso(db))!;
    const preview = await previewRebuild(db, day(1));
    await setMeta(db, DRAFT_KEY, { mesoId: meso.id, session: meso.sessions[0], prescriptions: [], readiness: 3, entries: [] });
    const blocked = await previewRebuild(db, day(1));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toMatch(/in progress/);
    expect(preview.ok).toBe(true);
    if (preview.ok) expect((await applyRebuild(db, preview.preview)).ok).toBe(false); // re-checked on apply
    expect((await getActiveMeso(db))!.rebuilds).toBeUndefined();
  });

  it('merge/replay still works across a rebuilt cycle (a log made elsewhere before the rebuild)', async () => {
    const a = await setup(24);
    await logTwo(a);
    const b = freshDb();
    await writeSnapshot(b, await readSnapshot(a));
    // Device B logs the next session of the old plan; device A rebuilds meanwhile.
    const mesoB = (await getActiveMeso(b))!;
    const sB = nextPlannedSession(mesoB, await getLogs(b, mesoB.id))!;
    const rx = await prescribeSession(b, sB, { now: day(6) });
    await completeSession(b, { id: 'b1', meso: mesoB, session: sB, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 62.5, 8), now: day(6) });
    await updateProfile(a, { priorities: ['chest'] }, day(5));
    await rebuild(a, day(5));
    const { result } = mergeSnapshots(await readSnapshot(a), await readSnapshot(b));
    // The rebuilt cycle wins, but B's log still replays through the retired session.
    expect(result.mesocycles.find((m) => m.id === mesoB.id)!.rebuilds).toBe(1);
    expect(result.logs.some((l) => l.id === 'b1')).toBe(true);
    expect(sort(result.lifts)).toEqual(sort((await readSnapshot(b)).lifts));
  });
});

describe('picking a session out of order', () => {
  it('doing Day 4 first leaves Days 1-3 undone and the default at Day 1', async () => {
    const db = await setup(24, 4);
    const meso = (await getActiveMeso(db))!;
    const week1 = weekChoices(meso, []);
    expect(week1.length).toBeGreaterThan(3);
    expect(pickSession(meso, [], null)!.day).toBe(1);
    const day4 = week1[3].session;
    expect(pickSession(meso, [], day4.id)!.id).toBe(day4.id);

    const rx = await prescribeSession(db, day4, { now: day(1) });
    const draft = { mesoId: meso.id, session: day4, prescriptions: rx, readiness: 3, entries: [] };
    await setMeta(db, DRAFT_KEY, draft);
    const res = await finishDraft(db, draft, { id: 'f4', sets: fixedSets(rx.map((p) => p.exerciseId), 60, 7), now: day(1) });
    expect(res.ok).toBe(true);

    const logs = await getLogs(db, meso.id);
    expect(logs.map((l) => l.plannedSessionId)).toEqual([day4.id]);
    const choices = weekChoices(meso, logs);
    expect(choices.map((c) => c.done)).toEqual(week1.map((_, i) => i === 3));
    expect(pickSession(meso, logs, null)!.day).toBe(1);
    // A stale or already-done choice falls back to the default.
    expect(pickSession(meso, logs, day4.id)!.day).toBe(1);
    // Lift states come from what was logged, so Day 1 still prescribes cleanly.
    const rx1 = await prescribeSession(db, pickSession(meso, logs, null)!, { now: day(3) });
    expect(rx1.length).toBeGreaterThan(0);
  });

  it('replay and merge are unaffected by out-of-order logs', async () => {
    const a = await setup(24, 4);
    const meso = (await getActiveMeso(a))!;
    const s = weekChoices(meso, [])[3].session;
    const rx = await prescribeSession(a, s, { now: day(1) });
    await completeSession(a, { id: 'o1', meso, session: s, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 7), now: day(1) });
    const snap = await readSnapshot(a);
    const { result } = mergeSnapshots(snap, snap);
    expect(result.logs.map((l) => l.id)).toEqual(['o1']);
    expect(result.lifts.map((l) => [l.exerciseId, l.workingLoad]).sort()).toEqual(snap.lifts.map((l) => [l.exerciseId, l.workingLoad]).sort());
  });
});

describe('rebuild follow-ups', () => {
  const logNext = async (db: LiftCycleDB, id: string, d: number) => {
    const meso = (await getActiveMeso(db))!;
    const s = nextPlannedSession(meso, await getLogs(db, meso.id))!;
    const rx = await prescribeSession(db, s, { now: day(d) });
    await completeSession(db, { id, meso, session: s, prescriptions: rx, sets: fixedSets(rx.map((p) => p.exerciseId), 60, 8), now: day(d) });
    return s;
  };
  const rebuildWith = async (db: LiftCycleDB, now: string, token?: string) => {
    const r = await previewRebuild(db, now, token);
    if (!r.ok) throw new Error(r.reason);
    await applyRebuild(db, r.preview);
    return r.preview.meso;
  };

  it('two devices rebuild the same cycle: ids never collide and every log still replays after merge', async () => {
    const a = await setup(24);
    await logNext(a, 'l1', 1);
    const b = freshDb();
    await writeSnapshot(b, await readSnapshot(a));
    await updateProfile(a, { priorities: ['chest'] }, day(2));
    await updateProfile(b, { priorities: ['calves'] }, day(2));
    const ma = await rebuildWith(a, day(3));
    const mb = await rebuildWith(b, day(3)); // same time, different device: tokens differ
    const ida = new Set(ma.sessions.map((s) => s.id));
    expect(mb.sessions.filter((s) => !s.id.startsWith('m1-w')).some((s) => ida.has(s.id))).toBe(false);
    const sa = await logNext(a, 'la', 4);
    const sb = await logNext(b, 'lb', 5);
    expect(sa.id).not.toBe(sb.id);

    const { result } = mergeSnapshots(await readSnapshot(a), await readSnapshot(b));
    const meso = result.mesocycles.find((m) => m.id === 'm1')!;
    const known = new Set([...meso.sessions, ...(meso.retired ?? [])].map((s) => s.id));
    for (const l of result.logs.filter((x) => x.mesoId === 'm1')) expect(known.has(l.plannedSessionId), l.id).toBe(true);
    // Replay used every log: each log with squat added one e1RM point after the baseline.
    const squatLogs = result.logs.filter((l) => l.sets.some((s) => s.exerciseId === 'squat')).length;
    expect(result.lifts.find((l) => l.exerciseId === 'squat')!.e1rmHistory.length).toBe(squatLogs + 1);
    // Merging again changes nothing.
    expect(mergeSnapshots(result, await readSnapshot(b)).result).toEqual(result);
  });

  it('a rebuild that shortens the cycle past its deload week still ends with a deload', async () => {
    const db = freshDb();
    await onboard(db, { experienceMonths: 36, goals: { str: 1 }, daysPerWeek: 3, baselines: { squat: { load: 100, reps: 5 } }, now: day(0), mesoId: 'm1' });
    const m0 = (await getActiveMeso(db))!;
    expect(m0.model).toBe('block');
    expect(m0.weeks).toBe(5); // accumulation: 4 weeks + deload
    // Log all four work weeks: the user is now at the deload week (5).
    let d = 1;
    for (const s of m0.sessions.filter((x) => !x.deload)) { await logNext(db, `l-${s.id}`, d); d += 2; }
    // Settings change the cycle to a shorter one (intensification: 3 work weeks + deload in week 4).
    await db.mesocycles.put({ ...(await getActiveMeso(db))!, blockPhase: 'intensification' });
    const rebuilt = await rebuildWith(db, day(d));
    const remaining = rebuilt.sessions.filter((s) => s.week >= 5);
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.every((s) => s.deload)).toBe(true);
    const last = Math.max(...rebuilt.sessions.map((s) => s.week));
    expect(rebuilt.sessions.filter((s) => s.week === last).every((s) => s.deload)).toBe(true);
    expect(rebuilt.weeks).toBe(last);
    expect(nextPlannedSession(rebuilt, await getLogs(db, 'm1'))!.deload).toBe(true);
  });
});

describe('warm-ups never count as work (data layer)', () => {
  /** Two devices doing the same sessions; one also logs warm-up and ramp sets. */
  async function twoRuns() {
    const plain = await setup(24);
    const base = await readSnapshot(plain);
    const warm = freshDb();
    await writeSnapshot(warm, base);
    const meso = (await getActiveMeso(plain))!;
    const [s1, s2] = meso.sessions;
    for (const [db, withWarm] of [[plain, false], [warm, true]] as const) {
      for (const [s, id, d] of [[s1, 'w1', 1], [s2, 'w2', 3]] as const) {
        const rx = await prescribeSession(db, s, { now: day(d) });
        const work = fixedSets(rx.map((p) => p.exerciseId), 70, 6);
        const ramp: LoggedSet[] = withWarm ? rx.flatMap((p) => [
          { exerciseId: p.exerciseId, load: 20, reps: 10, warmup: true }, { exerciseId: p.exerciseId, load: 35, reps: 8, warmup: true }, { exerciseId: p.exerciseId, load: 55, reps: 3, warmup: true },
        ]) : [];
        await completeSession(db, { id, meso, session: s, prescriptions: rx, sets: [...ramp, ...work], now: day(d) });
      }
    }
    return { plain, warm };
  }

  it('lift states are identical with and without warm-up sets', async () => {
    const { plain, warm } = await twoRuns();
    const byId = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
    expect(byId((await readSnapshot(warm)).lifts)).toEqual(byId((await readSnapshot(plain)).lifts));
  });

  it('weekly volume, last loads and PRs ignore warm-up sets', async () => {
    const { warm } = await twoRuns();
    const logs = await getLogs(warm, 'm1');
    const withWarm = logs.flatMap((l) => l.sets);
    expect(withWarm.some((s) => s.warmup)).toBe(true);
    const stripped = logs.map((l) => ({ ...l, sets: l.sets.filter((s) => !s.warmup) }));
    expect(weeklySetsByMuscle(logs, day(0), day(7))).toEqual(weeklySetsByMuscle(stripped, day(0), day(7)));
    expect(lastLoads(logs)).toEqual(lastLoads(stripped));
    expect(findPRs(stripped, logs[0].sets)).toEqual(findPRs(stripped, logs[0].sets.filter((s) => !s.warmup)));
  });

  it('a backup with warm-up data round-trips, and merge replay gives the same lift states as without', async () => {
    const { plain, warm } = await twoRuns();
    const parsed = parseBackup(JSON.stringify(toBackup(await readSnapshot(warm), day(30))));
    expect(parsed.logs.flatMap((l) => l.sets).filter((s) => s.warmup).length).toBeGreaterThan(0);
    const other = freshDb();
    await writeSnapshot(other, mergeSnapshots(await readSnapshot(other), parsed).result);
    expect((await readSnapshot(other)).logs.flatMap((l) => l.sets).filter((s) => s.warmup)).toEqual(parsed.logs.flatMap((l) => l.sets).filter((s) => s.warmup));
    // Merging the warm-up device with the plain one replays the logs: same result as the plain device alone.
    const merged = mergeSnapshots(await readSnapshot(plain), await readSnapshot(warm)).result;
    const byId = <T extends { exerciseId: string }>(xs: T[]) => [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
    expect(byId(merged.lifts)).toEqual(byId((await readSnapshot(plain)).lifts));
  });

  it('a backup without any warm-up data still loads (the v3 fixture predates warm-up sets)', () => {
    const file = parseBackup(backupV3);
    expect(file.logs.flatMap((l) => l.sets).some((s) => s.warmup)).toBe(false);
    expect(parseBackup(JSON.stringify(toBackup({ ...(file as unknown as Snapshot) }, day(1)))).logs).toHaveLength(file.logs.length);
  });

  it('the general warm-up setting defaults on, including for settings saved before it existed', async () => {
    expect(DEFAULT_SETTINGS.generalWarmup).toBe(true);
    const db = freshDb();
    await setMeta(db, SETTINGS_KEY, { units: 'lb', theme: 'dark', restDefaults: { main: 120, accessory: 60 }, sound: false, sessionMinutes: 45 });
    const s = await getSettings(db);
    expect(s.generalWarmup).toBe(true);
    expect(s.units).toBe('lb');
    await saveSettings(db, { generalWarmup: false });
    expect((await getSettings(db)).generalWarmup).toBe(false);
  });
});

describe('rep ranges: old plans and replay', () => {
  /** An active novice plan rewritten to the pre-range shape: main lifts with one fixed target (5–5, or `reps` only). */
  async function legacyDb() {
    const db = await setup(2);
    const meso = (await getActiveMeso(db))!;
    const sessions = meso.sessions.map((s) => ({
      ...s,
      exercises: s.exercises.map((e) => {
        if (e.scheme !== 'lp') return e;
        if (e.exerciseId === 'bench') {
          const { repMin: _a, repMax: _b, ...rest } = e;
          return { ...rest, reps: 5 } as unknown as typeof e; // `reps` only
        }
        return { ...e, repMin: 5, repMax: 5 };
      }),
    }));
    await db.mesocycles.put({ ...meso, sessions, engineVersion: '1.4.0' });
    return db;
  }
  /** Log every session of the cycle with a mix of in-range, top and below-range sets. */
  async function train(db: LiftCycleDB) {
    for (let i = 0; i < 8; i++) {
      const meso = (await getActiveMeso(db))!;
      const session = nextPlannedSession(meso, await getLogs(db, meso.id));
      if (!session) break;
      const rx = await prescribeSession(db, session, { now: day(1 + i * 2) });
      const reps = (p: (typeof rx)[number], k: number) => (i % 3 === 2 ? p.repMin - 1 : i % 3 === 1 ? p.repMax : Math.min(p.repMax, p.repMin + k));
      const sets = rx.flatMap((p) => Array.from({ length: p.sets }, (_, k) => ({ exerciseId: p.exerciseId, load: p.load, reps: reps(p, k), rir: p.targetRir })));
      await completeSession(db, { id: `rr-${i}`, meso, session, prescriptions: rx, sets, now: day(1 + i * 2) });
    }
  }

  it('an old plan with fixed targets prescribes a range and still prescribes loads', async () => {
    const db = await legacyDb();
    const meso = (await getActiveMeso(db))!;
    const rx = await prescribeSession(db, meso.sessions[0], { now: day(1) });
    for (const p of rx) {
      expect(p.repMax - p.repMin, p.exerciseId).toBeGreaterThanOrEqual(2);
      expect(Number.isFinite(p.load)).toBe(true);
    }
    expect(rx.find((p) => p.exerciseId === 'squat')).toMatchObject({ repMin: 3, repMax: 5 });
    expect(rx.find((p) => p.exerciseId === 'bench')).toMatchObject({ repMin: 3, repMax: 5 });
    const all = await prescribeCycle(db, meso, day(1));
    expect(Object.values(all).flat().every((p) => p.repMax > p.repMin)).toBe(true);
  });

  it('replay equals the live run, for old and new plans', async () => {
    for (const make of [legacyDb, () => setup(24), () => setup(2)]) {
      const db = await make();
      await train(db);
      const snap = await readSnapshot(db);
      const replayed = replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile);
      const strip = (xs: typeof snap.lifts) => [...xs].map(({ updatedAt: _u, ...l }) => l).sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
      expect(strip(replayed)).toEqual(strip(snap.lifts));
    }
  });

  it('an old plan survives backup export/import, merge and Rebuild plan', async () => {
    const db = await legacyDb();
    await train(db);
    const snap = await readSnapshot(db);
    // Backup round trip.
    const file = parseBackup(JSON.stringify(toBackup(snap, day(30))));
    const db2 = freshDb();
    await writeSnapshot(db2, file);
    expect(sortLifts((await readSnapshot(db2)).lifts)).toEqual(sortLifts(snap.lifts));
    // Merge with a copy that has fewer logs: replay reaches the same states.
    const partial = { ...snap, logs: snap.logs.slice(0, 2) };
    const { result } = mergeSnapshots(partial, snap);
    const strip = (xs: typeof snap.lifts) => sortLifts(xs).map(({ updatedAt: _u, ...l }) => l);
    expect(strip(result.lifts)).toEqual(strip(snap.lifts));
    // Rebuild: the remaining sessions get new-style ranges; logged ones and lift states are kept.
    const r = await previewRebuild(db, day(31));
    if (!r.ok) throw new Error(r.reason);
    await applyRebuild(db, r.preview);
    const meso = (await getActiveMeso(db))!;
    const logged = new Set((await getLogs(db, meso.id)).map((l) => l.plannedSessionId));
    for (const s of meso.sessions.filter((x) => !logged.has(x.id))) for (const e of s.exercises) expect(e.repMax - e.repMin).toBeGreaterThanOrEqual(2);
    expect(sortLifts((await readSnapshot(db)).lifts)).toEqual(sortLifts(snap.lifts));
    const after = await readSnapshot(db);
    expect(strip(replayLiftStates(after.lifts, after.logs, after.mesocycles, after.profile))).toEqual(strip(after.lifts));
  });
});

function sortLifts<T extends { exerciseId: string }>(xs: T[]): T[] {
  return [...xs].sort((x, y) => (x.exerciseId < y.exerciseId ? -1 : 1));
}

describe('small accessories catching up: replay, merge and backups', () => {
  /** Train a few sessions with every set at the top of the range and 4+ reps left (easy). */
  async function trainEasy(db: LiftCycleDB, count: number) {
    for (let i = 0; i < count; i++) {
      const meso = (await getActiveMeso(db))!;
      const session = nextPlannedSession(meso, await getLogs(db, meso.id));
      if (!session) break;
      const rx = await prescribeSession(db, session, { now: day(1 + i * 2) });
      const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: 4 })));
      await completeSession(db, { id: `easy-${i}`, meso, session, prescriptions: rx, sets, now: day(1 + i * 2) });
    }
  }
  const strip = (xs: Snapshot['lifts']) => sortLifts(xs).map(({ updatedAt: _u, ...l }) => l);

  it('catches up live, replay equals live, and a two-device merge converges', async () => {
    const db = await setup(24);
    await trainEasy(db, 6);
    const snap = await readSnapshot(db);
    const logged = new Map<string, number[]>();
    for (const l of [...snap.logs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      for (const s of l.sets) if (!s.warmup) logged.set(s.exerciseId, [...(logged.get(s.exerciseId) ?? []).filter((x) => x !== s.load), s.load]);
    }
    // Easy sets move loads by more than the old 5% cap (no % cap: the user's reps and RIR lead).
    const jumps = [...logged].flatMap(([id, loads]) => loads.slice(1).map((l, k) => ({ id, ratio: l / loads[k] })));
    expect(jumps.some((j) => j.ratio > 1.05 + 1e-9)).toBe(true);
    expect(jumps.every((j) => Number.isFinite(j.ratio) && j.ratio > 0)).toBe(true);
    // Replay equals live.
    expect(strip(replayLiftStates(snap.lifts, snap.logs, snap.mesocycles, snap.profile))).toEqual(strip(snap.lifts));
    // Merge with a device that has fewer logs: replay reaches the same states, both ways.
    const partial = { ...snap, logs: snap.logs.slice(0, 2) };
    expect(strip(mergeSnapshots(partial, snap).result.lifts)).toEqual(strip(snap.lifts));
    expect(strip(mergeSnapshots(snap, partial).result.lifts)).toEqual(strip(snap.lifts));
    // Backup round trip keeps the states (no schema change).
    const file = parseBackup(JSON.stringify(toBackup(snap, day(30))));
    const db2 = freshDb();
    await writeSnapshot(db2, file);
    expect(sortLifts((await readSnapshot(db2)).lifts)).toEqual(sortLifts(snap.lifts));
  });

  it('main lifts with easy sets rise from the sets, never past the outlier guard', async () => {
    const db = await setup(24);
    await trainEasy(db, 6);
    const snap = await readSnapshot(db);
    for (const id of ['squat', 'bench']) {
      const loads = snap.logs.sort((a, b) => (a.date < b.date ? -1 : 1)).flatMap((l) => l.sets.filter((s) => s.exerciseId === id && !s.warmup).slice(0, 1).map((s) => s.load));
      for (let k = 1; k < loads.length; k++) expect(loads[k] / loads[k - 1], id).toBeLessThanOrEqual(1.5);
      expect(loads.at(-1)!, id).toBeGreaterThan(loads[0]);
    }
  });
});
