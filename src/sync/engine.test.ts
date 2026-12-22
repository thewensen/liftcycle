import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import backupV3 from '../data/fixtures/backup-v3.json?raw';
import backupV6 from '../data/fixtures/backup-v6.json?raw';
import { parseBackup, replayLiftStates, SCHEMA_VERSION } from '../data/backup';
import type { Snapshot } from '../data/backup';
import { DRAFT_KEY, RUN_DRAFT_KEY, SETTINGS_KEY, DEFAULT_SETTINGS, writeSnapshot } from '../data/db';
import { applyRebuild, completeSession, deleteLog, deleteRun, saveRun, getActiveMeso, getLogs, nextPlannedSession, onboard, prescribeSession, previewRebuild, restoreLog, saveSettings, updateProfile } from '../data/app';
import { canonical, jsonCopy } from './canon';
import { forgetSyncState, SyncEngine } from './engine';
import { FakeServer } from './fakeServer';
import { toRecords } from './records';
import { PRE_SYNC_BACKUP_KEY, SYNC_STATE_KEY } from './state';
import { Clock, liftView, makeDevice, syncedView } from './testkit';
import type { Device } from './testkit';
import { TransportError } from './transport';
import type { PushRow, SyncTransport } from './transport';

const U = 'user-1';

function world() {
  const clock = new Clock();
  const server = new FakeServer(clock.now);
  const dev = (name: string, config = {}, user = U) => makeDevice(server, user, clock, name, config);
  return { clock, server, dev };
}

async function loadFixture(d: Device, text = backupV6) {
  const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(text);
  await writeSnapshot(d.db, snap);
  await d.db.kv.put({ key: SETTINGS_KEY, value: { ...DEFAULT_SETTINGS, theme: 'dark' } });
}

/** First sign-in on a device (preview, then combine). */
async function firstSync(d: Device) {
  const p = await d.engine.previewFirstSync();
  return { preview: p, report: await d.engine.applyFirstSync(p) };
}

async function onboardDevice(d: Device, at: string) {
  await onboard(d.db, {
    experienceMonths: 2, goals: { hyp: 1 }, daysPerWeek: 3,
    baselines: { squat: { load: 60, reps: 5 }, bench: { load: 40, reps: 5 } }, now: at, mesoId: 'm1',
  });
}

/** Do the next planned session exactly as prescribed. */
async function logNext(db: Device['db'], at: string, id: string) {
  const meso = (await getActiveMeso(db))!;
  const session = nextPlannedSession(meso, await getLogs(db, meso.id))!;
  const rx = await prescribeSession(db, session, { now: at });
  const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));
  await completeSession(db, { id, meso, session, prescriptions: rx, sets, now: at });
}

async function snap(d: Device): Promise<Required<Snapshot>> {
  return (await d.store.read()).data.snapshot;
}

const sortLifts = (s: Snapshot) => canonical([...s.lifts].sort((a, b) => (a.exerciseId < b.exerciseId ? -1 : 1)).map(liftView));
/** The replay invariant: stored lift states equal a fresh replay of the device's data. */
async function expectReplayed(d: Device) {
  const s = await snap(d);
  expect(sortLifts({ ...s, lifts: replayLiftStates(s.lifts, s.logs, s.mesocycles, s.profile) })).toBe(sortLifts(s));
}

describe('first sign-in', () => {
  it('uploads a device with data to an empty cloud, then restores it on a new phone (real v6 data)', async () => {
    const { server, dev } = world();
    const a = dev('A');
    await loadFixture(a);
    const before = await snap(a);
    const { preview, report } = await firstSync(a);
    expect(preview.mode).toBe('upload');
    expect(preview.toCloud.added).toBe(toRecords((await a.store.read()).data).filter((r) => r.kind !== 'lift').length);
    expect(preview.toDevice).toMatchObject({ added: 0, updated: 0, unchanged: 0 });
    expect(report.status).toBe('synced');
    expect(server.rowsOf(U)).toHaveLength(toRecords((await a.store.read()).data).length);
    expect(server.rowsOf(U).every((r) => r.v === SCHEMA_VERSION)).toBe(true);
    // Nothing on the device was lost or rewritten apart from replayed lift states.
    const after = await snap(a);
    expect(canonical({ ...after, lifts: [] })).toBe(canonical({ ...before, lifts: [] }));
    expect(await a.db.kv.get(PRE_SYNC_BACKUP_KEY)).toBeTruthy();

    const b = dev('B');
    const p2 = await b.engine.previewFirstSync();
    expect(p2.mode).toBe('download');
    expect(p2.toDevice.added).toBe(preview.toCloud.added);
    expect((await b.engine.applyFirstSync(p2)).status).toBe('synced');
    expect(await syncedView(b.store)).toBe(await syncedView(a.store));
    // Device-local settings stay per device.
    expect((await b.db.kv.get(SETTINGS_KEY))?.value).not.toHaveProperty('theme', 'dark');
    await expectReplayed(b);
    // A second sync on either side changes nothing and pushes nothing.
    expect(await a.engine.sync()).toMatchObject({ status: 'synced', pushed: 0, pulled: 0 });
    expect(await b.engine.sync()).toMatchObject({ status: 'synced', pushed: 0, pulled: 0 });
  });

  it('merges two devices that both have data, with a preview, and deletes nothing on either side', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    await loadFixture(a);
    await firstSync(a);
    // The account later deletes a run (tombstone in the cloud) and edits another.
    await deleteRun(a.db, 'run-free');
    const wed = (await a.db.runs.get('run-wed'))!;
    await a.db.runs.put({ ...wed, notes: 'edited in the cloud', updatedAt: clock.tick() });
    expect((await a.engine.sync()).status).toBe('synced');

    // Another phone has the same history from a file, plus its own new run, and an older copy of run-wed.
    const b = dev('B');
    await loadFixture(b);
    await b.db.runs.put({ ...wed, id: 'run-b', date: clock.tick(), updatedAt: clock.now() });
    const { preview, report } = await firstSync(b);
    expect(preview.mode).toBe('merge');
    expect(preview.toDevice).toMatchObject({ added: 0, updated: 1 }); // run-wed
    expect(preview.toCloud.added).toBe(2); // run-b, and run-free (deleted in the cloud, kept)
    expect(preview.toCloud.updated).toBe(0);
    expect(report.status).toBe('synced');
    const runs = (await b.db.runs.toArray()).map((r) => r.id).sort();
    expect(runs).toEqual(['ride-fri', 'run-b', 'run-free', 'run-wed', 'walk-thu']);
    expect((await b.db.runs.get('run-wed'))!.notes).toBe('edited in the cloud');
    // The run the cloud had deleted is back in the cloud, not deleted on the phone.
    expect(server.rowsOf(U).find((r) => r.id === 'run-free')).toMatchObject({ deleted: false });
    await a.engine.sync();
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('does nothing until asked when the device last synced with another account', async () => {
    const { dev } = world();
    const a = dev('A');
    await loadFixture(a);
    await firstSync(a);
    // Same database, signed in as a different account.
    const a2 = new SyncEngine({ store: a.store, transport: new FakeServer().transportFor('user-2'), userId: 'user-2', now: () => '2027-03-01T00:00:00.000Z' });
    expect((await a2.sync()).status).toBe('account-mismatch');
    expect((await dev('fresh').engine.sync()).status).toBe('needs-first-sync');
  });
});

describe('sign in anywhere', () => {
  it('a phone that went through set-up again gets the real plan back, and so does everyone else', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await saveSettings(a.db, { units: 'lb' });
    await logNext(a.db, clock.tick(86_400_000), 'a1');
    await logNext(a.db, clock.tick(86_400_000), 'a2');
    const b = dev('B');
    await onboard(b.db, { experienceMonths: 2, goals: { str: 1 }, daysPerWeek: 2, baselines: {}, now: clock.tick(), mesoId: 'fresh' });
    await saveSettings(b.db, { units: 'kg' });
    // Either order: here the untouched plan even reached the account first.
    await firstSync(b);
    expect((await firstSync(a)).report.status).toBe('synced');
    await b.engine.sync();
    for (const d of [a, b]) {
      expect((await getActiveMeso(d.db))!.id).toBe('m1');
      expect((await snap(d)).profile!.daysPerWeek).toBe(3);
      expect((await getLogs(d.db, 'm1')).map((l) => l.id).sort()).toEqual(['a1', 'a2']);
      await expectReplayed(d);
    }
    expect(await syncedView(b.store)).toBe(await syncedView(a.store));
    const c = dev('C');
    await firstSync(c);
    expect(await syncedView(c.store)).toBe(await syncedView(a.store));
    expect(server.rowsOf(U).some((r) => r.deleted)).toBe(false);
  });

  it('settings come from the account when it holds the plan', async () => {
    const { clock, dev } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await saveSettings(a.db, { units: 'lb' });
    await logNext(a.db, clock.tick(86_400_000), 'a1');
    await firstSync(a);
    const b = dev('B');
    await onboard(b.db, { experienceMonths: 2, goals: { str: 1 }, daysPerWeek: 2, baselines: {}, now: clock.tick(), mesoId: 'fresh' });
    await saveSettings(b.db, { units: 'kg', theme: 'dark' });
    await firstSync(b);
    expect((await b.db.kv.get(SETTINGS_KEY))!.value).toMatchObject({ units: 'lb', theme: 'dark' });
  });

  it('another account swaps in only when the first one is fully saved', async () => {
    const { clock, server, dev } = world();
    const other = dev('O', {}, 'user-2');
    await onboard(other.db, { experienceMonths: 2, goals: { hyp: 1 }, daysPerWeek: 2, baselines: {}, now: clock.now(), mesoId: 'theirs' });
    await firstSync(other);
    const a = dev('A');
    await onboardDevice(a, clock.tick());
    await firstSync(a);
    const before = canonical(server.rowsOf(U));
    const as2 = new SyncEngine({ store: a.store, transport: server.transportFor('user-2'), userId: 'user-2', now: clock.now, config: { minIntervalMs: 0 } });

    await logNext(a.db, clock.tick(86_400_000), 'unsaved');
    const kept = await syncedView(a.store);
    expect((await as2.applyFirstSync(await as2.previewFirstSync(), { replaceLocal: true })).status).toBe('account-mismatch');
    expect(await syncedView(a.store)).toBe(kept);

    await a.engine.sync();
    const saved = canonical(server.rowsOf(U));
    expect(saved).not.toBe(before);
    expect((await as2.applyFirstSync(await as2.previewFirstSync(), { replaceLocal: true })).status).toBe('synced');
    expect(await syncedView(a.store)).toBe(await syncedView(other.store));
    expect(canonical(server.rowsOf(U))).toBe(saved); // the first account is untouched
    expect(canonical(server.rowsOf('user-2'))).not.toContain('unsaved');
    // And back again: everything is there.
    expect((await a.engine.applyFirstSync(await a.engine.previewFirstSync(), { replaceLocal: true })).status).toBe('synced');
    expect((await getLogs(a.db, 'm1')).map((l) => l.id)).toEqual(['unsaved']);
  });
});

describe('two devices', () => {
  async function pair() {
    const w = world();
    const a = w.dev('A');
    const b = w.dev('B');
    await onboardDevice(a, w.clock.now());
    await logNext(a.db, w.clock.tick(86400000), 'a1');
    const liveLifts = sortLifts(await snap(a));
    await firstSync(a);
    await firstSync(b);
    return { ...w, a, b, liveLifts };
  }

  it('a restored device replays to exactly the lift states the logging device computed live', async () => {
    const { a, b, liveLifts } = await pair();
    expect(sortLifts(await snap(b))).toBe(liveLifts);
    expect(sortLifts(await snap(a))).toBe(liveLifts);
  });

  it('converge when both log sessions offline, including a late log dated before the other device\'s', async () => {
    const { clock, a, b, dev } = await pair();
    a.transport.online = false;
    b.transport.online = false;
    const d1 = clock.tick(86400000);
    await logNext(b.db, d1, 'b-late'); // logged first, synced last
    await logNext(a.db, clock.tick(86400000), 'a2');
    expect((await a.engine.sync()).status).toBe('offline');
    a.transport.online = true;
    b.transport.online = true;
    clock.tick(86400000);
    expect((await a.engine.sync()).status).toBe('synced');
    expect((await b.engine.sync()).status).toBe('synced');
    expect((await a.engine.sync()).status).toBe('synced');
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
    expect((await snap(a)).logs.map((l) => l.id).sort()).toEqual(['a1', 'a2', 'b-late']);
    await expectReplayed(a);
    // A third device restoring from the cloud replays to the same lift states.
    const c = dev('C');
    await firstSync(c);
    expect(sortLifts(await snap(c))).toBe(sortLifts(await snap(a)));
  });

  it('two devices first meeting the same exercise offline replay like one device doing both sessions', async () => {
    const { clock, a, b } = await pair();
    a.transport.online = false;
    b.transport.online = false;
    await logNext(b.db, clock.tick(86400000), 'b2'); // B meets the session-2 exercises first
    await logNext(a.db, clock.tick(86400000), 'a2'); // A meets them a day later, without B's log
    a.transport.online = true;
    b.transport.online = true;
    for (const d of [a, b, a, b]) await d.engine.sync();
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));

    // One device training the same sets on the same days.
    const merged = await snap(a);
    const one = makeDevice(new FakeServer(), 'solo', new Clock(), 'solo');
    await onboardDevice(one, '2027-03-01T00:00:00.000Z');
    const atOnboarding = new Set((await one.db.lifts.toArray()).map((l) => l.exerciseId));
    const meso = (await getActiveMeso(one.db))!;
    for (const log of [...merged.logs].sort((x, y) => (x.date < y.date ? -1 : 1))) {
      const session = meso.sessions.find((x) => x.id === log.plannedSessionId)!;
      const rx = await prescribeSession(one.db, session, { now: log.date });
      await completeSession(one.db, { id: log.id, meso, session, prescriptions: rx, sets: log.sets, now: log.date });
    }
    expect(sortLifts(merged)).toBe(sortLifts(await snap(one)));
    // The new exercises start at B's first session and count both sessions.
    const s2 = meso.sessions.find((x) => x.id === merged.logs.find((l) => l.id === 'b2')!.plannedSessionId)!;
    const fresh = s2.exercises.map((e) => e.exerciseId).filter((id) => !atOnboarding.has(id) && !meso.sessions[0].exercises.some((e) => e.exerciseId === id));
    expect(fresh.length).toBeGreaterThan(0);
    for (const id of fresh) {
      const l = merged.lifts.find((x) => x.exerciseId === id)!;
      expect(l.origin!.at).toBe(merged.logs.find((x) => x.id === 'b2')!.date);
      expect(l.outcomes).toHaveLength(2);
    }
  });

  it('both edit the same plan offline: the newest edit wins everywhere, nothing else is lost', async () => {
    const { clock, a, b } = await pair();
    const m = (await a.db.mesocycles.get('m1'))!;
    await a.db.mesocycles.put({ ...m, adjustments: { ...m.adjustments, added: ['lateral_raise'] }, updatedAt: clock.tick() });
    await b.db.mesocycles.put({ ...m, adjustments: { ...m.adjustments, added: ['face_pull'] }, updatedAt: clock.tick() });
    await updateProfile(a.db, { bodyweight: 80 }, clock.tick());
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) {
      expect((await d.db.mesocycles.get('m1'))!.adjustments.added).toEqual(['face_pull']);
      expect((await d.db.kv.get('profile'))!.value).toMatchObject({ bodyweight: 80 });
    }
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('both rebuild the same cycle offline: ids never collide and logs on the losing plan still replay', async () => {
    const { clock, a, b } = await pair();
    const pa = await previewRebuild(a.db, clock.tick(), 'tokA');
    const pb = await previewRebuild(b.db, clock.tick(), 'tokB');
    if (!pa.ok || !pb.ok) throw new Error('rebuild refused');
    await applyRebuild(a.db, pa.preview);
    await applyRebuild(b.db, pb.preview);
    const aIds = pa.preview.meso.sessions.map((s) => s.id);
    const bIds = pb.preview.meso.sessions.map((s) => s.id);
    expect(aIds.filter((id) => id.includes('-r1-') && bIds.includes(id))).toEqual([]);
    // A logs a session of its own rebuilt plan, which will lose (B rebuilt later).
    await logNext(a.db, clock.tick(86400000), 'a-on-rebuilt');
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
    const m = (await b.db.mesocycles.get('m1'))!;
    expect(m.sessions.map((s) => s.id)).toEqual(bIds);
    const logged = (await b.db.logs.get('a-on-rebuilt'))!;
    expect(m.retired!.some((s) => s.id === logged.plannedSessionId)).toBe(true);
    await expectReplayed(b);
  });

  it('deletes propagate as tombstones, and an undo after the delete synced is not lost', async () => {
    const { clock, a, b, server } = await pair();
    const removed = (await deleteLog(a.db, 'a1', clock.tick()))!;
    await a.engine.sync();
    expect(server.rowsOf(U).find((r) => r.id === 'a1')).toMatchObject({ deleted: true, data: null });
    await b.engine.sync();
    expect(await b.db.logs.get('a1')).toBeUndefined();
    await expectReplayed(b);
    // Undo on A after the delete reached the cloud: restoreLog puts back the record as it was (its
    // updatedAt is older than the tombstone). The log comes back everywhere.
    await restoreLog(a.db, removed, clock.tick());
    await a.engine.sync();
    await a.engine.sync(); // the overlap re-read of the tombstone does not delete it again
    expect(await a.db.logs.get('a1')).toBeTruthy();
    await b.engine.sync();
    expect(await b.db.logs.get('a1')).toBeTruthy();
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('a delete made offline keeps its own time: a later edit elsewhere wins, an earlier one loses', async () => {
    const { clock, a, b } = await pair();
    await logNext(a.db, clock.tick(86400000), 'a2');
    await a.engine.sync();
    await b.engine.sync();
    a.transport.online = false;
    await deleteLog(a.db, 'a1', clock.tick());
    await deleteLog(a.db, 'a2', clock.tick());
    expect((await a.engine.sync()).status).toBe('offline'); // notes the delete times
    const edit = async (id: string) => { const l = (await b.db.logs.get(id))!; await b.db.logs.put({ ...l, readiness: 5, updatedAt: clock.tick() }); };
    await edit('a1'); // after the deletes: wins
    await b.engine.sync();
    a.transport.online = true;
    clock.tick(86400000);
    await a.engine.sync();
    await b.engine.sync();
    expect((await a.db.logs.get('a1'))!.readiness).toBe(5);
    expect(await a.db.logs.get('a2')).toBeUndefined();
    expect(await b.db.logs.get('a2')).toBeUndefined();
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('a delete not yet pushed is not undone by pulling an older edit', async () => {
    const { clock, a, b } = await pair();
    const l = (await b.db.logs.get('a1'))!;
    await b.db.logs.put({ ...l, readiness: 2, updatedAt: clock.tick() });
    await b.engine.sync();
    await deleteLog(a.db, 'a1', clock.tick()); // newer than B's edit, not pushed yet
    await a.engine.sync(); // pulls B's edit first, then pushes the delete
    expect(await a.db.logs.get('a1')).toBeUndefined();
    await b.engine.sync();
    expect(await b.db.logs.get('a1')).toBeUndefined();
  });

  it('settings sync (not theme or sounds), newest change wins', async () => {
    const { a, b } = await pair();
    await saveSettings(a.db, { units: 'lb', theme: 'dark', sound: false });
    await a.engine.sync();
    await b.engine.sync();
    const s = (await b.db.kv.get(SETTINGS_KEY))!.value as Record<string, unknown>;
    expect(s.units).toBe('lb');
    expect(s.theme).not.toBe('dark');
    expect(s.sound).not.toBe(false);
  });
});

describe('session in progress', () => {
  it('does not apply pulled changes during a session; applies them after, keeping the draft', async () => {
    const { clock, dev } = world();
    const a = dev('A');
    const b = dev('B');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    await firstSync(b);
    await logNext(a.db, clock.tick(86400000), 'a1');
    await updateProfile(a.db, { bodyweight: 90 }, clock.tick());
    await a.engine.sync();
    const draft = { mesoId: 'm1', session: { id: 'x' }, sets: [] };
    await b.db.kv.put({ key: DRAFT_KEY, value: draft });
    const r = await b.engine.sync();
    expect(r.status).toBe('deferred');
    expect(await b.db.logs.get('a1')).toBeUndefined();
    expect((await b.db.kv.get(DRAFT_KEY))!.value).toEqual(draft);
    await b.db.kv.delete(DRAFT_KEY);
    expect((await b.engine.sync()).status).toBe('synced');
    expect(await b.db.logs.get('a1')).toBeTruthy();
    // A run in progress counts too.
    await b.db.kv.put({ key: RUN_DRAFT_KEY, value: { id: 'r' } });
    expect((await b.engine.sync()).status).toBe('deferred');
  });
});

describe('push outcomes', () => {
  it('retries a batch whose response was lost, without duplicates (idempotent)', async () => {
    const { server, dev } = world();
    const a = dev('A');
    await loadFixture(a);
    server.faults.push({ on: 'push', afterCommit: true, error: new TransportError('retry') });
    const { report } = await firstSync(a);
    expect(report.status).toBe('synced');
    expect(a.sleeps).toHaveLength(1);
    expect(server.rowsOf(U)).toHaveLength(toRecords((await a.store.read()).data).length);
    expect(await a.engine.sync()).toMatchObject({ status: 'synced', pushed: 0 });
  });

  it('keeps progress when a later batch fails, and finishes on the next sync', async () => {
    const { server, dev } = world();
    const a = dev('A', { batchSize: 5 });
    await loadFixture(a);
    server.faults.push({ on: 'push', after: 1, error: new TransportError('offline') });
    const { report } = await firstSync(a);
    expect(report.status).toBe('offline');
    expect(report.pushed).toBe(5);
    expect(server.rowsOf(U)).toHaveLength(5);
    const r2 = await a.engine.sync();
    expect(r2.status).toBe('synced');
    expect(server.rowsOf(U)).toHaveLength(toRecords((await a.store.read()).data).length);
  });

  it('backs off exponentially and reports an error when retries run out', async () => {
    const { server, dev, clock } = world();
    const a = dev('A');
    await loadFixture(a);
    await firstSync(a);
    await updateProfile(a.db, { bodyweight: 70 }, clock.tick());
    for (let i = 0; i < 4; i++) server.faults.push({ on: 'push', error: new TransportError('retry') });
    expect((await a.engine.sync()).status).toBe('error');
    expect(a.sleeps).toEqual([1500, 3000, 6000]);
    expect((await a.engine.sync()).status).toBe('synced');
    expect(server.rowsOf(U).find((r) => r.kind === 'profile')!.data).toMatchObject({ bodyweight: 70 });
  });

  it('isolates a row the server refuses outright and pushes the rest', async () => {
    const { server, clock } = world();
    const base = server.transportFor(U);
    const transport: SyncTransport = {
      push: async (rows: PushRow[]) => {
        if (rows.some((r) => r.id === 'run-free')) throw new TransportError('rejected');
        return base.push(rows);
      },
      pullSince: (s, l) => base.pullSince(s, l),
    };
    const a = makeDevice(server, U, clock, 'A');
    const engine = new SyncEngine({ store: a.store, transport, userId: U, now: clock.now, config: { minIntervalMs: 0 } });
    await loadFixture(a);
    const p = await engine.previewFirstSync();
    const r = await engine.applyFirstSync(p);
    expect(r.issues).toEqual([{ kind: 'invalid', keys: ['run/run-free'] }]);
    expect(r.status).toBe('pending');
    expect(server.rowsOf(U).map((x) => x.id)).not.toContain('run-free');
    expect(server.rowsOf(U)).toHaveLength(toRecords((await a.store.read()).data).length - 1);
  });

  it('stale: the cloud has a newer copy; pull, merge and push only what is still newer here', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    const b = dev('B');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    await firstSync(b);
    // B edits later but its push races A's: A pushes first.
    await updateProfile(a.db, { bodyweight: 81 }, clock.tick());
    await updateProfile(b.db, { daysPerWeek: 4 }, clock.tick());
    const runOnly = server.rowsOf(U).length;
    await b.engine.sync();
    await a.engine.sync(); // A's profile is older now: stale, then pulled
    expect((await a.db.kv.get('profile'))!.value).toMatchObject({ daysPerWeek: 4 });
    expect(server.rowsOf(U)).toHaveLength(runOnly);
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('shows a quota message and keeps the rows that did not fit for later', async () => {
    const { server, dev } = world();
    server.maxRowsPerUser = 10;
    const a = dev('A');
    await loadFixture(a);
    const { report } = await firstSync(a);
    expect(report.status).toBe('quota');
    const q = report.issues.find((i) => i.kind === 'quota')!;
    expect(q.keys.length).toBe(toRecords((await a.store.read()).data).length - 10);
    expect(server.rowsOf(U)).toHaveLength(10);
    server.maxRowsPerUser = 1000;
    expect((await a.engine.sync()).status).toBe('synced');
  });

  it('a device clock a year ahead: refused while wrong, then the real latest edit wins everywhere once fixed', async () => {
    const { server, dev, clock } = world();
    const a = dev('A');
    const b = dev('B');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    await firstSync(b);
    // A's clock jumps a year ahead (its app writes and its sync both use it).
    const wrong = new Clock(clock.ms + 365 * 86400_000);
    const aWrong = new SyncEngine({ store: a.store, transport: a.transport, userId: U, now: wrong.now, config: { minIntervalMs: 0 }, sleep: async () => {} });
    await updateProfile(a.db, { bodyweight: 99 }, wrong.tick());
    await saveRun(a.db, { id: 'a-run', date: wrong.now(), modality: 'incline-walk', inclinePct: 5, durationSecs: 600, structure: { warmup: 0, cooldown: 0, blocks: [] }, source: 'manual' }, wrong.now());
    const r = await aWrong.sync();
    expect(r.status).toBe('pending');
    expect(r.issues).toEqual([{ kind: 'clock', keys: expect.arrayContaining(['profile/profile', 'run/a-run']) }]);
    // Later, in real time, B makes a real edit.
    await updateProfile(b.db, { bodyweight: 70 }, clock.tick(3600_000));
    await b.engine.sync();
    // A's clock is fixed. Sync a few times on both.
    clock.tick(3600_000);
    for (const d of [a, b, a, b]) expect((await d.engine.sync()).status).toBe('synced');
    for (const d of [a, b]) {
      expect((await d.db.kv.get('profile'))!.value).toMatchObject({ bodyweight: 70 });
      // A's other edit is kept, at a real time.
      const run = (await d.db.runs.get('a-run'))!;
      expect(Date.parse(run.updatedAt)).toBeLessThanOrEqual(clock.ms);
    }
    expect(server.rowsOf(U).every((x) => Date.parse(x.updated_at) <= clock.ms)).toBe(true);
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
    // A later edit on A wins as normal.
    await updateProfile(a.db, { bodyweight: 72 }, clock.tick());
    await a.engine.sync();
    await b.engine.sync();
    expect((await b.db.kv.get('profile'))!.value).toMatchObject({ bodyweight: 72 });
  });

  it('a pulled record whose data carries a far-future time cannot win on that time', async () => {
    const { server, dev, clock } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    // Written by a misbehaving client: a sane row time, a far-future time inside the data.
    const p = server.rowsOf(U).find((x) => x.kind === 'profile')!;
    server.push(U, [{ ...p, data: { ...p.data, bodyweight: 50, updatedAt: '2030-01-01T00:00:00.000Z' }, updated_at: clock.tick() }]);
    await a.engine.sync();
    expect((await a.db.kv.get('profile'))!.value).toMatchObject({ bodyweight: 50, updatedAt: clock.now() });
    await updateProfile(a.db, { bodyweight: 60 }, clock.tick());
    expect((await a.engine.sync()).status).toBe('synced');
    expect(server.rowsOf(U).find((x) => x.kind === 'profile')!.data).toMatchObject({ bodyweight: 60 });
  });
});

describe('mass-delete guard', () => {
  it('refuses to push many deletes until confirmed; restoring brings them back', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    const b = dev('B');
    await loadFixture(a);
    const base = (await a.db.runs.get('run-wed'))!;
    await a.db.runs.bulkPut(Array.from({ length: 20 }, (_, i) => ({ ...base, id: `extra-${i}`, updatedAt: clock.now() })));
    await firstSync(a);
    await firstSync(b);
    const live = server.rowsOf(U).filter((x) => x.kind !== 'lift').length;
    // Something wipes most runs on A (e.g. a replace-import of an old file).
    await a.db.runs.clear();
    const r = await a.engine.sync();
    expect(r.status).toBe('confirm-deletes');
    expect(r.pendingDeletes).toEqual({ count: 24, total: live });
    expect(server.rowsOf(U).filter((x) => x.deleted)).toHaveLength(0);
    // Unrelated edits still go up while the deletes wait.
    await updateProfile(a.db, { bodyweight: 77 }, clock.tick());
    expect((await a.engine.sync()).status).toBe('confirm-deletes');
    expect(server.rowsOf(U).find((x) => x.kind === 'profile')!.data).toMatchObject({ bodyweight: 77 });
    expect(server.rowsOf(U).filter((x) => x.deleted)).toHaveLength(0);
    // Still refused on the next automatic sync.
    expect((await a.engine.sync()).status).toBe('confirm-deletes');
    // Restore instead: the runs come back from the cloud.
    const rr = await a.engine.restoreDeleted();
    expect(rr.status).toBe('synced');
    expect(await a.db.runs.count()).toBe(24);
    // This time the user confirms.
    await a.db.runs.clear();
    expect((await a.engine.sync({ confirmDeletes: true })).status).toBe('synced');
    expect(server.rowsOf(U).filter((x) => x.deleted)).toHaveLength(24);
    await b.engine.sync();
    expect(await b.db.runs.count()).toBe(0);
  });
});

describe('schema versions', () => {
  it('pauses on data from a newer app and never applies or downgrades it', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    const before = await syncedView(a.store);
    const profile = server.rowsOf(U).find((r) => r.kind === 'profile')!;
    server.push(U, [{ ...profile, data: { ...profile.data, newField: 1, updatedAt: clock.tick() }, updated_at: clock.now(), v: SCHEMA_VERSION + 1 }]);
    const r = await a.engine.sync();
    expect(r.status).toBe('paused-update');
    expect(await syncedView(a.store)).toBe(before);
    // Local edits do not overwrite it either, and sync stays paused.
    await updateProfile(a.db, { bodyweight: 1 }, clock.tick());
    expect((await a.engine.sync()).status).toBe('paused-update');
    expect(server.rowsOf(U).find((x) => x.kind === 'profile')!.v).toBe(SCHEMA_VERSION + 1);
    // A first sync on a new device is blocked too.
    const p = await dev('B').engine.previewFirstSync();
    expect(p.blocked).toBe('paused-update');
  });

  it('push refused as older_version (the cloud row is newer-format) also pauses', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    await updateProfile(a.db, { bodyweight: 5 }, clock.tick(10));
    const profile = server.rowsOf(U).find((r) => r.kind === 'profile')!;
    server.push(U, [{ ...profile, updated_at: clock.tick(-5), v: SCHEMA_VERSION + 1 }]);
    // A pulls first; the newer-format row stops it before anything is pushed.
    expect((await a.engine.sync()).status).toBe('paused-update');
    expect(server.rowsOf(U).find((x) => x.kind === 'profile')!.v).toBe(SCHEMA_VERSION + 1);
  });

  it('reads rows written by an older version and pushes them back upgraded', async () => {
    const { server, dev } = world();
    const v3 = JSON.parse(backupV3);
    const rows = toRecords({ snapshot: { profile: v3.profile, mesocycles: v3.mesocycles, logs: v3.logs, lifts: v3.lifts, reviews: [], runs: [], cardioCycles: [], customExercises: [], locations: [] }, settings: null })
      .map((r) => ({ kind: r.kind, id: r.id, data: jsonCopy(r.data), deleted: false, updated_at: r.updatedAt!, v: 3 }));
    expect(server.push(U, rows)).toEqual([]);
    const b = dev('B');
    const { preview, report } = await firstSync(b);
    expect(preview.mode).toBe('download');
    expect(report.status).toBe('synced');
    const viaFile = parseBackup(backupV3);
    expect(canonical((await snap(b)).logs.map((l) => ({ ...l, updatedAt: '' })))).toBe(canonical(viaFile.logs.map((l) => ({ ...l, updatedAt: '' }))));
    expect(server.rowsOf(U).every((r) => r.v === SCHEMA_VERSION)).toBe(true);
    await expectReplayed(b);
  });
});

describe('sign-out and account deletion', () => {
  it('leave every record on the device', async () => {
    const { server, dev } = world();
    const a = dev('A');
    await loadFixture(a);
    await firstSync(a);
    const before = await syncedView(a.store);
    server.deleteUser(U);
    await forgetSyncState(a.store);
    expect(await syncedView(a.store)).toBe(before);
    expect(await a.db.kv.get(SYNC_STATE_KEY)).toBeUndefined();
    // Signing in again (same or new account) is a first sync, which uploads and deletes nothing.
    const { preview, report } = await firstSync(a);
    expect(preview.mode).toBe('upload');
    expect(report.status).toBe('synced');
    expect(await syncedView(a.store)).toBe(before);
  });
});

describe('limits and bookkeeping', () => {
  it('pages pulls and spreads a big upload over several syncs (batch limit)', async () => {
    const { server, dev } = world();
    const a = dev('A', { batchSize: 5, maxBatchesPerSync: 1 });
    await loadFixture(a);
    const total = toRecords((await a.store.read()).data).length;
    let r = await firstSync(a).then((x) => x.report);
    expect(r.status).toBe('pending');
    let guard = 0;
    while (r.status === 'pending' && guard++ < 10) r = await a.engine.sync();
    expect(r.status).toBe('synced');
    expect(server.rowsOf(U)).toHaveLength(total);
    const b = dev('B', { pullPageSize: 3 });
    const pulls = server.calls.pull;
    await firstSync(b);
    expect(server.calls.pull - pulls).toBeGreaterThanOrEqual(Math.ceil(total / 3));
    expect(await syncedView(b.store)).toBe(await syncedView(a.store));
  });

  it('throttles back-to-back syncs and shares one run between concurrent calls', async () => {
    const { clock, dev } = world();
    const a = dev('A', { minIntervalMs: 5000 });
    await loadFixture(a);
    await firstSync(a);
    clock.tick(10_000);
    const [x, y] = await Promise.all([a.engine.sync(), a.engine.sync()]);
    expect(x).toBe(y);
    expect((await a.engine.sync()).status).toBe('throttled');
    expect((await a.engine.sync({ force: true })).status).toBe('synced');
  });

  it('treats a sync state from a newer app as "update", and a damaged one as a first sync', async () => {
    const { dev } = world();
    const a = dev('A');
    await a.db.kv.put({ key: SYNC_STATE_KEY, value: { format: 99 } });
    expect((await a.engine.sync()).status).toBe('paused-update');
    await a.db.kv.put({ key: SYNC_STATE_KEY, value: { format: 1, userId: U } });
    expect((await a.engine.sync()).status).toBe('needs-first-sync');
  });

  it('reports offline and auth without touching local data', async () => {
    const { clock, server, dev } = world();
    const a = dev('A');
    await onboardDevice(a, clock.now());
    await firstSync(a);
    const before = await syncedView(a.store);
    server.faults.push({ on: 'pull', error: new TransportError('auth') });
    expect((await a.engine.sync()).status).toBe('auth');
    a.transport.online = false;
    expect((await a.engine.sync()).status).toBe('offline');
    expect(await syncedView(a.store)).toBe(before);
  });
});
