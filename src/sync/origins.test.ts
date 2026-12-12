import { describe, expect, it } from 'vitest';
import { mergeSnapshots } from '../data/backup';
import type { Snapshot } from '../data/backup';
import type { LiftState, LoggedSession } from '../engine';

const lift = (at: string, extra: Partial<NonNullable<LiftState['origin']>> = {}, updatedAt = at): LiftState => ({
  exerciseId: 'calf_raise', origin: { track: 'main', baseline: null, at, ...extra }, track: 'main', workingLoad: 20, e1rm: null,
  e1rmHistory: [], outcomes: [], missStreak: 0, resets: 0, painFlag: false, updatedAt,
});
const snap = (lifts: LiftState[], logs: LoggedSession[] = []): Snapshot => ({ profile: null, mesocycles: [], logs, lifts, reviews: [] });
const log = (date: string, exerciseId = 'calf_raise'): LoggedSession =>
  ({ id: `l-${date}`, mesoId: 'm', plannedSessionId: 's', date, sets: [{ exerciseId, load: 20, reps: 10 }], updatedAt: date });

const D1 = '2027-03-02T00:00:00.000Z';
const D2 = '2027-03-03T00:00:00.000Z';

describe('merging lift origins', () => {
  it('keeps the earliest origin when sessions were logged from it, whichever copy is newer', () => {
    const early = lift(D1);
    const late = lift(D2, { baseline: { load: 30, reps: 8 } }, '2027-03-09T00:00:00.000Z');
    for (const [x, y] of [[early, late], [late, early]]) {
      const r = mergeSnapshots(snap([x], [log(D1)]), snap([y], [log(D2)])).result;
      expect(r.lifts[0].origin).toEqual(early.origin);
    }
  });

  it('lets a later origin replace an earlier one nothing was logged from (e.g. "Set my starting weight")', () => {
    const estimate = lift(D1, { seed: null });
    const userSet = lift(D2, { baseline: { load: 30, reps: 8 }, userSet: true });
    for (const [x, y] of [[estimate, userSet], [userSet, estimate]]) {
      expect(mergeSnapshots(snap([x]), snap([y])).result.lifts[0].origin).toEqual(userSet.origin);
      // A warm-up set or another exercise logged in between does not count as work.
      const other = { ...log(D1, 'squat') };
      const warm = { ...log(D1), id: 'w', sets: [{ exerciseId: 'calf_raise', load: 10, reps: 10, warmup: true }] };
      expect(mergeSnapshots(snap([x], [other, warm]), snap([y])).result.lifts[0].origin).toEqual(userSet.origin);
    }
  });
});
