import { describe, expect, it } from 'vitest';
import { RANK_FROM, RANKED_LIFTS, RANKS, rankLift, rankSummary } from './ranks';

describe('rankLift', () => {
  it('makes a typical competitor Diamond, beating about half of them', () => {
    const r = rankLift('squat', 188, 'men', 80)!;
    expect(r).toMatchObject({ rank: 'diamond', beats: 50, next: null, source: 'competition' });
    expect(r.score).toBeCloseTo(1);
  });
  it('changes rank exactly on the threshold', () => {
    const gold = rankLift('bench', 100, 'men', 80)!.ladder.find((l) => l.rank === 'gold')!.at;
    expect(rankLift('bench', gold, 'men', 80)!.rank).toBe('gold');
    expect(rankLift('bench', gold - 0.1, 'men', 80)!).toMatchObject({ rank: 'silver', next: { rank: 'gold', at: gold } });
  });
  it('asks more of heavier lifters and never less, at any bodyweight', () => {
    for (const group of ['men', 'women'] as const) for (const lift of ['squat', 'bench', 'deadlift', 'rdl', 'ohp', 'row'] as const) {
      let prev = 0;
      for (let bw = 35; bw <= 200; bw += 2.5) {
        const at = rankLift(lift, 50, group, bw)!.ladder[5].at;
        expect(at).toBeGreaterThanOrEqual(prev);
        prev = at;
      }
    }
  });
  it('scores never fall as the lift goes up', () => {
    for (const group of ['men', 'women'] as const) for (const lift of RANKED_LIFTS) {
      let prev = { score: 0, beats: 0 };
      for (let v = 1; v <= 400; v++) {
        const r = rankLift(lift, v, group, 75)!;
        expect(r.score).toBeGreaterThan(prev.score);
        expect(r.beats ?? 0).toBeGreaterThanOrEqual(prev.beats);
        prev = { score: r.score, beats: r.beats ?? 0 };
      }
    }
  });
  it('ranks pull-ups by reps, and gives estimates no percentile', () => {
    expect(rankLift('pull_up', 5, 'men', 80)).toMatchObject({ rank: 'silver', unit: 'reps', source: 'estimate', next: { rank: 'gold', at: 11 } });
    expect(rankLift('pull_up', 5, 'women', 60)!.rank).toBe('silver');
    expect(rankLift('pull_up', 30, 'men', 80)!.rank).toBe('diamond');
    expect(rankLift('ohp', 50, 'men', 80)!.beats).toBeUndefined();
  });
  it('ranks the Romanian deadlift on its own, at three quarters of the deadlift, as an estimate', () => {
    const [dl, rdl] = [rankLift('deadlift', 150, 'men', 78)!, rankLift('rdl', 112.5, 'men', 78)!];
    expect(rdl.score).toBeCloseTo(dl.score);
    expect(rdl).toMatchObject({ rank: dl.rank, source: 'estimate' });
    expect(rdl.beats).toBeUndefined();
    expect(rankSummary({ rdl: 112.5 }, 'men', 78).unranked).toContain('deadlift');
  });
  it('gives no rank without a usable result or bodyweight', () => {
    for (const [v, bw] of [[0, 80], [NaN, 80], [Infinity, 80], [100, 0]]) expect(rankLift('squat', v, 'men', bw)).toBeNull();
  });
  it('has rising thresholds', () => {
    RANKS.slice(1).forEach((r, i) => expect(RANK_FROM[r]).toBeGreaterThan(RANK_FROM[RANKS[i]]));
  });
});

describe('rankSummary', () => {
  it('needs three lifts for an overall rank', () => {
    const s = rankSummary({ squat: 120, bench: 80 }, 'men', 78);
    expect(s).toMatchObject({ overall: null, behind: null, unranked: ['deadlift', 'rdl', 'ohp', 'row', 'pull_up'] });
    expect(rankSummary({ squat: 120, bench: 80, deadlift: 140 }, 'men', 78).overall?.rank).toBe('silver');
  });
  it('names a lift only when it is clearly behind the others', () => {
    expect(rankSummary({ squat: 122, bench: 80, ohp: 35, deadlift: 145 }, 'men', 78).behind).toBe('ohp');
    expect(rankSummary({ squat: 122, bench: 79, ohp: 51, deadlift: 143 }, 'men', 78).behind).toBeNull();
  });
  it('handles no lifts, and one huge lift does not carry the rest', () => {
    expect(rankSummary({}, 'men', 78)).toMatchObject({ lifts: [], overall: null, behind: null });
    expect(rankSummary({ squat: 900, bench: 50, ohp: 30 }, 'men', 80).overall?.rank).toBe('silver');
  });
});
