import { describe, expect, it } from 'vitest';
import {
  C25K, C25K_STANDARD_WEEK1, ceilSecs, describeBlocks, elapsedMs, expandPhases, nextProgramRun, pauseClock, phaseAt, programRun, resumeClock,
  runningSecs, startClock, structureError, totalSecs, USER_WEEK1,
} from './runs';

const MIN = 60;

describe("the user's week-1 run", () => {
  const phases = expandPhases(USER_WEEK1);

  it('is a 5-minute warm-up walk, 4 x (5 min run + 2 min walk), then a 5-minute cool-down walk', () => {
    expect(phases.map((p) => [p.kind, p.secs / MIN])).toEqual([
      ['warmup', 5],
      ['run', 5], ['walk', 2], ['run', 5], ['walk', 2], ['run', 5], ['walk', 2], ['run', 5], ['walk', 2],
      ['cooldown', 5],
    ]);
  });

  it('reaches the end of the intervals at 33:00 and finishes at 38:00 with the cool-down', () => {
    // 5' warm-up + 4 x 7' = 33'; the 5' cool-down walk brings the whole session to 38'.
    const cooldown = phases[phases.length - 1];
    expect(cooldown.start).toBe(33 * MIN);
    expect(totalSecs(USER_WEEK1)).toBe(38 * MIN);
    expect(runningSecs(USER_WEEK1)).toBe(20 * MIN);
  });

  it('phase starts are contiguous', () => {
    for (let i = 1; i < phases.length; i++) expect(phases[i].start).toBe(phases[i - 1].start + phases[i - 1].secs);
  });

  it('is the template for every run of week 1, and describes itself', () => {
    expect(programRun(1, 2)).toEqual(USER_WEEK1);
    expect(describeBlocks(USER_WEEK1)).toBe("4 × (5' run + 2' walk)");
    expect(describeBlocks(C25K_STANDARD_WEEK1)).toBe('8 × (1\' run + 1\'30" walk)');
  });
});

describe('Couch-to-5K program', () => {
  it('has 9 weeks of 3 valid runs that end at 30 minutes of continuous running', () => {
    expect(C25K).toHaveLength(9);
    for (const w of C25K) for (const r of w.runs) expect(structureError(r)).toBeNull();
    const w9 = expandPhases(programRun(9, 3)).filter((p) => p.kind === 'run');
    expect(w9).toEqual([{ kind: 'run', secs: 30 * MIN, start: 5 * MIN }]);
  });

  it('never shortens the longest continuous run from one week to the next', () => {
    const longest = C25K.map((w) => Math.max(...w.runs.flatMap((r) => r.blocks.map((b) => b.run))));
    for (let i = 1; i < longest.length; i++) expect(longest[i]).toBeGreaterThanOrEqual(longest[i - 1]);
  });

  it('marks where each week comes from', () => {
    expect(C25K[0].source).toBe('user-example');
    expect(C25K.slice(1, 4).every((w) => w.source === 'estimate')).toBe(true);
    expect(C25K.slice(4).every((w) => w.source === 'common-c25k')).toBe(true);
  });

  it('returns copies, so editing a run never changes the template', () => {
    const r = programRun(1, 1);
    r.blocks[0].reps = 9;
    expect(programRun(1, 1).blocks[0].reps).toBe(4);
  });

  it('suggests the run after the latest one logged', () => {
    expect(nextProgramRun([])).toEqual({ program: 'c25k', week: 1, run: 1 });
    const wed = { id: 'a', date: '2026-12-09T07:00:00.000Z', planned: { program: 'c25k' as const, week: 1, run: 1 } };
    expect(nextProgramRun([wed])).toEqual({ program: 'c25k', week: 1, run: 2 });
    expect(nextProgramRun([wed, { id: 'b', date: '2026-12-10T07:00:00.000Z' }])).toEqual({ program: 'c25k', week: 1, run: 2 }); // free runs don't move the program
    expect(nextProgramRun([{ ...wed, planned: { program: 'c25k', week: 1, run: 3 } }])).toEqual({ program: 'c25k', week: 2, run: 1 });
    expect(nextProgramRun([{ ...wed, planned: { program: 'c25k', week: 9, run: 3 } }])).toEqual({ program: 'c25k', week: 9, run: 3 });
  });

  it('rejects broken edits', () => {
    expect(structureError({ warmup: 300, blocks: [], cooldown: 300 })).toMatch(/at least one run/);
    expect(structureError({ warmup: 300, blocks: [{ run: 0, walk: 60, reps: 2 }], cooldown: 300 })).toMatch(/at least one run/);
    expect(structureError({ warmup: 300, blocks: [{ run: 60, walk: 60, reps: 0 }], cooldown: 300 })).toMatch(/repeats/);
    expect(structureError({ warmup: -1, blocks: [{ run: 60, walk: 60, reps: 1 }], cooldown: 300 })).toMatch(/Warm-up/);
  });
});

describe('timestamp-based timer', () => {
  const phases = expandPhases(USER_WEEK1);
  const T0 = 1_765_000_000_000;
  const s = (n: number) => n * 1000;

  it('derives the phase from elapsed time, not from ticks', () => {
    const c = startClock(T0);
    expect(phaseAt(phases, elapsedMs(c, T0) / 1000)).toMatchObject({ index: 0, left: 300, done: false });
    // One reading 6 minutes later, however many ticks were missed (locked screen, throttled tab).
    const at = phaseAt(phases, elapsedMs(c, T0 + s(6 * MIN)) / 1000);
    expect(at.phase!.kind).toBe('run');
    expect(at.left).toBe(4 * MIN);
    expect(phaseAt(phases, elapsedMs(c, T0 + s(5 * MIN + 5 * MIN)) / 1000).phase!.kind).toBe('walk');
  });

  it('stops while paused and continues from the same point after one or more pauses', () => {
    let c = startClock(T0);
    c = pauseClock(c, T0 + s(100));
    expect(elapsedMs(c, T0 + s(500)) / 1000).toBe(100); // paused: time does not move
    expect(pauseClock(c, T0 + s(600))).toBe(c); // pausing twice changes nothing
    c = resumeClock(c, T0 + s(700)); // paused for 600 s
    expect(elapsedMs(c, T0 + s(700)) / 1000).toBe(100);
    expect(resumeClock(c, T0 + s(800))).toBe(c); // resuming while running changes nothing
    c = pauseClock(c, T0 + s(900)); // 200 s more running: 300 s in
    c = resumeClock(c, T0 + s(1000)); // paused 100 s
    const e = elapsedMs(c, T0 + s(1000 + 50)) / 1000; // + 50 s
    expect(e).toBe(350);
    const at = phaseAt(phases, e); // 5'50": inside the first run (5'-10')
    expect(at.phase!.kind).toBe('run');
    expect(at.index).toBe(1);
    expect(at.left).toBe(250);
    expect(c).toEqual({ startedAt: T0, pausedMs: s(700), pausedAt: null });
  });

  it('a clock read before its start is zero, and the run is done after the last phase', () => {
    expect(elapsedMs(startClock(T0), T0 - 5000)).toBe(0);
    const end = phaseAt(phases, 38 * MIN);
    expect(end).toMatchObject({ done: true, phase: null, index: phases.length, elapsed: 38 * MIN, total: 38 * MIN });
    expect(phaseAt(phases, 99 * MIN).elapsed).toBe(38 * MIN);
    expect(phaseAt(phases, 33 * MIN - 0.001).phase!.kind).toBe('walk');
    expect(phaseAt(phases, 33 * MIN).phase!.kind).toBe('cooldown');
  });

  it('rounds the countdown up so the last second reads 1, not 0', () => {
    expect(ceilSecs(2.2)).toBe(3);
    expect(ceilSecs(0.1)).toBe(1);
    expect(ceilSecs(3)).toBe(3);
    expect(ceilSecs(0)).toBe(0);
  });
});
