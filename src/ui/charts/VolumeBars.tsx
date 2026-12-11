import { ALL_GROUPS } from '../../engine';
import { ArrowDown } from 'lucide-react';
import type { MuscleGroup } from '../../engine';

const NAME: Record<MuscleGroup, string> = {
  chest: 'Chest', back: 'Back', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps',
  quads: 'Quads', hamstrings: 'Hamstrings', glutes: 'Glutes', calves: 'Calves', core: 'Core',
};
export const muscleName = (g: MuscleGroup) => NAME[g];

/** Weekly sets per muscle (spec 1.6): green band = target range, fill = sets; below range warns in text too. */
export function VolumeBars({ data, target, marks = {} }: { data: Record<MuscleGroup, number>; target: [number, number]; marks?: Partial<Record<MuscleGroup, string>> }) {
  const max = Math.max(target[1] * 1.25, ...Object.values(data));
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="stack" role="list">
      {ALL_GROUPS.map((g) => { /* tracked muscles only: core has no weekly target */
        const v = data[g];
        const low = v < target[0];
        return (
          <div key={g} className={`vol num${low ? ' low' : ''}`} style={{ '--mc': `var(--m-${g})` } as React.CSSProperties} role="listitem" aria-label={`${NAME[g]}: ${v} sets a week, target ${target[0]}–${target[1]}${low ? ', below target' : ''}`}>
            <span className="nm"><i className="sw" aria-hidden /><span>{NAME[g]}{marks[g] && <span className="badge accent small" style={{ display: 'block', width: 'fit-content', marginTop: 2 }}>{marks[g]}</span>}{low && <span className="warn-text small" style={{ display: 'block' }}>Below target</span>}</span></span>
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
