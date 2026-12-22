import type { ReactNode } from 'react';
import type { Mesocycle } from '../../engine';

export type RingState = 'done' | 'now' | 'todo';
const CLS: Record<RingState, string> = { done: 'seg-done', now: 'seg-now', todo: 'trk' };

/**
 * The Cadence Ring: one arc per cycle week with an open gap at 12 o'clock (the next cycle starts where this one ends).
 * The current segment is gold and fills by `part` (0 to 1), the share of this week that is done; without `part` it is solid.
 * Used as the logo, the Today and Cycle hero, and (single arc, see `RestRing` in RestTimer) the rest timer.
 * Ported from design/theme/theme.js `cadenceRing()`.
 */
export function CadenceRing({ states, size = 108, stroke = 10, gap = 26, center, sub, part = 1, label, draw = true, weights }: {
  states: RingState[]; size?: number; stroke?: number; gap?: number; center?: ReactNode; sub?: string; part?: number; label: string; draw?: boolean;
  /** Relative arc lengths (e.g. run phase durations); equal arcs when absent. */
  weights?: number[];
}) {
  const n = states.length;
  const nowStroke = stroke * 1.14;
  const R = (size - nowStroke) / 2;
  const c = size / 2;
  const w = weights && weights.length === n && weights.every((x) => x > 0) ? weights : states.map(() => 1);
  const sum = w.reduce((a, x) => a + x, 0);
  const starts = w.map((_, i) => w.slice(0, i).reduce((a, x) => a + x, 0));
  const pt = (a: number): [number, number] => { const r = ((a - 90) * Math.PI) / 180; return [c + R * Math.cos(r), c + R * Math.sin(r)]; };
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {states.map((s, i) => {
        const seg = ((360 - gap) * w[i]) / sum;
        const pad = Math.min(seg * 0.6, (stroke / R) * 57.3 + 3);
        const a0 = gap / 2 + ((360 - gap) * starts[i]) / sum + pad / 2;
        const a1 = a0 + seg - pad;
        const [x0, y0] = pt(a0);
        const [x1, y1] = pt(a1);
        const big = (a: number) => (a > 180 ? 1 : 0);
        const arc = (to: [number, number], sweep: number) => `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${big(sweep)} 1 ${to[0].toFixed(2)} ${to[1].toFixed(2)}`;
        const share = s === 'now' ? Math.min(1, Math.max(0, part)) : 1;
        const sweep = (a1 - a0) * share;
        const len = (sweep / 360) * 2 * Math.PI * R;
        return (
          <g key={i} fill="none" strokeWidth={s === 'now' ? nowStroke : stroke} strokeLinecap="round">
            {share < 1 && <path className="seg-rest" d={arc([x1, y1], a1 - a0)} />}
            {share > 0 && <path className={`${CLS[s]}${draw && s !== 'todo' ? ' ring-draw' : ''}`} d={arc(share < 1 ? pt(a0 + sweep) : [x1, y1], sweep)}
              style={{ '--len': len.toFixed(1), animationDelay: `${i * 60}ms` } as React.CSSProperties} />}
          </g>
        );
      })}
      {center !== undefined && <text className="ctr" x={c} y={sub ? c - size * 0.075 : c} textAnchor="middle" dominantBaseline="central" fontSize={size * (sub ? 0.28 : 0.34)}>{center}</text>}
      {sub && <text className="sub" x={c} y={c + size * 0.17} textAnchor="middle" fontSize={Math.max(13, size * 0.068)}>{sub}</text>}
    </svg>
  );
}

/** Ring segments for a cycle: weeks with every session logged are done, the first unfinished week is "now" (`part` = the share of it done). */
export function cycleRing(meso: Mesocycle, doneIds: Set<string>) {
  const weeks = Array.from({ length: meso.weeks }, (_, i) => i + 1);
  const complete = (w: number) => meso.sessions.filter((s) => s.week === w).every((s) => doneIds.has(s.id));
  const nowWeek = weeks.find((w) => !complete(w)) ?? meso.weeks;
  const deloadWeek = meso.sessions.find((s) => s.deload)?.week;
  const states: RingState[] = weeks.map((w) => (complete(w) ? 'done' : w === nowWeek ? 'now' : 'todo'));
  const thisWeek = meso.sessions.filter((s) => s.week === nowWeek);
  const leftThisWeek = thisWeek.filter((s) => !doneIds.has(s.id)).length;
  const total = meso.sessions.length;
  const doneCount = meso.sessions.filter((s) => doneIds.has(s.id)).length;
  const part = thisWeek.length ? 1 - leftThisWeek / thisWeek.length : 0;
  const label = `Week ${nowWeek} of ${meso.weeks}. ${doneCount} of ${total} sessions done.${deloadWeek ? ` Week ${deloadWeek} is a deload.` : ''}`;
  return { states, part, nowWeek, leftThisWeek, doneCount, total, label };
}
