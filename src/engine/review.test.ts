import { describe, expect, it } from 'vitest';
import { EMPTY_ADJUSTMENTS, generateMesocycle, weeklySets } from './cycle';
import { initLiftState } from './progression';
import { detectWeaknesses, weeklyVolume } from './weakness';
import { accessoryFor, planNextCycle } from './nextCycle';
import { canDo, DEFAULT_EQUIPMENT, HOME_DEFAULT } from './equipment';
import type { Goals, LiftState, LoggedSession, Mesocycle } from './types';

const HYP: Goals = { hyp: 1, str: 0, fit: 0, fat: 0 };
const NOW = '2027-01-01';

function meso(goals: Goals = HYP, track: 'main' | 'novice' = 'main', days = 3): Mesocycle {
  return generateMesocycle({
    id: 'm1', index: 1, goals, daysPerWeek: days, liftTracks: {}, defaultTrack: track,
    adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: NOW,
  });
}

/** Log every planned set exactly as prescribed at RIR 2. */
function logAll(m: Mesocycle, skip: (id: string) => boolean = () => false): LoggedSession[] {
  return m.sessions.filter((s) => !skip(s.id)).map((s) => ({
    id: `l-${s.id}`, mesoId: m.id, plannedSessionId: s.id, date: NOW, updatedAt: NOW,
    sets: s.exercises.flatMap((e) => Array.from({ length: e.sets }, () => ({ exerciseId: e.exerciseId, load: 50, reps: e.repMin, rir: 2 }))),
  }));
}

const state = (id: string, e1rm: number, over: Partial<LiftState> = {}): LiftState => ({
  ...initLiftState(id, 'main', null, NOW), e1rm, ...over,
});

describe('weeklyVolume', () => {
  it('counts primary 1.0 and secondary 0.5, excludes deload weeks and easy sets', () => {
    const m = meso();
    const logs = logAll(m);
    const v = weeklyVolume(m, logs);
    // Week 1 full body x3: quads come from squat(3)+leg_press(3)+squat(3) primary + deadlift(3)*0.5
    expect(v.quads).toBeGreaterThan(9);
    expect(v.calves).toBe(0);
    const easy = logs.map((l) => ({ ...l, sets: l.sets.map((s) => ({ ...s, rir: 6 })) }));
    expect(weeklyVolume(m, easy).quads).toBe(0);
  });
});

describe('detectWeaknesses', () => {
  it('flags under-trained muscle groups against the goal band', () => {
    const m = meso();
    const w = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: [], goals: HYP, novice: false });
    expect(w.find((x) => x.type === 'volume' && x.target === 'calves')).toBeDefined();
    expect(w).toEqual([...w].sort((a, b) => b.priority - a.priority));
  });
  it('flags poor adherence', () => {
    const m = meso();
    const logs = logAll(m, (id) => id.includes('w3') || id.includes('w4') || id.includes('w5'));
    const w = detectWeaknesses({ meso: m, logs, liftStates: [], goals: HYP, novice: false });
    expect(w.find((x) => x.type === 'adherence')).toBeDefined();
  });
  it('flags strength ratios outside the band and names the lagging lift', () => {
    const m = meso();
    const lifts = [state('squat', 100), state('deadlift', 100), state('bench', 100), state('ohp', 65), state('row', 85)];
    const w = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: lifts, goals: HYP, novice: false });
    const ratios = w.filter((x) => x.type === 'ratio').map((x) => x.target);
    expect(ratios).toContain('deadlift'); // DL:SQ 1.0 < 1.05
    expect(ratios).toContain('squat'); // SQ:BP 1.0 < 1.2
    expect(ratios).not.toContain('ohp');
    expect(ratios).not.toContain('row');
  });
  it('ranks ratio issues higher for strength than hypertrophy goals', () => {
    const m = meso();
    const lifts = [state('squat', 100), state('bench', 100)];
    const p = (g: Goals) => detectWeaknesses({ meso: m, logs: logAll(m), liftStates: lifts, goals: g, novice: false })
      .find((x) => x.type === 'ratio')!.priority;
    expect(p({ hyp: 0, str: 1, fit: 0, fat: 0 })).toBeGreaterThan(p(HYP));
  });
  it('hides ratios and minor volume gaps for novices', () => {
    const m = meso(HYP, 'novice');
    const lifts = [state('squat', 100), state('bench', 100)];
    const w = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: lifts, goals: HYP, novice: true });
    expect(w.some((x) => x.type === 'ratio' || x.type === 'balance')).toBe(false);
    expect(w.filter((x) => x.type === 'volume').every((x) => x.severity >= 0.5)).toBe(true);
  });
  it('flags stalls', () => {
    const m = meso();
    const flat = [100, 100, 100.1, 100.2].map((value, i) => ({ date: `${i}`, value }));
    const w = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: [state('bench', 100, { e1rmHistory: flat })], goals: HYP, novice: false });
    expect(w.find((x) => x.type === 'stall' && x.target === 'bench')).toBeDefined();
  });
  it('flags strength loss only when fat loss is a goal', () => {
    const m = { ...meso(), startE1rm: { bench: 100 } };
    const lifts = [state('bench', 90)];
    const fat = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: lifts, goals: { hyp: 0.5, str: 0, fit: 0, fat: 0.5 }, novice: false });
    const hyp = detectWeaknesses({ meso: m, logs: logAll(m), liftStates: lifts, goals: HYP, novice: false });
    expect(fat.find((x) => x.type === 'retention')).toBeDefined();
    expect(hyp.find((x) => x.type === 'retention')).toBeUndefined();
  });
  it('returns no volume findings with almost no data', () => {
    const m = meso();
    const w = detectWeaknesses({ meso: m, logs: logAll(m).slice(0, 1), liftStates: [], goals: HYP, novice: false });
    expect(w.some((x) => x.type === 'volume')).toBe(false);
  });
});

describe('planNextCycle', () => {
  const base = { goals: HYP, daysPerWeek: 3, defaultTrack: 'main' as const, id: 'm2', now: '2027-02-10' };

  it('adds work for a lagging muscle with no direct exercise', () => {
    const prev = meso();
    const weak = detectWeaknesses({ meso: prev, logs: logAll(prev), liftStates: [], goals: HYP, novice: false });
    const { meso: next, changes } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    expect(next.index).toBe(2);
    expect(changes.some((c) => c.kind === 'add_exercise' || c.kind === 'add_sets')).toBe(true);
    expect(changes.every((c) => c.reason.length > 0)).toBe(true);
  });
  it('acts on at most 3 weaknesses and keeps volume within +20%', () => {
    const prev = meso();
    const weak = detectWeaknesses({ meso: prev, logs: logAll(prev), liftStates: [], goals: HYP, novice: false });
    const { meso: next, changes } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    expect(changes.filter((c) => c.kind === 'add_sets' || c.kind === 'add_exercise').length).toBeLessThanOrEqual(3);
    expect(weeklySets(next)).toBeLessThanOrEqual(weeklySets(prev) * 1.2);
  });
  it('does not add volume when adherence was poor', () => {
    const prev = meso();
    const logs = logAll(prev, (id) => !id.includes('w1'));
    const weak = detectWeaknesses({ meso: prev, logs, liftStates: [], goals: HYP, novice: false });
    const { changes } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    expect(changes.some((c) => c.kind === 'add_sets' || c.kind === 'add_exercise')).toBe(false);
    expect(changes.some((c) => c.kind === 'note' && c.target === 'sessions')).toBe(true);
  });
  it('does not add volume to a pain-flagged muscle', () => {
    const prev = meso();
    const weak = [{ type: 'volume' as const, target: 'chest', severity: 1, confidence: 1, priority: 1, evidence: 'low' }];
    const { changes } = planNextCycle({ ...base, prev, liftStates: [state('bench', 100, { painFlag: true })], weaknesses: weak });
    expect(changes.some((c) => c.kind === 'add_sets')).toBe(false);
    expect(changes.some((c) => c.kind === 'note' && c.target === 'chest')).toBe(true);
  });
  it('responds to a stalled main lift by shifting its rep zones', () => {
    const prev = meso();
    const weak = [{ type: 'stall' as const, target: 'squat', severity: 0.6, confidence: 0.7, priority: 0.4, evidence: 'stalled' }];
    const { meso: next, changes } = planNextCycle({ ...base, prev, liftStates: [state('squat', 100)], weaknesses: weak });
    expect(changes[0].kind).toBe('rep_zone');
    expect(next.adjustments.repShift).toContain('squat');
  });
  it('swaps a stalled accessory for its variation', () => {
    const prev = meso();
    const weak = [{ type: 'stall' as const, target: 'leg_press', severity: 0.6, confidence: 0.7, priority: 0.4, evidence: 'stalled' }];
    const { meso: next } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    const ids = next.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId));
    expect(ids).not.toContain('leg_press');
    expect(ids).toContain('split_squat');
  });
  it('adds sets to the lagging lift of a ratio', () => {
    const prev = meso();
    const weak = [{ type: 'ratio' as const, target: 'row', severity: 0.5, confidence: 0.4, priority: 0.2, evidence: 'Row:Bench low' }];
    const { meso: next } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    expect(next.adjustments.extraSets.row).toBe(1);
  });
  it('advances the strength block phase', () => {
    const str: Goals = { hyp: 0, str: 1, fit: 0, fat: 0 };
    const prev = meso(str);
    expect(prev.blockPhase).toBe('accumulation');
    const { meso: next, changes } = planNextCycle({ ...base, goals: str, prev, liftStates: [], weaknesses: [] });
    expect(next.blockPhase).toBe('intensification');
    expect(changes.some((c) => c.kind === 'phase')).toBe(true);
  });
  it('reports graduations and moves to the main model after 3', () => {
    const prev = meso(HYP, 'novice');
    const grads = ['squat', 'bench', 'deadlift'].map((id) => ({ ...initLiftState(id, 'novice', { load: 60, reps: 5 }, NOW), track: 'main' as const, graduatedAt: '2027-01-20' }));
    const { meso: next, changes } = planNextCycle({ ...base, defaultTrack: 'novice', prev, liftStates: grads, weaknesses: [] });
    expect(changes.filter((c) => c.kind === 'graduate')).toHaveLength(3);
    expect(next.model).toBe('dup');
  });
  it('ignores low-priority findings and carries swaps forward', () => {
    const prev = { ...meso(), adjustments: { ...EMPTY_ADJUSTMENTS, swaps: { leg_press: 'split_squat' } } };
    const weak = [{ type: 'volume' as const, target: 'calves', severity: 0.1, confidence: 0.2, priority: 0.02, evidence: '' }];
    const { meso: next, changes } = planNextCycle({ ...base, prev, liftStates: [], weaknesses: weak });
    expect(changes).toHaveLength(0);
    expect(next.adjustments.swaps).toEqual({ leg_press: 'split_squat' });
  });
});

describe('next cycle with equipment', () => {
  it('picks accessories the equipment allows', () => {
    expect(accessoryFor('hamstrings', DEFAULT_EQUIPMENT)).toBe('leg_curl');
    expect(accessoryFor('hamstrings', HOME_DEFAULT)).toBe('db_leg_curl');
    expect(accessoryFor('calves', HOME_DEFAULT)).toBe('barbell_calf_raise'); // a barbell on stands beats light dumbbells for calves
    expect(accessoryFor('calves', HOME_DEFAULT, ['barbell_calf_raise'])).toBe('db_calf_raise');
    expect(accessoryFor('calves', HOME_DEFAULT, ['barbell_calf_raise', 'db_calf_raise', 'db_seated_calf_raise'])).toBe('bw_calf_raise');
  });

  it('adds an equipment-filtered accessory for a missing muscle', () => {
    const prev = generateMesocycle({
      id: 'm1', index: 1, goals: HYP, daysPerWeek: 3, liftTracks: {}, defaultTrack: 'main',
      adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: NOW, equipment: HOME_DEFAULT,
    });
    const { meso, changes } = planNextCycle({
      prev, goals: HYP, daysPerWeek: 3, defaultTrack: 'main', liftStates: [], id: 'm2', now: NOW, equipment: HOME_DEFAULT,
      weaknesses: [{ type: 'volume', target: 'calves', severity: 1, confidence: 1, priority: 1, evidence: 'no calf work' }],
    });
    expect(changes).toContainEqual(expect.objectContaining({ kind: 'add_exercise', target: 'barbell_calf_raise' }));
    const ids = meso.sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId));
    expect(ids).toContain('barbell_calf_raise');
    expect(ids.every((id) => canDo(id, HOME_DEFAULT))).toBe(true);
  });
});
