import { useState } from 'react';
import type { PointerEvent } from 'react';

export interface LinePoint { date: string; value: number; note?: string }

/**
 * e1RM line (spec 1.6): 3 px accent line, last point dotted, light bands behind deload dates,
 * 3 gridlines, labels left and bottom. Fewer than 3 points: points only. `rough` draws dashed.
 * Tap or drag shows a tooltip.
 */
export function LineChart({ points, bands = [], rough, label, fmt }: {
  points: LinePoint[]; bands?: [string, string][]; rough?: boolean; label: string; fmt: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 340; const H = 160; const L = 40; const R = 12; const T = 14; const B = 136;
  if (!points.length) return null;
  const t = points.map((p) => Date.parse(p.date));
  const t0 = Math.min(...t); const t1 = Math.max(...t, t0 + 86400000);
  const vs = points.map((p) => p.value);
  let lo = Math.min(...vs); let hi = Math.max(...vs);
  const pad = Math.max(2.5, (hi - lo) * 0.15); lo = Math.floor((lo - pad) / 2.5) * 2.5; hi = Math.ceil((hi + pad) / 2.5) * 2.5;
  const x = (ms: number) => L + ((ms - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => B - ((v - lo) / (hi - lo)) * (B - T);
  const grid = [lo, (lo + hi) / 2, hi];
  const xy = points.map((p, i) => [x(t[i]), y(p.value)] as const);
  const month = (ms: number) => new Date(ms).toLocaleDateString('en-AU', { month: 'short' });
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    xy.forEach(([a], i) => { if (Math.abs(a - px) < Math.abs(xy[best][0] - px)) best = i; });
    setHover(best);
  };
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="chart" style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} style={{ touchAction: 'pan-y' }}>
        {bands.map(([a, b], i) => {
          const xa = x(Math.max(t0, Date.parse(a))); const xb = Math.max(xa + 8, x(Math.min(t1, Date.parse(b))));
          return <g key={i}><rect x={xa - 4} y={T - 4} width={xb - xa + 8} height={B - T + 8} rx={4} fill="var(--light-soft)" /><text x={xa - 2} y={T + 8}>deload</text></g>;
        })}
        {grid.map((g) => <g key={g}><line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--line)" /><text x={0} y={y(g) + 4}>{Math.round(g)}</text></g>)}
        {points.length >= 3 && (
          <>
            <polyline points={xy.slice(0, -1).map(([a, b]) => `${a},${b}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={rough ? '6 5' : undefined} />
            <polyline points={xy.slice(-2).map(([a, b]) => `${a},${b}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinecap="round" strokeDasharray="1 6" />
          </>
        )}
        {xy.map(([a, b], i) => (points.length < 3 || i === xy.length - 1 || i === hover) && (
          <circle key={i} cx={a} cy={b} r={5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
        ))}
        {hover !== null && <line x1={xy[hover][0]} x2={xy[hover][0]} y1={T} y2={B} stroke="var(--text-2)" strokeDasharray="2 3" />}
        <text x={L} y={H - 4}>{month(t0)}</text>
        <text x={W - R} y={H - 4} textAnchor="end">{month(t1)}</text>
        {rough && <text x={W - R} y={T + 2} textAnchor="end">rough</text>}
      </svg>
      {h && (
        <div className="card small num" role="status" style={{ position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', padding: '6px 10px', pointerEvents: 'none', whiteSpace: 'nowrap' }}>
          {new Date(h.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} · <b>{fmt(h.value)}</b>{h.note ? ` (${h.note})` : ''}
        </div>
      )}
    </div>
  );
}
