import { describe, expect, it } from 'vitest';
import { ringJoins } from './ringJoins';

// 2 Nov 2026 is a Monday.
const at = (week: number, date: string) => ({ week, date: `${date}T18:00:00` });
const none = new Set<number>();

describe('ringJoins', () => {
  it('joins finished weeks only', () => {
    expect(ringJoins([true, true, false, false], none, [])).toEqual(['fine', 'fine', null, null]);
  });
  it('is thicker after a deload', () => {
    expect(ringJoins([true, true, true], new Set([2]), [])).toEqual(['fine', 'thick', 'fine']);
  });
  it('is thicker before a week that starts after a missed week', () => {
    const logs = [at(1, '2026-11-02'), at(1, '2026-11-08'), at(2, '2026-11-16'), at(2, '2026-11-18')];
    expect(ringJoins([true, true, false], none, logs)).toEqual(['thick', 'fine', null]);
  });
  it('is thicker after a week with a missed week inside it, in any log order', () => {
    const logs = [at(2, '2026-11-25'), at(1, '2026-11-02'), at(2, '2026-11-10')];
    expect(ringJoins([true, true, false], none, logs)).toEqual(['fine', 'thick', null]);
  });
  it('does not call back-to-back weeks missed, or a break before the cycle', () => {
    const logs = [at(1, '2026-11-02'), at(2, '2026-11-15'), at(3, '2026-11-16')];
    expect(ringJoins([true, true, true], none, logs)).toEqual(['fine', 'fine', 'fine']);
    expect(ringJoins([true], none, [{ date: '2026-09-01T10:00:00' }, at(1, '2026-11-02')])).toEqual(['fine']);
  });
  it('counts a Quick workout as training', () => {
    const logs = [at(1, '2026-11-02'), { date: '2026-11-11T10:00:00' }, at(2, '2026-11-16')];
    expect(ringJoins([true, false], none, logs)).toEqual(['fine', null]);
  });
});
