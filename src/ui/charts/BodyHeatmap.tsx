import { useState } from 'react';
import type { MuscleGroup } from '../../engine';
import { muscleName } from './VolumeBars';

/**
 * Front and back anatomical figure, shaded by weekly sets against the target.
 * Shapes are drawn for the left half of a 200 x 420 figure and mirrored.
 */
type Shape = { g: MuscleGroup; d: string };

const SILHOUETTE =
  'M100 58H90C80 62 70 64 58 68C44 70 34 80 32 96C30 110 30 124 32 136C30 150 26 166 26 180C24 196 26 214 28 226C26 236 30 244 36 242C42 240 42 232 40 222C44 206 48 190 50 176C52 164 54 152 56 140C58 130 60 120 62 112C64 130 68 146 74 160C76 172 76 186 74 198C70 210 62 222 60 240C56 264 56 290 62 314C64 326 66 334 66 342C60 356 58 374 64 392C66 402 66 408 70 412H92C92 396 92 380 94 364C96 350 94 340 94 330C98 310 98 290 98 270L100 240Z';

const DELT = 'M60 70C46 72 36 82 34 98C36 108 42 114 48 112C54 104 62 92 68 80C68 74 64 70 60 70Z';
const FRONT: Shape[] = [
  { g: 'shoulders', d: DELT },
  { g: 'chest', d: 'M98 76H70C62 84 58 100 62 114C72 124 88 126 98 118Z' },
  { g: 'biceps', d: 'M36 114C32 126 32 140 36 150C44 152 52 142 54 130C54 120 48 114 42 112Z' },
  { g: 'quads', d: 'M64 236C56 258 56 290 64 318C72 334 86 334 92 322C98 298 98 266 94 244C88 232 72 228 64 236Z' },
  { g: 'calves', d: 'M64 350C60 364 60 380 66 394H74C76 378 76 362 72 350Z' },
];
const BACK: Shape[] = [
  { g: 'back', d: 'M98 60H90C80 64 70 66 62 72L98 104Z' },
  { g: 'back', d: 'M64 90C64 120 70 150 78 176L98 186V110Z' },
  { g: 'shoulders', d: DELT },
  { g: 'triceps', d: 'M34 112C30 126 32 142 36 152C42 148 48 136 50 122C48 114 42 110 34 112Z' },
  { g: 'glutes', d: 'M98 218L70 222C60 236 60 258 70 272C82 280 94 278 98 270Z' },
  { g: 'hamstrings', d: 'M66 280C62 302 64 324 70 338H90C94 318 94 296 92 282Z' },
  { g: 'calves', d: 'M66 346C58 360 58 378 66 392C74 394 82 386 84 372C84 358 80 348 72 344Z' },
];

/** Five shades from the same band as the weekly bars: 0 = no sets, 1 = under half the floor, 2 = under it, 3 = in the band, 4 = over the top. */
export function heatLevel(sets: number, [lo, hi]: [number, number]): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(sets) || sets <= 0) return 0;
  if (sets < lo / 2) return 1;
  if (sets < lo) return 2;
  return sets <= hi ? 3 : 4;
}
const LEVEL_LABEL = ['', 'Under half', 'Under target', 'On target', 'Above target'];
// No sets is the most undertrained, so it shares the red of "under half".
const COLOURS = ['var(--danger)', 'var(--danger)', 'var(--warn)', 'var(--hm-on)', 'var(--hm-over)'];
const shade = (l: number) => COLOURS[l];

function Figure({ shapes, label, level, sel, onSel, off }: {
  shapes: Shape[]; label: string; level: (g: MuscleGroup) => number; sel: MuscleGroup | null; onSel: (g: MuscleGroup) => void; off: (g: MuscleGroup) => boolean;
}) {
  const half = (mirror: boolean) => (
    <g transform={mirror ? 'translate(200 0) scale(-1 1)' : undefined}>
      <path d={SILHOUETTE} fill="var(--chart-grid)" fillOpacity={0.55} />
      {shapes.map((s, i) => (
        <path key={i} d={s.d} fill={off(s.g) ? 'var(--chart-grid)' : shade(level(s.g))}
          stroke={sel === s.g ? 'var(--text)' : 'var(--surface)'} strokeWidth={sel === s.g ? 2.5 : 1.5} strokeLinejoin="round"
          style={{ cursor: 'pointer' }} onClick={() => onSel(s.g)} />
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 200 440" width="100%" aria-hidden="true">
      <ellipse cx={100} cy={32} rx={16} ry={19} fill="var(--chart-grid)" fillOpacity={0.55} />
      <rect x={87} y={44} width={26} height={20} rx={6} fill="var(--chart-grid)" fillOpacity={0.55} />
      {half(false)}{half(true)}
      <text x={100} y={436} textAnchor="middle" className="small" style={{ fill: 'var(--muted, var(--text))' }}>{label}</text>
    </svg>
  );
}

/** `unplanned`: muscles the plan gives no sets; with none logged they stay neutral grey, not red. */
export function BodyHeatmap({ data, target, unplanned = [] }: { data: Partial<Record<MuscleGroup, number>>; target: [number, number]; unplanned?: MuscleGroup[] }) {
  const [sel, setSel] = useState<MuscleGroup | null>(null);
  const off = (g: MuscleGroup) => !(data[g] ?? 0) && unplanned.includes(g);
  const level = (g: MuscleGroup) => heatLevel(data[g] ?? 0, target);
  const sets = (g: MuscleGroup) => Math.round((data[g] ?? 0) * 10) / 10;
  const groups = [...new Set([...FRONT, ...BACK].map((s) => s.g))];
  const summary = groups.map((g) => `${muscleName(g)} ${sets(g)}${off(g) ? ', not in this plan' : ''}`).join('; ');
  return (
    <div className="chart" role="img" aria-label={`Body heatmap of weekly sets, target ${target[0]}–${target[1]}: ${summary}.`}>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><Figure shapes={FRONT} label="Front" level={level} sel={sel} onSel={setSel} off={off} /></div>
        <div style={{ flex: 1 }}><Figure shapes={BACK} label="Back" level={level} sel={sel} onSel={setSel} off={off} /></div>
      </div>
      <p className="small mt8" aria-live="polite" style={{ textAlign: 'center', minHeight: 20 }}>
        {sel ? (off(sel) ? <><b>{muscleName(sel)}</b>: not in this plan</> : <><b>{muscleName(sel)}</b>: {sets(sel)} sets · target {target[0]}–{target[1]}</>) : <span className="muted">Tap a muscle to see its sets.</span>}
      </p>
      <div className="row mt8" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
        {LEVEL_LABEL.map((l, i) => l && (
          <span key={l} className="small row" style={{ gap: 4, alignItems: 'center' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: shade(i), display: 'inline-block' }} />{l}
          </span>
        ))}
      </div>
    </div>
  );
}
