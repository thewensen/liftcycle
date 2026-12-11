import { useState } from 'react';
import { Building2, House, ListChecks } from 'lucide-react';
import {
  ALL_EQUIPMENT, BARBELL_PRESETS, bodyweightOnly, DEFAULT_EQUIPMENT, EQUIPMENT_GROUPS, HOME_DEFAULT, HOME_PLATES, isMachine, LB_PLATE_SET, MACHINES,
  PLATE_CHOICES, plateLabel, plateStock, smallestJump, STANDARD_PLATES,
} from '../../engine';
import type { Bars, Equipment, EquipmentProfile, GymType, PlateStock } from '../../engine';
import { Badge, Button, Card, Notice, OptionGroup, Segmented, Stepper, Toggle } from '../components';
import { EQUIPMENT_LABEL } from '../copy';

/** Validation message for the weight steps, or null. */
export function equipmentError(eq: EquipmentProfile): string | null {
  if (eq.available.includes('dumbbell') && !eq.dumbbells.custom?.length && eq.dumbbells.max < eq.dumbbells.step) {
    return 'Your heaviest dumbbell must be at least one step.';
  }
  const plated = eq.available.some((e) => e === 'barbell' || e === 'smith' || e === 'ez_bar' || e === 'hex_bar');
  if (plated && !eq.plates.length && !eq.microplates) return 'Choose at least one plate size.';
  return null;
}

/** Pair-count stepper: 1, 2, ... 10, then "enough" (no limit). */
const ENOUGH = Infinity;
const stepPairs = (v: number, d: 1 | -1) => (d > 0 ? (v >= 10 ? ENOUGH : v + 1) : v === ENOUGH ? 10 : Math.max(1, v - 1));
const OTHER_BARS: { key: keyof Bars; label: string; needs: Equipment }[] = [
  { key: 'ez', label: 'EZ bar', needs: 'ez_bar' }, { key: 'smith', label: 'Smith machine bar', needs: 'smith' }, { key: 'trap', label: 'Trap (hex) bar', needs: 'hex_bar' },
];

/** Equipment and increments editor (spec 3.1 step 4, mockup onboarding-equipment.html). */
export function EquipmentEditor({ value, onChange }: { value: EquipmentProfile; onChange: (eq: EquipmentProfile) => void }) {
  const [unevenText, setUnevenText] = useState(value.dumbbells.custom?.join(', ') ?? '');
  const [showUneven, setShowUneven] = useState(!!value.dumbbells.custom?.length);
  const [showPairs, setShowPairs] = useState(value.plates.some((p) => p.pairs !== undefined));
  const has = (e: Equipment) => value.available.includes(e);
  const set = (patch: Partial<EquipmentProfile>) => onChange({ ...value, ...patch });
  const toggle = (e: Equipment) => set({ available: has(e) ? value.available.filter((x) => x !== e) : [...value.available, e] });
  const err = equipmentError(value);
  const excluded = ALL_EQUIPMENT.filter((e) => e !== 'bodyweight' && !has(e));
  const missingMachines = MACHINES.filter((e) => !has(e));
  const excludedOther = excluded.filter((e) => !isMachine(e));
  const setGroup = (items: Equipment[], on: boolean) => set({ available: on ? [...new Set([...value.available, ...items])] : value.available.filter((e) => !items.includes(e)) });
  const anyMachine = MACHINES.some(has);
  const plated = has('barbell') || has('smith') || has('ez_bar') || has('hex_bar');
  const excludedSummary = [...excludedOther.map((e) => EQUIPMENT_LABEL[e]), ...(missingMachines.length === MACHINES.length ? ['Machines'] : missingMachines.length ? [`${missingMachines.length} machines`] : [])].join(', ');
  const jump = smallestJump('bench', value, value.barWeight);
  const owns = (kg: number) => value.plates.some((p) => Math.abs(p.kg - kg) < 1e-6);
  const setPlates = (plates: PlateStock[]) => set({ plates: [...plates].sort((a, b) => b.kg - a.kg) });
  const togglePlate = (kg: number) => setPlates(owns(kg) ? value.plates.filter((p) => Math.abs(p.kg - kg) > 1e-6) : [...value.plates, { kg }]);
  const setPairs = (kg: number, pairs: number) => setPlates(value.plates.map((p) => (p.kg === kg ? (pairs === ENOUGH ? { kg } : { kg, pairs }) : p)));
  const lbPlates = value.plates.some((p) => LB_PLATE_SET.some((l) => l.kg === p.kg));
  const bars: Bars = value.bars ?? { ez: value.barWeight, smith: value.barWeight, trap: value.barWeight };

  function pickGym(g: GymType) {
    // A preset brings its own dumbbell list: keep the uneven-list editor in sync with it.
    const next = g === 'commercial' ? DEFAULT_EQUIPMENT : g === 'home' ? HOME_DEFAULT : value;
    setUnevenText(next.dumbbells.custom?.join(', ') ?? '');
    setShowUneven(!!next.dumbbells.custom?.length);
    if (g === 'commercial') onChange({ ...DEFAULT_EQUIPMENT });
    else if (g === 'home') onChange({ ...HOME_DEFAULT });
    // Custom starts from what is ticked now. It used to reset to bodyweight only, which silently dropped
    // dumbbells and machines for anyone who picked "Custom" to fine-tune a commercial or home setup.
    else onChange({ ...value, gymType: 'custom', available: [...value.available] });
  }

  return (
    <div className="stack-lg">
      <OptionGroup label="Gym type" value={value.gymType} onChange={pickGym} options={[
        { value: 'commercial', title: 'Commercial gym', desc: 'Barbells, racks, dumbbells, machines and cables', icon: <Building2 aria-hidden /> },
        { value: 'home', title: 'Home gym', desc: "Tell us what you've got", icon: <House aria-hidden /> },
        { value: 'custom', title: 'Custom list', desc: 'Pick each item yourself', icon: <ListChecks aria-hidden /> },
      ]} />

      {/* Every preset opens the full, editable checklist so nothing is excluded without the user seeing it. */}
      {(
        <Card className="stack" data-testid="equipment-checklist">
          <h3>Your equipment</h3>
          <p className="muted small">{value.gymType === 'home' ? 'We ticked what most home gyms have. Check the rest: do you have machines or a cable station?' : 'Pre-filled for this choice. Untick anything you don\'t have.'}</p>
          {EQUIPMENT_GROUPS.map((g) => {
            const items = g.items;
            const toggleable = items.filter((e) => e !== 'bodyweight');
            const allOn = toggleable.every(has);
            return (
              <section key={g.id} className="stack" aria-label={g.label} data-testid={`equipment-group-${g.id}`}>
                <div className="row between">
                  <p className="lbl">{g.label}</p>
                  {toggleable.length > 3 && (
                    <button type="button" className="link" onClick={() => setGroup(toggleable, !allOn)}>{allOn ? 'Clear all' : 'Select all'}</button>
                  )}
                </div>
                <div className="grid2">
                  {items.map((e) => (
                    <Toggle key={e} pressed={has(e) || e === 'bodyweight'} disabled={e === 'bodyweight'} onClick={() => toggle(e)}>{EQUIPMENT_LABEL[e]}</Toggle>
                  ))}
                </div>
              </section>
            );
          })}
          {excluded.length > 0 && (
            <Notice tone="info" title={`Not included: ${excludedSummary}`}>
              We won't plan exercises that need these.
              <div className="row mt8" style={{ flexWrap: 'wrap', gap: 8 }}>
                {excludedOther.map((e) => <Button key={e} size="sm" onClick={() => toggle(e)}>I have {EQUIPMENT_LABEL[e].toLowerCase()}</Button>)}
                {missingMachines.length > 0 && <Button size="sm" onClick={() => setGroup(MACHINES, true)}>I have machines</Button>}
              </div>
            </Notice>
          )}
          {bodyweightOnly(value) && (
            <Notice tone="warn" title="Bodyweight plan">With bodyweight and bands only, we'll build a bodyweight plan. Strength tracking is limited.</Notice>
          )}
        </Card>
      )}

      {plated && (
        <Card id="plates" className="stack" aria-label="Plates" data-testid="plates">
          <h3>Plates</h3>
          <p className="muted small">Tap the plates you have. We only prescribe weights you can load with them.</p>
          <div className="pill-row" role="group" aria-label="Plate sizes">
            {(lbPlates ? LB_PLATE_SET.map((l) => l.kg) : PLATE_CHOICES).map((kg) => (
              <button type="button" key={kg} className="pl num" aria-pressed={owns(kg)} aria-label={`${plateLabel(kg)} plates`} onClick={() => togglePlate(kg)}>{lbPlates ? plateLabel(kg).replace(' lb', '') : kg}</button>
            ))}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {lbPlates
              ? <button type="button" className="link" onClick={() => setPlates(plateStock(value.gymType === 'home' ? HOME_PLATES : STANDARD_PLATES))}>Use kg plates</button>
              : <button type="button" className="link" onClick={() => setPlates(plateStock(LB_PLATE_SET.map((l) => l.kg)))}>My plates are in lb (45, 35, 25, 10, 5, 2.5)</button>}
          </div>
          <label className="check">
            <input type="checkbox" checked={value.microplates} onChange={(e) => set({ microplates: e.target.checked })} />
            <span><b style={{ fontSize: 15 }}>I have microplates</b><br /><span className="muted">0.25–0.5 kg plates for small jumps</span></span>
          </label>
          {!value.plates.length && !value.microplates && <p className="field-error" role="alert">Choose at least one plate size.</p>}
          <p className="muted">Smallest barbell jump: <b className="num">{jump === null ? '–' : `${jump} kg`}</b></p>
          <button type="button" className="link" aria-expanded={showPairs} onClick={() => setShowPairs(!showPairs)}>I only have a few pairs of some plates</button>
          {showPairs && (
            <div className="stack" data-testid="plate-pairs">
              {value.plates.map((p) => (
                <div key={p.kg}>
                  <p className="lbl">{plateLabel(p.kg)}: pairs</p>
                  <Stepper label={`${plateLabel(p.kg)} pairs`} unit="pairs" value={p.pairs ?? ENOUGH} min={1} step={stepPairs}
                    format={(v) => (v === ENOUGH ? 'Enough' : String(v))} onChange={(v) => setPairs(p.kg, v)}
                    describe={(v) => `${plateLabel(p.kg)}: ${v === ENOUGH ? 'enough' : v} pairs`} />
                </div>
              ))}
            </div>
          )}
          <p className="lbl mt8">Bar weight</p>
          <Segmented label="Bar weight" value={value.barWeight} onChange={(barWeight) => set({ barWeight })}
            options={[...BARBELL_PRESETS.map((b) => ({ value: b.kg, label: `${b.label} ${b.kg} kg` })), ...(lbPlates ? [{ value: LB_PLATE_SET[0].kg, label: '45 lb' }] : [{ value: 10, label: '10 kg' }])]} />
          {OTHER_BARS.filter((b) => has(b.needs)).map((b) => (
            <div key={b.key}>
              <p className="lbl">{b.label}</p>
              <Stepper label={b.label} unit="kg" value={bars[b.key]} min={0.5} step={(v, d) => Math.max(0.5, v + d * 0.5)}
                onChange={(kg) => set({ bars: { ...bars, [b.key]: kg } })} describe={(v) => `${b.label} ${v} kg`} />
            </div>
          ))}
        </Card>
      )}

      {(has('dumbbell') || has('cable') || anyMachine) && (
        <Card className="stack-lg">
          <div className="row between"><h3>Weight steps</h3><Badge tone="go">Typical for AU gyms</Badge></div>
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
          {(has('cable') || anyMachine) && (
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
