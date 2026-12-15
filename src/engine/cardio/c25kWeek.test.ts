import { describe, expect, it } from 'vitest';
import { buildC25kCycle, c25kView, sessionFor } from './legacy';
import { c25kPosition, nextCardio } from './wire';
import { replayCardio } from './replay';
import { weekSessions } from './generate';
import { runningSecs, USER_WEEK1 } from '../runs';
import type { CardioLog } from './types';

const base = buildC25kCycle({ at: '2026-12-01T00:00:00.000Z' });
let id = 0;
const log = (week: number, run: number, day: string, extra: Partial<CardioLog> = {}): CardioLog => ({
  id: `l${++id}`, date: `${day}T06:00:00.000Z`, updatedAt: `${day}T07:00:00.000Z`, structure: USER_WEEK1, durationSecs: 2280, source: 'timer',
  planned: { program: 'c25k', week, run }, cycleId: base.id, plannedSessionId: `${base.id}-w${week}r${run}`, ...extra,
});
const at = (perWeek: number, logs: CardioLog[]) => { const p = c25kPosition(c25kView(base, perWeek), logs); return p && `${p.week}.${p.slot}`; };

describe('Couch to 5K adapts to runs a week', () => {
  it('a week holds the runs a week: 3 = all, 2 = first and hardest, 1 = hardest', () => {
    for (const w of [1, 5, 7]) {
      const all = weekSessions(base, w);
      expect(weekSessions(c25kView(base, 3), w)).toHaveLength(3);
      const two = weekSessions(c25kView(base, 2), w);
      expect(two.map((s) => s.slot)).toEqual([1, 2]);
      expect(two[0].id).toBe(all[0].id);
      expect(runningSecs(two[1].structure!)).toBe(Math.max(...all.slice(1).map((s) => runningSecs(s.structure!))));
      const one = weekSessions(c25kView(base, 1), w);
      expect(one).toHaveLength(1);
      expect(runningSecs(one[0].structure!)).toBe(Math.max(...all.map((s) => runningSecs(s.structure!))));
    }
    expect(c25kView(base, 2).retired!.length).toBe(9);
  });

  it("the user's case: 2 a week, W1R1 and W1R2 done, next is W2R1", () => {
    expect(at(2, [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05')])).toBe('2.1');
    expect(at(2, [log(1, 1, '2026-12-03')])).toBe('1.2');
    expect(at(2, [])).toBe('1.1');
    // an old W1R3 reference counts as a completion at that level and never comes back
    expect(at(2, [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05'), log(1, 3, '2026-12-08')])).toBe('2.1');
    expect(at(2, [log(1, 1, '2026-12-03'), log(1, 3, '2026-12-05')])).toBe('2.1');
  });

  it('3 a week needs 3; 1 a week takes 2 weeks per level', () => {
    expect(at(3, [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05')])).toBe('1.3');
    expect(at(3, [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05'), log(1, 3, '2026-12-07')])).toBe('2.1');
    expect(at(1, [log(1, 1, '2026-12-03')])).toBe('1.1');
    expect(at(1, [log(1, 1, '2026-12-03'), log(1, 1, '2026-12-10')])).toBe('2.1');
  });

  it('advance vs repeat: too hard, pain or cut short repeat the week; RPE target + 1 is fine', () => {
    const ok = log(1, 1, '2026-12-03');
    for (const bad of [{ rpe: 7 }, { pain: true }, { stoppedEarly: true }] as Partial<CardioLog>[]) {
      expect(at(2, [ok, log(1, 2, '2026-12-05', bad)])).toBe('1.1');
    }
    expect(at(2, [ok, log(1, 2, '2026-12-05', { rpe: 6 })])).toBe('2.1');
    // a hard run before the last one does not hold the user back; repeating then finishing advances
    expect(at(2, [log(1, 1, '2026-12-03', { rpe: 9 }), log(1, 2, '2026-12-05')])).toBe('2.1');
    expect(at(2, [ok, log(1, 2, '2026-12-05', { rpe: 9 }), log(1, 1, '2026-12-10'), log(1, 2, '2026-12-12')])).toBe('2.1');
  });

  it('skip and repeat (cursor) still work; the program ends', () => {
    const skip = { ...base, cursor: { ref: { program: 'c25k' as const, week: 3, run: 2 }, at: '2026-12-02T00:00:00.000Z' } };
    expect(c25kPosition(c25kView(skip, 2), [log(1, 1, '2026-12-01')])).toMatchObject({ week: 3, slot: 2 });
    expect(c25kPosition(c25kView(skip, 2), [log(3, 2, '2026-12-05')])).toMatchObject({ week: 4, slot: 1 });
    const done = Array.from({ length: 9 }, (_, w) => [log(w + 1, 1, '2026-12-03'), log(w + 1, 2, '2026-12-05')]).flat();
    expect(at(2, done)).toBeNull();
  });

  it('changing runs a week mid-program re-plans from the current position (no reset)', () => {
    const logs = [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05'), log(2, 1, '2026-12-10')];
    expect(at(2, logs)).toBe('2.2');
    expect(at(3, logs)).toBe('2.2'); // week 2 already started: never sent back
    expect(at(1, logs)).toBe('2.1'); // week 1 done (2 completions at that level), then one at week 2 of two
    expect(at(1, [...logs, log(2, 1, '2026-12-17')])).toBe('3.1');
  });

  it('replay equals live: the prescription follows the position, whatever order the logs arrive in', () => {
    const logs = [log(1, 1, '2026-12-03'), log(1, 2, '2026-12-05')];
    const view = c25kView(base, 2);
    const n = nextCardio(view, logs, '2026-12-14');
    expect(n.rx).toMatchObject({ week: 2, slot: 1 });
    expect(nextCardio(view, [...logs].reverse(), '2026-12-14').rx!.sessionId).toBe(n.rx!.sessionId);
    expect(replayCardio(view, logs, '2026-12-14').logs).toHaveLength(2); // old ids still resolve through retired
    expect(sessionFor(view, { program: 'c25k', week: 1, run: 3 })?.id).toBe('c25k-legacy-w1r3');
    // a new calendar week keeps the position: nothing from the finished week 1 comes back
    expect(nextCardio(view, logs.slice(0, 1), '2026-12-20').rx).toMatchObject({ week: 1, slot: 2 });
    expect(nextCardio(view, logs, '2027-01-20').rx).toMatchObject({ week: 2, slot: 1 });
  });
});
