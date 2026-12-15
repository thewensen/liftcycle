import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import backupV7 from '../data/fixtures/backup-v7.json?raw';
import { parseBackup, replayLiftStates } from '../data/backup';
import { DEFAULT_SETTINGS, SETTINGS_KEY, writeSnapshot } from '../data/db';
import { saveCustomExercise, saveLocation, temporaryEquipment } from '../data/app';
import { DEFAULT_EQUIPMENT, setCustomExercises } from '../engine';
import { canonical } from './canon';
import { FakeServer } from './fakeServer';
import { Clock, liftView, makeDevice, syncedView } from './testkit';
import type { Device } from './testkit';

const U = 'user-1';
const sortLifts = (xs: { exerciseId: string }[]) => canonical([...xs].sort((a, b) => (a.exerciseId < b.exerciseId ? -1 : 1)).map((l) => liftView(l as never)));

async function first(d: Device) {
  const p = await d.engine.previewFirstSync();
  return d.engine.applyFirstSync(p);
}

afterEach(() => setCustomExercises([]));

describe('sync: custom exercises, saved locations, ad hoc logs and custom plans (schema v7)', () => {
  it('two devices end with the same data; replay on the second device equals the first', async () => {
    const clock = new Clock();
    const server = new FakeServer(clock.now);
    const a = makeDevice(server, U, clock, 'A');
    const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(backupV7);
    await writeSnapshot(a.db, snap);
    await a.db.kv.put({ key: SETTINGS_KEY, value: DEFAULT_SETTINGS });
    expect((await first(a)).status).toBe('synced');
    const kinds = new Set(server.rowsOf(U).map((r) => r.kind));
    for (const k of ['custom_exercise', 'location', 'mesocycle', 'log']) expect(kinds.has(k)).toBe(true);

    const b = makeDevice(server, U, clock, 'B');
    expect((await first(b)).status).toBe('synced');
    expect(await syncedView(b.store)).toBe(await syncedView(a.store));
    const sb = (await b.store.read()).data.snapshot;
    expect(sb.mesocycles[0].template).toBeDefined();
    expect(sb.logs.some((l) => l.adhoc?.locationName === 'Hotel gym')).toBe(true);
    expect(sortLifts(replayLiftStates(sb.lifts, sb.logs, sb.mesocycles, sb.profile))).toBe(sortLifts(sb.lifts));

    // B adds a custom exercise and a location; A pulls them.
    await saveCustomExercise(b.db, 'x_band', { name: 'Band Pull Apart', primary: 'shoulders', loadType: 'band', equipment: ['band'], pattern: 'isolation' }, clock.tick());
    await saveLocation(b.db, 'loc-home', 'Home', temporaryEquipment(DEFAULT_EQUIPMENT, ['dumbbell', 'band']), clock.tick());
    expect((await b.engine.sync()).status).toBe('synced');
    expect((await a.engine.sync()).status).toBe('synced');
    expect((await a.db.customExercises.get('x_band'))!.name).toBe('Band Pull Apart');
    expect((await a.db.locations.get('loc-home'))!.name).toBe('Home');
    expect(await syncedView(a.store)).toBe(await syncedView(b.store));
  });

  it('a server without 0003 holds back only the new kinds', async () => {
    const clock = new Clock();
    const server = new FakeServer(clock.now);
    server.kinds = server.kinds.filter((k) => k !== 'custom_exercise' && k !== 'location');
    const a = makeDevice(server, U, clock, 'A');
    const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(backupV7);
    await writeSnapshot(a.db, snap);
    await first(a);
    const kinds = new Set(server.rowsOf(U).map((r) => r.kind));
    expect(kinds.has('log')).toBe(true);
    expect(kinds.has('custom_exercise')).toBe(false);
    // Nothing is lost on the device.
    expect(await a.db.customExercises.count()).toBe(1);
  });
});
