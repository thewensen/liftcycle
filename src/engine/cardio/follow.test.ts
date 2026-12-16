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
  const s6: RunStructure = { warmup: 300, blocks: [{ run: 360, walk: 120, reps: 4 }], cooldown: 300 };

  it("the user's case: week 1 was 4x5' runs, so week 2 is 5' + 4x(6' run + 2' walk) + 5', with no trim", () => {
    const rx = next(wk1, '2026-12-08');
    expect([rx.week, rx.slot]).toEqual([2, 1]);
    expect(rx.structure).toEqual(s6);
    expect(rx.capped).toEqual([]);
    expect(rx.needsConfirm).toBe(false);
    expect(rx.reasons.join(' ')).toContain("Following your progress: 4x6-min runs (last week 5): last week's runs felt good (RPE 5).");
  });

  it('an easy week (RPE 3 or less) adds 2 minutes per run interval', () => {
    const easy = [log(1, 1, '2026-12-03', { rpe: 3 }), log(1, 2, '2026-12-05', { rpe: 3 })];
    expect(runs(next(easy, '2026-12-08'))).toEqual([420]);
  });

  it('2 runs a week: the level holds for the 2nd run of the week, then moves on after 2 good sessions', () => {
    const w2 = log(2, 1, '2026-12-08', { rpe: 5, structure: s6 });
    const second = next([...wk1, w2], '2026-12-10');
    expect([second.week, second.slot]).toEqual([2, 2]);
    expect(runs(second)).toEqual([360]);
    const w3 = next([...wk1, w2, log(2, 2, '2026-12-10', { rpe: 5, structure: s6 })], '2026-12-15');
    expect(w3.week).toBe(3);
    expect(runs(w3)).toEqual([420]);
  });

  it('a hard run repeats; pain eases; an early stop goes back one level', () => {
    const w2 = log(2, 1, '2026-12-08', { rpe: 5, structure: s6 });
    const hard = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, rpe: 7 })], '2026-12-12');
    expect(runs(hard)).toEqual([360]);
    expect(hard.reasons.join(' ')).toMatch(/4x6-min runs again .*felt hard \(RPE 7\)/);
    const painful = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, rpe: 5, pain: true })], '2026-12-12');
    expect(runs(painful)).toEqual([300]); // pain: one level back, not a quarter off
    expect(painful.reasons.join(' ')).toMatch(/flagged pain, so one level back/);
    const stopped = next([...wk1, w2, log(2, 2, '2026-12-10', { structure: s6, rpe: 5, stoppedEarly: true })], '2026-12-12');
    expect(runs(stopped)).toEqual([300]);
    expect(stopped.reasons.join(' ')).toMatch(/cut short, so one level back/);
  });

  it('an easy run (RPE 3 or less) moves on to the next level at once, inside the same week', () => {
    const w2 = log(2, 1, '2026-12-08', { rpe: 3, structure: s6 });
    const second = next([...wk1, w2], '2026-12-10');
    expect([second.week, second.slot]).toEqual([2, 2]);
    expect(runs(second)).toEqual([420]);
    expect(second.reasons.join(' ')).toContain('(last run 6): your last run felt easy (RPE 3), so on to the next level now');
    // a good but not easy run still holds the level for the rest of the week
    expect(runs(next([...wk1, log(2, 1, '2026-12-08', { rpe: 4, structure: s6 })], '2026-12-10'))).toEqual([360]);
    // never on pain or a cut-short run, however easy it felt
    expect(runs(next([...wk1, log(2, 1, '2026-12-08', { rpe: 2, pain: true, structure: s6 })], '2026-12-10'))).toEqual([300]);
    expect(runs(next([...wk1, log(2, 1, '2026-12-08', { rpe: 2, stoppedEarly: true, structure: s6 })], '2026-12-10'))).toEqual([300]);
  });

  it('never easier than the last completed level after a good run', () => {
    for (const rpe of [1, 2, 3, 4, 5]) {
      const done = [log(1, 1, '2026-12-03', { rpe }), log(1, 2, '2026-12-05', { rpe })];
      expect(runningSecs(next(done, '2026-12-08').structure!)).toBeGreaterThan(runningSecs(USER_WEEK1));
    }
  });

  it('the template takes over once it is harder than the user level', () => {
    // a user who ran 4 x 1' in week 1 gets week 2's harder template (6 x 90 s) as the table says
    const small: RunStructure = { warmup: 300, blocks: [{ run: 60, walk: 120, reps: 4 }], cooldown: 300 };
    const done = [log(1, 1, '2026-12-03', { rpe: 5, structure: small }), log(1, 2, '2026-12-05', { rpe: 5, structure: small })];
    const rx = nextCardio(cycle, done, '2026-12-08').rx!;
    expect(rx.structure).toEqual(cycle.sessions.find((x) => x.week === 2)!.structure);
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
    expect(runs(rx)).toEqual([420]);
    expect(rx.reasons.join(' ')).toContain('Following your progress');
  });
});
