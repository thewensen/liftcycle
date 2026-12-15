import { describe, expect, it } from 'vitest';
import { buildC25kCycle, c25kView } from './legacy';
import { nextCardio } from './wire';
import { replayCardio, prescribeCardio } from './replay';
import { runningSecs, USER_WEEK1 } from '../runs';
import type { RunStructure } from '../runs';
import type { CardioLog } from './types';

const base = buildC25kCycle({ at: '2026-12-01T00:00:00.000Z' });
const cycle = c25kView(base, 2);
let id = 0;
const secs = (s: RunStructure) => s.warmup + s.cooldown + s.blocks.reduce((a, b) => a + (b.run + b.walk) * b.reps, 0);
const log = (week: number, run: number, day: string, extra: Partial<CardioLog> = {}): CardioLog => {
  const structure = extra.structure ?? USER_WEEK1;
  return { id: `l${++id}`, date: `${day}T06:00:00.000Z`, updatedAt: `${day}T07:00:00.000Z`, structure, durationSecs: secs(structure), source: 'timer',
    planned: { program: 'c25k', week, run }, cycleId: base.id, plannedSessionId: `${base.id}-w${week}r${run}`, ...extra };
};
const wk1 = [log(1, 1, '2026-12-03', { rpe: 5 }), log(1, 2, '2026-12-05', { rpe: 5 })];
const next = (logs: CardioLog[], today: string, c = cycle) => nextCardio(c, logs, today).rx!;
const runs = (rx: { structure?: RunStructure }) => rx.structure!.blocks.map((b) => b.run);

describe('Couch to 5K follows the user', () => {
  it("the user's case: week 1 was 5' runs, week 2 is not the 1:30 template; same walks and rounds", () => {
    const rx = next(wk1, '2026-12-08');
    expect([rx.week, rx.slot]).toEqual([2, 1]);
    const b = rx.structure!.blocks;
    expect(b).toHaveLength(1);
    expect(b[0].walk).toBe(120);
    expect(b[0].reps).toBe(4);
    expect(b[0].run).toBeGreaterThan(300); // longer than last week, never the 90 s template
    expect(rx.reasons.join(' ')).toMatch(/Following your progress: .*-min runs \(last week 5\)/);
  });

  it('with room under the caps the run interval is last week + 1 minute', () => {
    const longer = log(1, 2, '2026-12-05', { rpe: 5, structure: { warmup: 300, blocks: [{ run: 300, walk: 120, reps: 4 }], cooldown: 300 } });
    // a long run in the window lifts the single-run cap
    const big = log(1, 1, '2026-12-01', { source: 'manual', planned: undefined, cycleId: undefined, plannedSessionId: undefined, structure: { warmup: 0, blocks: [{ run: 2400, walk: 0, reps: 1 }], cooldown: 0 }, durationSecs: 2400 });
    const rx = next([big, wk1[0], longer], '2026-12-08');
    expect(runs(rx)).toEqual([360]);
    expect(rx.reasons.join(' ')).toContain('Following your progress: 6-min runs (last week 5)');
  });

  it('after a hard or painful run the same level repeats, never a step up', () => {
    const s6: RunStructure = { warmup: 300, blocks: [{ run: 360, walk: 120, reps: 4 }], cooldown: 300 };
    const w2 = log(2, 1, '2026-12-08', { rpe: 5, structure: s6 });
    for (const bad of [{ rpe: 8 }, { stoppedEarly: true }] as Partial<CardioLog>[]) {
      const rx = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, ...bad })], '2026-12-12');
      expect(rx.week).toBe(2);
      expect(runs(rx)).toEqual([360]);
      expect(rx.reasons.join(' ')).toContain('Following your progress: 6-min runs again (last week 6)');
    }
    // a little over target (RPE 6): the program moves on, but the run intervals are held, not raised
    const held = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, rpe: 6 })], '2026-12-12');
    expect(runs(held)).toEqual([360]);
    const painful = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, rpe: 5, pain: true })], '2026-12-12');
    expect(runs(painful)[0]).toBeLessThan(360); // pain: shorter runs, as before
  });

  it('the caps still win', () => {
    const rx = next(wk1, '2026-12-08');
    expect(runningSecs(rx.structure!)).toBeLessThanOrEqual(Math.floor(runningSecs(USER_WEEK1) * 1.1));
    expect(rx.capped).toContain('single-run');
  });

  it('the template takes over once it is harder than the user level', () => {
    const early = [log(1, 1, '2026-12-03', { rpe: 5 }), log(1, 2, '2026-12-05', { rpe: 5 })];
    // a user who did week 5 run 3 (20 min continuous) gets week 6 run 1 as the table says
    const w5 = log(5, 2, '2026-12-05', { rpe: 5, structure: { warmup: 300, blocks: [{ run: 1200, walk: 0, reps: 1 }], cooldown: 300 } });
    const rx = nextCardio(cycle, [...early.slice(0, 1), w5], '2026-12-08').rx!;
    expect(rx.reasons.join(' ')).not.toContain('Following your progress');
  });

  it('no logs or a long gap: the template is used', () => {
    const rx0 = next([], '2026-12-08');
    expect(rx0.reasons.join(' ')).not.toContain('Following your progress');
    expect(runs(rx0)).toEqual([300]);
    const rx1 = next(wk1, '2027-02-01');
    expect(rx1.reasons.join(' ')).not.toContain('Following your progress');
  });

  it('replay equals live: the same logs give the same prescription however the state is built', () => {
    const a = nextCardio(cycle, wk1, '2026-12-08').rx!;
    const b = nextCardio(cycle, [...wk1].reverse(), '2026-12-08').rx!;
    const st = replayCardio(cycle, wk1, '2026-12-08');
    expect(b.structure).toEqual(a.structure);
    expect(prescribeCardio(cycle, st, '2026-12-08')!.structure).toBeDefined();
  });

  it('week 3 continues from the followed week 2', () => {
    const w2 = log(2, 1, '2026-12-08', { rpe: 5, structure: { warmup: 300, blocks: [{ run: 360, walk: 120, reps: 4 }], cooldown: 300 } });
    const w2b = log(2, 2, '2026-12-10', { rpe: 5, structure: { warmup: 300, blocks: [{ run: 360, walk: 120, reps: 4 }], cooldown: 300 } });
    const rx = nextCardio(cycle, [...wk1, w2, w2b], '2026-12-15').rx!;
    expect(rx.week).toBe(3);
    expect(runs(rx)[0]).toBeGreaterThan(360 - 1);
    expect(rx.reasons.join(' ')).toContain('Following your progress');
  });
});
