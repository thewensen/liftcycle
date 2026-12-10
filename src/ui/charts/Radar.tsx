import type { MuscleGroup } from '../../engine';
import { muscleName } from './VolumeBars';

/** Balance radar: dashed green polygon = 100% of target, filled accent = actual (capped at 150%). */
export function Radar({ data, target }: { data: Record<MuscleGroup, number>; target: number }) {
  const groups = Object.keys(data) as MuscleGroup[];
  const C = 150; const Rmax = 100;
  const pt = (i: number, r: number) => {
    const a = (Math.PI * 2 * i) / groups.length - Math.PI / 2;
    return [C + Math.cos(a) * r, 130 + Math.sin(a) * r] as const;
  };
  const scale = (r: number) => (Math.min(1.5, r) / 1.5) * Rmax;
  const poly = (f: (g: MuscleGroup) => number) => groups.map((g, i) => pt(i, scale(f(g))).join(',')).join(' ');
  const below = groups.filter((g) => data[g] < target).map(muscleName);
  return (
    <div className="chart">
      <svg viewBox="0 0 300 260" width="100%" role="img"
        aria-label={`Balance of weekly sets against target. ${below.length ? `Below target: ${below.join(', ')}.` : 'Every muscle is at or above target.'}`}>
        {[0.5, 1, 1.5].map((r) => <polygon key={r} points={poly(() => r)} fill="none" stroke="var(--line)" />)}
        <polygon points={poly(() => 1)} fill="none" stroke="var(--go)" strokeWidth={2} strokeDasharray="5 4" />
        <polygon points={poly((g) => data[g] / Math.max(1, target))} fill="var(--accent)" fillOpacity={0.25} stroke="var(--accent)" strokeWidth={2} />
        {groups.map((g, i) => {
          const [x, y] = pt(i, Rmax + 16);
          return <text key={g} x={x} y={y + 4} textAnchor="middle">{muscleName(g)}</text>;
        })}
      </svg>
    </div>
  );
}
