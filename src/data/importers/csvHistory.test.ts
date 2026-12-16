import { describe, expect, it } from 'vitest';
import { convertIronLedger } from './ironLedger';
import { csvToIronLedger, isHistoryCsv, parseCsv } from './csvHistory';

const STRONG = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE,Weight Unit
2026-12-01 18:00:00,"Push, A",1h,Bench Press (Barbell),1,220,5,0,0,,,8,lb
2026-12-01 18:00:00,"Push, A",1h,Bench Press (Barbell),2,220,5,0,0,,,,lb
`;
const HEVY = `"title","start_time","exercise_title","set_index","set_type","weight_kg","reps","rpe"
"Legs","2026-12-02 09:00:00","Squat (Barbell)",0,"warmup",60,8,
"Legs","2026-12-02 09:00:00","Squat (Barbell)",1,"normal",100,5,9
`;

describe('csv history import', () => {
  it('parses quotes and detects the formats', () => {
    expect(parseCsv('a,"b,c"\n"d""e",f\r\n')).toEqual([['a', 'b,c'], ['d"e', 'f']]);
    expect(isHistoryCsv(STRONG)).toBe(true);
    expect(isHistoryCsv(HEVY)).toBe(true);
    expect(isHistoryCsv('{"app":"Iron Ledger"}')).toBe(false);
  });
  it('converts lb to kg, keeps RPE as reps left, and imports through the shared converter', () => {
    const file = csvToIronLedger(STRONG, '2026-12-16T00:00:00Z');
    const imp = convertIronLedger(file, '2026-12-16T00:00:00Z');
    expect(imp.preview.sessions).toBe(1);
    expect(imp.preview.sets).toBe(2);
    const set = imp.logs[0].sets[0];
    expect(set.load).toBeCloseTo(99.79, 1);
    expect(set.rir).toBe(2);
  });
  it('skips Hevy warm-up sets and is deterministic (same ids on re-import)', () => {
    const a = convertIronLedger(csvToIronLedger(HEVY, 'x'), '2026-12-16T00:00:00Z');
    const b = convertIronLedger(csvToIronLedger(HEVY, 'y'), '2026-12-17T00:00:00Z');
    expect(a.logs[0].sets).toHaveLength(1);
    expect(a.logs.map((l) => l.id)).toEqual(b.logs.map((l) => l.id));
  });
  it('rejects a CSV without lifting columns', () => {
    expect(() => csvToIronLedger('a,b\n1,2\n', 'x')).toThrow();
  });
});
