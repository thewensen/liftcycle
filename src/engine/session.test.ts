// Session construction rules (spec: session-construction-rules.md, section 8). Property tests sweep goals,
// days, equipment, priorities and tracks; the golden test is the user's own upper day.
import { describe, expect, it } from 'vitest';
import {
  COVERAGE_RULES, EMPTY_ADJUSTMENTS, generateMesocycle, MAX_PER_DAY, MUSCLE_SESSION_CAP, PRIORITY_MUSCLE_SESSION_CAP, capSession,
  reorderSession, sameMovement, SESSION_SET_CAP, swapPlanned, dayRegion, TIME_MOVE, TIME_TRIM,
} from './cycle';
import { canDo, DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import { ALL_GROUPS, EXERCISES, getExercise } from './exercises';
import { normaliseGoals } from './goals';
import { demandOf, estimateMinutes, HEAVY_HINGES, orderIds, roleOf, zoneOf } from './session';
import { weekVolume } from './volume';
import type { EquipmentProfile, Goals, Mesocycle, MuscleGroup, PlannedSession, Track } from './types';

const BARE: EquipmentProfile = { ...HOME_DEFAULT, available: ['bodyweight', 'dumbbell', 'band'] };
const GOALS: Partial<Goals>[] = [{ hyp: 1 }, { hyp: 0.6, str: 0.4 }, { hyp: 0.3, str: 0.7 }, { str: 1 }, { fit: 1 }, { fat: 0.5, hyp: 0.5 }];
const PRIOS: MuscleGroup[][] = [[], ['chest', 'triceps', 'calves'], ['back', 'biceps'], ['quads', 'glutes']];
const EQUIP: [string, EquipmentProfile][] = [['commercial', DEFAULT_EQUIPMENT], ['home', HOME_DEFAULT], ['bare', BARE]];

const gen = (o: { goals: Partial<Goals>; days: number; equipment?: EquipmentProfile; priorities?: MuscleGroup[]; track?: Track; preferred?: string[]; minutes?: number; phase?: 'accumulation' | 'intensification' | 'realisation'; repShift?: string[] }): Mesocycle =>
  generateMesocycle({
    id: 'm', index: 1, goals: normaliseGoals(o.goals), daysPerWeek: o.days, liftTracks: {}, defaultTrack: o.track ?? 'main',
    adjustments: { ...EMPTY_ADJUSTMENTS, repShift: o.repShift ?? [] }, liftStates: [], now: '2027-01-01', equipment: o.equipment,
    priorities: o.priorities, preferred: o.preferred, sessionMinutes: o.minutes, blockPhase: o.phase,
  });

/** Every plan of the sweep (goals x days x equipment x priorities, plus novices and block phases). */
const SWEEP: { name: string; meso: Mesocycle; priorities: MuscleGroup[]; equipment: EquipmentProfile; goals: Goals }[] = [];
for (const days of [2, 3, 4, 5, 6]) {
  for (const goals of GOALS) {
    for (const priorities of PRIOS) {
      for (const [gym, equipment] of EQUIP) {
        SWEEP.push({ name: `${days}d ${JSON.stringify(goals)} [${priorities}] ${gym}`, meso: gen({ goals, days, equipment, priorities }), priorities, equipment, goals: normaliseGoals(goals) });
      }
    }
    SWEEP.push({ name: `${days}d ${JSON.stringify(goals)} novice`, meso: gen({ goals, days, track: 'novice' }), priorities: [], equipment: DEFAULT_EQUIPMENT, goals: normaliseGoals(goals) });
  }
  for (const phase of ['intensification', 'realisation'] as const) {
    SWEEP.push({ name: `${days}d strength ${phase}`, meso: gen({ goals: { str: 1 }, days, phase }), priorities: [], equipment: DEFAULT_EQUIPMENT, goals: normaliseGoals({ str: 1 }) });
  }
}
const week1 = (m: Mesocycle) => m.sessions.filter((s) => s.week === 1);
const ids = (s: PlannedSession) => s.exercises.map((e) => e.exerciseId);

describe('task 1: roles and demand', () => {
  it('every exercise has a role; main lifts are primary; isolations are demand <= 2', () => {
    for (const ex of EXERCISES) {
      expect(['primary', 'secondary', 'isolation', 'calves', 'core']).toContain(roleOf(ex.id));
      if (ex.main) expect(roleOf(ex.id), ex.id).toBe('primary');
      if (roleOf(ex.id) === 'isolation') expect(demandOf(ex.id), ex.id).toBeLessThanOrEqual(2);
      expect(demandOf(ex.id)).toBeGreaterThanOrEqual(1);
      expect(demandOf(ex.id)).toBeLessThanOrEqual(5);
    }
  });
  it('pull-ups and chin-ups are primary, demand 4', () => {
    for (const id of ['pull_up', 'chin_up']) {
      expect(roleOf(id)).toBe('primary');
      expect(demandOf(id)).toBe(4);
    }
  });
});

describe('task 2: computed order', () => {
  it('golden: the user\'s upper day is bench, pull-up, OHP, row, pushdown, lateral raise, curl', () => {
    const input = ['bench', 'row', 'ohp', 'pull_up', 'lateral_raise', 'curl', 'pushdown'];
    expect(orderIds(input, { priorities: ['chest', 'triceps', 'calves'] })).toEqual(['bench', 'pull_up', 'ohp', 'row', 'pushdown', 'lateral_raise', 'curl']);
  });
  it('golden: the generated Upper A for 4 days, 60/40, chest/triceps/calves, commercial gym, pull-up user', () => {
    const m = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, equipment: DEFAULT_EQUIPMENT, priorities: ['chest', 'triceps', 'calves'], preferred: ['pull_up'] });
    expect(ids(week1(m)[0])).toEqual(['bench', 'pull_up', 'ohp', 'row', 'pushdown', 'lateral_raise', 'curl']);
    // Calves are a priority: first isolation on the leg days.
    // Strength 40%: the heavy lower day hinges with the deadlift (2 sets, 3-6 reps); the moderate day with an RDL.
    expect(ids(week1(m)[1]).slice(0, 2)).toEqual(['squat', 'deadlift']);
    expect(ids(week1(m)[3])[0]).toBe('rdl');
    expect(ids(week1(m)[1]).find((id) => roleOf(id) === 'isolation' || roleOf(id) === 'calves')).toBe('calf_raise');
  });
  it('the order is a permutation, deterministic and idempotent (shuffled inputs)', () => {
    const pool = EXERCISES.map((e) => e.id);
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
    for (let t = 0; t < 300; t++) {
      const n = 3 + Math.floor(rnd() * 6);
      const pick = [...new Set(Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)]))];
      const prio = ALL_GROUPS.filter(() => rnd() < 0.3);
      const out = orderIds(pick, { priorities: prio });
      expect([...out].sort()).toEqual([...pick].sort());
      expect(orderIds(out, { priorities: prio })).toEqual(out);
      expect(orderIds([...pick].reverse(), { priorities: prio })).toEqual(out);
    }
  });
  it('every generated session: no isolation before a compound, no primary after a secondary, core last', () => {
    for (const { name, meso } of SWEEP) {
      for (const s of meso.sessions) {
        const r = ids(s).map(roleOf);
        const lastCompound = Math.max(-1, ...r.map((x, i) => (x === 'primary' || x === 'secondary' ? i : -1)));
        const firstIso = r.findIndex((x) => x === 'isolation' || x === 'calves' || x === 'core');
        if (firstIso >= 0) expect(firstIso, `${name} w${s.week}d${s.day} ${ids(s)}`).toBeGreaterThan(lastCompound);
        const lastPrimary = r.lastIndexOf('primary');
        const firstSecondary = r.indexOf('secondary');
        if (firstSecondary >= 0 && lastPrimary >= 0) expect(lastPrimary, `${name} ${ids(s)}`).toBeLessThan(firstSecondary);
        const core = r.indexOf('core');
        if (core >= 0) expect(r.slice(core).every((x) => x === 'core'), name).toBe(true);
        expect(orderIds(ids(s), { priorities: meso.priorities })).toEqual(ids(s));
      }
    }
  });
});

describe('task 3: one intent per session', () => {
  it('primaries share the day\'s intent; every exercise takes its tier\'s zone; secondaries sit within 4 reps of the primaries', () => {
    for (const { name, meso } of SWEEP) {
      for (const s of meso.sessions) {
        expect(s.intent, name).toBeDefined();
        expect(s.why, name).toMatch(/main lifts \d+–\d+ reps/);
        for (const e of s.exercises) expect([e.repMin, e.repMax], `${name} ${e.exerciseId}`).toEqual(zoneOf(e.exerciseId, s.zones!));
        // Deadlifts carry their own 3-6 cap (checked below).
        const prim = s.exercises.filter((e) => roleOf(e.exerciseId) === 'primary' && getExercise(e.exerciseId).main && !HEAVY_HINGES.has(e.exerciseId));
        expect(new Set(prim.map((e) => `${e.repMin}-${e.repMax}`)).size, `${name} w${s.week}d${s.day}`).toBeLessThanOrEqual(1);
        if (!meso.blockPhase && prim.length) {
          for (const e of s.exercises.filter((x) => roleOf(x.exerciseId) === 'secondary')) {
            expect(Math.abs(e.repMin - prim[0].repMin), `${name} ${e.exerciseId}`).toBeLessThanOrEqual(4);
          }
        }
      }
    }
  });
  it('a primary lift trained on two or more days alternates heavy and moderate (DUP)', () => {
    for (const { name, meso } of SWEEP.filter((x) => x.meso.model === 'dup')) {
      const w = week1(meso);
      const lifts = new Set(w.flatMap(ids).filter((id) => roleOf(id) === 'primary'));
      for (const id of lifts) {
        const on = w.filter((s) => ids(s).includes(id)).map((s) => s.intent);
        if (on.length > 1) expect(new Set(on).size, `${name} ${id}`).toBe(2);
      }
    }
  });
  it('no week-parity flip: a lift keeps its day\'s intent every week', () => {
    const m = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4 });
    for (const s of m.sessions) expect(s.intent).toBe(week1(m)[s.day - 1].intent);
    expect(week1(m).map((s) => s.intent)).toEqual(['heavy', 'heavy', 'moderate', 'moderate']);
  });
  it('a rep shift swaps the intent of the lift\'s days, still one intent per day', () => {
    const m = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, repShift: ['bench'] });
    expect(week1(m).map((s) => s.intent)).toEqual(['moderate', 'heavy', 'heavy', 'moderate']);
  });
  it('60/40 never gets 1-3 rep realisation; strength 70% does in its realisation phase', () => {
    for (const { meso, goals } of SWEEP) if (goals.str < 0.6) expect(meso.sessions.flatMap((s) => s.exercises).some((e) => e.repMin < 3), JSON.stringify(goals)).toBe(false);
    const peak = gen({ goals: { hyp: 0.3, str: 0.7 }, days: 4, phase: 'realisation' });
    expect(peak.model).toBe('block');
    expect(peak.sessions[0].exercises.find((e) => e.exerciseId === 'bench')!.repMax).toBe(3);
  });
});

describe('tasks 5-7: volume, region, redundancy, coverage, caps', () => {
  it('an upper exercise never lands on a pure lower day (4 days, every priority set)', () => {
    for (const { name, meso } of SWEEP.filter((x) => x.meso.sessions.length && week1(x.meso).length === 4)) {
      const [, la, , lb] = week1(meso);
      for (const s of [la, lb]) expect(ids(s).every((id) => getExercise(id).lower), `${name} ${ids(s)}`).toBe(true);
      for (const s of [week1(meso)[0], week1(meso)[2]]) expect(ids(s).some((id) => getExercise(id).lower), `${name} ${ids(s)}`).toBe(false);
    }
  });
  it('added chest and triceps exercises go to upper days, added calves to lower days', () => {
    const m = generateMesocycle({
      id: 'm', index: 1, goals: normaliseGoals({ hyp: 0.6, str: 0.4 }), daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main', liftStates: [], now: 'x',
      adjustments: { ...EMPTY_ADJUSTMENTS, added: ['dip', 'db_triceps_ext', 'seated_calf_raise'] },
    });
    for (const s of week1(m)) {
      const region = dayRegion(ids(s));
      if (ids(s).includes('dip') || ids(s).includes('db_triceps_ext')) expect(region).toBe('upper');
      if (ids(s).includes('seated_calf_raise')) expect(region).toBe('lower');
    }
  });
  it('no two exercises of the same movement, no two demand-5 lifts, 3-8 exercises per session', () => {
    for (const { name, meso } of SWEEP) {
      for (const s of meso.sessions) {
        const x = ids(s);
        for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) expect(sameMovement(x[i], x[j]), `${name} ${x[i]} ${x[j]}`).toBe(false);
        // Two demand-5 lifts only when one has at most 70% of the other's sets (R3.3): the heavy-day deadlift after squats.
        const d5 = s.exercises.filter((e) => demandOf(e.exerciseId) === 5);
        expect(d5.length, `${name} ${x}`).toBeLessThanOrEqual(2);
        if (d5.length === 2) expect(Math.min(d5[0].sets, d5[1].sets), `${name} ${x}`).toBeLessThanOrEqual(0.7 * Math.max(d5[0].sets, d5[1].sets));
        expect(x.length, name).toBeLessThanOrEqual(MAX_PER_DAY);
        expect(x.length, `${name} ${x}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('weekly pattern coverage, wherever the equipment allows the pattern', () => {
    for (const { name, meso, equipment, goals } of SWEEP) {
      if (goals.hyp < 0.3 && goals.str < 0.3) continue;
      const w = week1(meso);
      for (const rule of COVERAGE_RULES) {
        const possible = EXERCISES.some((e) => rule.patterns.includes(e.pattern) && canDo(e.id, equipment) && roleOf(e.id) !== 'primary');
        if (!possible) continue;
        const n = w.filter((s) => ids(s).some((id) => rule.patterns.includes(getExercise(id).pattern))).length;
        expect(n, `${name}: ${rule.name}`).toBeGreaterThanOrEqual(Math.min(rule.days, w.length));
      }
    }
  });
  it('every target muscle is trained on at least 2 days (growth goals; calves when a priority)', () => {
    for (const { name, meso, goals, priorities } of SWEEP) {
      const w = week1(meso);
      for (const g of ALL_GROUPS) {
        if (!(priorities.includes(g) || (goals.hyp >= 0.3 && g !== 'calves'))) continue;
        const n = w.filter((s) => ids(s).reduce((a, id) => a + (getExercise(id).muscles.find((m) => m.group === g)?.weight ?? 0), 0) >= 1).length;
        expect(n, `${name}: ${g}`).toBeGreaterThanOrEqual(2);
      }
    }
  });
  it('per-session caps: <= 25 sets, <= 10 direct sets a muscle (12 for a priority)', () => {
    for (const { name, meso, priorities } of SWEEP) {
      for (const s of meso.sessions) {
        expect(s.exercises.reduce((a, e) => a + e.sets, 0), `${name} w${s.week}d${s.day}`).toBeLessThanOrEqual(SESSION_SET_CAP);
        for (const g of ALL_GROUPS) {
          const n = s.exercises.filter((e) => getExercise(e.exerciseId).muscles.some((m) => m.group === g && m.weight >= 1)).reduce((a, e) => a + e.sets, 0);
          expect(n, `${name} w${s.week}d${s.day} ${g}`).toBeLessThanOrEqual(priorities.includes(g) ? PRIORITY_MUSCLE_SESSION_CAP : MUSCLE_SESSION_CAP);
        }
      }
    }
  });
  it('the time budget trims sets only (same exercises, order and intent): non-priority to 2, priority to 3', () => {
    const P: MuscleGroup[] = ['chest', 'triceps', 'calves'];
    const long = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, priorities: P, preferred: ['pull_up'], minutes: 240 });
    const short = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, priorities: P, preferred: ['pull_up'], minutes: 60 });
    for (let i = 0; i < long.sessions.length; i++) {
      // Only non-priority isolations may be dropped; the rest keep their order (a subsequence).
      const kept = ids(short.sessions[i]);
      const gone = ids(long.sessions[i]).filter((id) => !kept.includes(id));
      expect(ids(long.sessions[i]).filter((id) => kept.includes(id))).toEqual(kept);
      for (const id of gone) {
        expect(roleOf(id) === 'isolation' || roleOf(id) === 'calves' || roleOf(id) === 'core', id).toBe(true);
        expect(P.includes(getExercise(id).muscles[0].group), id).toBe(false);
      }
      expect(short.sessions[i].intent).toBe(long.sessions[i].intent);
      for (const e of short.sessions[i].exercises) {
        if (!e.reasons.includes(TIME_TRIM)) continue;
        expect(e.sets).toBeGreaterThanOrEqual(P.includes(getExercise(e.exerciseId).muscles[0].group) ? 3 : 2);
      }
    }
  });
  it('the user\'s setup (4 days, 60 min) fits in 60 min + 10%, or the session carries the over-time warning', () => {
    const m = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, priorities: ['chest', 'triceps', 'calves'], preferred: ['pull_up'], minutes: 60 });
    for (const s of m.sessions) {
      expect(s.minutes).toBe(estimateMinutes(s.exercises, s.intent));
      expect(s.minutes! <= 66 || s.overTime === true, `w${s.week}d${s.day} ${s.minutes} min`).toBe(true);
      if (s.overTime) expect(s.minutes!).toBeGreaterThan(66);
    }
  });
  it('sets cut for time move to a day with spare time (a lower day first), never past the caps', () => {
    const m = gen({ goals: { hyp: 1 }, days: 4, minutes: 60 });
    for (const s of m.sessions) for (const e of s.exercises) if (e.reasons.includes(TIME_MOVE)) expect(s.minutes!).toBeLessThanOrEqual(60);
  });
  it('capSession enforces the per-muscle cap on a hand-made session', () => {
    const pe = (exerciseId: string, sets: number) => ({ exerciseId, sets, scheme: 'dp' as const, repMin: 10, repMax: 15, targetRir: 1, reasons: [] });
    const out = capSession([pe('bench', 5), pe('incline_db', 5), pe('cable_fly', 6)], []);
    expect(out.reduce((a, e) => a + e.sets, 0)).toBe(MUSCLE_SESSION_CAP);
    expect(out.find((e) => e.exerciseId === 'bench')!.sets).toBe(5); // isolations and secondaries give first
  });
});

describe('review fixes: hinges and weekly volume', () => {
  it('deadlifts and other heavy hinges: 3-6 reps, only on heavy days; RDLs 6-10', () => {
    for (const { name, meso } of SWEEP) {
      for (const s of meso.sessions) {
        for (const e of s.exercises) {
          if (HEAVY_HINGES.has(e.exerciseId)) {
            expect(e.repMin, `${name} ${e.exerciseId}`).toBeGreaterThanOrEqual(3);
            expect(e.repMax, `${name} ${e.exerciseId}`).toBeLessThanOrEqual(6);
            expect(s.intent, `${name} w${s.week}d${s.day}`).toBe('heavy');
          }
          if (getExercise(e.exerciseId).movement === 'rdl') expect([e.repMin, e.repMax], name).toEqual([6, 10]);
        }
      }
    }
  });
  it('with a strength goal of 30%+, the week still has a heavy-day deadlift (2-day to 6-day, DUP)', () => {
    for (const days of [2, 3, 4, 5, 6]) for (const goals of [{ hyp: 0.6, str: 0.4 }, { hyp: 0.7, str: 0.3 }]) {
      const m = gen({ goals, days, equipment: DEFAULT_EQUIPMENT });
      const dl = week1(m).filter((s) => ids(s).includes('deadlift'));
      expect(dl.length, `${days}d ${JSON.stringify(goals)}`).toBeGreaterThan(0);
      for (const s of dl) expect(s.intent).toBe('heavy');
    }
  });
  it('4+ day hypertrophy-leaning plans: no non-priority major muscle under ~8 sets a week, unless a session warns about time', () => {
    const MAJOR: MuscleGroup[] = ['chest', 'back', 'shoulders', 'quads', 'hamstrings', 'glutes'];
    for (const days of [4, 5, 6]) {
      for (const goals of [{ hyp: 1 }, { hyp: 0.6, str: 0.4 }, { hyp: 0.5, fat: 0.5 }]) {
        for (const priorities of PRIOS) {
          for (const minutes of [undefined, 60, 75]) {
            const m = gen({ goals, days, priorities, equipment: DEFAULT_EQUIPMENT, minutes });
            if (week1(m).some((s) => s.overTime || s.lowVolume?.length)) continue;
            const v = weekVolume(m, 1);
            for (const g of MAJOR.filter((x) => !priorities.includes(x))) expect(v[g], `${days}d ${JSON.stringify(goals)} [${priorities}] ${minutes}: ${g}`).toBeGreaterThanOrEqual(7.5);
          }
        }
      }
    }
  });
});

describe('priority volume under a time budget', () => {
  it('a priority muscle never ends below a non-priority muscle (weekly sets), unless only untrimmable work keeps it ahead', () => {
    const bad: string[] = [];
    for (const days of [4, 5, 6]) {
      for (const goals of [{ hyp: 1 }, { hyp: 0.6, str: 0.4 }, { hyp: 0.5, fat: 0.5 }]) {
        for (const priorities of PRIOS.filter((p) => p.length)) {
          for (const minutes of [undefined, 45, 60, 75]) {
            const m = gen({ goals, days, priorities, equipment: DEFAULT_EQUIPMENT, minutes, preferred: ['pull_up'] });
            const v = weekVolume(m, 1);
            // Trimmable: a non-primary accessory above 2 sets that trains `o` directly and no priority directly.
            const trimmable = (o: MuscleGroup) => week1(m).some((s) => s.exercises.some((e) => {
              const ex = getExercise(e.exerciseId);
              return e.sets > 2 && roleOf(e.exerciseId) !== 'primary' && ex.muscles.some((x) => x.group === o && x.weight >= 1)
                && !ex.muscles.some((x) => x.weight >= 1 && priorities.includes(x.group))
                && ex.muscles.every((x) => !(x.group in v) || priorities.includes(x.group) || v[x.group] - x.weight >= 8 - 1e-9);
            }));
            for (const p of priorities) for (const o of ALL_GROUPS.filter((g) => !priorities.includes(g))) {
              if (v[p] + 1e-9 < v[o] && trimmable(o)) bad.push(`${days}d ${JSON.stringify(goals)} [${priorities}] ${minutes}: ${p} ${v[p]} < ${o} ${v[o]}`);
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('task 8: swaps', () => {
  const m = gen({ goals: { hyp: 0.6, str: 0.4 }, days: 4, priorities: ['chest', 'triceps', 'calves'] });
  const heavy = week1(m)[0];
  it('bench to DB press on a heavy day takes the secondary heavy zone, not the accessory range', () => {
    const out = swapPlanned(heavy.exercises.find((e) => e.exerciseId === 'bench')!, 'db_bench', heavy);
    expect([out.repMin, out.repMax]).toEqual([6, 10]);
    expect(out.scheme).toBe('dp');
  });
  it('a main lift swapped to another main lift keeps its scheme and the primary zone', () => {
    const out = swapPlanned(heavy.exercises.find((e) => e.exerciseId === 'row')!, 'smith_row', heavy);
    expect(out.scheme).toBe('dup');
    expect([out.repMin, out.repMax]).toEqual(heavy.zones!.primary);
  });
  it('the session is re-sorted after a swap; logged exercises stay put', () => {
    const swapped = { ...heavy, exercises: heavy.exercises.map((e) => (e.exerciseId === 'curl' ? swapPlanned(e, 'chin_up', heavy) : e)) };
    const out = reorderSession(swapped, ['chest', 'triceps', 'calves']);
    expect(ids(out).indexOf('chin_up')).toBeLessThan(ids(out).indexOf('pushdown'));
    // Logged exercises keep their exact slot; only the rest move.
    const logged = new Set(['bench', 'curl', 'lateral_raise']);
    const scrambled = { ...heavy, exercises: [...heavy.exercises].reverse() };
    const done = reorderSession(scrambled, ['chest', 'triceps', 'calves'], logged);
    ids(scrambled).forEach((id, i) => { if (logged.has(id)) expect(ids(done)[i]).toBe(id); });
    expect([...ids(done)].sort()).toEqual([...ids(scrambled)].sort());
  });
});

describe('task 10: plans made before 1.6 are kept as they are', () => {
  const old: PlannedSession = {
    id: 'o', week: 1, day: 1, deload: false,
    exercises: [
      { exerciseId: 'bench', scheme: 'block', sets: 4, repMin: 3, repMax: 5, targetRir: 2, reasons: [] },
      { exerciseId: 'pull_up', scheme: 'dp', sets: 3, repMin: 8, repMax: 13, targetRir: 2, reasons: [] },
      { exerciseId: 'lateral_raise', scheme: 'dp', sets: 3, repMin: 8, repMax: 13, targetRir: 2, reasons: [] },
      { exerciseId: 'row', scheme: 'block', sets: 4, repMin: 3, repMax: 5, targetRir: 2, reasons: [] },
    ],
  };
  it('a swap keeps the old range and the order is not touched', () => {
    const out = swapPlanned(old.exercises[0], 'db_bench', old);
    expect([out.repMin, out.repMax]).toEqual([3, 5]);
    expect(reorderSession(old)).toBe(old);
  });
});
