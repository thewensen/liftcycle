import type { MuscleGroup } from '../../engine';
import { muscleName } from './VolumeBars';

type Shape = { g: MuscleGroup; d: string };

// Simple schematic figure: each region is a path in a 100 x 220 box.
const OUTLINE = 'M50 8a10 10 0 1 1 0.01 0zM36 30h28l14 8 6 50-8 2-4-30-2 40 2 34-6 70h-10l-4-70-4 70H46l-6-70 2-34-2-40-4 30-8-2 6-50z';
const FRONT: Shape[] = [
  { g: 'shoulders', d: 'M30 32l-8 8 2 14 10-6zM70 32l8 8-2 14-10-6z' },
  { g: 'chest', d: 'M36 38h28l2 18-16 6-16-6z' },
  { g: 'biceps', d: 'M21 56l8-2 2 22-8 2zM79 56l-8-2-2 22 8 2z' },
  { g: 'quads', d: 'M36 100h13l-1 52-9 4zM64 100H51l1 52 9 4z' },
  { g: 'calves', d: 'M38 164l8 2-2 40h-6zM62 164l-8 2 2 40h6z' },
];
const BACK: Shape[] = [
  { g: 'shoulders', d: 'M30 32l-8 8 2 14 10-6zM70 32l8 8-2 14-10-6z' },
  { g: 'back', d: 'M36 36h28l2 30-16 14-16-14z' },
  { g: 'triceps', d: 'M21 56l8-2 2 22-8 2zM79 56l-8-2-2 22 8 2z' },
  { g: 'glutes', d: 'M36 84h28l2 16-16 6-16-6z' },
  { g: 'hamstrings', d: 'M36 110h13l-1 44-9 4zM64 110H51l1 44 9 4z' },
  { g: 'calves', d: 'M38 164l8 2-2 40h-6zM62 164l-8 2 2 40h6z' },
];

/** Heat for a ratio of sets to the weekly target: none = grey, target = strong, above = full. */
export function heatOpacity(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  return 0.15 + 0.8 * Math.min(1, ratio / 1.25);
}

export function BodyHeatmap({ data, target }: { data: Partial<Record<MuscleGroup, number>>; target: number }) {
  const ratio = (g: MuscleGroup) => (data[g] ?? 0) / Math.max(1, target);
  const view = (shapes: Shape[], label: string, x: number) => (
    <g transform={`translate(${x} 0)`}>
      <path d={OUTLINE} fill="var(--chart-grid)" fillOpacity={0.5} stroke="var(--chart-grid)" />
      {shapes.map((s, i) => (
        <path key={`${s.g}${i}`} d={s.d} fill="var(--accent)" fillOpacity={heatOpacity(ratio(s.g))} stroke="var(--accent)" strokeOpacity={0.5} strokeWidth={0.8} />
      ))}
      <text x={50} y={232} textAnchor="middle" style={{ fill: 'var(--text)' }}>{label}</text>
    </g>
  );
  const groups = [...new Set([...FRONT, ...BACK].map((s) => s.g))];
  const summary = groups.map((g) => `${muscleName(g)} ${Math.round(ratio(g) * 100)}%`).join(', ');
  return (
    <div className="chart">
      <svg viewBox="0 0 240 240" width="100%" role="img" aria-label={`Body heatmap of weekly sets against target: ${summary}.`}>
        {view(FRONT, 'Front', 10)}
        {view(BACK, 'Back', 130)}
      </svg>
      <ul className="list mt8">{groups.map((g) => (
        <li key={g} className="row between" style={{ minHeight: 32 }}><span>{muscleName(g)}</span><span className="num">{Math.round(ratio(g) * 100)}% of target</span></li>
      ))}</ul>
    </div>
  );
}
