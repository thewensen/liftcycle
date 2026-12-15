import { describe, expect, it } from 'vitest';
import { C25K, runningSecs } from '../runs';
import { addDays, mondayOf, weekdayOf } from '../runSchedule';
import { CONSISTENT_WEEKS, LONG_RUN_CONFIRM, longestRecentRunSecs, weeklyRampCap } from './caps';
import { CARDIO_GOALS, generateCardioCycle, weekSessions } from './generate';
import type { CardioGoal } from './generate';
import { continuousStructure } from './legacy';
import { MIN_SESSION_MINS, segmentsSecs } from './prescription';
import { advanceCardio, applyCardioLog, initialCardioState, logRunSecs, prescribeCardio, replayCardio } from './replay';
import type { CardioPrescription, CardioState } from './replay';
import type { CardioCycle, CardioLog, CardioModality } from './types';

// 2027-01-04 is a Monday.
const START = '2027-01-04';
const at = (day: string) => `${day}T07:00:00.000Z`;

/** The log a user writes after doing a prescription (fraction of the time, an RPE, flags). */
function logFor(cycle: CardioCycle, rx: CardioPrescription, day: string, n: number, b: Behaviour = {}): CardioLog {
  const total = rx.totalSecs;
  return {
    id: `l${String(n).padStart(4, '0')}`, date: at(day), modality: rx.modality, cycleId: cycle.id, plannedSessionId: rx.sessionId, sessionType: rx.type,
    structure: rx.structure ?? continuousStructure(total), ...(rx.structure ? {} : { plan: rx.segments }),
    durationSecs: Math.round(total * (b.fraction ?? 1)), ...(b.rpe !== undefined ? { rpe: b.rpe } : {}),
    ...(b.pain ? { pain: true } : {}), ...(b.stoppedEarly ? { stoppedEarly: true } : {}),
    source: 'timer', updatedAt: at(day),
  };
}

interface Behaviour { rpe?: number; fraction?: number; pain?: boolean; stoppedEarly?: boolean; skip?: boolean }

const TRAIN_DAYS: Record<number, number[]> = { 1: [3], 2: [2, 6], 3: [1, 3, 6], 4: [1, 2, 4, 6], 5: [1, 2, 3, 5, 6] };

interface SimResult { live: CardioState; logs: CardioLog[]; rxs: { day: string; rx: CardioPrescription; state: CardioState }[] }

/** Live use: advance day by day, prescribe on training days, log what the behaviour says, apply it. */
function simulate(cycle: CardioCycle, days: number, behave: (n: number, rx: CardioPrescription, day: string) => Behaviour, perWeek = 3, prior: CardioLog[] = []): SimResult {
  let live = initialCardioState(cycle);
  for (const l of prior) live = applyCardioLog(live, cycle, l);
  const logs: CardioLog[] = [...prior];
  const rxs: SimResult['rxs'] = [];
  let n = 0;
  for (let i = 0; i < days; i++) {
    const day = addDays(START, i);
    live = advanceCardio(live, cycle, day);
    if (!TRAIN_DAYS[perWeek].includes(weekdayOf(day))) continue;
    const rx = prescribeCardio(cycle, live, day);
    if (!rx) break;
    rxs.push({ day, rx, state: live });
    const b = behave(n, rx, day);
    if (b.skip || rx.rest) { n++; continue; }
    const log = logFor(cycle, rx, day, n++, b);
    logs.push(log);
    live = applyCardioLog(live, cycle, log);
  }
  return { live, logs, rxs };
}

const c25k = () => generateCardioCycle({ id: 'cz', at: at(START), goal: 'c25k', weeks: 9, sessionsPerWeek: 3 }).cycle;
const cyc = (goal: CardioGoal, modality: CardioModality = 'run', weeks = 8, per = 3, baseline?: number) =>
  generateCardioCycle({ id: 'cy', at: at(START), goal, modality, weeks, sessionsPerWeek: per, baselineWeeklyMins: baseline }).cycle;

describe('Couch to 5K path', () => {
  it('a user who completes every run is never prescribed less than the last run, and the week 1 run is the table', () => {
    const cycle = c25k();
    const { rxs } = simulate(cycle, 70, () => ({ rpe: 5 }));
    expect(rxs).toHaveLength(27);
    expect(rxs[0].rx.structure).toEqual(C25K[0].runs[0]);
    rxs.forEach(({ rx }, i) => {
      expect(rx.sessionId).toBe(cycle.sessions[i].id);
      if (!i) return;
      const prev = rxs[i - 1].rx.structure!;
      const longest = (st: typeof prev) => Math.max(...st.blocks.map((b) => b.run));
      // Never easier than the last run, unless the template's longest interval is already longer (the template takes over).
      expect(runningSecs(rx.structure!) >= 0.85 * runningSecs(prev) || longest(rx.structure!) > longest(prev)).toBe(true);
    });
  });

  it('honours a skip/repeat cursor until a program run is saved after it', () => {
    const cycle = { ...c25k(), cursor: { ref: { program: 'c25k' as const, week: 4, run: 1 }, at: at('2027-01-05') } };
    expect(prescribeCardio(cycle, replayCardio(cycle, [], '2027-01-06'), '2027-01-06')!.sessionId).toBe('cz-w4r1');
  });

  it('repeats a hard session, then the week, and holds on RPE one over', () => {
    const cycle = c25k();
    const s = (week: number, run: number) => cycle.sessions.find((x) => x.week === week && x.slot === run)!;
    const log = (id: string, day: string, week: number, run: number, extra: Partial<CardioLog> = {}): CardioLog => ({
      id, date: at(day), cycleId: 'cz', plannedSessionId: s(week, run).id, structure: s(week, run).structure!, durationSecs: 38 * 60, source: 'timer', updatedAt: at(day), ...extra,
    });
    const pos = (logs: CardioLog[], day: string) => { const st = replayCardio(cycle, logs, day); return [st.week, st.slot]; };
    const a = log('a', '2027-01-04', 1, 1, { rpe: 5 });
    const b = log('b', '2027-01-06', 1, 2, { rpe: 7 });
    expect(pos([a], '2027-01-05')).toEqual([1, 2]);
    expect(pos([a, b], '2027-01-07')).toEqual([1, 2]); // hard once: repeat the session
    expect(pos([a, b, log('c', '2027-01-07', 1, 2, { rpe: 8 })], '2027-01-07')).toEqual([1, 1]); // twice: repeat the week
    expect(pos([a, log('h', '2027-01-06', 1, 2, { rpe: 6 })], '2027-01-07')).toEqual([1, 2]); // one over: hold
    expect(pos([a, log('e', '2027-01-06', 1, 2, { stoppedEarly: true })], '2027-01-07')).toEqual([1, 2]);
    expect(pos([a, log('f', '2027-01-06', 1, 2, { durationSecs: 600 })], '2027-01-07')).toEqual([1, 2]);
    expect(pos([a, log('g', '2027-01-06', 1, 2)], '2027-01-07')).toEqual([1, 3]); // no RPE: done
  });
});

describe('autoregulation (general sessions)', () => {
  const cycle = cyc('10k', 'run', 10, 3);
  const tempo = (w: number) => weekSessions(cycle, w).find((s) => s.type === 'tempo')!;

  it('progress steps up; hold keeps; hard twice steps back; never ahead of the plan', () => {
    const easyRuns = simulate(cycle, 63, () => ({ rpe: 3 })).rxs.filter(({ rx }) => rx.plannedType === 'tempo');
    expect(easyRuns.map(({ rx }) => rx.step)).toEqual(easyRuns.map(({ rx }) => rx.plannedStep)); // follows the plan exactly

    const holds = simulate(cycle, 63, (_n, rx) => ({ rpe: rx.type === 'tempo' ? 7 : 3 })).rxs.filter(({ rx }) => rx.type === 'tempo');
    expect(new Set(holds.map(({ rx }) => rx.step))).toEqual(new Set([0])); // RPE 1 over the target, always: stays at step 0
    expect(holds[1].rx.reasons.join(' ')).toMatch(/holding the tempo session/);

    const hard = simulate(cycle, 63, (_n, rx) => ({ rpe: rx.type === 'tempo' ? (rx.week >= 6 ? 9 : 6) : 3 })).rxs.filter(({ rx }) => rx.type === 'tempo');
    const steps = hard.map(({ rx }) => rx.step!);
    const peak = Math.max(...steps);
    expect(steps[steps.length - 1]).toBeLessThan(peak);
    expect(hard.every(({ rx }) => rx.step! <= rx.plannedStep!)).toBe(true);
    expect(tempo(3)).toBeDefined();
  });

  it('a pain flag stops progression, swaps quality for easy, suggests rest, and clears after a pain-free session', () => {
    let painDone = false;
    const { rxs } = simulate(cycle, 49, (_n, rx) => {
      if (rx.plannedType === 'tempo' && rx.week === 4 && !painDone) { painDone = true; return { rpe: 5, pain: true }; }
      return { rpe: 3 };
    });
    const i = rxs.findIndex(({ rx }) => rx.plannedType === 'tempo' && rx.week === 4);
    const after = rxs[i + 1].rx;
    expect(after.suggestRest).toBe(true);
    expect(after.reasons[0]).toMatch(/flagged pain/);
    const nextTempo = rxs.slice(i + 1).find(({ rx }) => rx.plannedType === 'tempo')!.rx;
    expect(nextTempo.type).toBe('easy');
    expect(nextTempo.reasons.join(' ')).toMatch(/Easy only until a pain-free session/);
    const later = rxs.slice(i + 1).filter(({ rx }) => rx.plannedType === 'tempo');
    expect(later[1].rx.type).toBe('tempo'); // the easy swap was done pain-free
    expect(later[1].rx.step).toBe(rxs[i].rx.step); // no progression from the flagged or the clearing session
  });

  it('logged-only sessions never progress a step or move the plan', () => {
    const free: CardioLog = { id: 'free', date: at('2027-01-05'), structure: continuousStructure(1800), durationSecs: 1800, rpe: 3, source: 'manual', updatedAt: at('2027-01-05') };
    const st = replayCardio(cycle, [free], '2027-01-06');
    expect([st.week, st.slot, st.earned]).toEqual([1, 1, {}]);
    expect(st.outcomes[0].outcome).toBe('free');
  });
});

describe('missed sessions and gaps', () => {
  const cycle = cyc('base', 'run', 8, 3);

  it('missing half or more of a week repeats the week, never jumps ahead', () => {
    const { rxs } = simulate(cycle, 21, (n) => ({ rpe: 3, skip: n >= 4 && n <= 5 })); // week 2: one of three done
    const week3Mon = rxs.find(({ day }) => day === '2027-01-18')!;
    expect([week3Mon.rx.week, week3Mon.rx.slot]).toEqual([2, 1]);
    expect(week3Mon.state.events.some((e) => e.kind === 'repeat-week')).toBe(true);
  });

  it('missing one session changes nothing', () => {
    const { rxs } = simulate(cycle, 21, (n) => ({ rpe: 3, skip: n === 4 }));
    const mon = rxs.find(({ day }) => day === '2027-01-18')!;
    expect([mon.rx.week, mon.rx.slot]).toEqual([2, 3]);
  });

  it('a 14-day gap steps back a week and 28 days two, with a re-check', () => {
    const { live } = simulate(cycle, 35, () => ({ rpe: 3 })); // 5 weeks done, now at week 6
    const last = live.lastLogDay!;
    expect(live.week).toBe(6);
    const g14 = advanceCardio(live, cycle, addDays(last, 14));
    expect([g14.week, g14.recheck]).toEqual([5, false]);
    const g28 = advanceCardio(live, cycle, addDays(last, 28));
    expect([g28.week, g28.recheck]).toEqual([4, true]);
    expect(advanceCardio(g14, cycle, addDays(last, 28))).toEqual(g28); // advancing in steps = in one go
    expect(prescribeCardio(cycle, g28, addDays(last, 28))!.reasons.join(' ')).toMatch(/long break/);
  });
});

describe('replay equals a live run', () => {
  const patterns: Record<string, (n: number, rx: CardioPrescription) => Behaviour> = {
    steady: () => ({ rpe: 4 }),
    mixed: (n, rx) => ({ rpe: rx.targetRpe + ((n * 7) % 4) - 1, fraction: n % 9 === 5 ? 0.6 : 1, pain: n % 23 === 11, skip: n % 13 === 7 }),
    struggling: (n, rx) => ({ rpe: rx.targetRpe + 2, stoppedEarly: n % 3 === 0 }),
    patchy: (n) => ({ rpe: 3, skip: (n % 10) >= 6 }),
  };
  for (const [name, behave] of Object.entries(patterns)) {
    for (const cycle of [c25k(), cyc('base'), cyc('5k', 'run', 10, 4), cyc('10k', 'run', 12, 5), cyc('base', 'cycle', 8, 3), cyc('5k', 'incline-walk', 6, 2)]) {
      it(`${name}: ${cycle.program} ${cycle.sessions[0].modality}`, () => {
        const per = weekSessions(cycle, 1).length;
        const { live, logs, rxs } = simulate(cycle, 100, behave, per);
        const today = addDays(START, 99);
        const end = advanceCardio(live, cycle, today);
        expect(replayCardio(cycle, logs, today)).toEqual(end);
        expect(replayCardio(cycle, [...logs].reverse(), today)).toEqual(end); // order of arrival does not matter
        for (const { day, rx } of rxs.filter((_, i) => i % 5 === 0)) {
          const upto = logs.filter((l) => l.date.slice(0, 10) < day);
          expect(prescribeCardio(cycle, replayCardio(cycle, upto, day), day)).toEqual(rx);
        }
      });
    }
  }
});

describe('property sweep: prescriptions always respect the caps', () => {
  const finite = (rx: CardioPrescription) => {
    for (const v of [rx.totalSecs, rx.runSecs, rx.targetRpe, rx.zone, rx.week, rx.slot]) expect(Number.isFinite(v) && v >= 0).toBe(true);
    for (const s of rx.segments) expect(Number.isInteger(s.secs) && s.secs > 0).toBe(true);
    if (!rx.rest) expect(rx.segments.length).toBeGreaterThan(0); // never an empty session
    if (rx.structure) for (const b of rx.structure.blocks) expect(b.run >= 0 && b.walk >= 0 && Number.isFinite(b.run)).toBe(true);
    expect(rx.totalSecs).toBe(rx.structure ? rx.totalSecs : segmentsSecs(rx.segments));
  };
  const behaviours: ((n: number, rx: CardioPrescription) => Behaviour)[] = [
    () => ({ rpe: 2 }),
    (n, rx) => ({ rpe: rx.targetRpe + (n % 3), fraction: n % 7 === 3 ? 0.5 : 1.3 }), // some run longer than prescribed
    (n) => ({ rpe: 4, skip: n % 4 !== 0 }),
  ];
  const prior: CardioLog[] = [
    { id: 'p1', date: at('2026-12-20'), structure: continuousStructure(3000), durationSecs: 3000, mixed: true, source: 'import', updatedAt: at('2026-12-20') },
  ];

  for (const goal of CARDIO_GOALS) for (const modality of ['run', 'incline-walk', 'cycle'] as const) {
    it(`${goal} / ${modality}`, () => {
      for (const weeks of [4, 6, 9, 12]) for (const per of [1, 2, 3, 4, 5]) for (const [bi, behave] of behaviours.entries()) for (const withPrior of [false, true]) {
        const cycle = generateCardioCycle({ id: 'p', at: at(START), goal, modality, weeks, sessionsPerWeek: per, rampPct: bi === 2 ? 0 : undefined }).cycle;
        const perWeek = weekSessions(cycle, 1).length;
                const { logs, rxs } = simulate(cycle, weeks * 7 + 21, behave, perWeek, withPrior ? prior : []);
        for (const { day, rx, state } of rxs) {
          finite(rx);
          if (rx.modality === 'run') {
            const longest = longestRecentRunSecs(logs.filter((l) => l.date.slice(0, 10) < day).map((l) => ({ day: l.date.slice(0, 10), runSecs: logRunSecs(l) })), day);
            // Long-run advice: a continuous run over +10% on the 30-day longest asks for a confirm; run/walk never does.
            expect(rx.needsConfirm).toBe(!rx.structure && longest > 0 && rx.runSecs > longest * LONG_RUN_CONFIRM);
            expect(rx.structure ? runningSecs(rx.structure) : segmentsSecs(rx.segments)).toBe(rx.runSecs);
          }
          expect(state.week).toBeGreaterThanOrEqual(1);
        }
        if (cycle.program !== 'c25k') {
          // Each calendar week's prescribed minutes stay within the weekly ramp cap computed from the weeks before.
          const byWeek = new Map<string, number>();
          for (const l of logs) byWeek.set(mondayOf(l.date.slice(0, 10)), (byWeek.get(mondayOf(l.date.slice(0, 10))) ?? 0) + l.durationSecs / 60);
          for (const { day, rx, state } of rxs) {
            const monday = mondayOf(day);
            const first = state.firstLogDay;
            if (!first) continue;
            const firstFull = weekdayOf(first) === 1 ? first : addDays(mondayOf(first), 7);
            const prev = [3, 2, 1].map((k) => addDays(monday, -7 * k)).filter((m) => m >= firstFull).map((m) => byWeek.get(m) ?? 0);
            const cap = weeklyRampCap({ recentWeeksMins: prev, rampPct: cycle.rampPct, baselineWeeklyMins: cycle.origin.baselineWeeklyMins, floorMins: weekSessions(cycle, rx.week).length * MIN_SESSION_MINS, consistent: (Date.parse(day) - Date.parse(first)) / 86400000 >= CONSISTENT_WEEKS * 7 }).capMins;
            if (cap === null) continue;
            const doneBefore = rxs.filter((x) => mondayOf(x.day) === monday && x.day < day).reduce((a, x) => a + (logs.find((l) => l.plannedSessionId === x.rx.sessionId && l.date.slice(0, 10) === x.day)?.durationSecs ?? 0) / 60, 0);
            expect(doneBefore + rx.totalSecs / 60).toBeLessThanOrEqual(Math.max(cap, doneBefore) + 1e-9);
          }
        }
      }
    }, 30_000);
  }
});

describe('late and merged logs', () => {
  const cases = [c25k(), cyc('base'), cyc('10k', 'run', 10, 3)];

  it('a log added after later ones gives the same state as logging in date order', () => {
    for (const cycle of cases) {
      const per = weekSessions(cycle, 1).length;
      const { logs } = simulate(cycle, 70, (n, rx) => ({ rpe: rx.targetRpe + (n % 3 === 2 ? 2 : 0), pain: n === 9 }), per);
      const today = addDays(START, 69);
      const inOrder = advanceCardio(logs.reduce((st, l) => applyCardioLog(st, cycle, l), initialCardioState(cycle)), cycle, today);
      expect(inOrder).toEqual(replayCardio(cycle, logs, today));
      for (const k of [0, 3, Math.floor(logs.length / 2), logs.length - 2]) {
        const late = logs[k];
        const rest = logs.filter((_, i) => i !== k);
        let live = initialCardioState(cycle);
        for (const l of rest) live = applyCardioLog(advanceCardio(live, cycle, l.date.slice(0, 10)), cycle, l);
        live = advanceCardio(live, cycle, today);
        live = applyCardioLog(live, cycle, late); // synced days or weeks late
        expect(live).toEqual(inOrder);
        expect(prescribeCardio(cycle, live, today)).toEqual(prescribeCardio(cycle, inOrder, today));
      }
    }
  }, 30_000);

  it('an edited log replaces the old one', () => {
    const cycle = cyc('base');
    const { logs } = simulate(cycle, 21, () => ({ rpe: 3 }));
    const today = addDays(START, 20);
    const live = advanceCardio(logs.reduce((st, l) => applyCardioLog(st, cycle, l), initialCardioState(cycle)), cycle, today);
    const edited = { ...logs[2], rpe: 9, updatedAt: at('2027-01-30') };
    const want = replayCardio(cycle, [...logs.filter((l) => l.id !== edited.id), edited], today);
    expect(applyCardioLog(live, cycle, edited)).toEqual(want);
    expect(want.outcomes.find((o) => o.logId === edited.id)!.outcome).toBe('hard');
  });

  it('two devices merge to the same state whatever the order', () => {
    for (const cycle of cases) {
      const per = weekSessions(cycle, 1).length;
      const { logs } = simulate(cycle, 56, (n) => ({ rpe: 3 + (n % 4) }), per);
      const today = addDays(START, 55);
      const a = logs.filter((_, i) => i % 2 === 0);
      const b = logs.filter((_, i) => i % 2 === 1);
      const want = replayCardio(cycle, logs, today);
      // Device A has its own logs live; B's arrive in a sync, in B's order, then reversed.
      const liveA = advanceCardio(a.reduce((st, l) => applyCardioLog(advanceCardio(st, cycle, l.date.slice(0, 10)), cycle, l), initialCardioState(cycle)), cycle, today);
      expect(b.reduce((st, l) => applyCardioLog(st, cycle, l), liveA)).toEqual(want);
      expect([...b].reverse().reduce((st, l) => applyCardioLog(st, cycle, l), liveA)).toEqual(want);
      expect(replayCardio(cycle, [...b, ...a, ...a], today)).toEqual(want); // duplicates from both devices count once
    }
  }, 30_000);
});

describe('session floors and easier run/walk after pain', () => {
  it('a run with no entry level in the plan still gets a valid session', () => {
    // A mixed cycle whose first week is a ride: the run sessions have no entry run to take a cap from.
    const ride = cyc('base', 'cycle', 6, 2);
    const runs = cyc('base', 'run', 6, 2);
    const cycle: CardioCycle = { ...ride, sessions: [...ride.sessions.filter((s) => s.week === 1), ...runs.sessions.filter((s) => s.week > 1).map((s) => ({ ...s, id: `r-${s.id}` }))] };
    const st = replayCardio(cycle, [], '2027-01-11');
    const moved = { ...st, week: 2, slot: 1 };
    const rx = prescribeCardio(cycle, moved, '2027-01-11')!;
    expect(rx.modality).toBe('run');
    expect(rx.segments.length).toBeGreaterThan(0);
    expect(rx.runSecs).toBeGreaterThanOrEqual(1);
  });

  it('incline walk and cycling plans never come back empty, even after very short sessions', () => {
    for (const modality of ['incline-walk', 'cycle'] as const) {
      const cycle = cyc('base', modality, 8, 3);
      const { rxs } = simulate(cycle, 56, () => ({ rpe: 3, fraction: 0.05 }));
      for (const { rx } of rxs) {
        expect(rx.segments.length).toBeGreaterThan(0);
        expect(rx.totalSecs).toBeGreaterThan(0);
      }
    }
  });

  it('a pain-flagged run/walk comes back one level lower, then repeats the level that hurt when pain-free', () => {
    const cycle = c25k();
    const { rxs } = simulate(cycle, 21, (n) => (n === 3 ? { rpe: 5, pain: true } : { rpe: 5 }));
    const flagged = rxs[3].rx;
    const eased = rxs[4].rx;
    expect(eased.sessionId).toBe(flagged.sessionId);
    // one level back: each run interval a minute shorter (never under a minute), walks the same
    expect(eased.structure!.blocks.map((b) => b.run)).toEqual(flagged.structure!.blocks.map((b) => Math.max(60, b.run - 60)));
    expect(runningSecs(eased.structure!)).toBeLessThan(runningSecs(flagged.structure!));
    expect(eased.structure!.blocks.map((b) => b.walk)).toEqual(flagged.structure!.blocks.map((b) => b.walk));
    expect(eased.reasons.join(' ')).toMatch(/One level back until a pain-free run/);
    expect(rxs[5].rx.sessionId).toBe(flagged.sessionId); // pain-free on the shorter version: repeat at full length
    expect(rxs[5].rx.structure).toEqual(flagged.structure);
    expect(rxs[6].rx.sessionId).not.toBe(flagged.sessionId);
  });

  it('a completed session with no RPE counts as progress (deliberate)', () => {
    const cycle = cyc('base');
    const { live } = simulate(cycle, 7, () => ({}));
    expect(live.outcomes.every((o) => o.outcome === 'progress')).toBe(true);
    expect(live.earned.easy).toBe(1);
  });
});
