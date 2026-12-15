import { describe, expect, it } from 'vitest';
import { DEFAULT_RAMP_PCT, longestRecentRunSecs, rampPctOf, recoveryWeekDue, longRunAdvice, RAMP_WARN_PCT, weeklyRampCap } from './caps';

describe('long-run advice (continuous runs, confirm not trim)', () => {
  it('looks at the longest run in the last 30 days, today included', () => {
    const runs = [{ day: '2027-01-01', runSecs: 3000 }, { day: '2027-01-20', runSecs: 1200 }, { day: '2027-01-30', runSecs: 1500 }];
    expect(longestRecentRunSecs(runs, '2027-01-31')).toBe(3000); // 30 days back is the edge
    expect(longestRecentRunSecs(runs, '2027-02-01')).toBe(1500);
    expect(longestRecentRunSecs([{ day: '2027-01-26', runSecs: 999 }], '2027-01-25')).toBe(0); // the future does not count
  });

  it('asks for a confirm above +10% with the reason; never below, never NaN', () => {
    expect(longRunAdvice({ runSecs: 1650, longestSecs: 1500 }).needsConfirm).toBe(false);
    const a = longRunAdvice({ runSecs: 1770, longestSecs: 1500 });
    expect(a).toMatchObject({ needsConfirm: true, pct: 18 });
    expect(a.reason).toMatch(/longest run this month \(25 min, \+18%\): fine if you feel good/);
    for (const x of [{ runSecs: NaN, longestSecs: NaN }, { runSecs: 9999, longestSecs: 0 }]) expect(longRunAdvice(x).needsConfirm).toBe(false);
  });
});

describe('weekly ramp (default only)', () => {
  it('defaults to +10% over the rolling 3-week average', () => {
    const c = weeklyRampCap({ recentWeeksMins: [50, 100, 120, 130] });
    expect(c).toMatchObject({ capMins: Math.floor((350 / 3) * 1.1), rampPct: DEFAULT_RAMP_PCT });
    expect(c.reason).toMatch(/\+10%/);
    expect(c.warning).toBeNull();
  });

  it('defaults to +15% once consistent and warns above 30%', () => {
    expect(weeklyRampCap({ recentWeeksMins: [100], consistent: true })).toMatchObject({ capMins: 115, rampPct: 15 });
    expect(weeklyRampCap({ recentWeeksMins: [100], rampPct: RAMP_WARN_PCT }).warning).toBeNull();
    expect(weeklyRampCap({ recentWeeksMins: [100], rampPct: 40 }).warning).toMatch(/over 30%/);
  });

  it('can be changed or held at 0, and starts from the baseline when there is no history', () => {
    expect(weeklyRampCap({ recentWeeksMins: [100], rampPct: 20 }).capMins).toBe(120);
    const hold = weeklyRampCap({ recentWeeksMins: [100], rampPct: 0 });
    expect(hold.capMins).toBe(100);
    expect(hold.reason).toMatch(/Holding/);
    expect(weeklyRampCap({ recentWeeksMins: [], baselineWeeklyMins: 90 }).capMins).toBe(99);
    expect(weeklyRampCap({ recentWeeksMins: [] }).capMins).toBeNull();
    expect(rampPctOf(-5)).toBe(DEFAULT_RAMP_PCT);
    expect(rampPctOf(NaN)).toBe(DEFAULT_RAMP_PCT);
    expect(weeklyRampCap({ recentWeeksMins: [NaN, -3, 60] }).capMins).toBe(66);
    expect(weeklyRampCap({ recentWeeksMins: [5], floorMins: 30 }).capMins).toBe(30); // never below a usable week
    expect(weeklyRampCap({ recentWeeksMins: [100], floorMins: NaN }).capMins).toBe(110);
  });
});

describe('recovery week rule', () => {
  it('takes planned recovery weeks and brings one forward on RPE drift, at most every 3rd week', () => {
    expect(recoveryWeekDue({ week: 4, plannedRecovery: true, lastRecoveryWeek: 0, rpeDrift: null }).due).toBe(true);
    expect(recoveryWeekDue({ week: 3, plannedRecovery: false, lastRecoveryWeek: 0, rpeDrift: 1.5 })).toMatchObject({ due: true });
    expect(recoveryWeekDue({ week: 6, plannedRecovery: false, lastRecoveryWeek: 4, rpeDrift: 2 }).due).toBe(false);
    expect(recoveryWeekDue({ week: 7, plannedRecovery: false, lastRecoveryWeek: 4, rpeDrift: 0.5 }).due).toBe(false);
  });
});
