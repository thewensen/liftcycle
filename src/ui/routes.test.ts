import { describe, expect, it } from 'vitest';
import { parseRoute } from './routes';

describe('routes', () => {
  it('knows the four tabs and their sub-routes', () => {
    expect(parseRoute('#/today')).toEqual({ tab: 'today', sub: undefined });
    expect(parseRoute('#/plan')).toEqual({ tab: 'plan', sub: undefined });
    expect(parseRoute('#/plan/settings')).toEqual({ tab: 'plan', sub: 'settings' });
    expect(parseRoute('#/progress/cardio')).toEqual({ tab: 'progress', sub: 'cardio' });
    expect(parseRoute('#/settings')).toEqual({ tab: 'settings', sub: undefined });
    expect(parseRoute('')).toEqual({ tab: 'today' });
    expect(parseRoute('#/nonsense')).toEqual({ tab: 'today' });
  });
  it('sends the old Cycle and Cardio routes to Plan', () => {
    expect(parseRoute('#/cycle')).toEqual({ tab: 'plan', sub: undefined });
    expect(parseRoute('#/cycle/settings')).toEqual({ tab: 'plan', sub: 'settings' });
    expect(parseRoute('#/runs')).toEqual({ tab: 'plan', sub: 'cardio' });
  });
});
