import { describe, expect, it } from 'vitest';
import { canDo, DEFAULT_EQUIPMENT, HOME_DEFAULT, isLoadable, ALL_EQUIPMENT, EQUIPMENT_GROUPS, MACHINES, migrateLegacyEquipment, sanitiseEquipment, substitute, bodyweightOnly, variantsOf, alternativesFor } from './equipment';
import { ACCESSORY_FOR, ALL_GROUPS, EXERCISES, getExercise } from './exercises';
import { EMPTY_ADJUSTMENTS, generateMesocycle, planDays, TEMPLATES } from './cycle';
import { smallestJump } from './equipment';
import { accessoryStep, takesSmallestStep } from './progression';
import type { Equipment, EquipmentProfile, MuscleGroup } from './types';

const kit = (...available: Equipment[]): EquipmentProfile => ({ ...HOME_DEFAULT, gymType: 'custom', available: [...available, 'bodyweight'] });
const COMMERCIAL = DEFAULT_EQUIPMENT;
const HOME_SMITH = kit('barbell', 'rack', 'flat_bench', 'smith', 'dumbbell');
const DB_ONLY = kit('dumbbell');
const GROUPS: MuscleGroup[] = [...ALL_GROUPS, 'core'];

const primary = (id: string, g: MuscleGroup) => getExercise(id).muscles.some((mm) => mm.group === g && mm.weight >= 1);
const loaded = (eq: EquipmentProfile, g: MuscleGroup) => EXERCISES.filter((e) => primary(e.id, g) && canDo(e, eq) && isLoadable(e));

describe('exercise library', () => {
  it('has broad coverage and unique ids', () => {
    expect(EXERCISES.length).toBeGreaterThanOrEqual(120);
    expect(EXERCISES.length).toBeLessThanOrEqual(150);
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
  });

  it('every exercise only names known equipment and is reachable with some equipment set', () => {
    for (const e of EXERCISES) {
      for (const group of e.requires) for (const item of group) expect(ALL_EQUIPMENT, `${e.id} needs ${item}`).toContain(item);
      // Reachable with exactly one of its requirement groups (and bodyweight), not just "everything".
      for (const group of e.requires) expect(canDo(e, kit(...group)), e.id).toBe(true);
      expect(canDo(e, COMMERCIAL), e.id).toBe(true);
    }
  });

  it('every piece of equipment is used by at least one exercise', () => {
    const used = new Set(EXERCISES.flatMap((e) => e.requires.flat()));
    for (const item of ALL_EQUIPMENT) expect(used.has(item), item).toBe(true);
  });

  it('equipment groups list every item exactly once, machines are specific', () => {
    const all = EQUIPMENT_GROUPS.flatMap((g) => g.items);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([...ALL_EQUIPMENT].sort());
    expect(MACHINES.length).toBeGreaterThanOrEqual(15);
    for (const e of ['smith', 'ez_bar', 'hex_bar', 'landmine', 'kettlebell', 'pullup_bar', 'dip_station'] as Equipment[]) expect(ALL_EQUIPMENT).toContain(e);
    for (const e of ['m_leg_press', 'm_hack_squat', 'm_leg_ext', 'm_leg_curl', 'm_calf', 'm_chest_press', 'm_pec_deck', 'm_shoulder_press', 'm_lat_pulldown', 'm_row', 'm_hip_thrust'] as Equipment[]) expect(MACHINES).toContain(e);
  });

  it('tags are consistent: load type, increment, minLoad, main and compound', () => {
    for (const e of EXERCISES) {
      expect(e.muscles.length, e.id).toBeGreaterThan(0);
      expect(e.muscles[0].weight, `${e.id} lists its primary muscle first`).toBe(1);
      if (e.loadType === 'barbell') expect(e.minLoad, e.id).toBeGreaterThan(0);
      if (e.loadType === 'bodyweight' || e.loadType === 'band') expect(e.increment, e.id).toBe(0);
      else expect(e.increment, e.id).toBeGreaterThan(0);
      if (e.main) { expect(e.loadType, e.id).toBe('barbell'); expect(e.pattern, e.id).not.toBe('isolation'); }
      // Anything needing a Smith, EZ or hex bar is plates on a bar, so it is a barbell load.
      if (e.requires.every((g) => g.some((i) => ['smith', 'ez_bar', 'hex_bar'].includes(i)))) expect(e.loadType, e.id).toBe('barbell');
      if (e.requires.every((g) => g.some((i) => i.startsWith('m_'))) && e.requires.length === 1 && e.loadType !== 'bodyweight') expect(e.loadType, e.id).toBe('stack');
    }
  });

  it('barbell and Smith lifts are strictly capped, never taking the accessory step', () => {
    for (const e of EXERCISES.filter((x) => x.loadType === 'barbell')) {
      expect(takesSmallestStep(e), e.id).toBe(false);
      expect(accessoryStep(e, COMMERCIAL, 100), e.id).toBeNull();
    }
    // Machine and dumbbell isolation accessories keep the documented exception.
    expect(takesSmallestStep(getExercise('seated_calf_raise'))).toBe(true);
    expect(takesSmallestStep(getExercise('machine_curl'))).toBe(true);
  });

  it('movement groups hold the same movement on different kit', () => {
    for (const id of ['calf_raise', 'squat', 'bench', 'ohp', 'row', 'deadlift', 'hip_thrust', 'curl', 'leg_curl', 'leg_ext', 'lateral_raise', 'cable_fly', 'db_triceps_ext']) {
      expect(variantsOf(id).length, id).toBeGreaterThanOrEqual(2);
    }
    expect(variantsOf('calf_raise')).toEqual(expect.arrayContaining(['seated_calf_raise', 'smith_calf_raise', 'barbell_calf_raise', 'db_calf_raise', 'leg_press_calf', 'bw_calf_raise']));
    expect(variantsOf('squat')).toEqual(expect.arrayContaining(['squat', 'smith_squat']));
  });
});

describe('muscle coverage per setup', () => {
  const setups: [string, EquipmentProfile][] = [['commercial gym', COMMERCIAL], ['home with barbell, Smith and dumbbells', HOME_SMITH], ['dumbbells only', DB_ONLY]];
  for (const [name, eq] of setups) {
    it(`${name}: every muscle group has a loadable (non-bodyweight) option`, () => {
      for (const g of GROUPS) expect(loaded(eq, g).length, `${g} on ${name}`).toBeGreaterThan(0);
    });
    it(`${name}: the accessory list for each muscle starts with something loadable`, () => {
      for (const g of GROUPS) {
        const first = ACCESSORY_FOR[g].find((id) => canDo(id, eq))!;
        expect(first, `${g} on ${name}`).toBeTruthy();
        expect(isLoadable(first), `${g}: ${first} on ${name}`).toBe(true);
      }
    });
  }
  it('the dumbbells-only kit really is a loaded kit, not a bodyweight one', () => {
    expect(bodyweightOnly(DB_ONLY)).toBe(false);
    expect(bodyweightOnly(kit('flat_bench', 'pullup_bar', 'band'))).toBe(true);
    expect(bodyweightOnly(kit('smith'))).toBe(false);
    expect(bodyweightOnly(kit('kettlebell'))).toBe(false);
    expect(bodyweightOnly(kit('m_leg_press'))).toBe(false);
  });
});

describe('same movement first on substitution', () => {
  it('a home gym with a Smith machine and a barbell gets a loaded calf raise, not bodyweight', () => {
    const sub = substitute('calf_raise', HOME_SMITH)!;
    expect(getExercise(sub).movement).toBe('calf_raise');
    expect(isLoadable(sub)).toBe(true);
    expect(getExercise(sub).loadType).not.toBe('bodyweight');
    // Smith only, no barbell: still the Smith calf raise.
    expect(substitute('calf_raise', kit('smith'))).toBe('smith_calf_raise');
    expect(substitute('calf_raise', kit('barbell', 'rack'))).toBe('barbell_calf_raise');
    expect(substitute('calf_raise', kit('dumbbell'))).toBe('db_calf_raise');
    expect(substitute('calf_raise', kit('m_seated_calf'))).toBe('seated_calf_raise');
    expect(substitute('calf_raise', kit('m_leg_press'))).toBe('leg_press_calf');
    expect(substitute('calf_raise', kit())).toBe('bw_calf_raise');
  });

  it('the planned cycle for that home gym includes a loaded calf raise', () => {
    for (const daysPerWeek of [2, 3, 4, 5, 6]) {
      const m = generateMesocycle({
        id: 'm1', index: 1, goals: { hyp: 1, str: 0, fit: 0, fat: 0 }, daysPerWeek, liftTracks: {}, defaultTrack: 'main',
        adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01', equipment: HOME_SMITH,
      });
      const calves = [...new Set(m.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId)))].filter((id) => getExercise(id).movement === 'calf_raise');
      if (TEMPLATES[daysPerWeek].flat().includes('calf_raise')) {
        expect(calves.length, `${daysPerWeek}d`).toBeGreaterThan(0);
        for (const id of calves) expect(getExercise(id).loadType, `${daysPerWeek}d ${id}`).not.toBe('bodyweight');
      }
      expect(m.substitutions!.calf_raise === undefined || isLoadable(m.substitutions!.calf_raise)).toBe(true);
    }
  });

  it('main lifts swap to their Smith or hex bar version before anything else', () => {
    expect(substitute('squat', kit('smith'))).toBe('smith_squat');
    expect(substitute('bench', kit('smith', 'flat_bench', 'dumbbell'))).toBe('smith_bench');
    expect(substitute('ohp', kit('smith', 'dumbbell'))).toBe('smith_ohp');
    expect(substitute('row', kit('smith', 'dumbbell'))).toBe('smith_row');
    expect(substitute('deadlift', kit('hex_bar'))).toBe('hex_deadlift');
    expect(substitute('hip_thrust', kit('smith', 'flat_bench'))).toBe('smith_hip_thrust');
    expect(substitute('hip_thrust', kit('m_hip_thrust'))).toBe('machine_hip_thrust');
    expect(substitute('curl', kit('ez_bar'))).toBe('ez_curl');
    expect(substitute('pulldown', kit('m_lat_pulldown'))).toBe('pulldown');
  });

  it('the same kind of load is preferred, and loaded beats bodyweight', () => {
    // Leg press without the machine: a loaded squat-type exercise, never a bodyweight one first.
    expect(substitute('leg_press', kit('m_hack_squat'))).toBe('hack_squat');
    expect(isLoadable(substitute('leg_press', kit('dumbbell', 'pullup_bar'))!)).toBe(true);
    expect(substitute('pulldown', kit('pullup_bar'))).toBe('pull_up');
    expect(substitute('pulldown', kit('band', 'pullup_bar'))).toBe('pull_up');
  });

  it('plan days only use what the kit allows, with a Smith machine, hex bar or machines', () => {
    for (const eq of [HOME_SMITH, kit('smith', 'flat_bench'), kit('hex_bar', 'dumbbell'), kit('m_leg_press', 'm_chest_press', 'm_lat_pulldown'), kit('kettlebell')]) {
      for (const d of [2, 3, 4, 5, 6]) {
        const { days } = planDays(d, EMPTY_ADJUSTMENTS, eq);
        for (const id of days.flat()) expect(canDo(id, eq), `${d}d ${id}`).toBe(true);
        for (const day of days) expect(new Set(day).size).toBe(day.length);
      }
    }
  });

  it('alternatives list the same movement first', () => {
    const alts = alternativesFor('calf_raise', COMMERCIAL);
    expect(alts.slice(0, 7).every((id) => getExercise(id).movement === 'calf_raise')).toBe(true);
  });
});

describe('kettlebells', () => {
  it('load from the default set, or the profile\'s own list', () => {
    expect(smallestJump('kb_swing', kit('kettlebell'), 16)).toBe(4);
    expect(smallestJump('kb_swing', { ...kit('kettlebell'), kettlebells: [10, 15, 20] }, 15)).toBe(5);
    expect(sanitiseEquipment({ ...kit('kettlebell'), kettlebells: [0, -2, 'x'] }).kettlebells).toBeUndefined();
    expect(sanitiseEquipment({ ...kit('kettlebell'), kettlebells: [8, 12] }).kettlebells).toEqual([8, 12]);
  });
});

describe('equipment migration (machines split)', () => {
  const legacy = (gymType: string, ...available: string[]) => ({ gymType, available: [...available, 'bodyweight'], barWeight: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25], microplates: false, dumbbells: { step: 1, max: 50 }, stackStep: 2.5 });
  const OLD_ALL = ['barbell', 'rack', 'flat_bench', 'adj_bench', 'dumbbell', 'cable', 'machine', 'pullup_bar', 'band'];

  it('a profile with "machines" gets every specific machine', () => {
    const eq = sanitiseEquipment(legacy('custom', 'barbell', 'rack', 'flat_bench', 'dumbbell', 'machine'));
    for (const mch of MACHINES) expect(eq.available).toContain(mch);
    expect(eq.available).not.toContain('machine' as Equipment);
    expect(eq.available).not.toContain('smith'); // non-commercial: only what they had
  });

  it('a commercial gym gets everything', () => {
    const eq = sanitiseEquipment(legacy('commercial', ...OLD_ALL));
    expect([...eq.available].sort()).toEqual([...ALL_EQUIPMENT].sort());
  });

  it('things the user had unticked stay out, and the migration is idempotent', () => {
    const noCable = migrateLegacyEquipment(legacy('commercial', ...OLD_ALL.filter((e) => e !== 'cable')));
    expect(noCable.available).not.toContain('cable');
    expect(noCable.available).toContain('smith');
    const noMachines = migrateLegacyEquipment(legacy('commercial', ...OLD_ALL.filter((e) => e !== 'machine')));
    expect(noMachines.available).not.toContain('m_leg_press');
    expect(noMachines.available).toContain('smith');
    const once = sanitiseEquipment(legacy('custom', 'barbell', 'machine'));
    expect(sanitiseEquipment(once)).toEqual(once);
  });

  it('keeps old plans unswapped: everything that worked with "machines" still works', () => {
    const profiles = [legacy('commercial', ...OLD_ALL), legacy('custom', ...OLD_ALL), legacy('custom', 'barbell', 'rack', 'flat_bench', 'adj_bench', 'dumbbell', 'machine', 'cable')];
    for (const raw of profiles) {
      const eq = sanitiseEquipment(raw);
      const old = new Set(raw.available);
      for (const e of EXERCISES) {
        // Whether the old library's requirement used "machine" is shown by the same exercise needing a specific machine now.
        const needsMachine = e.requires.some((g) => g.some((i) => i.startsWith('m_')));
        if (needsMachine) expect(canDo(e, eq), `${e.id} for ${raw.gymType}`).toBe(true);
      }
      for (const d of [2, 3, 4, 5, 6]) {
        const plan = planDays(d, EMPTY_ADJUSTMENTS, eq);
        expect(plan.substitutions, `${d}d`).toEqual({});
        expect(plan.dropped).toEqual([]);
      }
      expect(old.has('machine')).toBe(true);
    }
  });
});
