import { useState } from 'react';
import type { MuscleGroup } from '../../engine';
import { muscleName } from './VolumeBars';

/**
 * Front and back anatomical figure, shaded by weekly sets against the target.
 * Shapes are drawn for the left half of a 200 x 420 figure and mirrored.
 */
type Shape = { g: MuscleGroup; d: string };

const SILHOUETTE =
  'M100 60H89C77 64 63 67 55 75C46 82 43 96 43 110L39 160C37 176 33 196 31 214C29 224 29 233 34 238C40 241 43 233 43 224L51 176C55 164 57 150 59 132L64 120C66 140 68 160 67 182C65 196 61 206 61 216C59 250 59 282 63 302C64 318 65 330 65 342C63 360 62 380 66 400C66 408 72 412 82 412H92C93 392 94 372 94 352C96 330 97 308 98 282L100 236Z';

const FRONT: Shape[] = [
  { g: 'shoulders', d: 'M57 77C48 83 44 95 46 109C53 105 61 96 65 86C65 80 61 76 57 77Z' },
  { g: 'chest', d: 'M97 74H71C65 81 63 96 67 108C77 117 90 117 98 110Z' },
  { g: 'biceps', d: 'M48 113C46 127 46 145 50 157C56 151 58 133 58 119C56 113 52 111 48 113Z' },
  { g: 'quads', d: 'M70 222C64 252 64 292 70 330C78 341 88 339 92 327C96 297 96 261 92 233C86 223 76 219 70 222Z' },
  { g: 'calves', d: 'M68 352C64 370 65 386 69 398H76C78 381 77 363 73 352Z' },
];
const BACK: Shape[] = [
  { g: 'back', d: 'M97 63H86C77 68 67 73 62 80L97 102Z' },
  { g: 'back', d: 'M64 90C66 118 72 150 80 172L98 178V106Z' },
  { g: 'shoulders', d: 'M57 77C48 83 44 95 46 109C53 105 61 96 63 86C62 80 60 77 57 77Z' },
  { g: 'triceps', d: 'M47 112C45 128 47 147 51 159C57 147 59 129 57 115C54 111 50 110 47 112Z' },
  { g: 'glutes', d: 'M98 212L72 215C64 227 64 249 72 263C82 271 94 269 98 261Z' },
  { g: 'hamstrings', d: 'M70 272C66 298 68 321 72 337H90C94 315 94 291 92 274Z' },
  { g: 'calves', d: 'M68 346C62 360 62 377 68 389C74 391 80 385 82 371C82 359 78 349 72 345Z' },
];

/** Five shades: 0 = no sets, 1 = under half, 2 = under target, 3 = on target, 4 = well above (1.5x+). */
export function heatLevel(ratio: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio < 0.5) return 1;
  if (ratio < 1) return 2;
  if (ratio < 1.5) return 3;
  return 4;
}
const MIX = [0, 22, 45, 72, 100];
const LEVEL_LABEL = ['None', 'Under half', 'Below target', 'On target', 'Well above'];
const shade = (l: number) => (l === 0 ? 'var(--chart-grid)' : `color-mix(in srgb, var(--accent) ${MIX[l]}%, var(--surface))`);

function Figure({ shapes, label, ratio, sel, onSel }: {
  shapes: Shape[]; label: string; ratio: (g: MuscleGroup) => number; sel: MuscleGroup | null; onSel: (g: MuscleGroup) => void;
}) {
  const half = (mirror: boolean) => (
    <g transform={mirror ? 'translate(200 0) scale(-1 1)' : undefined}>
      <path d={SILHOUETTE} fill="var(--chart-grid)" fillOpacity={0.55} />
      {shapes.map((s, i) => (
        <path key={i} d={s.d} fill={shade(heatLevel(ratio(s.g)))}
          stroke={sel === s.g ? 'var(--text)' : 'var(--surface)'} strokeWidth={sel === s.g ? 2.5 : 1.5} strokeLinejoin="round"
          style={{ cursor: 'pointer' }} onClick={() => onSel(s.g)} />
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 200 440" width="100%" aria-hidden="true">
      <ellipse cx={100} cy={32} rx={17} ry={21} fill="var(--chart-grid)" fillOpacity={0.55} />
      <rect x={91} y={48} width={18} height={16} rx={6} fill="var(--chart-grid)" fillOpacity={0.55} />
      {half(false)}{half(true)}
      <text x={100} y={436} textAnchor="middle" className="small" style={{ fill: 'var(--muted, var(--text))' }}>{label}</text>
    </svg>
  );
}

export function BodyHeatmap({ data, target }: { data: Partial<Record<MuscleGroup, number>>; target: number }) {
  const [sel, setSel] = useState<MuscleGroup | null>(null);
  const ratio = (g: MuscleGroup) => (data[g] ?? 0) / Math.max(1, target);
  const groups = [...new Set([...FRONT, ...BACK].map((s) => s.g))];
  const summary = groups.map((g) => `${muscleName(g)} ${Math.round(ratio(g) * 100)}%`).join(', ');
  const sets = (g: MuscleGroup) => Math.round((data[g] ?? 0) * 10) / 10;
  return (
    <div className="chart" role="img" aria-label={`Body heatmap of weekly sets against target: ${summary}.`}>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><Figure shapes={FRONT} label="Front" ratio={ratio} sel={sel} onSel={setSel} /></div>
        <div style={{ flex: 1 }}><Figure shapes={BACK} label="Back" ratio={ratio} sel={sel} onSel={setSel} /></div>
      </div>
      <p className="small mt8" aria-live="polite" style={{ textAlign: 'center', minHeight: 20 }}>
        {sel ? <><b>{muscleName(sel)}</b>: {sets(sel)} sets · {Math.round(ratio(sel) * 100)}% of target</> : <span className="muted">Tap a muscle to see its sets.</span>}
      </p>
      <div className="row mt8" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
        {LEVEL_LABEL.map((l, i) => (
          <span key={l} className="small row" style={{ gap: 4, alignItems: 'center' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: shade(i), display: 'inline-block' }} />{l}
          </span>
        ))}
      </div>
    </div>
  );
}
