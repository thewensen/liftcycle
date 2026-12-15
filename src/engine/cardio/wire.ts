// Wiring helpers between the cardio engine and the app (pure). The next session is always derived from the
// cycle and the logs: `replayCardio` -> `prescribeCardio`. Couch to 5K keeps the position the links give
// (`nextProgramRun`, the contract the app had before v6), so linking, skip and repeat behave as before and an
// existing user never moves; replay still supplies the caps, pain handling and reasons.
import { PROGRAM_WEEKS, RUNS_PER_WEEK } from '../runs';
import type { RunStructure } from '../runs';
import { programLogs } from './link';
import { RUNWALK_RPE } from './prescription';
import { weekSessions } from './generate';
import { prescribeCardio, replayCardio } from './replay';
import type { CardioPrescription, CardioReplayOptions, CardioState } from './replay';
import type { CardioCycle, CardioLog, PlannedCardioSession, Segment } from './types';

/**
 * A general session as a timer structure: warm-up, then each work segment with the recovery after it as one
 * block (identical neighbours merged into repeats), then cool-down. Total time is unchanged.
 */
export function segmentsToStructure(segs: Segment[]): RunStructure {
  const s: RunStructure = { warmup: 0, blocks: [], cooldown: 0 };
  const rest = segs.filter((x) => x.secs > 0);
  if (rest[0]?.kind === 'warmup') s.warmup = Math.round(rest.shift()!.secs);
  if (rest.length && rest[rest.length - 1].kind === 'cooldown') s.cooldown = Math.round(rest.pop()!.secs);
  for (let i = 0; i < rest.length; i++) {
    const x = rest[i];
    if (x.kind !== 'work') {
      // A recovery (or a stray warm-up) with no work before it: a walk after a zero run would not be valid, so fold it in.
      const last = s.blocks[s.blocks.length - 1];
      if (last && last.reps === 1) last.walk += Math.round(x.secs);
      else s.blocks.push({ run: Math.round(x.secs), walk: 0, reps: 1 });
      continue;
    }
    const walk = rest[i + 1] && rest[i + 1].kind === 'recover' ? Math.round(rest[++i].secs) : 0;
    const last = s.blocks[s.blocks.length - 1];
    if (last && last.run === Math.round(x.secs) && last.walk === walk) last.reps++;
    else s.blocks.push({ run: Math.round(x.secs), walk, reps: 1 });
  }
  if (!s.blocks.length) s.blocks.push({ run: 60, walk: 0, reps: 1 });
  return s;
}

export interface NextCardio {
  state: CardioState;
  rx: CardioPrescription | null;
  /** Couch to 5K: the link-derived position differed from the replayed one, and the links won. */
  overridden: boolean;
}

/** Completions at a program level that earn the next one: the week's runs, and never fewer than 2 (so 1 a week takes 2 weeks per level). */
export const levelRuns = (perWeek: number) => Math.max(2, perWeek);

/** A run that lets the level advance: not pain, not cut short, effort no more than the target + 1. */
const levelOk = (l: CardioLog) => !l.pain && !l.stoppedEarly && !(typeof l.rpe === 'number' && Number.isFinite(l.rpe) && l.rpe > RUNWALK_RPE + 1);

export interface C25kPosition { week: number; slot: number; /** The last full level was repeated (too hard, pain or cut short) and the week is being done again. */ repeat: boolean }

/**
 * Couch to 5K position, derived from the links and the skip/repeat cursor under the program-week rule: a program week
 * holds the user's runs a week (`cycle` is the `c25kView`, so its week 1 says how many). The user moves on to the next
 * week once they have done the week's runs at that level (at least 2 completions) and the last was not too hard, in
 * pain or cut short; otherwise the week repeats. Position inside a week = completions so far at that level. A log
 * from a week already passed never shows again, and a week the user has logged beyond counts as passed. Null once the program is done.
 */
export function c25kPosition(cycle: CardioCycle, logs: CardioLog[]): C25kPosition | null {
  const perWeek = Math.max(1, weekSessions(cycle, 1).length || RUNS_PER_WEEK);
  const need = levelRuns(perWeek);
  const cursor = cycle.cursor && cycle.cursor.ref.week >= 1 && cycle.cursor.ref.week <= PROGRAM_WEEKS ? cycle.cursor : null;
  const byWeek = new Map<number, CardioLog[]>();
  for (const l of programLogs(logs).filter((x) => !x.cycleId || x.cycleId === cycle.id)) {
    if (cursor && !((l.updatedAt ?? '') > cursor.at)) continue;
    const w = l.planned!.week;
    if (w >= 1 && w <= PROGRAM_WEEKS) byWeek.set(w, [...(byWeek.get(w) ?? []), l]);
  }
  const maxWeek = Math.max(0, ...byWeek.keys());
  let repeat = false;
  for (let week = cursor ? cursor.ref.week : 1; week <= PROGRAM_WEEKS; week++) {
    // A skip puts the user part-way into the week: the runs before it count as done.
    let n = cursor && week === cursor.ref.week ? Math.min(cursor.ref.run - 1, perWeek) : 0;
    repeat = false;
    const here = (byWeek.get(week) ?? []).sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
    let advanced = false;
    for (const l of here) {
      n++;
      if (n < need) continue;
      if (levelOk(l)) { advanced = true; break; }
      n = 0;
      repeat = true;
    }
    // A level the user has logged beyond is behind them, whatever the runs a week now say (changing it never sends anyone back).
    if (!advanced && week < maxWeek) advanced = true;
    if (!advanced) return { week, slot: (n % perWeek) + 1, repeat };
    repeat = false;
  }
  return null;
}

/** Couch to 5K: the next program run from the links (and the skip/repeat cursor), or null when all are done. */
export const c25kLinkPosition = (cycle: CardioCycle, logs: CardioLog[]): { week: number; slot: number } | null => {
  const p = c25kPosition(cycle, logs);
  return p ? { week: p.week, slot: p.slot } : null;
};

/**
 * The next prescribed session: `prescribeCardio(cycle, replayCardio(cycle, logs, today), today)`. For Couch to 5K
 * the position comes from the links (see the file comment); when it differs from the replayed one, a replay reason
 * that says "repeat" becomes advice, because the program only moves when the user links or skips.
 */
export function nextCardio(cycle: CardioCycle, logs: CardioLog[], today: string, opts: CardioReplayOptions = {}): NextCardio {
  const state = replayCardio(cycle, logs, today, opts);
  if (cycle.program !== 'c25k') return { state, rx: prescribeCardio(cycle, state, today), overridden: false };
  const pos = c25kPosition(cycle, logs);
  if (!pos) return { state: { ...state, finished: true }, rx: null, overridden: !state.finished };
  const overridden = state.finished || state.week !== pos.week || state.slot !== pos.slot;
  const placed: CardioState = { ...state, week: pos.week, slot: pos.slot, finished: false };
  const { cursor: _c, ...noCursor } = cycle;
  const rx = prescribeCardio(noCursor, placed, today);
  if (rx && overridden) {
    const replayed = new Set(state.outcomes.map((o) => o.reason));
    // The week rule decides repeats (see `c25kPosition`): a replay "repeat this session" reason is replaced by the week's own.
    rx.reasons = rx.reasons.flatMap((r) => (!replayed.has(r) ? [r] : pos.repeat ? [`Your last run at this level felt harder than planned, hurt or was cut short: repeating week ${pos.week}.`] : []));
  }
  if (rx && cycle.cursor && !(state.lastProgramUpdatedAt && state.lastProgramUpdatedAt > cycle.cursor.at)) rx.reasons.unshift('Following your skip or repeat.');
  return { state: placed, rx, overridden };
}

/** Program sessions from a position on, in order (up to `count`). */
export function upcomingSessions(cycle: Pick<CardioCycle, 'sessions'>, from: { week: number; slot: number }, count: number): PlannedCardioSession[] {
  return cycle.sessions
    .filter((s) => s.week > from.week || (s.week === from.week && s.slot >= from.slot))
    .sort((a, b) => a.week - b.week || a.slot - b.slot)
    .slice(0, Math.max(0, count));
}
