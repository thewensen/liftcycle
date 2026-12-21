import { Check } from 'lucide-react';
import { isLoadable, nextLoad } from '../../engine';
import type { EquipmentProfile } from '../../engine';
import { Button, RirPicker, Stepper } from '../components';
import type { EffortScale } from '../components';
import { useUnits } from '../util';

export interface DockValue { load: number; reps: number; rir?: number }

/**
 * Session dock (spec 1.4): weight and reps steppers, reps-left picker and the 64 px log button,
 * fixed in the thumb zone and pre-filled with the prescription.
 */
export function Dock({ exerciseId, eq, value, onChange, onLog, label, saving, extra, note, scale }: {
  scale?: EffortScale; exerciseId: string; eq: EquipmentProfile; value: DockValue; onChange: (v: DockValue) => void; onLog: () => void;
  label: string; saving?: boolean; extra?: React.ReactNode;
  /** Planned sets and rep range with what earns the next weight, e.g. "3 × 6–8 · Hit 8 on every set to go up". */
  note?: string;
}) {
  const u = useUnits();
  const loadable = isLoadable(exerciseId);
  return (
    <div className="dock">
      <div className="inner">
        {note && <p className="muted small num" style={{ margin: '0 0 8px' }}>{note}</p>}
        <div className="steppers" style={loadable ? undefined : { gridTemplateColumns: '1fr' }}>
          {loadable && (
            <Stepper
              label="Weight" unit={u.u} value={value.load} format={u.num} parse={(s) => u.fromDisplay(Number(s.replace(',', '.')))}
              step={(v, d) => nextLoad(exerciseId, eq, v, d)} onChange={(load) => onChange({ ...value, load })}
              describe={(v, d) => `${d > 0 ? 'Increase' : 'Decrease'} weight to ${u.fmt(v)}`}
            />
          )}
          <Stepper
            label="Reps" unit="reps" value={value.reps} min={0} step={(v, d) => Math.max(0, v + d)}
            onChange={(reps) => onChange({ ...value, reps: Math.round(reps) })}
            describe={(v, d) => (d > 0 ? `One more rep: ${v}` : `One fewer rep: ${v}`)}
          />
        </div>
        <RirPicker value={value.rir} scale={scale} onChange={(rir) => onChange({ ...value, rir })} />
        {extra}
        <Button variant="primary" size="lg" block onClick={onLog} loading={saving} icon={<Check aria-hidden />}>{label}</Button>
      </div>
    </div>
  );
}
