import { barWeightFor, getExercise, plateBreakdown, platesOnOneSide } from '../../engine';
import type { EquipmentProfile } from '../../engine';
import { Button, Card } from '../components';
import { useUnits } from '../util';

/**
 * IWF / Australian plate colours. Sizes are in SVG units; the drawing scales to the card width so a
 * 1.25 kg plate is still at least 10 px wide and 40 px tall, with its kg value printed on it.
 */
const PLATE_STYLE: Record<string, { w: number; h: number; bg: string; ink: string }> = {
  25: { w: 26, h: 112, bg: '#C2283A', ink: '#FFFFFF' }, 20: { w: 24, h: 104, bg: '#2F5BEA', ink: '#FFFFFF' },
  15: { w: 22, h: 94, bg: '#E9B308', ink: '#12151C' }, 10: { w: 20, h: 82, bg: '#0E8A55', ink: '#FFFFFF' },
  5: { w: 18, h: 66, bg: '#F2F4F8', ink: '#12151C' }, 2.5: { w: 16, h: 54, bg: '#C2283A', ink: '#FFFFFF' },
  1.25: { w: 14, h: 46, bg: '#9AA3B2', ink: '#12151C' }, 0.5: { w: 12, h: 42, bg: '#9AA3B2', ink: '#12151C' },
  0.25: { w: 12, h: 40, bg: '#9AA3B2', ink: '#12151C' },
};
const SIZES = Object.keys(PLATE_STYLE).map(Number);
/**
 * Style for any plate the user owns. Standard kg plates use their colour; other sizes (2, 1.5, 1 kg
 * change plates, lb plates) are scaled by weight between the 0.25 and 25 kg plates and take the colour
 * of the nearest standard size from 5 kg up (grey below).
 */
export const plateStyle = (p: number) => {
  const hit = PLATE_STYLE[p];
  if (hit) return hit;
  const nearest = SIZES.reduce((a, b) => (Math.abs(Math.log(b / p)) < Math.abs(Math.log(a / p)) ? b : a));
  const f = Math.min(1, Math.sqrt(Math.max(0, p) / 25));
  const colour = p >= 4 ? PLATE_STYLE[nearest] : PLATE_STYLE[1.25];
  return { w: Math.round(12 + 14 * f), h: Math.round(40 + 72 * f), bg: colour.bg, ink: colour.ink };
};

/** Layout of the bar drawing in SVG units (exported for tests). */
export function plateLayout(perSide: number[]) {
  const H = 124; const BAR_X = 8; const COLLAR = 56; const GAP = 3;
  let x = BAR_X + COLLAR;
  const plates = perSide.map((p) => {
    const st = plateStyle(p);
    const r = { kg: p, x, y: (H - st.h) / 2, ...st };
    x += st.w + GAP;
    return r;
  });
  const W = Math.max(320, x + 40);
  return { W, H, plates, sleeveEnd: Math.min(W - 4, Math.max(x + 24, 260)) };
}

/** "Empty bar · 20 kg", with the lifter's actual bar weight. */
export const emptyBarText = (barKg: number) => `Empty bar · ${Number(barKg.toFixed(2)).toLocaleString('en-AU')} kg`;

/** Plates per side in words, for a load on `bar` (default: the main barbell). */
export function plateText(eq: EquipmentProfile, load: number, bar: number = eq.barWeight, one = false): string {
  const r = plateBreakdown(eq, load, bar, one ? 1 : 2);
  return r.perSide.length ? `${r.perSide.join(' + ')} ${one ? 'on the end' : 'per side'}` : emptyBarText(bar);
}

/** Spec 1.4 plate maths: bar drawn to scale per side plus text; dumbbells and stacks in words. */
export function PlateMath({ exerciseId, load, eq, onCantLoad }: { exerciseId: string; load: number; eq: EquipmentProfile; onCantLoad?: () => void }) {
  const u = useUnits();
  const ex = getExercise(exerciseId);
  if (ex.loadType === 'bodyweight' || ex.loadType === 'band') return null;
  if (ex.loadType === 'dumbbell') {
    const one = /one-arm|single/i.test(ex.name);
    return (
      <Card className="mt12">
        <h3>Load</h3>
        <p className="num mt8" style={{ fontWeight: 650 }}>{one ? `One ${u.fmt(load)} dumbbell` : `Two ${u.fmt(load)} dumbbells`}</p>
      </Card>
    );
  }
  if (ex.loadType === 'kettlebell') {
    return (
      <Card className="mt12">
        <h3>Load</h3>
        <p className="num mt8" style={{ fontWeight: 650 }}>One {u.fmt(load)} kettlebell</p>
      </Card>
    );
  }
  if (ex.loadType === 'stack') {
    return (
      <Card className="mt12">
        <h3>Load</h3>
        <p className="num mt8" style={{ fontWeight: 650 }}>Pin at {u.fmt(load)}</p>
      </Card>
    );
  }
  // Only plates the user owns, on the bar this exercise uses (barbell, EZ, Smith or trap bar).
  const bar = barWeightFor(ex, eq);
  const one = platesOnOneSide(ex);
  const r = plateBreakdown(eq, load, bar, one ? 1 : 2);
  return (
    <Card className="mt12" data-testid="plate-card">
      <div className="row between"><h3>{one ? 'Load the end of the bar' : 'Load each side'}</h3><span className="muted num">{u.fmt(bar)} bar</span></div>
      <PlateBar perSide={r.perSide} bar={bar} />
      <p className="num" style={{ fontWeight: 650 }}>{r.perSide.length ? <>{r.perSide.join(' + ')} <span className="muted">{one ? 'on the end' : 'per side'}</span></> : emptyBarText(bar)}</p>
      {!r.exact && <p className="muted mt8" role="status">Your plates can't make {u.fmt(load)}. Nearest you can load: {u.fmt(r.achieved)}.</p>}
      {onCantLoad && <Button size="sm" variant="ghost" className="mt8" onClick={onCantLoad}>Can't load this?</Button>}
    </Card>
  );
}

function PlateBar({ perSide, bar }: { perSide: number[]; bar: number }) {
  const { W, H, plates, sleeveEnd } = plateLayout(perSide);
  const mid = H / 2;
  return (
    <svg className="plates" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={perSide.length ? `Each side: ${perSide.join(', ')} kg` : emptyBarText(bar)}>
      <rect x={8} y={mid - 6} width={48} height={12} rx={2} fill="var(--text-2)" />
      <rect x={52} y={mid - 20} width={8} height={40} rx={2} fill="var(--text-2)" />
      <rect x={60} y={mid - 5} width={sleeveEnd - 60} height={10} rx={2} fill="var(--line)" />
      {plates.map((p, i) => (
        <g key={i}>
          <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={3} fill={p.bg} stroke="rgba(0,0,0,.25)" />
          <text x={p.x + p.w / 2} y={mid} transform={`rotate(-90 ${p.x + p.w / 2} ${mid})`} textAnchor="middle" dominantBaseline="central"
            fill={p.ink} style={{ fontSize: p.w >= 18 ? 14 : 12, fontWeight: 700 }}>{p.kg}</text>
        </g>
      ))}
    </svg>
  );
}
