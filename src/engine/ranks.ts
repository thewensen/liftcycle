// Strength ranks: the lifter's best lifts against competing lifters of the same size. Pure; nothing is stored.
//
// SOURCE for squat, bench and deadlift: OpenPowerlifting (openpowerlifting.org), whose meet data is public domain.
// Raw results from drug-tested meets in the US, Australia and Canada (USA Powerlifting, APU, CPU), about 100,000 lifters,
// each counted once per lift; read 2026-12-22. `scripts/build-lift-standards.py` rebuilds the tables.
// Do not use Strength Level's standards here: their terms forbid it, including for free apps and derived ratios.
//
// Romanian deadlift, overhead press, row and pull-ups have no competition data, so their targets are rules of thumb (`source: 'estimate'`)
// and never get a percentile:
// - Romanian deadlift ~0.75 x deadlift (the same rule as `RELATIONS` in related.ts);
// - overhead press ~0.65 x bench and barbell row ~0.9 x bench (common coaching proportions, not measurements);
// - pull-ups: Silver is the pass mark and Diamond full marks of the US Marine Corps fitness test at 21-25.
import type { LiftGroup } from './types';

export const RANKS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export type Rank = (typeof RANKS)[number];

/** Share of the typical (median) competitor's lift where each rank starts. Diamond = as strong as a typical competitor. */
export const RANK_FROM: Record<Rank, number> = { iron: 0, bronze: 0.4, silver: 0.55, gold: 0.7, platinum: 0.85, diamond: 1 };

export const RANKED_LIFTS = ['squat', 'deadlift', 'rdl', 'bench', 'ohp', 'row', 'pull_up'] as const;
export type RankedLift = (typeof RANKED_LIFTS)[number];
type CompLift = 'squat' | 'bench' | 'deadlift';

/** Median best lift (kg) by bodyweight, in 10 kg steps from `from`. */
const MEDIANS: Record<LiftGroup, { from: number } & Record<CompLift, number[]>> = {
  men: {
    from: 60,
    squat: [145, 175, 188, 200, 212, 218, 230, 230],
    bench: [95, 112, 122, 130, 140, 142, 152, 152],
    deadlift: [180, 205, 220, 230, 240, 240, 245, 245],
  },
  women: {
    from: 50,
    squat: [95, 105, 115, 120, 122, 125, 132],
    bench: [52, 58, 62, 65, 65, 68, 70],
    deadlift: [118, 128, 138, 140, 142, 145, 148],
  },
};

const PERCENTILES = [1, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99];
/** Share of the median at each of `PERCENTILES`. */
const SHARES: Record<LiftGroup, Record<CompLift, number[]>> = {
  men: {
    squat: [0.48, 0.56, 0.67, 0.75, 0.84, 0.9, 0.95, 1, 1.04, 1.09, 1.15, 1.23, 1.31, 1.44],
    bench: [0.53, 0.6, 0.69, 0.76, 0.85, 0.91, 0.96, 1, 1.05, 1.1, 1.16, 1.25, 1.32, 1.47],
    deadlift: [0.54, 0.61, 0.71, 0.78, 0.86, 0.91, 0.96, 1, 1.04, 1.08, 1.13, 1.2, 1.26, 1.39],
  },
  women: {
    squat: [0.45, 0.52, 0.61, 0.7, 0.81, 0.88, 0.94, 1, 1.06, 1.12, 1.2, 1.31, 1.41, 1.58],
    bench: [0.53, 0.58, 0.65, 0.72, 0.81, 0.88, 0.95, 1, 1.07, 1.14, 1.22, 1.35, 1.47, 1.71],
    deadlift: [0.55, 0.61, 0.69, 0.76, 0.84, 0.9, 0.95, 1, 1.05, 1.1, 1.16, 1.26, 1.33, 1.48],
  },
};

/** Lifts without competition data: a share of the median for a related competition lift. */
const ESTIMATED_FROM: Record<'rdl' | 'ohp' | 'row', { lift: CompLift; share: number }> = {
  rdl: { lift: 'deadlift', share: 0.75 },
  ohp: { lift: 'bench', share: 0.65 },
  row: { lift: 'bench', share: 0.9 },
};

/** Bodyweight pull-ups in one set where each rank starts. */
const PULL_UPS: Record<LiftGroup, Record<Rank, number>> = {
  men: { iron: 0, bronze: 2, silver: 5, gold: 11, platinum: 17, diamond: 23 },
  women: { iron: 0, bronze: 1, silver: 3, gold: 6, platinum: 8, diamond: 11 },
};

/** Best result per ranked lift: an estimated max in kg, or reps for pull-ups. */
export type RankBests = Partial<Record<RankedLift, number>>;

export interface LiftRank {
  lift: RankedLift;
  /** Estimated max in kg, or reps. */
  value: number;
  unit: 'kg' | 'reps';
  rank: Rank;
  /** Position on the shared scale: 1 = a typical competitor. Comparable between lifts, so it also shows balance. */
  score: number;
  next: { rank: Rank; at: number } | null;
  /** Where each rank starts for this lifter, in `unit`. */
  ladder: { rank: Rank; at: number }[];
  source: 'competition' | 'estimate';
  /** Share of competing lifters this beats (1 to 99); competition lifts only. */
  beats?: number;
}

export interface RankSummary {
  lifts: LiftRank[];
  unranked: RankedLift[];
  /** Average of the ranked lifts, once there are `MIN_FOR_OVERALL`. */
  overall: { rank: Rank; score: number } | null;
  /** The lift well behind the average of the others, if any. */
  behind: RankedLift | null;
}

export const MIN_FOR_OVERALL = 3;
/** A lift this far under the average of the others (on the shared scale) is called out. */
export const BEHIND_GAP = 0.1;
/** One very strong lift counts for no more than this in the average. */
const SCORE_CAP = 1.2;

function medianFor(lift: CompLift, group: LiftGroup, bodyweight: number): number {
  const { from, [lift]: kg } = MEDIANS[group];
  // Lighter than the table: scale down by body size (strength grows with about bodyweight^(2/3)).
  if (bodyweight < from) return kg[0] * Math.pow(bodyweight / from, 2 / 3);
  const at = Math.min((bodyweight - from) / 10, kg.length - 1);
  const i = Math.min(Math.floor(at), kg.length - 2);
  return kg[i] + (kg[i + 1] - kg[i]) * (at - i);
}

function beatsShare(share: number, table: number[]): number {
  const i = table.findIndex((x) => x > share);
  if (i === 0) return 1;
  if (i < 0) return 99;
  const p = PERCENTILES[i - 1] + ((PERCENTILES[i] - PERCENTILES[i - 1]) * (share - table[i - 1])) / (table[i] - table[i - 1]);
  return Math.max(1, Math.floor(p));
}

const rankAt = (score: number): Rank => [...RANKS].reverse().find((r) => score >= RANK_FROM[r] - 1e-9) ?? 'iron';

/** Reps on the shared scale: straight lines between the ranks, flat growth beyond Diamond. */
function repsScore(reps: number, ladder: Record<Rank, number>): number {
  const i = RANKS.findIndex((r) => ladder[r] > reps);
  if (i < 0) return reps / ladder.diamond;
  const [a, b] = [RANKS[i - 1], RANKS[i]];
  return RANK_FROM[a] + ((RANK_FROM[b] - RANK_FROM[a]) * (reps - ladder[a])) / (ladder[b] - ladder[a]);
}

export function rankLift(lift: RankedLift, value: number, group: LiftGroup, bodyweight: number): LiftRank | null {
  if (!(value > 0) || !Number.isFinite(value) || !(bodyweight > 0)) return null;
  const reps = lift === 'pull_up';
  const comp = lift === 'squat' || lift === 'bench' || lift === 'deadlift';
  const typicalKg = () => {
    if (lift === 'pull_up') return 0;
    if (lift === 'squat' || lift === 'bench' || lift === 'deadlift') return medianFor(lift, group, bodyweight);
    const from = ESTIMATED_FROM[lift];
    return medianFor(from.lift, group, bodyweight) * from.share;
  };
  const typical = typicalKg();
  const score = reps ? repsScore(value, PULL_UPS[group]) : value / typical;
  const rank = rankAt(score);
  const ladder = RANKS.map((r) => ({ rank: r, at: reps ? PULL_UPS[group][r] : RANK_FROM[r] * typical }));
  return {
    lift, value, unit: reps ? 'reps' : 'kg', rank, score, ladder,
    next: ladder[RANKS.indexOf(rank) + 1] ?? null,
    source: comp ? 'competition' : 'estimate',
    ...(comp ? { beats: beatsShare(score, SHARES[group][lift]) } : {}),
  };
}

export function rankSummary(bests: RankBests, group: LiftGroup, bodyweight: number): RankSummary {
  const lifts = RANKED_LIFTS.flatMap((l) => rankLift(l, bests[l] ?? 0, group, bodyweight) ?? []);
  const capped = lifts.map((l) => Math.min(SCORE_CAP, l.score));
  const sum = capped.reduce((a, b) => a + b, 0);
  const enough = lifts.length >= MIN_FOR_OVERALL;
  const low = capped.indexOf(Math.min(...capped));
  const behind = enough && (sum - capped[low]) / (lifts.length - 1) - capped[low] >= BEHIND_GAP;
  return {
    lifts,
    unranked: RANKED_LIFTS.filter((l) => !lifts.some((x) => x.lift === l)),
    overall: enough ? { rank: rankAt(sum / lifts.length), score: sum / lifts.length } : null,
    behind: behind ? lifts[low].lift : null,
  };
}
