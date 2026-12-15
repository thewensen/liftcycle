import { describe, expect, it } from 'vitest';
import type { NextStep } from '../engine';
import { DEFAULT_EQUIPMENT, EMPTY_ADJUSTMENTS, estimateFromRelated, generateMesocycle, initLiftState, MAX_EXTRA_REPS, normaliseGoals, planRationale, prescribe } from '../engine';
import { aimDetail, dayMeta, PLAN_INFO, aimOf, explain, extraRepsNote, nextStepCopy, goalBlend, goUpHint, phaseName, setsReps, whyLine } from './copy';

describe('copy', () => {
  it('rewrites every engine reason a plan produces into a sentence', () => {
    const meso = generateMesocycle({
      id: 'm', index: 1, goals: { hyp: 0.6, str: 0.4, fit: 0, fat: 0 }, daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main',
      adjustments: { ...EMPTY_ADJUSTMENTS, extraSets: { curl: 1 } }, liftStates: [], now: '2027-01-01',
    });
    const reasons = new Set<string>();
    for (const s of meso.sessions) {
      for (const e of s.exercises) {
        for (const st of [
          initLiftState(e.exerciseId, 'main', { load: 60, reps: 5 }, 'x'), { ...initLiftState(e.exerciseId, 'main', null, 'x'), painFlag: true, extraReps: MAX_EXTRA_REPS },
          // Estimated from related lifts (low and medium confidence), and a starting weight the user set.
          initLiftState(e.exerciseId, 'main', null, 'x', DEFAULT_EQUIPMENT, { seed: estimateFromRelated(e.exerciseId, [{ exerciseId: 'bench', e1rm: 80 }, { exerciseId: 'deadlift', e1rm: 140 }, { exerciseId: 'squat', e1rm: 110 }]) }),
          initLiftState(e.exerciseId, 'main', { load: 60, reps: 8 }, 'x', DEFAULT_EQUIPMENT, { userSet: true }),
          // A small accessory catching up after easy first sets.
          { ...initLiftState(e.exerciseId, 'main', null, 'x'), catchUp: true },
        ]) {
          for (const opts of [{}, { deload: true }, { lightDay: true }]) prescribe(e, st, opts).reasons.forEach((r) => reasons.add(r));
        }
      }
    }
    for (const r of reasons) {
      if (/smallest jump|adding reps|heaviest weight/.test(r)) continue; // already plain English
      expect(explain(r), r).not.toBe(r);
    }
  });
  it('words estimated starts as the why line', () => {
    expect(explain('Estimated from related lifts: Bench Press e1RM 65.8 kg')).toBe('Estimated from your Bench Press (e1RM 65.8 kg). Adjust it after your first set.');
    expect(explain('Estimated from related lifts: Deadlift e1RM 120 kg; Bench Press e1RM 65.8 kg'))
      .toBe('Estimated from your Deadlift (e1RM 120 kg) and your Bench Press (e1RM 65.8 kg). Adjust it after your first set.');
    expect(explain('Starting weight you set: 60 kg x 8')).toBe('From the starting weight you set (60 kg × 8). Adjust it after your first set.');
    const rx = { exerciseId: 'row', reasons: ['Strength block: accumulation', 'Calibration: estimated start; enter honest RIR so the app can learn your level', 'Estimated from related lifts: Bench Press e1RM 65.8 kg', 'Estimate confidence: low'] };
    expect(whyLine(rx as never)).toBe('Estimated from your Bench Press (e1RM 65.8 kg). Adjust it after your first set.');
  });
  it('words a catch-up as the why line', () => {
    const rx = { exerciseId: 'curl', reasons: ['Catching up: your first sets were easy', 'Double progression: reach 15 reps on all sets, then add weight'] };
    expect(whyLine(rx as never)).toBe('Catching up: your first sets were easy, so the weight goes up faster while we learn your level.');
  });
  it('formats goals, phases and set schemes', () => {
    expect(goalBlend({ hyp: 0.6, str: 0.4, fit: 0, fat: 0 })).toBe('Muscle 60 / Strength 40');
    const meso = { model: 'dup' as const, weeks: 5, sessions: [{ week: 5, deload: true }, { week: 1, deload: false }] as never };
    expect([1, 2, 3, 4, 5].map((w) => phaseName(meso, w))).toEqual(['Building', 'Building', 'Heavier', 'Peak', 'Deload']);
    expect(setsReps({ sets: 3, reps: 10, repMin: 10, repMax: 12, scheme: 'dp' })).toBe('3 × 10–12');
    expect(setsReps({ sets: 3, reps: 6, repMin: 6, repMax: 8, scheme: 'dup' })).toBe('3 × 6–8');
    expect(setsReps({ sets: 3, reps: 3, repMin: 3, repMax: 5, scheme: 'lp' })).toBe('3 × 3–5');
    expect(setsReps({ sets: 3, reps: 8, repMin: 6, repMax: 8, scheme: 'dup' })).toBe('3 × 8'); // capped lift holding at the top
  });
});

describe('reps display while the load holds (bug 3)', () => {
  it('shows the actual target, not a widened range', () => {
    expect(setsReps({ sets: 3, reps: 10, repMin: 10, repMax: 16, scheme: 'dp', extraReps: 3 })).toBe('3 × 16');
    expect(extraRepsNote({ extraReps: 3 })).toBe('+3 reps while the weight holds');
    expect(setsReps({ sets: 3, reps: 10, repMin: 10, repMax: 13, scheme: 'dp' })).toBe('3 × 10–13');
    expect(extraRepsNote({})).toBeNull();
  });
  it('the engine marks held prescriptions with extraReps', () => {
    const plan = { exerciseId: 'cable_row', scheme: 'dp' as const, sets: 3, repMin: 10, repMax: 13, targetRir: 1, reasons: [] };
    const s = { ...initLiftState('cable_row', 'main', null, '2027-01-01'), workingLoad: 40, extraReps: 3 };
    const rx = prescribe(plan, s);
    expect(rx.extraReps).toBe(3);
    expect(setsReps(rx)).toBe('3 × 16');
  });
});

describe('plan rationale (bug 5)', () => {
  it('sums week-1 sets per muscle against the goal band and explains emphasis', () => {
    const meso = generateMesocycle({
      id: 'm', index: 1, goals: normaliseGoals({ hyp: 1 }), daysPerWeek: 4, liftTracks: {}, defaultTrack: 'main',
      adjustments: { ...EMPTY_ADJUSTMENTS, extraSets: { lateral_raise: 2 } }, liftStates: [], now: '2027-01-01',
    });
    const r = planRationale(meso);
    expect(r.days).toHaveLength(4);
    expect(r.band).toEqual([10, 20]);
    expect(r.volume.chest).toBeGreaterThan(0);
    expect(r.emphasis.find((e) => e.group === 'shoulders')!.why).toMatch(/below target last cycle/);
    expect(r.deloadWeek).toBe(meso.sessions.find((s) => s.deload)!.week);
    expect(r.rampWeek).not.toBeNull();
  });
});

describe('rep ranges in the UI copy', () => {
  it('every prescription of every goal shows a range and a hint to go up', () => {
    for (const goals of [{ hyp: 1 }, { str: 1 }, { fit: 1 }, { fat: 1 }, { hyp: 0.5, str: 0.5 }]) {
      for (const track of ['novice', 'main'] as const) {
        const meso = generateMesocycle({
          id: 'm', index: 1, goals: normaliseGoals(goals), daysPerWeek: 4, liftTracks: {}, defaultTrack: track,
          adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '2027-01-01',
        });
        for (const e of meso.sessions[0].exercises) {
          const rx = prescribe(e, initLiftState(e.exerciseId, track, { load: 60, reps: 5 }, 'x'));
          expect(setsReps(rx), `${JSON.stringify(goals)} ${e.exerciseId}`).toMatch(/^\d+ × \d+–\d+$/);
          expect(goUpHint(rx)).toMatch(new RegExp(`^Hit ${rx.repMax} on every set`));
        }
      }
    }
  });
  it('no hint on a deload or a pain-flagged lift', () => {
    const plan = { exerciseId: 'curl', scheme: 'dp' as const, sets: 3, repMin: 10, repMax: 15, targetRir: 1, reasons: [] };
    const s = initLiftState('curl', 'main', { load: 12, reps: 10 }, 'x');
    expect(goUpHint(prescribe(plan, s, { deload: true }))).toBeNull();
    expect(goUpHint(prescribe(plan, { ...s, painFlag: true }))).toBeNull();
    expect(goUpHint(prescribe(plan, s))).toBe('Hit 15 on every set to go up');
  });
});

describe('volumeNote', () => {
  it('is one line for the biggest change, or null when nothing moved', async () => {
    const { volumeNote } = await import('./copy');
    expect(volumeNote([])).toBeNull();
    expect(volumeNote([{ group: 'chest', before: 12, after: 9 }, { group: 'quads', before: 8, after: 10 }])).toBe('Chest volume this week: 12 → 9 sets');
    expect(volumeNote([{ group: 'biceps', before: 8.5, after: 6 }])).toBe('Biceps volume this week: 8.5 → 6 sets');
  });
});

describe('hybrid overload display', () => {
  const fmt = (kg: number) => `${kg} kg`;
  const step: Omit<NextStep, 'kind'> = { exerciseId: 'row_db', load: 60, aim: 8, repMin: 6, repMax: 8, last: [8, 7, 6], reason: '' };
  it('set rows: aim first, range and reps left muted', () => {
    expect(aimDetail('3–5', 3, 2)).toBe('(3–5) · 2 left');
    expect(aimDetail('8–12', 9, 2)).toBe('(8–12) · 2 left');
    expect(aimDetail('7–9', 7, 4)).toBe('(7–9) · 4+ left');
    expect(aimDetail('16', 16, 1)).toBe('1 left'); // a single number needs no range
    expect(aimOf({ reps: 6, startReps: 7 })).toBe(7);
    expect(aimOf({ reps: 6, startReps: 7, aimReps: 8 })).toBe(8);
  });
  it('next time lines', () => {
    expect(nextStepCopy({ ...step, kind: 'load_up', load: 62.5, aim: null, reason: 'you hit 8 on every set' }, fmt)).toBe('Next time: 62.5 kg × 6–8 (you hit 8 on every set)');
    expect(nextStepCopy({ ...step, kind: 'add_reps' }, fmt)).toBe('Next time: 60 kg, beat 8·7·6');
    expect(nextStepCopy({ ...step, kind: 'reps_first', aim: 9, reason: 'your smallest jump is over the safety cap' }, fmt)).toBe('Next time: 60 kg, aim 9: your smallest jump is over the safety cap');
    expect(nextStepCopy({ ...step, kind: 'repeat', reason: 'a set fell below 6' }, fmt)).toBe('Next time: 60 kg again (a set fell below 6)');
    expect(nextStepCopy({ ...step, kind: 'add_reps', load: 0, last: [8, 7, 6] }, fmt)).toBe('Next time: beat 8·7·6');
  });
});

describe('plan declutter copy', () => {
  it('the day card carries one short muted line', () => {
    expect(dayMeta('Next up', 4, 45)).toBe('Next up · 4 exercises · ~45 min');
    expect(dayMeta('Done', 6)).toBe('Done · 6 exercises');
  });
  it('every (i) line is one short sentence with no health claims', () => {
    for (const t of Object.values(PLAN_INFO)) {
      expect(t.length).toBeLessThan(200);
      expect(t).not.toMatch(/injur|diagnos|treat|prevent|weight.loss/i);
    }
  });
});
