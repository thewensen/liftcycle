import { describe, expect, it } from 'vitest';
import {
  sanitiseEquipment, alternativesFor, blockedAlternatives, bodyweightOnly, canDo, DEFAULT_EQUIPMENT, dumbbellLoads, HOME_DEFAULT,
  barFor, barWeightFor, HOME_PLATES, LB_PLATE_SET, LEGACY_DEFAULT_EQUIPMENT, lightestLoad, loadableLoads, migratePlateInventory, nextLoad,
  normaliseEquipment, plateBreakdown, plateInventory, plateLabel, plateStock, platesFor, smallestJump, snapLoad, STANDARD_PLATES, substitute,
} from './equipment';
import { EXERCISES, getExercise } from './exercises';
import type { EquipmentProfile, PlateStock } from './types';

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
    expect(platesFor(1)).toEqual(plateStock([25, 20, 15, 10, 5, 2.5, 1]));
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
    expect(plateBreakdown(eq({ plates: plateStock([20, 15]) }), 80).perSide).toEqual([15, 15]);
  });
  it('includes microplates', () => {
    const r = plateBreakdown(eq({ microplates: true }), 61);
    expect(r).toEqual({ perSide: [20, 0.5], achieved: 61, exact: true });
  });
  it('returns the nearest loadable total when the target is not loadable (ties go down)', () => {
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

describe('plate inventory', () => {
  const MINE = eq({ plates: plateStock([20, 15, 10, 5, 2.5]) }); // the user's own plates: no 25s, no 1.25s
  /** Every plate in the plan is owned, and no size is used on a side more often than its pairs allow. */
  const owned = (e: EquipmentProfile, perSide: number[]) => {
    const inv = plateInventory(e);
    for (const kg of new Set(perSide)) {
      const stock = inv.find((p) => p.kg === kg);
      expect(stock, `${kg} kg plate`).toBeDefined();
      expect(perSide.filter((x) => x === kg).length, `${kg} kg pairs`).toBeLessThanOrEqual(stock!.pairs);
    }
  };

  it('defaults: commercial has 25s, home does not; 0.5 / 0.25 come with microplates', () => {
    expect(DEFAULT_EQUIPMENT.plates.map((p) => p.kg)).toEqual(STANDARD_PLATES);
    expect(HOME_DEFAULT.plates.map((p) => p.kg)).toEqual(HOME_PLATES);
    expect(HOME_PLATES).not.toContain(25);
    expect(plateInventory(eq({ microplates: true })).map((p) => p.kg)).toEqual([...STANDARD_PLATES, 0.5, 0.25]);
    expect(DEFAULT_EQUIPMENT.plates.every((p) => p.pairs === undefined)).toBe(true); // enough pairs
  });

  it('a 20/15/10/5/2.5 kit never uses a 25: 100 kg on a 20 kg bar is 40 kg a side without one', () => {
    const r = plateBreakdown(MINE, 100);
    expect(r.exact).toBe(true);
    expect(r.perSide.reduce((a, b) => a + b, 0)).toBe(40);
    expect(r.perSide).not.toContain(25);
    expect(r.perSide).toEqual([20, 20]); // fewest plates
    for (let load = 20; load <= 300; load += 5) {
      const b = plateBreakdown(MINE, load);
      expect(b.perSide, `${load} kg`).not.toContain(25);
      owned(MINE, b.perSide);
      expect(b.exact, `${load} kg`).toBe(true);
    }
    expect(plateBreakdown(HOME_DEFAULT, 70).perSide).toEqual([20, 5]);
  });

  it('with one pair of 20s it builds 100 kg from other plates', () => {
    const one20 = eq({ plates: [{ kg: 20, pairs: 1 }, { kg: 15, pairs: 1 }, { kg: 10 }, { kg: 5 }, { kg: 2.5 }] });
    const r = plateBreakdown(one20, 100);
    expect(r).toMatchObject({ achieved: 100, exact: true });
    expect(r.perSide).toEqual([20, 15, 5]); // 2 x (20 + 15 + 5)
  });

  it('honours pair counts: limited plates cap the heaviest load and the plan', () => {
    const few: PlateStock[] = [{ kg: 20, pairs: 1 }, { kg: 10, pairs: 1 }, { kg: 5, pairs: 2 }];
    const e = eq({ plates: few });
    expect(loadableLoads('squat', e).at(-1)).toBe(20 + 2 * 40);
    expect(snapLoad('squat', e, 150)).toBe(100);
    expect(nextLoad('squat', e, 100, 1)).toBe(100);
    expect(smallestJump('squat', e, 100)).toBeNull();
    const r = plateBreakdown(e, 90);
    expect(r).toEqual({ perSide: [20, 10, 5], achieved: 90, exact: true });
    expect(plateBreakdown(e, 80).perSide).toEqual([20, 10]);
    for (const load of loadableLoads('squat', e)) {
      const b = plateBreakdown(e, load);
      expect(b.exact, `${load}`).toBe(true);
      owned(e, b.perSide);
    }
    // Two pairs of 5s only: 25 a side needs 20 + 5, and 35 needs 20 + 10 + 5.
    expect(plateBreakdown(e, 90).perSide.filter((x) => x === 5).length).toBeLessThanOrEqual(2);
  });

  it('unreachable loads snap to the nearest achievable load', () => {
    const coarse = eq({ plates: plateStock([20, 10]) });
    expect(loadableLoads('squat', coarse).slice(0, 4)).toEqual([20, 40, 60, 80]);
    expect(snapLoad('squat', coarse, 47.5)).toBe(40);
    expect(snapLoad('squat', coarse, 52)).toBe(60);
    expect(snapLoad('squat', coarse, 55, 'floor')).toBe(40);
    expect(plateBreakdown(coarse, 47.5)).toEqual({ perSide: [10], achieved: 40, exact: false });
    expect(plateBreakdown(coarse, 52)).toEqual({ perSide: [20], achieved: 60, exact: false });
    expect(smallestJump('squat', coarse, 40)).toBe(20);
  });

  it('every snapped load can be built from owned plates (sweep)', () => {
    const kits = [DEFAULT_EQUIPMENT, HOME_DEFAULT, MINE, eq({ microplates: true }),
      eq({ plates: [{ kg: 20, pairs: 2 }, { kg: 15, pairs: 1 }, { kg: 10, pairs: 1 }, { kg: 2.5, pairs: 1 }, { kg: 1.25, pairs: 1 }] }),
      eq({ plates: plateStock(LB_PLATE_SET.map((p) => p.kg)), barWeight: LB_PLATE_SET[0].kg })];
    for (const kit of kits) {
      for (const id of ['squat', 'ez_curl', 'hex_deadlift', 'smith_bench']) {
        const bar = barWeightFor(id, kit);
        for (let target = 0; target <= 320; target += 0.7) {
          for (const mode of ['round', 'floor'] as const) {
            const load = snapLoad(id, kit, target, mode);
            const b = plateBreakdown(kit, load, bar);
            expect(b.exact, `${id} ${target} -> ${load}`).toBe(true);
            expect(b.achieved).toBe(load);
            owned(kit, b.perSide);
          }
        }
      }
    }
  });

  it('offers an lb plate set (stored in kg)', () => {
    expect(LB_PLATE_SET.map((p) => p.lb)).toEqual([45, 35, 25, 10, 5, 2.5]);
    expect(LB_PLATE_SET[0].kg).toBe(20.41);
    expect(plateLabel(20.41)).toBe('45 lb');
    expect(plateLabel(20)).toBe('20 kg');
    const lb = eq({ plates: plateStock(LB_PLATE_SET.map((p) => p.kg)), barWeight: 20.41 });
    expect(plateBreakdown(lb, 61.23)).toEqual({ perSide: [20.41], achieved: 61.23, exact: true });
  });
});

describe('bar weights', () => {
  it('each plate-loaded exercise uses its bar type', () => {
    expect(barFor('squat', DEFAULT_EQUIPMENT)).toBe('barbell');
    expect(barFor('ez_curl', DEFAULT_EQUIPMENT)).toBe('ez');
    expect(barFor('skull_crusher', DEFAULT_EQUIPMENT)).toBe('ez');
    expect(barFor('skull_crusher', HOME_DEFAULT)).toBe('barbell'); // no EZ bar: done with the barbell
    expect(barFor('smith_bench', DEFAULT_EQUIPMENT)).toBe('smith');
    expect(barFor('hex_deadlift', DEFAULT_EQUIPMENT)).toBe('trap');
  });
  it('the empty bar is the lightest load, and each bar is editable', () => {
    const e = eq({ barWeight: 15, bars: { ez: 7.5, smith: 12, trap: 27 } });
    expect(lightestLoad('bench', e)).toBe(15); // women's bar
    expect(lightestLoad('ez_curl', e)).toBe(7.5);
    expect(lightestLoad('smith_squat', e)).toBe(12);
    expect(lightestLoad('hex_deadlift', e)).toBe(27);
    expect(snapLoad('ez_curl', e, 20)).toBe(20); // 7.5 + 2 x (5 + 1.25)
    expect(plateBreakdown(e, 20, barWeightFor('ez_curl', e))).toEqual({ perSide: [5, 1.25], achieved: 20, exact: true });
    expect(lightestLoad('ez_curl', DEFAULT_EQUIPMENT)).toBe(10);
    expect(lightestLoad('hex_deadlift', DEFAULT_EQUIPMENT)).toBe(25);
  });
});

describe('plate inventory migration', () => {
  it('derives the list from the old smallest plate and the gym type, keeping every bar at the old weight', () => {
    const old: { gymType: string; barWeight: number; plates: unknown[]; bars?: unknown } = { gymType: 'home', barWeight: 15, plates: [25, 20, 15, 10, 5, 2.5] };
    const m = migratePlateInventory(old);
    expect(m.plates).toEqual(plateStock([20, 15, 10, 5, 2.5]));
    expect(m.bars).toEqual({ ez: 15, smith: 15, trap: 15 });
    expect(migratePlateInventory({ gymType: 'commercial', barWeight: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5] }).plates)
      .toEqual(plateStock([25, 20, 15, 10, 5, 2.5, 0.5]));
    expect(migratePlateInventory(m)).toEqual(m); // idempotent
  });
  it('keeps every load an old profile could make (and the jump size)', () => {
    for (const plates of [[25, 20, 15, 10, 5, 2.5, 1.25], [20, 10, 5, 2.5], [25, 20, 15, 10, 5, 2.5, 1], [25, 20, 15, 10, 5, 2.5, 0.5], [25, 20, 15, 10, 5], [20, 10, 5]]) {
      for (const gymType of ['home', 'commercial', 'custom'] as const) {
        const before = { ...LEGACY_DEFAULT_EQUIPMENT, gymType, plates: plateStock(plates) };
        const after = sanitiseEquipment({ ...LEGACY_DEFAULT_EQUIPMENT, gymType, plates, bars: undefined });
        expect(after.bars).toEqual({ ez: 20, smith: 20, trap: 20 });
        expect(smallestJump('squat', after, 60)).toBe(smallestJump('squat', before, 60));
        for (const id of ['squat', 'ez_curl', 'hex_deadlift']) {
          const now = new Set(loadableLoads(id, after));
          expect(loadableLoads(id, before).filter((x) => !now.has(x)), `${gymType} ${plates} ${id}`).toEqual([]);
        }
      }
    }
  });
  it('sanitises pair counts and junk plates', () => {
    const s = sanitiseEquipment({ ...HOME_DEFAULT, plates: [{ kg: 20, pairs: 2.7 }, { kg: 10, pairs: 0 }, { kg: -5 }, 'x', { kg: 5 }, { kg: 5, pairs: 3 }] });
    expect(s.plates).toEqual([{ kg: 20, pairs: 2 }, { kg: 5, pairs: 3 }]);
  });
});

describe('landmine (one-sided) loading', () => {
  it('puts plates on one end only', async () => {
    const { platesOnOneSide, plateBreakdown: pb } = await import('./equipment');
    expect(platesOnOneSide('landmine_press')).toBe(true);
    expect(platesOnOneSide('bench')).toBe(false);
    const e = eq();
    const bar = barWeightFor('landmine_press', e);
    const loads = loadableLoads('landmine_press', e);
    expect(loads[0]).toBe(bar);
    expect(loads).toContain(bar + 1.25); // one 1.25 kg plate
    expect(loadableLoads('bench', e)).not.toContain(bar + 1.25);
    const r = pb(e, bar + 25, bar, 1);
    expect(r.exact).toBe(true);
    expect(r.perSide.reduce((a, b) => a + b, 0)).toBe(25);
  });
});
