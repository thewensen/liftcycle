import { describe, expect, it } from 'vitest';
import { makeRecord } from './records';
import type { SyncState } from './state';
import { deleteGuardTrips, diffLocal, stampAfter } from './tracker';
import { FakeServer } from './fakeServer';
import { TransportError } from './transport';
import type { PushRow } from './transport';

const T = (h: number) => new Date(Date.UTC(2027, 0, 1, h)).toISOString();
const log = (id: string, h: number, extra: object = {}) => makeRecord('log', { id, mesoId: 'm', plannedSessionId: 's', date: T(h), sets: [], updatedAt: T(h), ...extra });

describe('change tracking', () => {
  const synced: SyncState['synced'] = { 'log/a': { h: log('a', 1).hash, t: T(1), v: 6 }, 'log/b': { h: log('b', 1).hash, t: T(1), v: 6 } };

  it('finds inserts, edits and hard deletes, and skips what the cloud already has', () => {
    const ch = diffLocal([log('a', 1), log('b', 2, { readiness: 3 }), log('c', 3)], { ...synced, 'log/gone': { h: 'x', t: T(1), v: 6 } }, T(5), 6);
    expect(ch.upserts.map((c) => [c.key, c.row.updated_at, !!c.stamped])).toEqual([['log/b', T(2), false], ['log/c', T(3), false]]);
    expect(ch.tombstones.map((c) => [c.key, c.row.deleted, c.row.data, c.row.updated_at])).toEqual([['log/gone', true, null, T(5)]]);
    expect(ch.liveSynced).toBe(3);
  });

  it('re-times a change that is not newer than the cloud copy, so it is not refused as stale forever', () => {
    // e.g. a merge archived a cycle without touching updatedAt, or an undo restored an older record
    const ch = diffLocal([log('a', 1, { readiness: 5 })], synced, T(5), 6);
    expect(ch.upserts[0].row.updated_at).toBe(T(5));
    expect(ch.upserts[0].stamped).toMatchObject({ updatedAt: T(5), readiness: 5 });
    expect(ch.upserts[0].hash).toBe(makeRecord('log', ch.upserts[0].stamped!).hash);
  });

  it('re-times a record restored after its delete was synced', () => {
    const ch = diffLocal([log('a', 1)], { 'log/a': { h: '', t: T(3), d: 1, v: 6 } }, T(2), 6);
    expect(ch.upserts[0].row.updated_at).toBe(new Date(Date.parse(T(3)) + 1).toISOString());
  });

  it('always times a tombstone after the version it deletes (slow clock)', () => {
    expect(stampAfter(T(1), T(4))).toBe(new Date(Date.parse(T(4)) + 1).toISOString());
    expect(stampAfter(T(5), T(4))).toBe(T(5));
  });

  it('gives settings (no updatedAt of their own) a sync time', () => {
    const s = makeRecord('settings', { units: 'kg' });
    const ch = diffLocal([s], {}, T(5), 6);
    expect(ch.upserts[0].row.updated_at).toBe(T(5));
    expect(ch.upserts[0].stamped).toBeUndefined();
  });

  it('skips records over the size limit and with bad ids', () => {
    const big = log('big', 2, { notes: 'x'.repeat(250_000) });
    const ch = diffLocal([big, makeRecord('run', { id: '', updatedAt: T(1) })], {}, T(5), 6);
    expect(ch.skipped).toEqual([{ key: 'log/big', reason: 'too-large' }, { key: 'run/', reason: 'bad-id' }]);
    expect(ch.upserts).toEqual([]);
  });

  it('mass-delete guard: asks above the share or the count, never for a couple of deletes', () => {
    expect(deleteGuardTrips(2, 3)).toBe(false); // 67% but only 2
    expect(deleteGuardTrips(5, 100)).toBe(false);
    expect(deleteGuardTrips(21, 100)).toBe(true);
    expect(deleteGuardTrips(5, 20)).toBe(true);
    expect(deleteGuardTrips(51, 10000)).toBe(true);
    expect(deleteGuardTrips(20, 100)).toBe(false);
  });
});

describe('fake server = the SQL rules', () => {
  const row = (id: string, h: number, extra: Partial<PushRow> = {}): PushRow =>
    ({ kind: 'log', id, data: { id, updatedAt: T(h) }, deleted: false, updated_at: T(h), v: 6, ...extra });
  const server = () => new FakeServer(() => T(10));

  it('assigns increasing seq, isolates users and only overwrites with strictly newer rows', () => {
    const s = server();
    expect(s.push('A', [row('x', 1), row('y', 1)])).toEqual([]);
    expect(s.push('B', [row('x', 5)])).toEqual([]);
    expect(s.push('A', [row('x', 1, { data: { id: 'x', other: 1 } })])).toEqual([{ kind: 'log', id: 'x', reason: 'stale' }]);
    expect(s.push('A', [row('x', 0)])).toEqual([{ kind: 'log', id: 'x', reason: 'stale' }]);
    expect(s.push('A', [row('x', 2)])).toEqual([]);
    const a = s.pullSince('A', 0, 100);
    expect(a.map((r) => [r.id, r.seq])).toEqual([['y', 2], ['x', 4]]);
    expect(s.pullSince('B', 0, 100).map((r) => r.updated_at)).toEqual([T(5)]);
    expect(s.pullSince('A', 2, 100).map((r) => r.id)).toEqual(['x']);
    expect(s.pullSince('A', 0, 1).map((r) => r.id)).toEqual(['y']);
  });

  it('stores tombstones with null data and refuses a lower schema version', () => {
    const s = server();
    s.push('A', [row('x', 1, { v: 7 })]);
    expect(s.push('A', [row('x', 2)])).toEqual([{ kind: 'log', id: 'x', reason: 'older_version' }]);
    expect(s.push('A', [row('x', 3, { deleted: true, data: { id: 'x' }, v: 7 })])).toEqual([]);
    expect(s.rowsOf('A')[0]).toMatchObject({ deleted: true, data: null });
  });

  it('reports future, invalid and quota rows, keeping the oldest new rows that fit', () => {
    const s = server();
    s.maxRowsPerUser = 3;
    s.push('A', [row('old', 1)]);
    const out = s.push('A', [row('n3', 3), row('n1', 1), row('n2', 2), row('old', 4), row('fut', 11), row('bad', 1, { updated_at: null as unknown as string })]);
    expect(out).toEqual(expect.arrayContaining([
      { kind: 'log', id: 'bad', reason: 'invalid' }, { kind: 'log', id: 'fut', reason: 'future' }, { kind: 'log', id: 'n3', reason: 'quota' },
    ]));
    expect(out).toHaveLength(3);
    expect(s.rowsOf('A').map((r) => r.id).sort()).toEqual(['n1', 'n2', 'old']);
  });

  it('keeps only the newest duplicate in a batch, and aborts a batch with a constraint violation', () => {
    const s = server();
    expect(s.push('A', [row('x', 2), row('x', 3), row('x', 1)])).toEqual([]);
    expect(s.rowsOf('A')[0].updated_at).toBe(T(3));
    expect(() => s.push('A', [row('y', 4), { ...row('z', 4), kind: 'secrets' }])).toThrow(TransportError);
    expect(s.rowsOf('A').map((r) => r.id)).toEqual(['x']);
    expect(() => s.push('A', Array.from({ length: 501 }, (_, i) => row(`r${i}`, 1)))).toThrow('at most 500');
  });
});
