import { useState } from 'react';
import { Building2, House, ListChecks } from 'lucide-react';
import { ALL_EQUIPMENT, bodyweightOnly, DEFAULT_EQUIPMENT, HOME_DEFAULT, platesFor } from '../../engine';
import type { Equipment, EquipmentProfile, GymType } from '../../engine';
import { Badge, Card, Notice, OptionGroup, Segmented, Stepper, Toggle } from '../components';
import { EQUIPMENT_LABEL } from '../copy';

/** Validation message for the weight steps, or null. */
export function equipmentError(eq: EquipmentProfile): string | null {
  if (eq.available.includes('dumbbell') && !eq.dumbbells.custom?.length && eq.dumbbells.max < eq.dumbbells.step) {
    return 'Your heaviest dumbbell must be at least one step.';
  }
  return null;
}

const smallestPlate = (eq: EquipmentProfile) => Math.min(...eq.plates);

/** Equipment and increments editor (spec 3.1 step 4, mockup onboarding-equipment.html). */
export function EquipmentEditor({ value, onChange }: { value: EquipmentProfile; onChange: (eq: EquipmentProfile) => void }) {
  const [unevenText, setUnevenText] = useState(value.dumbbells.custom?.join(', ') ?? '');
  const [showUneven, setShowUneven] = useState(!!value.dumbbells.custom?.length);
  const has = (e: Equipment) => value.available.includes(e);
  const set = (patch: Partial<EquipmentProfile>) => onChange({ ...value, ...patch });
  const toggle = (e: Equipment) => set({ available: has(e) ? value.available.filter((x) => x !== e) : [...value.available, e] });
  const err = equipmentError(value);
  const small = smallestPlate(value);
  const jump = value.microplates ? 0.5 : small * 2;

  function pickGym(g: GymType) {
    if (g === 'commercial') onChange({ ...DEFAULT_EQUIPMENT });
    else if (g === 'home') onChange({ ...HOME_DEFAULT });
    else onChange({ ...value, gymType: 'custom', available: ['bodyweight'] });
  }

  return (
    <div className="stack-lg">
      <OptionGroup label="Gym type" value={value.gymType} onChange={pickGym} options={[
        { value: 'commercial', title: 'Commercial gym', desc: 'Barbells, racks, dumbbells, machines and cables', icon: <Building2 aria-hidden /> },
        { value: 'home', title: 'Home gym', desc: "Tell us what you've got", icon: <House aria-hidden /> },
        { value: 'custom', title: 'Custom list', desc: 'Pick each item yourself', icon: <ListChecks aria-hidden /> },
      ]} />

      {value.gymType !== 'commercial' && (
        <Card className="stack">
          <h3>Your equipment</h3>
          <div className="grid2">
            {ALL_EQUIPMENT.map((e) => (
              <Toggle key={e} pressed={has(e) || e === 'bodyweight'} disabled={e === 'bodyweight'} onClick={() => toggle(e)}>{EQUIPMENT_LABEL[e]}</Toggle>
            ))}
          </div>
          {bodyweightOnly(value) && (
            <Notice tone="warn" title="Bodyweight plan">With bodyweight and bands only, we'll build a bodyweight plan. Strength tracking is limited.</Notice>
          )}
        </Card>
      )}

      {(has('barbell') || has('dumbbell') || has('machine') || has('cable')) && (
        <Card className="stack-lg">
          <div className="row between"><h3>Weight steps</h3><Badge tone="go">Typical for AU gyms</Badge></div>
          {has('barbell') && (
            <div>
              <p className="lbl">Smallest plates you can load (pair)</p>
              <div className="pill-row" role="group" aria-label="Smallest plate">
                {[0.5, 1, 1.25, 2.5, 5].map((p) => (
                  <button type="button" key={p} className="pl num" aria-pressed={small === p} onClick={() => set({ plates: platesFor(p) })}>{p}</button>
                ))}
              </div>
              <p className="muted mt8">Smallest barbell jump: <b className="num">{jump} kg</b></p>
              <p className="lbl mt16">Bar weight</p>
              <Segmented label="Bar weight" value={value.barWeight} onChange={(barWeight) => set({ barWeight })}
                options={[20, 15, 10].map((v) => ({ value: v, label: `${v} kg` }))} />
              <label className="check mt12">
                <input type="checkbox" checked={value.microplates} onChange={(e) => set({ microplates: e.target.checked })} />
                <span><b style={{ fontSize: 15 }}>I have microplates</b><br /><span className="muted">0.25–0.5 kg plates for small jumps</span></span>
              </label>
            </div>
          )}
          {has('dumbbell') && (
            <div>
              <p className="lbl">Dumbbells go up by</p>
              <Segmented label="Dumbbell step" value={value.dumbbells.custom?.length ? null : value.dumbbells.step}
                onChange={(step) => { setShowUneven(false); set({ dumbbells: { step, max: Math.max(step, value.dumbbells.max) } }); }}
                options={[1, 2, 2.5, 5].map((v) => ({ value: v, label: `${v} kg` }))} />
              {!value.dumbbells.custom?.length && (
                <>
                  <p className="lbl mt12" id="dbmax">Heaviest pair</p>
                  <Stepper label="Heaviest dumbbell" unit="kg" value={value.dumbbells.max} min={0}
                    step={(v, d) => Math.max(0, v + d * value.dumbbells.step)} onChange={(max) => set({ dumbbells: { ...value.dumbbells, max } })}
                    describe={(v) => `Heaviest dumbbell ${v} kg`} />
                  {err && <p className="field-error" role="alert">{err}</p>}
                </>
              )}
              <button type="button" className="link mt8" aria-expanded={showUneven} onClick={() => setShowUneven(!showUneven)}>My dumbbells aren't evenly spaced</button>
              {showUneven && (
                <div className="mt8">
                  <label className="lbl" htmlFor="uneven">Every dumbbell weight you have (kg)</label>
                  <input id="uneven" className="text-input num" inputMode="decimal" placeholder="2, 4, 6, 8, 10, 12.5, 15" value={unevenText}
                    onChange={(e) => {
                      setUnevenText(e.target.value);
                      const custom = e.target.value.split(/[,\s]+/).map(Number).filter((x) => x > 0);
                      set({ dumbbells: { ...value.dumbbells, custom: custom.length ? custom : undefined, max: custom.length ? Math.max(...custom) : value.dumbbells.max } });
                    }} />
                </div>
              )}
            </div>
          )}
          {(has('machine') || has('cable')) && (
            <div>
              <p className="lbl">Machine and cable stacks go up by</p>
              <Segmented label="Stack step" value={value.stackStep} onChange={(stackStep) => set({ stackStep })}
                options={[2.5, 5, 7, 10].map((v) => ({ value: v, label: `${v} kg` }))} />
            </div>
          )}
        </Card>
      )}
      <p className="muted">Not sure? Keep the defaults. You can change all of this later in Settings, Equipment.</p>
    </div>
  );
}
