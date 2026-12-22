import { ALL_GROUPS } from '../../engine';
import { ArrowDown } from 'lucide-react';
import type { MuscleGroup } from '../../engine';

const NAME: Record<MuscleGroup, string> = {
  chest: 'Chest', back: 'Back', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps',
  quads: 'Quads', hamstrings: 'Hamstrings', glutes: 'Glutes', calves: 'Calves', core: 'Core',
};
export const muscleName = (g: MuscleGroup) => NAME[g];

/** Weekly sets per muscle (spec 1.6): outlined band = target range, fill = sets; below range warns in text too. */
/**
 * `unplanned`: muscles the current plan gives no sets. With none logged they read "Not in this plan"
 * (muted) instead of a below-target warning, since nothing was asked of them.
 */
export function VolumeBars({ data, target, marks = {}, unplanned = [] }: { data: Record<MuscleGroup, number>; target: [number, number]; marks?: Partial<Record<MuscleGroup, string>>; unplanned?: MuscleGroup[] }) {
  const max = Math.max(target[1] * 1.25, ...Object.values(data));
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="stack" role="list">
      {ALL_GROUPS.map((g) => { /* tracked muscles only: core has no weekly target */
        const v = Math.round(data[g] * 10) / 10;
        const off = v === 0 && unplanned.includes(g);
        const low = !off && data[g] < target[0];
        return (
          <div key={g} className={`vol num${low ? ' low' : ''}`} style={{ '--mc': `var(--m-${g})` } as React.CSSProperties} role="listitem" aria-label={`${NAME[g]}: ${v} sets a week, target ${target[0]}–${target[1]}${low ? ', below target' : ''}${off ? ', not in this plan' : ''}`}>
            <span className="nm"><i className="sw" aria-hidden /><span>{NAME[g]}{marks[g] && <span className="badge accent small" style={{ display: 'block', width: 'fit-content', marginTop: 2 }}>{marks[g]}</span>}{low && <span className="warn-text small" style={{ display: 'block' }}>Below target</span>}{off && <span className="muted small" style={{ display: 'block' }}>Not in this plan</span>}</span></span>
            <div className="track" aria-hidden>
              <i className="band" style={{ left: pct(target[0]), width: `calc(${pct(target[1])} - ${pct(target[0])})` }} />
              <i className={`fill${low ? ' lo' : ''}`} style={{ width: pct(v) }} />
            </div>
            <b className="val">{low && <ArrowDown size={14} aria-hidden style={{ verticalAlign: -1 }} />}{v}</b>
          </div>
        );
      })}
    </div>
  );
}
