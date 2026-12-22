import { useId } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LoggedSession, Mesocycle } from '../../engine';
import { ringJoins } from '../ringJoins';
import type { RingJoin } from '../ringJoins';

export type RingState = 'done' | 'now' | 'todo';
const CLS: Record<RingState, string> = { done: 'seg-done', now: 'seg-now', todo: 'trk' };

/**
 * The Cadence Ring: one arc per cycle week with an open gap at 12 o'clock (the next cycle starts where this one ends).
 * The current segment is gold and fills by `part` (0 to 1), the share of this week that is done; without `part` it is solid.
 * `joins` puts a gold join after each finished week (`ringJoins`): the two arcs meet square and a slightly uneven seam holds them.
 * With every week finished the gap at the top closes too, so a finished cycle is one whole ring.
 * `flow` is the one moment on Session done: only the gold that was just earned moves (`week` is 1-based, `from` its earlier share).
 * Used as the logo, the Today and Cycle hero, and (single arc, see `RestRing` in RestTimer) the rest timer.
 * Ported from design/theme/theme.js `cadenceRing()`.
 */
export function CadenceRing({ states, size = 108, stroke = 10, gap = 26, center, sub, part = 1, label, draw = true, weights, joins, flow }: {
  states: RingState[]; size?: number; stroke?: number; gap?: number; center?: ReactNode; sub?: string; part?: number; label: string; draw?: boolean;
  /** Relative arc lengths (e.g. run phase durations); equal arcs when absent. */
  weights?: number[];
  joins?: RingJoin[];
  flow?: { week: number; from: number };
}) {
  const uid = useId();
  const n = states.length;
  const whole = !!joins && n > 0 && joins.every(Boolean);
  if (whole) gap = 0;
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
        const edge0 = gap / 2 + ((360 - gap) * starts[i]) / sum;
        const edge1 = edge0 + seg;
        // A joined end runs past its edge and is cut square there; a free end keeps its round cap.
        const joined0 = !!joins && (i > 0 ? !!joins[i - 1] : whole);
        const joined1 = !!joins?.[i] && (i < n - 1 || whole);
        const cap = (nowStroke / 2 / R) * 57.3 + 1;
        const a0 = joined0 ? edge0 - cap : edge0 + pad / 2;
        const a1 = joined1 ? edge1 + cap : edge1 - pad / 2;
        const arc = (to: number) => {
          const [x0, y0] = pt(a0);
          const [x1, y1] = pt(to);
          return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${to - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
        };
        const share = s === 'now' ? Math.min(1, Math.max(0, part)) : 1;
        // The share is measured between the round ends, so it reads the same with or without joins.
        const upTo = (p: number) => (p >= 1 ? a1 : edge0 + pad / 2 + (seg - pad) * p);
        const len = (d: number) => ((d - a0) / 360) * 2 * Math.PI * R;
        const flowing = flow?.week === i + 1;
        const from = flowing && s === 'now' && flow.from > 0 ? len(upTo(flow.from)) : 0;
        const total = len(upTo(share));
        const anim = flow ? (flowing ? (s === 'now' ? ' ring-draw' : ' ring-settle') : '') : draw && s !== 'todo' ? ' ring-draw' : '';
        const clip = joined0 || joined1 ? `${uid}-${i}` : undefined;
        return (
          <g key={i} fill="none" strokeWidth={s === 'now' ? nowStroke : stroke} strokeLinecap="round" clipPath={clip && `url(#${clip})`}>
            {clip && <clipPath id={clip}><path d={wedge(c, size, joined0 ? edge0 : edge0 - gap / 2, joined1 ? edge1 : edge1 + gap / 2)} /></clipPath>}
            {share < 1 && <path className="seg-rest" d={arc(a1)} />}
            {share > 0 && <path className={`${CLS[s]}${anim}`} d={arc(upTo(share))}
              style={{ '--len': total.toFixed(1), '--from': (total - from).toFixed(1), animationDelay: flow ? '0ms' : `${i * 60}ms` } as CSSProperties} />}
          </g>
        );
      })}
      {joins?.map((j, i) => {
        if (!j || (i === n - 1 && !whole)) return null;
        const at = gap / 2 + ((360 - gap) * (starts[i] + w[i])) / sum;
        const cls = flow ? (flow.week === i + 1 ? ' seam-flow' : '') : draw ? ' seam-in' : '';
        return <g key={`j${i}`} transform={`rotate(${at.toFixed(2)} ${c} ${c})`}><path className={`seam${cls}`} data-join={j} d={seamPath(c, c - R, stroke / 2 + 0.3, stroke * (j === 'thick' ? 0.36 : 0.16), stroke * 0.16, i)} /></g>;
      })}
      {center !== undefined && <text className="ctr" x={c} y={sub ? c - size * 0.075 : c} textAnchor="middle" dominantBaseline="central" fontSize={size * (sub ? 0.28 : 0.34)}>{center}</text>}
      {sub && <text className="sub" x={c} y={c + size * 0.17} textAnchor="middle" fontSize={Math.max(13, size * 0.068)}>{sub}</text>}
    </svg>
  );
}

/** A pie slice from the centre between two angles (degrees from 12 o'clock), used to cut joined ends square. */
function wedge(c: number, r: number, from: number, to: number) {
  const steps = Math.max(2, Math.ceil((to - from) / 30));
  const pts = Array.from({ length: steps + 1 }, (_, i) => { const a = ((from + ((to - from) * i) / steps - 90) * Math.PI) / 180; return `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`; });
  return `M${c} ${c}L${pts.join('L')}Z`;
}

/** Hand-laid look: how far the seam leans and how full it is at four points across the ring. Fixed per week, never random. */
const WANDER = [[-0.7, -0.1, 0.35, 0.6], [0.6, 0.3, -0.25, -0.6], [-0.5, 0.25, 0.3, -0.3]];
const FULL = [[1.35, 0.85, 1, 1.3], [1.25, 1.05, 0.8, 1.4], [1.3, 0.8, 1.1, 1.25]];

/** A vertical seam centred on (x, y), `half` tall each way and about `width` wide, wandering by up to `lean`; flat gold, no outline. */
function seamPath(x: number, y: number, half: number, width: number, lean: number, i: number) {
  const wide = Math.max(1.8, width);
  const wander = WANDER[i % WANDER.length];
  const full = FULL[i % FULL.length];
  const side = (dir: 1 | -1) => wander.map((o, k): [number, number] => [x + lean * o + (dir * wide * full[k]) / 2, y - half + (2 * half * k) / 3]);
  // Catmull-Rom through the points, so the edges bend once instead of rippling.
  const smooth = (p: [number, number][]) => p.slice(1).map((to, k) => {
    const from = p[k];
    const before = p[k - 1] ?? from;
    const after = p[k + 2] ?? to;
    return `C${[from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6, to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6, ...to].map((v) => v.toFixed(2)).join(' ')}`;
  }).join('');
  const left = side(-1);
  const right = side(1).reverse();
  return `M${left[0].map((v) => v.toFixed(2)).join(' ')}${smooth(left)}L${right[0].map((v) => v.toFixed(2)).join(' ')}${smooth(right)}Z`;
}

/** Ring segments for a cycle: weeks with every session logged are done, the first unfinished week is "now" (`part` = the share of it done), with a gold join after each finished week. */
export function cycleRing(meso: Mesocycle, logs: Pick<LoggedSession, 'plannedSessionId' | 'date'>[]) {
  const doneIds = new Set(logs.map((l) => l.plannedSessionId));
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
  const weekOf = new Map([...(meso.retired ?? []), ...meso.sessions].map((s) => [s.id, s.week]));
  const joins = ringJoins(weeks.map(complete), new Set(meso.sessions.filter((s) => s.deload).map((s) => s.week)), logs.map((l) => ({ week: weekOf.get(l.plannedSessionId), date: l.date })));
  return { states, joins, part, nowWeek, leftThisWeek, doneCount, total, label };
}
