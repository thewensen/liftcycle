import { describe, expect, it } from 'vitest';
import {
  sanitiseEquipment, alternativesFor, blockedAlternatives, bodyweightOnly, canDo, DEFAULT_EQUIPMENT, dumbbellLoads, HOME_DEFAULT,
  lightestLoad, loadableLoads, nextLoad, normaliseEquipment, plateBreakdown, platesFor, smallestJump, snapLoad,
  substitute, warmupSets,
} from './equipment';
import { EXERCISES, getExercise } from './exercises';
import type { EquipmentProfile } from './types';

const eq = (over: Partial<EquipmentProfile> = {}): EquipmentProfile => ({ ...DEFAULT_EQUIPMENT, ...over });
const BW_ONLY = eq({ gymType: 'custom', available: ['bodyweight'] });
const BANDS = eq({ gymType: 'custom', available: ['bodyweight', 'band'] });

describe('library tags', () => {
  it('every exercise has requirements, a load type and a pattern', () => {
    for (const e of EXERCISES) {
      expect(e.requires.length, e.id).toBeGreaterThan(0);
      expect(e.loadType, e.id).toBeTruthy();
      expect(e.pattern, e.id).toBeTruthy();
    }
    expect(EXERCISES.length).toBeGreaterThanOrEqual(40);
  });
  it('a commercial gym can do everything', () => {
    for (const e of EXERCISES) expect(canDo(e, DEFAULT_EQUIPMENT), e.id).toBe(true);
  });
});

describe('canDo', () => {
  it('needs every item of at least one requirement group', () => {
    expect(canDo('squat', eq({ available: ['barbell', 'bodyweight'] }))).toBe(false);
    expect(canDo('squat', eq({ available: ['barbell', 'rack'] }))).toBe(true);
    expect(canDo('pulldown', eq({ available: ['cable'] }))).toBe(true);
    expect(canDo('pulldown', eq({ available: ['m_lat_pulldown'] }))).toBe(true);
    expect(canDo('leg_press', HOME_DEFAULT)).toBe(false);
  });
  it('bodyweight is always available', () => {
    expect(canDo('push_up', eq({ available: [] }))).toBe(true);
    expect(normaliseEquipment(eq({ available: ['dumbbell'] })).available).toEqual(['dumbbell', 'bodyweight']);
  });
  it('detects a bodyweight-and-bands-only kit', () => {
    expect(bodyweightOnly(BANDS)).toBe(true);
    expect(bodyweightOnly(HOME_DEFAULT)).toBe(false);
  });
});

describe('snapLoad', () => {
  it('barbell: bar plus pairs of plates; default kit gives 2.5 kg steps', () => {
    expect(snapLoad('squat', DEFAULT_EQUIPMENT, 61)).toBe(60);
    expect(snapLoad('squat', DEFAULT_EQUIPMENT, 61.3)).toBe(62.5);
    expect(snapLoad('squat', DEFAULT_EQUIPMENT, 62.4, 'floor')).toBe(60);
    expect(snapLoad('squat', DEFAULT_EQUIPMENT, 61.25)).toBe(62.5); // ties go up
  });
  it('barbell: never below the empty bar, respects a lighter bar', () => {
    expect(snapLoad('bench', DEFAULT_EQUIPMENT, 5)).toBe(20);
    expect(snapLoad('bench', eq({ barWeight: 15 }), 5)).toBe(15);
    expect(snapLoad('bench', eq({ barWeight: 15 }), 17.4)).toBe(17.5);
  });
  it('barbell: smallest plate sets the jump; microplates make it finer', () => {
    const big = eq({ plates: platesFor(2.5) });
    expect(smallestJump('ohp', big, 40)).toBe(5);
    expect(snapLoad('ohp', big, 42, 'floor')).toBe(40);
    expect(smallestJump('ohp', eq({ plates: platesFor(2.5), microplates: true }), 40)).toBe(0.5);
    expect(platesFor(1)).toEqual([25, 20, 15, 10, 5, 2.5, 1]);
    expect(smallestJump('ohp', eq({ plates: platesFor(5) }), 40)).toBe(10);
  });
  it('dumbbell: nearest in the list, capped at the heaviest pair', () => {
    expect(snapLoad('curl', HOME_DEFAULT, 13)).toBe(14);
    expect(snapLoad('curl', HOME_DEFAULT, 12.9, 'floor')).toBe(12);
    expect(snapLoad('curl', HOME_DEFAULT, 30)).toBe(20);
    expect(snapLoad('curl', HOME_DEFAULT, 0.5)).toBe(2);
    expect(snapLoad('curl', DEFAULT_EQUIPMENT, 12.6)).toBe(12.5);
  });
  it('commercial default: 1 kg steps to 10 kg, then 2.5 kg steps to 50 kg', () => {
    const list = dumbbellLoads(DEFAULT_EQUIPMENT);
    expect(list.slice(0, 11)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12.5]);
    expect(list.at(-1)).toBe(50);
    expect(DEFAULT_EQUIPMENT.dumbbells.max).toBe(50);
  });
  it('snapLoad never prescribes a dumbbell that does not exist', () => {
    const list = new Set(dumbbellLoads(DEFAULT_EQUIPMENT));
    for (let t = 0; t <= 60; t += 0.1) {
      expect(list.has(snapLoad('curl', DEFAULT_EQUIPMENT, t)), `round ${t}`).toBe(true);
      expect(list.has(snapLoad('curl', DEFAULT_EQUIPMENT, t, 'floor')), `floor ${t}`).toBe(true);
    }
    expect(snapLoad('curl', DEFAULT_EQUIPMENT, 11)).toBe(10);
    expect(snapLoad('curl', DEFAULT_EQUIPMENT, 11.3)).toBe(12.5);
    expect(snapLoad('curl', DEFAULT_EQUIPMENT, 12, 'floor')).toBe(10);
    expect(nextLoad('curl', DEFAULT_EQUIPMENT, 10, 1)).toBe(12.5);
  });
  it('dumbbell: an explicit uneven list wins over step and max', () => {
    const custom = eq({ dumbbells: { step: 2, max: 10, custom: [12.5, 2, 4, 6, 8, 10, 15] } });
    expect(dumbbellLoads(custom)).toEqual([2, 4, 6, 8, 10, 12.5, 15]);
    expect(snapLoad('db_bench', custom, 11.5)).toBe(12.5);
    expect(nextLoad('db_bench', custom, 10, 1)).toBe(12.5);
  });
  it('stack: multiples of the step, capped at the max stack', () => {
    const s = eq({ stackStep: 5, stackMax: 100 });
    expect(snapLoad('leg_curl', s, 37)).toBe(35);
    expect(snapLoad('leg_curl', s, 37.5)).toBe(40);
    expect(snapLoad('leg_curl', s, 140)).toBe(100);
    expect(lightestLoad('leg_curl', s)).toBe(5);
    expect(snapLoad('leg_curl', eq({ stackStep: 7 }), 30)).toBe(28);
  });
  it('bodyweight and bands have no load', () => {
    expect(loadableLoads('push_up', BW_ONLY)).toEqual([0]);
    expect(snapLoad('push_up', BW_ONLY, 30)).toBe(0);
    expect(snapLoad('band_row', BANDS, 30)).toBe(0);
    expect(smallestJump('push_up', BW_ONLY, 0)).toBeNull();
  });
});

describe('nextLoad', () => {
  it('steps to the next achievable load either way', () => {
    expect(nextLoad('squat', DEFAULT_EQUIPMENT, 60, 1)).toBe(62.5);
    expect(nextLoad('squat', DEFAULT_EQUIPMENT, 60, -1)).toBe(57.5);
    expect(nextLoad('squat', DEFAULT_EQUIPMENT, 61, 1)).toBe(62.5);
    expect(nextLoad('squat', DEFAULT_EQUIPMENT, 61, -1)).toBe(60);
    expect(nextLoad('squat', DEFAULT_EQUIPMENT, 20, -1)).toBe(20);
    expect(nextLoad('curl', HOME_DEFAULT, 20, 1)).toBe(20);
  });
});

describe('plateBreakdown', () => {
  it('uses the fewest plates per side', () => {
    expect(plateBreakdown(DEFAULT_EQUIPMENT, 72.5)).toEqual({ perSide: [25, 1.25], achieved: 72.5, exact: true });
    expect(plateBreakdown(DEFAULT_EQUIPMENT, 140)).toEqual({ perSide: [25, 25, 10], achieved: 140, exact: true });
    expect(plateBreakdown(DEFAULT_EQUIPMENT, 20)).toEqual({ perSide: [], achieved: 20, exact: true });
  });
  it('finds exact loads greedy would miss', () => {
    expect(plateBreakdown(eq({ plates: [20, 15] }), 80).perSide).toEqual([15, 15]);
  });
  it('includes microplates', () => {
    const r = plateBreakdown(eq({ microplates: true }), 61);
    expect(r).toEqual({ perSide: [20, 0.5], achieved: 61, exact: true });
  });
  it('returns the nearest lower load when the target is not loadable', () => {
    const r = plateBreakdown(eq({ plates: platesFor(2.5) }), 72.5);
    expect(r.achieved).toBe(70);
    expect(r.exact).toBe(false);
    expect(plateBreakdown(DEFAULT_EQUIPMENT, 10)).toEqual({ perSide: [], achieved: 20, exact: false });
  });
});

describe('alternatives and substitution', () => {
  it('ranks same-pattern, same-muscle options that the kit allows', () => {
    const alts = alternativesFor('bench', HOME_DEFAULT);
    expect(alts[0]).toBe('cg_bench'); // main lift for a main lift
    expect(alts).toContain('db_bench');
    expect(alts).toContain('push_up');
    expect(alts).not.toContain('machine_chest');
    expect(alts.indexOf('db_bench')).toBeLessThan(alts.indexOf('push_up'));
  });
  it('lists blocked same-pattern options with what is missing', () => {
    const blocked = blockedAlternatives('bench', HOME_DEFAULT);
    expect(blocked).toContainEqual({ id: 'machine_chest', missing: ['m_chest_press'] });
  });
  it('substitutes only when needed', () => {
    expect(substitute('squat', DEFAULT_EQUIPMENT)).toBe('squat');
    expect(substitute('leg_press', HOME_DEFAULT)).toBe('goblet_squat');
    expect(substitute('pulldown', HOME_DEFAULT)).not.toBe('pulldown');
    expect(canDo(substitute('pulldown', HOME_DEFAULT)!, HOME_DEFAULT)).toBe(true);
    expect(substitute('squat', BW_ONLY)).toBe('bw_split_squat');
    expect(substitute('bench', BW_ONLY)).toBe('push_up');
  });
  it('respects exclusions (e.g. already in the day)', () => {
    expect(substitute('leg_press', HOME_DEFAULT, ['goblet_squat'])).not.toBe('goblet_squat');
  });
  it('every exercise has some option with bodyweight and bands', () => {
    for (const e of EXERCISES) expect(substitute(e.id, BANDS), e.id).not.toBeNull();
    expect(substitute('row', BW_ONLY)).toBeNull(); // nothing to pull with
  });
  it('new exercises appear as swap alternatives where they fit', () => {
    expect(alternativesFor('bench', DEFAULT_EQUIPMENT).slice(0, 3)).toContain('incline_bench'); // same pattern, barbell
    expect(alternativesFor('incline_db', DEFAULT_EQUIPMENT)).toContain('incline_bench');
    expect(alternativesFor('incline_bench', DEFAULT_EQUIPMENT)).toContain('bench');
    expect(alternativesFor('curl', DEFAULT_EQUIPMENT)).toContain('rope_hammer_curl');
    expect(alternativesFor('rope_hammer_curl', DEFAULT_EQUIPMENT)).toContain('curl');
    expect(alternativesFor('cable_fly', DEFAULT_EQUIPMENT)).toContain('low_high_fly');
    expect(alternativesFor('db_bench', DEFAULT_EQUIPMENT)).toContain('cable_fly');
    expect(alternativesFor('cable_crunch', DEFAULT_EQUIPMENT)).toEqual(expect.arrayContaining(['machine_crunch', 'weighted_crunch', 'crunch']));
    expect(alternativesFor('cable_crunch', HOME_DEFAULT)).toEqual(expect.arrayContaining(['weighted_crunch', 'crunch'])); // no cable at home
    expect(alternativesFor('cable_crunch', HOME_DEFAULT)).not.toContain('cable_crunch');
    expect(alternativesFor('bench', HOME_DEFAULT)).not.toContain('incline_bench'); // needs an adjustable bench
  });
  it('alternatives share the primary muscle', () => {
    for (const id of alternativesFor('leg_curl', BANDS)) {
      expect(getExercise(id).muscles.some((m) => m.group === 'hamstrings' && m.weight >= 1)).toBe(true);
    }
  });
});

describe('warmupSets', () => {
  it('ramps bar x 10, 50%, 70%, 85% on loadable weights', () => {
    expect(warmupSets('squat', DEFAULT_EQUIPMENT, 100)).toEqual([
      { load: 20, reps: 10 }, { load: 50, reps: 5 }, { load: 70, reps: 3 }, { load: 85, reps: 1 },
    ]);
  });
  it('skips duplicate or too-light steps and non-barbell lifts', () => {
    expect(warmupSets('squat', DEFAULT_EQUIPMENT, 40)).toEqual([{ load: 20, reps: 10 }, { load: 27.5, reps: 3 }, { load: 32.5, reps: 1 }]);
    expect(warmupSets('squat', DEFAULT_EQUIPMENT, 20)).toEqual([]);
    expect(warmupSets('curl', DEFAULT_EQUIPMENT, 20)).toEqual([]);
  });
});

describe('sanitiseEquipment', () => {
  it('keeps a valid profile', () => {
    expect(sanitiseEquipment(HOME_DEFAULT)).toEqual(HOME_DEFAULT);
  });
  it('falls back on 0 steps, NaN bar weight, empty lists and junk', () => {
    const bad = sanitiseEquipment({ ...HOME_DEFAULT, barWeight: NaN, stackStep: 0, plates: [], dumbbells: { step: 0, max: 20, custom: [] } });
    expect(bad.barWeight).toBe(20);
    expect(bad.stackStep).toBe(DEFAULT_EQUIPMENT.stackStep);
    expect(bad.plates.length).toBeGreaterThan(0);
    expect(dumbbellLoads(bad).length).toBeGreaterThan(0);
    for (const id of ['squat', 'curl', 'leg_press']) expect(snapLoad(id, bad, 50)).toBeGreaterThan(0);
    expect(sanitiseEquipment(null)).toEqual(DEFAULT_EQUIPMENT);
    expect(sanitiseEquipment({ available: ['laser'], dumbbells: 'x' }).available).toEqual(['bodyweight']);
  });
});
