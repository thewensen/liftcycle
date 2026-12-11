import { useState } from 'react';
import type { WeekStat } from '../../engine';

const W = 340; const H = 172; const L = 36; const R = 8; const T = 22; const B = 136;
const mins = (s: number) => Math.round(s / 60);
const label = (start: string) => new Date(`${start}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });

/**
 * Weekly cardio time (minutes), one bar per week, the current week last and in the accent colour.
 * Hand-drawn SVG like the other charts: 3 gridlines, value above each bar, week-start dates below.
 * Tap or drag a bar to read the week's sessions, time and distance.
 */
export function RunBars({ weeks, ariaLabel }: { weeks: WeekStat[]; ariaLabel: string }) {
  const [sel, setSel] = useState<number | null>(null);
  const top = Math.max(30, Math.ceil(Math.max(...weeks.map((w) => mins(w.secs))) / 30) * 30);
  const slot = (W - L - R) / weeks.length;
  const bw = Math.min(26, slot * 0.62);
  const x = (i: number) => L + slot * i + (slot - bw) / 2;
  const y = (m: number) => B - (m / top) * (B - T);
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setSel(Math.max(0, Math.min(weeks.length - 1, Math.floor((px - L) / slot))));
  };
  const s = sel !== null ? weeks[sel] : null;
  return (
    <div className="chart" style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={ariaLabel} onPointerDown={pick} onPointerMove={(e) => e.buttons && pick(e)} style={{ touchAction: 'pan-y' }}>
        {[0, top / 2, top].map((g) => <g key={g}><line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--chart-grid)" /><text x={0} y={y(g) + 4}>{Math.round(g)}</text></g>)}
        {weeks.map((w, i) => {
          const m = mins(w.secs);
          const now = i === weeks.length - 1;
          return (
            <g key={w.start}>
              <rect className={`rbar${now ? ' now' : ''}${m === 0 ? ' empty' : ''}${sel === i ? ' sel' : ''}`} x={x(i)} width={bw} y={m === 0 ? B - 3 : y(m)} height={m === 0 ? 3 : B - y(m)} rx={6} />
              {m > 0 && <text x={x(i) + bw / 2} y={y(m) - 6} textAnchor="middle" style={{ fill: 'var(--text)', fontWeight: 700 }}>{m}</text>}
              {(i % 2 === weeks.length % 2 || i === weeks.length - 1) && <text x={x(i) + bw / 2} y={B + 18} textAnchor="middle">{label(w.start)}</text>}
            </g>
          );
        })}
        <text x={L} y={12}>min a week</text>
      </svg>
      {s && (
        <div className="card small num" role="status" style={{ position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', padding: '6px 10px', pointerEvents: 'none', whiteSpace: 'nowrap' }}>
          Week of {label(s.start)} · {s.sessions} session{s.sessions === 1 ? '' : 's'} · <b>{mins(s.secs)} min</b>{s.km > 0 ? ` · ${s.km.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km` : ''}
        </div>
      )}
    </div>
  );
}
