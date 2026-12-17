import { describe, expect, it } from 'vitest';
import { heatOpacity } from './BodyHeatmap';

describe('heatOpacity', () => {
  it('is zero with no volume and rises to a cap', () => {
    expect(heatOpacity(0)).toBe(0);
    expect(heatOpacity(NaN)).toBe(0);
    expect(heatOpacity(0.5)).toBeLessThan(heatOpacity(1));
    expect(heatOpacity(1)).toBeLessThan(heatOpacity(1.25));
    expect(heatOpacity(5)).toBeCloseTo(0.95);
  });
});
