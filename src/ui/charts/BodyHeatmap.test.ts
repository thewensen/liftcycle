import { describe, expect, it } from 'vitest';
import { heatLevel } from './BodyHeatmap';

describe('heatLevel', () => {
  it('bins sets against target', () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(NaN)).toBe(0);
    expect(heatLevel(0.3)).toBe(1);
    expect(heatLevel(0.8)).toBe(2);
    expect(heatLevel(1)).toBe(3);
    expect(heatLevel(2)).toBe(4);
  });
});
