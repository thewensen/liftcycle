/** The gold join after a finished week: `fine`, or `thick` when that week was a deload or followed a missed week. */
export type RingJoin = 'fine' | 'thick' | null;

const DAY = 86400000;
/** Monday of the local week, as a week number that is safe across daylight saving. */
const weekNo = (iso: string) => { const d = new Date(iso); return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY + 3) / 7); };

/**
 * One join per ring segment, drawn between that week and the next one, only once the week is finished.
 * A week was missed when a whole Monday to Sunday passed with nothing logged; the join nearest that comeback is thicker:
 * the one before the week when the week opened with the comeback, else the one that closes it.
 */
export function ringJoins(done: boolean[], easyWeeks: Set<number>, logged: { week?: number; date: string }[]): RingJoin[] {
  const comeback = new Set<number>();
  const seen = new Set<number>();
  const sorted = [...logged].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  sorted.forEach((l, i) => {
    if (l.week === undefined) return;
    if (i > 0 && weekNo(l.date) - weekNo(sorted[i - 1].date) > 1) comeback.add(seen.has(l.week) ? l.week : l.week - 1);
    seen.add(l.week);
  });
  return done.map((d, i) => (!d ? null : easyWeeks.has(i + 1) || comeback.has(i + 1) ? 'thick' : 'fine'));
}
