// Wiring helpers between the cardio engine and the app (pure). The next session is always derived from the
// cycle and the logs: `replayCardio` -> `prescribeCardio`. Couch to 5K keeps the position the links give
// (`nextProgramRun`, the contract the app had before v6), so linking, skip and repeat behave as before and an
// existing user never moves; replay still supplies the caps, pain handling and reasons.
import { nextProgramRun, programProgress, PROGRAM_WEEKS, RUNS_PER_WEEK } from '../runs';
import type { RunStructure } from '../runs';
import { programLogs } from './link';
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

/** Couch to 5K: the next program run from the links (and the skip/repeat cursor), or null when all are done. */
export function c25kLinkPosition(cycle: CardioCycle, logs: CardioLog[]): { week: number; slot: number } | null {
  const runs = programLogs(logs).filter((l) => !l.cycleId || l.cycleId === cycle.id);
  const { start, done } = programProgress(runs, cycle.cursor);
  let allDone = true;
  for (let i = start; i < PROGRAM_WEEKS * RUNS_PER_WEEK; i++) if (!done.has(i)) { allDone = false; break; }
  if (allDone) return null;
  const ref = nextProgramRun(runs, cycle.cursor);
  return { week: ref.week, slot: ref.run };
}

/**
 * The next prescribed session: `prescribeCardio(cycle, replayCardio(cycle, logs, today), today)`. For Couch to 5K
 * the position comes from the links (see the file comment); when it differs from the replayed one, a replay reason
 * that says "repeat" becomes advice, because the program only moves when the user links or skips.
 */
export function nextCardio(cycle: CardioCycle, logs: CardioLog[], today: string, opts: CardioReplayOptions = {}): NextCardio {
  const state = replayCardio(cycle, logs, today, opts);
  if (cycle.program !== 'c25k') return { state, rx: prescribeCardio(cycle, state, today), overridden: false };
  const pos = c25kLinkPosition(cycle, logs);
  if (!pos) return { state: { ...state, finished: true }, rx: null, overridden: !state.finished };
  const overridden = state.finished || state.week !== pos.week || state.slot !== pos.slot;
  const placed: CardioState = { ...state, week: pos.week, slot: pos.slot, finished: false };
  const { cursor: _c, ...noCursor } = cycle;
  const rx = prescribeCardio(noCursor, placed, today);
  if (rx && overridden) {
    const replayed = new Set(state.outcomes.map((o) => o.reason));
    rx.reasons = rx.reasons.map((r) => (replayed.has(r) ? 'Your last run felt harder than planned or was cut short. Repeating it is fine: use Repeat week, or pick the run with Change before you start.' : r));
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
