import { describe, expect, it } from 'vitest';
import type { LoggedSession, LoggedSet } from '../engine';
import { bestE1rm, latestRankUps, liftRanks, rankBests } from './app';

const log = (n: number, sets: LoggedSet[]): LoggedSession => ({ id: `l${n}`, mesoId: 'm', plannedSessionId: `s${n}`, date: `2026-12-0${n}T10:00:00.000Z`, updatedAt: `2026-12-0${n}T11:00:00.000Z`, sets } as LoggedSession);
const set = (exerciseId: string, load: number, reps: number, more: Partial<LoggedSet> = {}): LoggedSet => ({ exerciseId, load, reps, rir: 1, ...more });
const me = { bodyweight: 80, rankGroup: 'men' as const };

describe('ranks from logs', () => {
  it('uses the best estimated max shown on Progress, skipping warm-ups, and most pull-up reps', () => {
    const sets = [set('bench', 60, 8), set('bench', 70, 5), set('bench', 150, 5, { warmup: true }), set('pull_up', 0, 7), set('pull_up', 0, 9), set('pull_up', 0, 20, { warmup: true })];
    expect(rankBests([log(1, sets)])).toEqual({ bench: bestE1rm(sets), pull_up: 9 });
  });
  it('shows nothing until bodyweight and group are both given', () => {
    const logs = [log(1, [set('bench', 60, 8)])];
    expect(liftRanks(logs, null)).toBeNull();
    expect(liftRanks(logs, { bodyweight: 80 })).toBeNull();
    expect(liftRanks(logs, { rankGroup: 'men' })).toBeNull();
    expect(liftRanks(logs, me)?.lifts).toHaveLength(1);
  });
  it('reports a rank up from the last saved session only, and never for a first rank', () => {
    const first = log(1, [set('bench', 60, 5), set('pull_up', 0, 4)]);
    const second = log(2, [set('bench', 60, 5), set('pull_up', 0, 5), set('squat', 120, 5)]);
    expect(latestRankUps([first], me)).toEqual([]);
    expect(latestRankUps([second, first], me)).toEqual([{ lift: 'pull_up', rank: 'silver' }]);
    expect(latestRankUps([first, second, log(3, [set('bench', 60, 5)])], me)).toEqual([]);
  });
  it('reports the overall rank going up', () => {
    const base = log(1, [set('bench', 50, 5), set('squat', 80, 5), set('deadlift', 95, 5)]);
    const ups = latestRankUps([base, log(2, [set('bench', 100, 5), set('squat', 130, 5), set('deadlift', 150, 5)])], me);
    expect(ups[0].lift).toBe('overall');
    expect(ups).toHaveLength(4);
  });
});
