import { describe, expect, it } from 'vitest';
import { C25K, USER_WEEK1 } from '../runs';
import type { RunLog } from '../runs';
import { longestContinuousSecs, runStats } from '../runStats';
import { buildC25kCycle, continuousStructure, LEGACY_C25K_CYCLE_ID, linkToCycle, migrateLegacyCardio, modalityOf, sessionFor } from './legacy';

const run = (id: string, date: string, extra: Partial<RunLog> = {}): RunLog => ({
  id, date, structure: USER_WEEK1, durationSecs: 38 * 60, source: 'manual', updatedAt: date, ...extra,
});
const prog = (week: number, r: number) => ({ program: 'c25k' as const, week, run: r });
const walk = (id: string, date: string, extra: Partial<RunLog> = {}): RunLog =>
  run(id, date, { modality: 'incline-walk', structure: continuousStructure(1800), durationSecs: 1800, inclinePct: 10, ...extra });

describe('Couch-to-5K cardio cycle', () => {
  it('snapshots the C25K table as 27 planned sessions with stable ids', () => {
    const c = buildC25kCycle({ at: '2026-12-01T00:00:00.000Z' });
    expect(c).toMatchObject({ id: LEGACY_C25K_CYCLE_ID, program: 'c25k', weeks: 9, status: 'active', origin: { placedAt: prog(1, 1), baselineWeeklyMins: null } });
    expect(c.sessions).toHaveLength(27);
    expect(c.sessions[0]).toEqual({ id: 'c25k-legacy-w1r1', week: 1, slot: 1, type: 'runwalk', modality: 'run', structure: USER_WEEK1, recovery: false, taper: false });
    expect(c.sessions.map((s) => s.structure)).toEqual(C25K.flatMap((w) => w.runs));
    expect(c.sessions[0].structure).not.toBe(C25K[0].runs[0]); // a copy: editing the table later never changes a stored cycle
    expect(sessionFor(c, prog(9, 3))!.id).toBe('c25k-legacy-w9r3');
    expect(sessionFor(c, prog(10, 1))).toBeUndefined();
    expect(sessionFor(c, prog(1, 4))).toBeUndefined();
  });

  it('links a program run to its session and unlinks anything else, without touching updatedAt', () => {
    const c = buildC25kCycle({ at: 'x' });
    const r = run('a', '2026-12-02', { planned: prog(2, 3) });
    const linked = linkToCycle(r, c);
    expect(linked).toMatchObject({ cycleId: 'c25k-legacy', plannedSessionId: 'c25k-legacy-w2r3', updatedAt: r.updatedAt });
    expect(linkToCycle(linked, c)).toBe(linked);
    const free = linkToCycle({ ...linked, planned: undefined }, c);
    expect('cycleId' in free || 'plannedSessionId' in free).toBe(false);
    expect(linkToCycle(walk('w', 'd', { planned: prog(1, 1) }), c).cycleId).toBeUndefined(); // only runs follow the program
  });
});

describe('v5 -> v6 cardio migration (pure)', () => {
  const runs = [
    run('w1r1', '2026-11-02T06:00:00.000Z', { planned: prog(1, 1) }),
    run('free', '2026-11-03T06:00:00.000Z'),
    run('w1r2', '2026-11-04T06:00:00.000Z', { planned: prog(1, 2) }),
    run('w1r3', '2026-11-06T06:00:00.000Z', { planned: prog(1, 3) }),
    run('w2r1', '2026-11-09T06:00:00.000Z', { planned: prog(2, 1) }),
    run('imp', '2026-11-10T12:00:00.000Z', { source: 'import', sourceUpdatedAt: '2026-11-10T13:00:00.000Z' }),
  ];
  const cursor = { ref: prog(2, 3), at: '2026-11-12T00:00:00.000Z' };

  it('does nothing without Couch-to-5K state', () => {
    const none = [run('free', 'd'), walk('w', 'd')];
    const out = migrateLegacyCardio({ runs: none, cardioCycles: [], runPlan: undefined, profileCreatedAt: '2026-01-01' });
    expect(out.runs).toBe(none);
    expect(out.cardioCycles).toEqual([]);
  });

  it('moves a partly done program into the fixed-id cycle, links program runs and keeps every other field', () => {
    const out = migrateLegacyCardio({ runs, cardioCycles: [], runPlan: { cursor }, profileCreatedAt: '2026-10-01T00:00:00.000Z' });
    expect(out.cardioCycles).toHaveLength(1);
    const [c] = out.cardioCycles;
    expect(c).toMatchObject({ id: 'c25k-legacy', status: 'active', cursor, createdAt: '2026-11-02T06:00:00.000Z', updatedAt: cursor.at, origin: { at: '2026-11-02T06:00:00.000Z' } });
    expect(out.runs.map((r) => r.plannedSessionId ?? null)).toEqual(['c25k-legacy-w1r1', null, 'c25k-legacy-w1r2', 'c25k-legacy-w1r3', 'c25k-legacy-w2r1', null]);
    out.runs.forEach((r, i) => {
      const { cycleId: _c, plannedSessionId: _p, ...rest } = r;
      expect(rest).toEqual(runs[i]); // planned, updatedAt and everything else unchanged
    });
    expect(out.runs[1]).toBe(runs[1]);
  });

  it('is deterministic and idempotent', () => {
    const a = migrateLegacyCardio({ runs, cardioCycles: [], runPlan: { cursor }, profileCreatedAt: '2026-10-01T00:00:00.000Z' });
    const b = migrateLegacyCardio({ runs: structuredClone(runs), cardioCycles: [], runPlan: { cursor }, profileCreatedAt: '2026-10-01T00:00:00.000Z' });
    expect(b).toEqual(a);
    const again = migrateLegacyCardio({ ...a, runPlan: { cursor }, profileCreatedAt: '2026-10-01T00:00:00.000Z' });
    expect(again.cardioCycles).toBe(a.cardioCycles);
    expect(again.runs.every((r, i) => r === a.runs[i])).toBe(true);
  });

  it('keeps an existing cycle (and its newer cursor) and only links unlinked program runs', () => {
    const mine = { ...buildC25kCycle({ at: '2026-11-01T00:00:00.000Z' }), cursor: { ref: prog(3, 1), at: '2026-11-20T00:00:00.000Z' } };
    const out = migrateLegacyCardio({ runs, cardioCycles: [mine], runPlan: { cursor } });
    expect(out.cardioCycles).toEqual([mine]);
    expect(out.runs[4].plannedSessionId).toBe('c25k-legacy-w2r1');
  });

  it('stamps a schedule-only plan with the profile creation, and never links walks or rides', () => {
    const out = migrateLegacyCardio({ runs: [walk('w', '2026-11-01')], cardioCycles: [], runPlan: {}, profileCreatedAt: '2026-10-01T00:00:00.000Z' });
    expect(out.cardioCycles[0]).toMatchObject({ createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' });
    expect(out.cardioCycles[0].cursor).toBeUndefined();
    expect(out.runs[0].cycleId).toBeUndefined();
  });

  it('leaves a program run outside the table unlinked', () => {
    const out = migrateLegacyCardio({ runs: [run('odd', 'd', { planned: prog(12, 1) })], cardioCycles: [] });
    expect(out.cardioCycles).toHaveLength(1);
    expect(out.runs[0].cycleId).toBeUndefined();
  });
});

describe('cardio stats across modalities', () => {
  it('counts walks and rides in weekly time but never as the longest continuous run', () => {
    const ride = run('c', '2026-12-15T06:00:00.000Z', { modality: 'cycle', structure: continuousStructure(5400), durationSecs: 5400, distanceKm: 30 });
    expect(modalityOf(ride)).toBe('cycle');
    expect(modalityOf(run('r', 'd'))).toBe('run');
    expect(longestContinuousSecs(ride)).toBe(0);
    expect(longestContinuousSecs(walk('w', 'd'))).toBe(0);
    const s = runStats([run('a', '2026-12-14T06:00:00.000Z', { planned: prog(1, 1) }), ride, walk('w', '2026-12-16T06:00:00.000Z')], (iso) => iso.slice(0, 10), '2026-12-16', 2);
    expect(s.weeks[1]).toMatchObject({ sessions: 3, secs: 38 * 60 + 5400 + 1800, km: 30 });
    expect(s.totalSessions).toBe(3);
    expect(s.longest!.secs).toBe(300);
    expect(s.program.done[0]).toBe(false);
  });
});
