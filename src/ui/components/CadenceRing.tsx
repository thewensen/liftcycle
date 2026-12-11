import type { ReactNode } from 'react';
import type { Mesocycle } from '../../engine';

export type RingState = 'done' | 'now' | 'todo' | 'peak' | 'dl';
const CLS: Record<RingState, string> = { done: 'seg-done', now: 'seg-now', todo: 'trk', peak: 'seg-pk', dl: 'seg-dl' };

/**
 * The Cadence Ring: one arc per cycle week with an open gap at 12 o'clock (the next cycle starts where this one ends).
 * Used as the logo, the Today and Cycle hero, and (single arc, see `RestRing` in RestTimer) the rest timer.
 * Ported from design/theme/theme.js `cadenceRing()`.
 */
export function CadenceRing({ states, size = 108, stroke = 10, gap = 26, center, label, draw = true, weights }: {
  states: RingState[]; size?: number; stroke?: number; gap?: number; center?: ReactNode; label: string; draw?: boolean;
  /** Relative arc lengths (e.g. run phase durations); equal arcs when absent. */
  weights?: number[];
}) {
  const n = states.length;
  const R = (size - stroke) / 2;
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
        const len = ((a1 - a0) / 360) * 2 * Math.PI * R;
        return (
          <path key={i} className={`${CLS[s]}${draw && s !== 'todo' && s !== 'dl' ? ' ring-draw' : ''}`} d={`M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`}
            fill="none" strokeWidth={s === 'now' ? stroke + 2 : stroke} strokeLinecap="round" strokeDasharray={s === 'dl' ? '2 7' : undefined}
            style={{ '--len': len.toFixed(1), animationDelay: `${i * 60}ms` } as React.CSSProperties} />
        );
      })}
      {center !== undefined && <text className="ctr" x={c} y={c} textAnchor="middle" dominantBaseline="central" fontSize={size * 0.32}>{center}</text>}
    </svg>
  );
}

/** Logo mark: a fixed six-week ring (5 done/now/peak/deload), decorative. */
export function LogoMark({ size = 88 }: { size?: number }) {
  return <CadenceRing states={['done', 'done', 'done', 'now', 'todo', 'dl']} size={size} stroke={Math.round(size / 8.7)} label="" draw={false} />;
}

/** Ring segments for a cycle: weeks with every session logged are done, the first unfinished week is "now", then peak (DUP) and deload weeks. */
export function cycleRing(meso: Mesocycle, doneIds: Set<string>) {
  const weeks = Array.from({ length: meso.weeks }, (_, i) => i + 1);
  const complete = (w: number) => meso.sessions.filter((s) => s.week === w).every((s) => doneIds.has(s.id));
  const nowWeek = weeks.find((w) => !complete(w)) ?? meso.weeks;
  const deloadWeek = meso.sessions.find((s) => s.deload)?.week;
  const peakWeek = meso.model === 'dup' ? (deloadWeek ? deloadWeek - 1 : meso.weeks) : null;
  const states: RingState[] = weeks.map((w) => (complete(w) ? 'done' : w === nowWeek ? 'now' : w === deloadWeek ? 'dl' : w === peakWeek ? 'peak' : 'todo'));
  const label = `Week ${nowWeek} of ${meso.weeks}. ${doneIds.size} of ${meso.sessions.length} sessions done.${deloadWeek ? ` Week ${deloadWeek} is a deload.` : ''}`;
  return { states, nowWeek, label };
}
