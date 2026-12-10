import { describe, expect, it } from 'vitest';
import { estimate1RM, ewma, floorLoad, pctOf1RM, roundLoad, sessionE1RM, setConfidence, updateTrend } from './e1rm';

describe('estimate1RM', () => {
  it('uses Epley with reps-to-failure = reps + RIR', () => {
    expect(estimate1RM(100, 5, 0)).toBeCloseTo(116.667, 2);
    expect(estimate1RM(100, 5, 2)).toBeCloseTo(123.333, 2);
  });
  it('rejects unusable sets', () => {
    expect(estimate1RM(0, 5)).toBeNull();
    expect(estimate1RM(100, 0)).toBeNull();
    expect(estimate1RM(50, 12, 1)).toBeNull(); // 13 reps to failure
    expect(estimate1RM(50, 12, 0)).not.toBeNull();
  });
  it('treats negative RIR as zero', () => {
    expect(estimate1RM(100, 5, -2)).toBe(estimate1RM(100, 5, 0));
  });
});

describe('pctOf1RM', () => {
  it('inverts the estimate', () => {
    const e = estimate1RM(100, 6, 2)!;
    expect(e * pctOf1RM(6, 2)).toBeCloseTo(100, 6);
  });
});

describe('setConfidence', () => {
  it('is higher near failure and lower for novices', () => {
    expect(setConfidence(1, 24)).toBe(1);
    expect(setConfidence(5, 24)).toBe(0.5);
    expect(setConfidence(1, 3)).toBeCloseTo(0.7);
    expect(setConfidence(undefined, 24)).toBe(0.6);
  });
});

describe('sessionE1RM', () => {
  it('ignores warm-ups and returns null with no usable sets', () => {
    expect(sessionE1RM([{ exerciseId: 'squat', load: 60, reps: 5, warmup: true }], 24)).toBeNull();
    expect(sessionE1RM([{ exerciseId: 'squat', load: 40, reps: 20, rir: 0 }], 24)).toBeNull();
  });
  it('lies between the weighted mean and the best set', () => {
    const v = sessionE1RM([
      { exerciseId: 'squat', load: 100, reps: 5, rir: 1 },
      { exerciseId: 'squat', load: 100, reps: 3, rir: 1 },
    ], 24)!;
    expect(v).toBeGreaterThan(estimate1RM(100, 3, 1)!);
    expect(v).toBeLessThanOrEqual(estimate1RM(100, 5, 1)!);
  });
});

describe('trend', () => {
  it('ewma starts at the first value and moves part way', () => {
    expect(ewma(null, 100)).toBe(100);
    const v = ewma(100, 110);
    expect(v).toBeGreaterThan(100);
    expect(v).toBeLessThan(110);
  });
  it('caps per-session increases (upper 2.5%, lower 4%)', () => {
    expect(updateTrend(100, 200, false)).toBeCloseTo(102.5);
    expect(updateTrend(100, 200, true)).toBeCloseTo(104);
    expect(updateTrend(100, 90, true)).toBeLessThan(100); // decreases are not capped
  });
});

describe('load rounding', () => {
  it('rounds to the increment and never below one increment', () => {
    expect(roundLoad(61.2, 2.5)).toBe(60);
    expect(roundLoad(61.3, 2.5)).toBe(62.5);
    expect(roundLoad(0.3, 2.5)).toBe(2.5);
    expect(floorLoad(62.4, 2.5)).toBe(60);
    expect(floorLoad(62.5, 2.5)).toBe(62.5);
  });
  it('floorLoad returns the load unchanged for a non-positive increment', () => {
    expect(floorLoad(42.3, 0)).toBe(42.3);
    expect(floorLoad(42.3, -1)).toBe(42.3);
  });
});
