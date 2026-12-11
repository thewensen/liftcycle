import type { MuscleGroup } from '../../engine';
import { muscleName } from './VolumeBars';

/** Balance radar: dashed green polygon = 100% of target, filled accent = actual (capped at 150%). */
export function Radar({ data, target }: { data: Record<MuscleGroup, number>; target: number }) {
  const groups = Object.keys(data) as MuscleGroup[];
  // Labels sit 16 px outside the plot and are anchored outward by angle so they never overlap it.
  const CX = 180; const CY = 140; const Rmax = 92; const LABEL_PAD = 16;
  const angle = (i: number) => (Math.PI * 2 * i) / groups.length - Math.PI / 2;
  const pt = (i: number, r: number) => [CX + Math.cos(angle(i)) * r, CY + Math.sin(angle(i)) * r] as const;
  const anchor = (i: number) => {
    const c = Math.cos(angle(i));
    return c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle';
  };
  const dy = (i: number) => {
    const sn = Math.sin(angle(i));
    return sn < -0.5 ? -2 : sn > 0.5 ? 12 : 4;
  };
  const scale = (r: number) => (Math.min(1.5, r) / 1.5) * Rmax;
  const poly = (f: (g: MuscleGroup) => number) => groups.map((g, i) => pt(i, scale(f(g))).join(',')).join(' ');
  const below = groups.filter((g) => data[g] < target).map(muscleName);
  return (
    <div className="chart">
      <svg viewBox="0 0 360 290" width="100%" role="img"
        aria-label={`Balance of weekly sets against target. ${below.length ? `Below target: ${below.join(', ')}.` : 'Every muscle is at or above target.'}`}>
        {[0.5, 1, 1.5].map((r) => <polygon key={r} points={poly(() => r)} fill="none" stroke="var(--chart-grid)" />)}
        <polygon points={poly(() => 1)} fill="none" stroke="var(--go)" strokeWidth={2} strokeDasharray="5 4" />
        <polygon points={poly((g) => data[g] / Math.max(1, target))} fill="var(--accent)" fillOpacity={0.25} stroke="var(--accent)" strokeWidth={2} />
        {groups.map((g, i) => { const [dx, dy2] = pt(i, scale(data[g] / Math.max(1, target))); return <circle key={`d${g}`} cx={dx} cy={dy2} r={4} fill={`var(--m-${g})`} stroke="var(--surface)" strokeWidth={1.5} />; })}
        {groups.map((g, i) => {
          const [x, y] = pt(i, Rmax + LABEL_PAD);
          return <text key={g} x={x} y={y + dy(i)} textAnchor={anchor(i)} style={{ fill: 'var(--text)' }}>{muscleName(g)}</text>;
        })}
      </svg>
    </div>
  );
}
