import { describe, expect, it } from 'vitest';
import { C25K } from '../runs';
import { CARDIO_GOALS, generateCardioCycle, plannedStep, RECOVERY_FACTOR, weekSessions } from './generate';
import { hardnessOf } from './calendar';
import { buildSegments, fitSegments, fitStructure, LADDERS, ladderFor, segmentsSecs, sessionTargetRpe, structureSegments } from './prescription';
import { runningSecs, totalSecs } from '../runs';
import { CARDIO_MODALITIES } from './types';
import type { CardioCycle } from './types';

const AT = '2027-01-04T07:00:00.000Z';
const gen = (goal: (typeof CARDIO_GOALS)[number], weeks: number, perWeek: number, modality: 'run' | 'incline-walk' | 'cycle' = 'run', baseline?: number) =>
  generateCardioCycle({ id: 'cc1', at: AT, goal, modality, weeks, sessionsPerWeek: perWeek, baselineWeeklyMins: baseline });
const weekMins = (c: CardioCycle, w: number) => weekSessions(c, w).reduce((a, s) => a + segmentsSecs(s.segments ?? []) / 60, 0);

describe('Couch to 5K cycle', () => {
  it('uses the existing C25K table exactly (9 weeks x 3, structures unchanged)', () => {
    const { cycle, notes } = gen('c25k', 9, 3);
    expect(notes).toEqual([]);
    expect(cycle).toMatchObject({ id: 'cc1', program: 'c25k', weeks: 9 });
    expect(cycle.sessions.map((s) => s.structure)).toEqual(C25K.flatMap((w) => w.runs));
    expect(cycle.sessions.every((s) => s.type === 'runwalk' && s.modality === 'run' && !s.recovery && !s.taper)).toBe(true);
    expect(cycle.sessions[4].id).toBe('cc1-w2r2');
  });

  it('keeps its shape and says so when asked for something else', () => {
    const { cycle, notes } = gen('c25k', 6, 2);
    expect(cycle.sessions).toHaveLength(27);
    expect(notes[0]).toMatch(/9 weeks of 3/);
  });

  it('run/walk segments mirror the structure', () => {
    const s = C25K[0].runs[0];
    const segs = structureSegments(s);
    expect(segmentsSecs(segs)).toBe(totalSecs(s));
    expect(segs.filter((x) => x.kind === 'work').reduce((a, x) => a + x.secs, 0)).toBe(runningSecs(s));
  });
});

describe('base, 5K and 10K running cycles', () => {
  it('base is easy only, with a long run at 2+ sessions and a 3:1 recovery rhythm', () => {
    const { cycle } = gen('base', 8, 3);
    expect(cycle.sessions).toHaveLength(24);
    expect(new Set(cycle.sessions.map((s) => s.type))).toEqual(new Set(['easy', 'long']));
    expect(cycle.sessions.filter((s) => s.recovery).map((s) => s.week)).toEqual([4, 4, 4, 8, 8, 8]);
    expect(weekMins(cycle, 4)).toBeLessThan(weekMins(cycle, 3));
    expect(weekMins(cycle, 5)).toBeGreaterThan(weekMins(cycle, 3));
    expect(cycle.sessions.some((s) => s.taper)).toBe(false);
  });

  it('5K adds intervals after two easy weeks and tapers over the last two weeks', () => {
    const { cycle } = gen('5k', 10, 4);
    expect(weekSessions(cycle, 1).map((s) => s.type)).toEqual(['easy', 'easy', 'easy', 'long']);
    expect(weekSessions(cycle, 3).map((s) => s.type)).toEqual(['easy', 'intervals', 'easy', 'long']);
    expect(cycle.sessions.filter((s) => s.taper).map((s) => s.week)).toEqual([9, 9, 9, 9, 10, 10, 10, 10]);
    expect(weekMins(cycle, 10)).toBeLessThan(weekMins(cycle, 9));
    const lastIntervals = weekSessions(cycle, 10).find((s) => s.type === 'intervals')!;
    expect(sessionTargetRpe(lastIntervals.segments!)).toBe(8); // taper keeps intensity
  });

  it('10K leads with tempo; 5 sessions bring a second quality session, never more than two', () => {
    const { cycle } = gen('10k', 12, 5);
    expect(weekSessions(cycle, 5).map((s) => s.type)).toEqual(['easy', 'tempo', 'easy', 'intervals', 'long']);
    for (let w = 1; w <= 12; w++) expect(weekSessions(cycle, w).filter((s) => hardnessOf(s.type) === 'quality').length).toBeLessThanOrEqual(2);
  });

  it('planned steps only climb in full weeks, one step a week per type', () => {
    const { cycle } = gen('10k', 12, 4);
    const tempos = cycle.sessions.filter((s) => s.type === 'tempo');
    expect(tempos.map((s) => plannedStep(cycle, s))).toEqual([0, 1, 1, 2, 3, 4, 4, 5, 6, 6]) // weeks 3-12; recovery (4, 8) and taper (11, 12) weeks hold;
    expect(tempos.filter((s) => s.recovery).map((s) => s.week)).toEqual([4, 8]);
  });

  it('starts from the baseline weekly minutes when given', () => {
    const { cycle } = gen('base', 6, 4, 'run', 140);
    expect(cycle.origin.baselineWeeklyMins).toBe(140);
    expect(segmentsSecs(weekSessions(cycle, 1)[0].segments!)).toBe(35 * 60);
    expect(segmentsSecs(weekSessions(cycle, 1)[3].segments!)).toBe(45 * 60);
  });

  it('clamps weeks and sessions with a note', () => {
    const { cycle, notes } = gen('5k', 2, 9);
    expect(cycle.weeks).toBe(6);
    expect(weekSessions(cycle, 1)).toHaveLength(5);
    expect(notes).toHaveLength(2);
  });
});

describe('incline walk and cycling', () => {
  it('build steady and interval blocks by duration and RPE', () => {
    for (const modality of ['incline-walk', 'cycle'] as const) {
      const { cycle } = gen('base', 8, 3, modality);
      expect(cycle.sessions.every((s) => s.modality === modality)).toBe(true);
      expect(weekSessions(cycle, 1).map((s) => s.type)).toEqual(['easy', 'easy', 'long']);
      expect(weekSessions(cycle, 3).map((s) => s.type)).toEqual(['easy', 'intervals', 'long']);
      const iv = weekSessions(cycle, 3)[1];
      expect(sessionTargetRpe(iv.segments!)).toBe(LADDERS[modality].intervals.rpe);
    }
    expect(segmentsSecs(weekSessions(gen('base', 8, 3, 'cycle').cycle, 1)[0].segments!)).toBe(30 * 60);
  });

  it('turns a running goal into a steady and interval block with a note', () => {
    const { cycle, notes } = gen('10k', 8, 3, 'cycle');
    expect(cycle.program).toBe('base');
    expect(notes[0]).toMatch(/running goal/);
    expect(cycle.sessions.some((s) => s.taper)).toBe(false);
    expect(gen('c25k', 9, 3, 'incline-walk').cycle.program).toBe('base');
  });
});

describe('segment helpers', () => {
  it('recovery scaling cuts volume and keeps intensity', () => {
    const l = ladderFor('run', null, 3);
    const full = buildSegments(l, 'intervals', 4);
    const light = buildSegments(l, 'intervals', 4, RECOVERY_FACTOR);
    expect(light.filter((s) => s.kind === 'work').length).toBe(6);
    expect(sessionTargetRpe(light)).toBe(sessionTargetRpe(full));
    expect(segmentsSecs(buildSegments(l, 'easy', 2, 0.75))).toBe(22 * 60);
  });

  it('fitSegments never exceeds the limit and leaves no empty segment', () => {
    const l = ladderFor('run', null, 3);
    for (const type of ['easy', 'long', 'tempo', 'intervals'] as const) {
      for (let step = 0; step < 8; step++) {
        for (const max of [0, 59, 300, 777, 1200, 2400, 99999]) {
          const out = fitSegments(buildSegments(l, type, step), max);
          expect(segmentsSecs(out)).toBeLessThanOrEqual(max);
          expect(out.every((s) => s.secs > 0 && Number.isInteger(s.secs))).toBe(true);
        }
      }
    }
  });

  it('fitStructure trims jogs to the cap and keeps walks', () => {
    const s = C25K[8].runs[0];
    const out = fitStructure(s, 1650);
    expect(runningSecs(out)).toBeLessThanOrEqual(1650);
    expect(out.warmup).toBe(s.warmup);
    expect(fitStructure(s, 99999)).toEqual(s);
  });
});

describe('generation sweep', () => {
  it('every goal, modality, length and frequency gives finite, positive, well-formed sessions', () => {
    for (const goal of CARDIO_GOALS) for (const modality of CARDIO_MODALITIES) for (let weeks = 1; weeks <= 18; weeks++) for (let per = 0; per <= 6; per++) {
      const { cycle } = gen(goal, weeks, per, modality, per === 3 ? 150 : undefined);
      const ids = new Set(cycle.sessions.map((s) => s.id));
      expect(ids.size).toBe(cycle.sessions.length);
      for (let w = 1; w <= cycle.weeks; w++) expect(weekSessions(cycle, w).length).toBeGreaterThan(0);
      for (const s of cycle.sessions) {
        const segs = s.structure ? structureSegments(s.structure) : s.segments!;
        expect(segs.length).toBeGreaterThan(0);
        for (const x of segs) expect(Number.isInteger(x.secs) && x.secs > 0).toBe(true);
        expect(Number.isFinite(sessionTargetRpe(segs))).toBe(true);
      }
    }
  }, 30_000);
});
