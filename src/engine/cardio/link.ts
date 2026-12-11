// "Link to program run": attach (or clear) the Couch-to-5K week and run of a log, and suggest links for imported
// runs. Pure and deterministic: no clock (`now` is passed in) and no storage. A link is `planned` (plus the cycle
// fields, which the data layer derives with `linkToCycle`); the next program run is derived from the links.
import { advanceRun, allProgramRuns, expandPhases, programProgress, programRun } from '../runs';
import type { RunCursor, RunProgramRef, RunStructure } from '../runs';
import { isRunLog } from './legacy';
import type { CardioLog } from './types';

const sameRef = (a?: RunProgramRef, b?: RunProgramRef) => !!a && !!b && a.week === b.week && a.run === b.run;
const byTime = (a: CardioLog, b: CardioLog) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1);
const sameStructure = (a: RunStructure, b: RunStructure) => JSON.stringify(expandPhases(a).map((p) => [p.kind, p.secs])) === JSON.stringify(expandPhases(b).map((p) => [p.kind, p.secs]));

/** Logs that follow the program: runs carrying a program position. */
export const programLogs = (runs: CardioLog[]) => runs.filter((r) => r.planned && isRunLog(r));

export type LinkPlan = { ok: true; changes: CardioLog[]; moved: { log: CardioLog; to: RunProgramRef }[] } | { ok: false; message: string };

/**
 * Set (`ref`) or clear (`null`) the program run of one log. When the run is already held by a log done later, that
 * log moves on to the next program run (and so on down the line), so the order by date stays the order of the program.
 * Returns only the logs that change, each stamped `now`; linking to the position a log already has changes nothing.
 * Other fields (an import's `sourceUpdatedAt`, structure, effort, notes) are kept as they are.
 */
export function planLink(runs: CardioLog[], id: string, ref: RunProgramRef | null, now: string): LinkPlan {
  const target = runs.find((r) => r.id === id);
  if (!target) return { ok: false, message: 'That session is no longer there.' };
  if (!isRunLog(target)) return { ok: false, message: 'Only runs can follow the program.' };
  if (!ref) {
    if (!target.planned) return { ok: true, changes: [], moved: [] };
    const { planned: _p, cycleId: _c, plannedSessionId: _s, ...rest } = target;
    return { ok: true, changes: [{ ...rest, updatedAt: now }], moved: [] };
  }
  if (!allProgramRuns().some((p) => sameRef(p, ref))) return { ok: false, message: 'Pick a week from 1 to 9 and a run from 1 to 3.' };
  if (sameRef(target.planned, ref)) return { ok: true, changes: [], moved: [] };
  const moves = new Map<string, RunProgramRef>([[id, { program: 'c25k', week: ref.week, run: ref.run }]]);
  // Hand the position on to later logs that hold it.
  let at = ref;
  let mover = target;
  for (;;) {
    const here = (l: CardioLog) => (moves.has(l.id) ? moves.get(l.id) : l.planned);
    const later = programLogs(runs).filter((l) => !moves.has(l.id) && sameRef(here(l), at) && byTime(mover, l) < 0);
    if (!later.length) break;
    const to = advanceRun(at);
    if (sameRef(to, at)) return { ok: false, message: 'There is no later program run to move your next run to.' };
    for (const l of later) moves.set(l.id, to);
    at = to;
    mover = later.sort(byTime)[later.length - 1];
  }
  const changes = runs.filter((r) => moves.has(r.id)).map((r) => ({ ...r, planned: moves.get(r.id)!, updatedAt: now }));
  return { ok: true, changes, moved: changes.filter((c) => c.id !== id).map((c) => ({ log: c, to: c.planned! })) };
}

/** Which program runs already have a log (by position, as `week.run`), for the picker's "taken" note. */
export function takenBy(runs: CardioLog[], exceptId?: string): Map<string, CardioLog[]> {
  const out = new Map<string, CardioLog[]>();
  for (const l of programLogs(runs)) {
    if (l.id === exceptId) continue;
    const k = `${l.planned!.week}.${l.planned!.run}`;
    out.set(k, [...(out.get(k) ?? []), l].sort(byTime));
  }
  return out;
}

export interface LinkSuggestion { log: CardioLog; ref: RunProgramRef; /** Later logs that would move on to make room. */ moved: { log: CardioLog; to: RunProgramRef }[] }

/**
 * An unlinked imported run whose intervals are exactly a program run's, at the place its date puts it: the first
 * program run not held by an earlier log. Never applied by itself; the Cardio tab offers it with one tap.
 * `skip` holds ids the user said no to.
 */
export function suggestLink(runs: CardioLog[], cursor?: RunCursor | null, skip: ReadonlySet<string> = new Set()): LinkSuggestion | null {
  const candidates = runs.filter((r) => r.source === 'import' && isRunLog(r) && !r.planned && !r.mixed && !skip.has(r.id)).sort(byTime);
  const { start, done: _ } = programProgress(runs, cursor);
  const all = allProgramRuns();
  for (const log of candidates) {
    const held = new Set(programLogs(runs).filter((l) => byTime(l, log) < 0).map((l) => `${l.planned!.week}.${l.planned!.run}`));
    const ref = all.slice(start).find((p) => !held.has(`${p.week}.${p.run}`));
    if (!ref || !sameStructure(log.structure, programRun(ref.week, ref.run))) continue;
    const plan = planLink(runs, log.id, ref, '');
    if (plan.ok) return { log, ref, moved: plan.moved };
  }
  return null;
}
