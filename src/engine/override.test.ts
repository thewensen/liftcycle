import { describe, expect, it } from 'vitest';
import { applyExerciseOverride } from './override';
import type { LoggedSession, Mesocycle } from './types';

const ex = (id: string) => ({ exerciseId: id, scheme: 'dp' as const, sets: 3, repMin: 6, repMax: 8, targetRir: 2, reasons: [] });
const meso = { id: 'm', updatedAt: 'x', sessions: [
  { id: 's1', week: 1, day: 1, exercises: [ex('bench')] },
  { id: 's2', week: 1, day: 2, exercises: [ex('bench'), ex('deadlift')] },
] } as unknown as Mesocycle;
const logs = [{ id: 'l', plannedSessionId: 's1', sets: [] }] as unknown as LoggedSession[];

describe('applyExerciseOverride', () => {
  it('changes only undone sessions and pins the fields', () => {
    const r = applyExerciseOverride(meso, logs, 'bench', { sets: 5, repMin: 8, repMax: 12 }, 'now');
    expect(r.ok && r.changed).toBe(1);
    if (!r.ok) return;
    expect(r.meso.sessions[0].exercises[0].sets).toBe(3);
    expect(r.meso.sessions[1].exercises[0]).toMatchObject({ sets: 5, repMin: 8, repMax: 12, pinned: { sets: true, reps: true } });
  });
  it('refuses bad input and heavy deadlift reps', () => {
    expect(applyExerciseOverride(meso, logs, 'bench', { repMin: 8, repMax: 9 }, 'n').ok).toBe(false);
    expect(applyExerciseOverride(meso, logs, 'bench', { repMin: 8 }, 'n').ok).toBe(false);
    expect(applyExerciseOverride(meso, logs, 'deadlift', { repMin: 6, repMax: 10 }, 'n').ok).toBe(false);
    expect(applyExerciseOverride(meso, logs, 'bench', { sets: 0 }, 'n').ok).toBe(false);
  });
  it('refuses when nothing is left to change', () => {
    expect(applyExerciseOverride(meso, [{ plannedSessionId: 's1' }, { plannedSessionId: 's2' }] as unknown as LoggedSession[], 'bench', { sets: 4 }, 'n').ok).toBe(false);
  });
});
