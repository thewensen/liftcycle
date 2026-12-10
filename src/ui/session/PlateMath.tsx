import { getExercise, plateBreakdown } from '../../engine';
import type { EquipmentProfile } from '../../engine';
import { Card } from '../components';
import { useUnits } from '../util';

/** IWF / Australian plate colours; the kg value is always printed beside them. */
const PLATE_STYLE: Record<string, { h: number; bg: string }> = {
  25: { h: 56, bg: '#C2283A' }, 20: { h: 52, bg: '#2F5BEA' }, 15: { h: 46, bg: '#E9B308' }, 10: { h: 40, bg: '#0E8A55' },
  5: { h: 32, bg: '#F2F4F8' }, 2.5: { h: 26, bg: '#C2283A' }, 1.25: { h: 22, bg: '#9AA3B2' },
};
const plateStyle = (p: number) => PLATE_STYLE[p] ?? { h: Math.max(14, 12 + p * 2), bg: '#9AA3B2' };

export function plateText(eq: EquipmentProfile, load: number): string {
  const r = plateBreakdown(eq, load);
  return r.perSide.length ? `${r.perSide.join(' + ')} per side` : 'Empty bar';
}

/** Spec 1.4 plate maths: bar drawn to scale per side plus text; dumbbells and stacks in words. */
export function PlateMath({ exerciseId, load, eq }: { exerciseId: string; load: number; eq: EquipmentProfile }) {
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
  if (ex.loadType === 'stack') {
    return (
      <Card className="mt12">
        <h3>Load</h3>
        <p className="num mt8" style={{ fontWeight: 650 }}>Pin at {u.fmt(load)}</p>
      </Card>
    );
  }
  const r = plateBreakdown(eq, load);
  return (
    <Card className="mt12">
      <div className="row between"><h3>Load each side</h3><span className="muted num">{u.fmt(eq.barWeight)} bar</span></div>
      <div className="plates" role="img" aria-label={r.perSide.length ? `Each side: ${r.perSide.join(', ')} kg` : 'Empty bar'}>
        <div className="bar" />
        {r.perSide.map((p, i) => <div key={i} className="plate" style={{ height: plateStyle(p).h, background: plateStyle(p).bg }} />)}
        <div className="sleeve" />
      </div>
      <p className="num" style={{ fontWeight: 650 }}>{r.perSide.length ? <>{r.perSide.join(' + ')} <span className="muted">per side</span></> : 'Empty bar'}</p>
      {!r.exact && <p className="muted mt8">Your plates can't make {u.fmt(load)} exactly. Nearest you can load: {u.fmt(r.achieved)}.</p>}
    </Card>
  );
}
