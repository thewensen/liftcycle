import { describe, expect, it } from 'vitest';
import { heatLevel } from './BodyHeatmap';

describe('heatLevel', () => {
  it('bins sets against the same band as the weekly bars', () => {
    const band: [number, number] = [8, 17];
    expect(heatLevel(0, band)).toBe(0);
    expect(heatLevel(NaN, band)).toBe(0);
    expect(heatLevel(3, band)).toBe(1);
    expect(heatLevel(7.5, band)).toBe(2);
    expect(heatLevel(8, band)).toBe(3);
    expect(heatLevel(13.5, band)).toBe(3); // was "above target" at 1.5x the floor
    expect(heatLevel(17, band)).toBe(3);
    expect(heatLevel(17.5, band)).toBe(4);
  });
});
