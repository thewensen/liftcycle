import { describe, expect, it } from 'vitest';
import backupV1 from '../data/fixtures/backup-v1.json?raw';
import backupV2 from '../data/fixtures/backup-v2.json?raw';
import backupV3 from '../data/fixtures/backup-v3.json?raw';
import backupV4 from '../data/fixtures/backup-v4.json?raw';
import backupV5 from '../data/fixtures/backup-v5.json?raw';
import backupV6 from '../data/fixtures/backup-v6.json?raw';
import { parseBackup, SCHEMA_VERSION } from '../data/backup';
import { DEFAULT_SETTINGS } from '../data/db';
import { canonical, hashOf, jsonCopy } from './canon';
import { decodeRow, DEVICE_LOCAL_SETTINGS, emptySnapshot, fromRecords, idOf, keyOf, SYNC_KINDS, toRecords, trackHash, upgradeRows } from './records';
import type { DecodedRow, LocalData } from './records';
import type { PulledRow } from './transport';

const FIXTURES = { 1: backupV1, 2: backupV2, 3: backupV3, 4: backupV4, 5: backupV5, 6: backupV6 };

function v6Data(): LocalData {
  const { app: _a, schemaVersion: _s, exportedAt: _e, ...snap } = parseBackup(backupV6);
  return { snapshot: { ...emptySnapshot(), ...snap }, settings: { ...DEFAULT_SETTINGS, theme: 'dark', futureSetting: 3 } };
}

/** Records as the server would return them: through JSON, with a seq. */
const asRows = (d: LocalData, v = SCHEMA_VERSION): PulledRow[] =>
  jsonCopy(toRecords(d).map((r, i) => ({ kind: r.kind, id: r.id, data: r.data, deleted: false, updated_at: r.updatedAt ?? '2027-01-01T00:00:00.000Z', v, seq: i + 1 })));

const decodeAll = (rows: PulledRow[]) => rows.map((r) => {
  const d = decodeRow(r);
  if (!d.ok) throw new Error(`${d.kind}/${d.id}: ${d.reason}`);
  return d.row;
});

describe('record mapping', () => {
  it('round-trips the real v6 data losslessly, every kind, through JSON', () => {
    const d = v6Data();
    const recs = toRecords(d);
    expect(new Set(recs.map((r) => r.kind))).toEqual(new Set(SYNC_KINDS.filter((k) => k !== 'review' && k !== 'custom_exercise' && k !== 'location')));
    const back = fromRecords(decodeAll(asRows(d)).map((r) => ({ kind: r.kind, data: r.data! })), d.settings);
    expect(canonical(back)).toBe(canonical(d));
  });

  it('round-trips every kind with unknown future fields kept', () => {
    const d = v6Data();
    const s = d.snapshot;
    const extra = { futureField: { nested: [1, 'x', null] } };
    s.profile = { ...s.profile!, ...extra };
    s.mesocycles = s.mesocycles.map((m) => ({ ...m, ...extra }));
    s.logs = s.logs.map((l) => ({ ...l, ...extra, sets: l.sets.map((x) => ({ ...x, futureSetFlag: true })) }));
    s.lifts = s.lifts.map((l) => ({ ...l, ...extra }));
    s.reviews = [{ id: 'r1', mesoId: 'm1', weaknesses: [], changes: [], nextMesoId: 'm2', createdAt: '2027-02-01T00:00:00.000Z', updatedAt: '2027-02-01T00:00:00.000Z', ...extra }];
    s.runs = s.runs.map((r) => ({ ...r, ...extra }));
    s.cardioCycles = s.cardioCycles.map((c) => ({ ...c, ...extra }));
    s.customExercises = [{ id: 'x_1', name: 'Band Fly', primary: 'chest', loadType: 'band', equipment: ['band'], pattern: 'isolation', updatedAt: '2027-02-01T00:00:00.000Z', ...extra }];
    s.locations = [{ id: 'loc1', name: 'Home', equipment: s.profile!.equipment!, updatedAt: '2027-02-01T00:00:00.000Z', ...extra }];
    const recs = toRecords(d);
    expect(new Set(recs.map((r) => r.kind))).toEqual(new Set(SYNC_KINDS));
    const back = fromRecords(decodeAll(asRows(d)).map((r) => ({ kind: r.kind, data: r.data! })), d.settings);
    expect(canonical(back)).toBe(canonical(d));
    expect((back.snapshot.logs[0] as unknown as typeof extra).futureField).toEqual(extra.futureField);
  });

  it('keeps warm-up flags, swaps, equipment snapshots and backfill markers on logs', () => {
    const d = v6Data();
    const log = { ...d.snapshot.logs[0], id: 'bf1', source: 'backfill', backfillOf: 'l1', swaps: { squat: 'leg_press' }, sets: [{ exerciseId: 'squat', load: 20, reps: 8, warmup: true }] };
    d.snapshot.logs.push(log);
    const back = fromRecords(decodeAll(asRows(d)).map((r) => ({ kind: r.kind, data: r.data! })), d.settings);
    expect(back.snapshot.logs.find((l) => l.id === 'bf1')).toEqual(log);
    expect(back.snapshot.logs[0].equipment).toEqual(d.snapshot.logs[0].equipment);
  });

  it('uses a stable id per kind', () => {
    const d = v6Data();
    const ids = toRecords(d).map((r) => r.key);
    expect(ids).toContain('profile/profile');
    expect(ids).toContain('settings/settings');
    expect(ids).toContain('mesocycle/m1');
    expect(ids).toContain('log/l1');
    expect(ids).toContain('lift/squat');
    expect(ids).toContain('run/run-wed');
    expect(ids).toContain('cardio_cycle/c25k-legacy');
    expect(new Set(ids).size).toBe(ids.length);
    expect(idOf('lift', { exerciseId: 'bench', id: 'nope' })).toBe('bench');
    expect(keyOf('log', 'a/b')).toBe('log/a/b');
  });

  it('never syncs device-local settings, and puts this device\'s back', () => {
    const d = v6Data();
    const s = toRecords(d).find((r) => r.kind === 'settings')!;
    for (const k of DEVICE_LOCAL_SETTINGS) expect(s.data).not.toHaveProperty(k);
    expect(s.data.units).toBe('kg');
    const other = fromRecords([{ kind: 'settings', data: s.data }], { ...DEFAULT_SETTINGS, theme: 'light', sound: false });
    expect(other.settings).toMatchObject({ theme: 'light', sound: false, futureSetting: 3, units: 'kg' });
    // Changing only the theme does not change what syncs.
    expect(toRecords({ ...d, settings: { ...d.settings, theme: 'light' } }).find((r) => r.kind === 'settings')!.hash).toBe(s.hash);
  });

  it('tracks only the origin of a replayable lift, and all of a legacy lift', () => {
    const d = v6Data();
    const lift = d.snapshot.lifts[0] as unknown as Record<string, unknown>;
    expect(trackHash('lift', { ...lift, workingLoad: 999, updatedAt: '2030-01-01T00:00:00.000Z' })).toBe(trackHash('lift', lift));
    expect(trackHash('lift', { ...lift, origin: { ...(lift.origin as object), at: '2020-01-01T00:00:00.000Z' } })).not.toBe(trackHash('lift', lift));
    const { origin: _o, ...legacy } = lift;
    expect(trackHash('lift', { ...legacy, workingLoad: 999 })).not.toBe(trackHash('lift', legacy));
  });

  it('hashes what survives JSON: key order and undefined properties do not matter', () => {
    expect(hashOf({ a: 1, b: undefined, c: [1, { y: 2, x: 1 }] })).toBe(hashOf({ c: [1, { x: 1, y: 2 }], a: 1 }));
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }));
  });
});

describe('decoding pulled rows', () => {
  const ok: PulledRow = { kind: 'log', id: 'l1', data: { id: 'l1', mesoId: 'm1', plannedSessionId: 's1', date: '2027-01-01T00:00:00Z', sets: [], updatedAt: '2027-01-01T00:00:00Z' }, deleted: false, updated_at: '2027-01-01 00:00:00+00', v: 6, seq: 3 };
  it('accepts a good row and a tombstone, normalising the time', () => {
    const d = decodeRow(ok);
    expect(d.ok && d.row.updatedAt).toBe('2027-01-01T00:00:00.000Z');
    const t = decodeRow({ ...ok, data: null, deleted: true });
    expect(t.ok && t.row.deleted && t.row.data).toBe(null);
  });
  it('drops an invalid custom template from a pulled cycle and pending template from a pulled profile', () => {
    const meso = { id: 'm1', sessions: [], status: 'active', createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z', authoring: 'custom', template: { v: 1, weeks: 5, deload: 'auto', days: [{ id: 'd', type: 'full', exercises: [{ exerciseId: 'bench', sets: 99, repMin: null, repMax: null }] }] } };
    const d = decodeRow({ ...ok, kind: 'mesocycle', id: 'm1', data: meso as never });
    expect(d.ok && d.row.data).toMatchObject({ id: 'm1' });
    expect(d.ok && d.row.data && 'template' in d.row.data).toBe(false);
    expect(d.ok && d.row.data && 'authoring' in d.row.data).toBe(false);
    const p = decodeRow({ ...ok, kind: 'profile', id: 'profile', data: { createdAt: 'x', updatedAt: '2027-01-01T00:00:00Z', pendingTemplate: { v: 2 } } as never });
    expect(p.ok && p.row.data && 'pendingTemplate' in p.row.data).toBe(false);
  });
  it.each([
    ['unknown kind', { kind: 'secrets' }],
    ['bad id', { id: '' }],
    ['id does not match its data', { id: 'l2' }],
    ['no data', { data: null }],
    ['no updatedAt', { data: { id: 'l1' } }],
    ['bad shape', { data: { id: 'l1', updatedAt: '2027-01-01T00:00:00Z' } }],
    ['bad updated_at', { updated_at: 'yesterday' }],
    ['bad version', { v: 0 }],
  ])('rejects %s', (reason, patch) => {
    const d = decodeRow({ ...ok, ...patch } as PulledRow);
    expect(d.ok).toBe(false);
    expect(!d.ok && d.reason).toBe(reason);
  });
});

describe('older schema versions', () => {
  it.each([1, 2, 3, 4, 5] as const)('upgrades rows written under v%i like a backup file of that version', (v) => {
    const raw = JSON.parse(FIXTURES[v]);
    const data: LocalData = { snapshot: { ...emptySnapshot(), ...raw, runs: raw.runs ?? [], cardioCycles: raw.cardioCycles ?? [] }, settings: null };
    const rows = decodeAll(asRows(data, v));
    const { rows: up, failed } = upgradeRows(rows);
    expect(failed).toEqual([]);
    expect(up.every((r) => r.v === v)).toBe(true);
    const viaFile = parseBackup(FIXTURES[v]);
    const got = fromRecords(up.map((r) => ({ kind: r.kind, data: r.data! }))).snapshot;
    expect(canonical(got.profile)).toBe(canonical(viaFile.profile));
    expect(canonical(got.logs)).toBe(canonical(viaFile.logs));
    expect(canonical(got.mesocycles)).toBe(canonical(viaFile.mesocycles));
    // The hash stays the cloud copy's, so the upgraded record is pushed back under the new version.
    expect(up.find((r) => r.kind === 'profile')!.hash).toBe(rows.find((r) => r.kind === 'profile')!.hash);
  });

  it('reports rows the upgrade cannot read instead of guessing', () => {
    // A v5 run without a source: the backup reader refuses it.
    const bad: DecodedRow = { kind: 'run', id: 'x', key: 'run/x', deleted: false, data: { id: 'x', date: '2027-01-01T00:00:00.000Z', durationSecs: 60, structure: { warmup: 0, cooldown: 0, blocks: [] }, updatedAt: '2027-01-01T00:00:00.000Z' }, updatedAt: '2027-01-01T00:00:00.000Z', v: 5, seq: 1, hash: 'h' };
    const { rows, failed } = upgradeRows([bad]);
    expect(rows).toEqual([]);
    expect(failed).toEqual([bad]);
  });
});
