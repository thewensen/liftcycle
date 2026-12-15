import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LiftCycleDB, readSnapshot } from './db';
import { mergeSnapshots, parseBackup, runsToCsv, toBackup } from './backup';
import type { Snapshot } from './backup';
import { applyIronLedger, linkRunToProgram, listRuns, nextRun, readIronLedger, saveRun, suggestRunLink } from './app';
import { nextProgramRun, USER_WEEK1 } from '../engine';
import type { RunLog } from '../engine';

let n = 0;
const freshDb = () => new LiftCycleDB(`link-runs-${++n}`);
const prog = (week: number, run: number) => ({ program: 'c25k' as const, week, run });
const WED = '2026-12-09';
const EXPORT = (updated: string, minutes = 38) => JSON.stringify({ app: 'Iron Ledger', exported: updated, docs: {
  [`runs/${WED}_W1S1`]: { date: WED, detail: '4 × (5 run / 2 walk)', minutes, dist_km: 5, updated },
} });
const importWed = (db: LiftCycleDB, updated = '2026-12-09T21:00:00.000Z', now = '2026-12-10T00:00:00.000Z', minutes = 38) => applyIronLedger(db, readIronLedger(EXPORT(updated, minutes), now), now);
/** Today's run-timer run, counted as week 1 run 1 because the import carried no program position. */
const timerToday = (extra: Partial<RunLog> = {}): Omit<RunLog, 'updatedAt'> => ({ id: 'today', date: '2026-12-11T06:00:00.000Z', structure: USER_WEEK1, durationSecs: 2280, source: 'timer', planned: prog(1, 1), ...extra });
const NOW = '2026-12-11T08:00:00.000Z';

async function scenario() {
  const db = freshDb();
  await importWed(db);
  await saveRun(db, timerToday(), '2026-12-11T07:00:00.000Z');
  return db;
}

describe('link to program run: the Week 1 scenario', () => {
  it('starts wrong: the app timer run is W1R1 and next is W1R2', async () => {
    const db = await scenario();
    expect((await listRuns(db)).find((r) => r.id === 'today')!.planned).toEqual(prog(1, 1));
    expect(await nextRun(db)).toEqual(prog(1, 2));
  });

  it('suggests the import, and one tap makes Wednesday W1R1, today W1R2 and next W1R3', async () => {
    const db = await scenario();
    const s = await suggestRunLink(db);
    expect(s).toMatchObject({ ref: prog(1, 1), log: { source: 'import' } });
    expect(s!.moved.map((m) => [m.log.id, m.to])).toEqual([['today', prog(1, 2)]]);
    const r = await linkRunToProgram(db, s!.log.id, s!.ref, NOW);
    expect(r.ok && r.changed.map((c) => c.id).sort()).toEqual(['today', s!.log.id].sort());
    const runs = await listRuns(db);
    expect(runs.find((x) => x.source === 'import')).toMatchObject({ planned: prog(1, 1), plannedSessionId: 'c25k-legacy-w1r1', sourceUpdatedAt: '2026-12-09T21:00:00.000Z' });
    expect(runs.find((x) => x.id === 'today')).toMatchObject({ planned: prog(1, 2), plannedSessionId: 'c25k-legacy-w1r2' });
    expect(await nextRun(db)).toEqual(prog(1, 3));
    expect(await suggestRunLink(db)).toBeNull(); // nothing left to suggest
  });

  it('is idempotent', async () => {
    const db = await scenario();
    const id = (await listRuns(db)).find((r) => r.source === 'import')!.id;
    await linkRunToProgram(db, id, prog(1, 1), NOW);
    const once = await listRuns(db);
    const again = await linkRunToProgram(db, id, prog(1, 1), '2027-01-01T00:00:00.000Z');
    expect(again).toEqual({ ok: true, changed: [], before: [] });
    expect(await listRuns(db)).toEqual(once);
  });

  it('the picker path sets a link by hand, and clearing it puts the next run back', async () => {
    const db = await scenario();
    const imp = (await listRuns(db)).find((r) => r.source === 'import')!;
    await linkRunToProgram(db, imp.id, prog(1, 1), NOW);
    expect(await nextRun(db)).toEqual(prog(1, 3));
    const cleared = await linkRunToProgram(db, imp.id, null, '2026-12-11T09:00:00.000Z');
    expect(cleared.ok).toBe(true);
    const after = (await listRuns(db)).find((r) => r.id === imp.id)!;
    expect(after.planned).toBeUndefined();
    expect(after.cycleId).toBeUndefined();
    expect(after.plannedSessionId).toBeUndefined();
    expect(after.sourceUpdatedAt).toBe('2026-12-09T21:00:00.000Z');
    expect(await nextRun(db)).toEqual(prog(1, 2)); // today's run moved to W1R2 and keeps it: one run at the level is done, so Run 2 is next
  });

  it('refuses something that is not a program position', async () => {
    const db = await scenario();
    expect((await linkRunToProgram(db, 'today', prog(10, 1), NOW)).ok).toBe(false);
    expect((await linkRunToProgram(db, 'nope', prog(1, 1), NOW)).ok).toBe(false);
  });

  it('only suggests runs whose intervals are the program run and that are still unlinked', async () => {
    const db = freshDb();
    await applyIronLedger(db, readIronLedger(JSON.stringify({ app: 'Iron Ledger', exported: '2026-12-09T21:00:00.000Z', docs: {
      [`runs/${WED}_free`]: { date: WED, minutes: 25, dist_km: 4, updated: '2026-12-09T21:00:00.000Z' },
    } }), NOW), NOW);
    expect(await suggestRunLink(db)).toBeNull();
  });
});

describe('re-import and merge', () => {
  it('a newer re-import keeps the link and the cycle fields; the same file changes nothing', async () => {
    const db = await scenario();
    const id = (await listRuns(db)).find((r) => r.source === 'import')!.id;
    await linkRunToProgram(db, id, prog(1, 1), NOW);
    const before = (await listRuns(db)).find((r) => r.id === id)!;
    await importWed(db, '2026-12-09T21:00:00.000Z', '2026-12-12T00:00:00.000Z');
    expect((await listRuns(db)).find((r) => r.id === id)).toEqual(before);
    await importWed(db, '2026-12-10T21:00:00.000Z', '2026-12-12T00:00:00.000Z', 40); // the source changed the record
    const after = (await listRuns(db)).find((r) => r.id === id)!;
    expect(after).toMatchObject({ planned: prog(1, 1), cycleId: 'c25k-legacy', plannedSessionId: 'c25k-legacy-w1r1', sourceUpdatedAt: '2026-12-10T21:00:00.000Z', durationSecs: 2400 });
    expect(await nextRun(db)).toEqual(prog(1, 3));
  });

  it('a cleared link stays cleared after a re-import of the same file', async () => {
    const db = await scenario();
    const id = (await listRuns(db)).find((r) => r.source === 'import')!.id;
    await linkRunToProgram(db, id, prog(1, 1), NOW);
    await linkRunToProgram(db, id, null, '2026-12-11T09:00:00.000Z');
    await importWed(db, '2026-12-09T21:00:00.000Z', '2026-12-12T00:00:00.000Z');
    expect((await listRuns(db)).find((r) => r.id === id)!.planned).toBeUndefined();
  });

  it('two devices give the same runs and the same next run whichever way they merge', async () => {
    const a = await scenario();
    const b = await scenario();
    const id = (await listRuns(a)).find((r) => r.source === 'import')!.id;
    await linkRunToProgram(a, id, prog(1, 1), NOW); // only device A relinks
    const snapA = await readSnapshot(a);
    const snapB = await readSnapshot(b);
    const ab = mergeSnapshots(snapA, snapB).result;
    const ba = mergeSnapshots(snapB, snapA).result;
    const sorted = (s: Snapshot) => [...(s.runs ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(sorted(ab)).toEqual(sorted(ba));
    expect(nextProgramRun(ab.runs ?? [])).toEqual(prog(1, 3));
    expect(nextProgramRun(ba.runs ?? [])).toEqual(prog(1, 3));
  });

  it('backup and CSV carry the link', async () => {
    const db = await scenario();
    const id = (await listRuns(db)).find((r) => r.source === 'import')!.id;
    await linkRunToProgram(db, id, prog(1, 1), NOW);
    const snap = await readSnapshot(db);
    const file = parseBackup(JSON.stringify(toBackup({ ...snap, profile: snap.profile } as never, NOW)));
    expect(file.runs!.find((r) => r.id === id)).toMatchObject({ planned: prog(1, 1), cycleId: 'c25k-legacy', source: 'import' });
    expect(runsToCsv(file.runs!)).toContain('1');
  });
});
