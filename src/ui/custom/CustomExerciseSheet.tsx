// Create your own exercise (spec 2.9): name, muscles, load type, equipment and pattern. Accessory-only: the app
// uses double progression for it and never tracks it as a main lift.
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ALL_GROUPS, EQUIPMENT_GROUPS } from '../../engine';
import type { CustomExercise, Equipment, LoadType, MuscleGroup, Pattern } from '../../engine';
import { deleteCustomExercise, listCustomExercises, saveCustomExercise } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Chip, Sheet, useToast } from '../components';
import { EQUIPMENT_LABEL, LOAD_TYPE_LABEL, MUSCLE_LABEL, PATTERN_LABEL } from '../copy';
import { uid } from '../util';

const LOADS: LoadType[] = ['dumbbell', 'stack', 'barbell', 'kettlebell', 'bodyweight', 'band'];
const PATTERNS = Object.keys(PATTERN_LABEL) as Pattern[];
const MUSCLES: MuscleGroup[] = [...ALL_GROUPS, 'core'];

export function CustomExerciseSheet({ initial, onClose, onSaved }: { initial?: CustomExercise; onClose: () => void; onSaved: (c: CustomExercise) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [primary, setPrimary] = useState<MuscleGroup | null>(initial?.primary ?? null);
  const [secondary, setSecondary] = useState<MuscleGroup[]>(initial?.secondary ?? []);
  const [loadType, setLoadType] = useState<LoadType>(initial?.loadType ?? 'dumbbell');
  const [equipment, setEquipment] = useState<Equipment[]>(initial?.equipment ?? ['dumbbell']);
  const [pattern, setPattern] = useState<Pattern>(initial?.pattern ?? 'isolation');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

  async function save() {
    if (!primary) { setErr('Pick the main muscle'); return; }
    setBusy(true);
    const r = await saveCustomExercise(db, initial?.id ?? `x_${uid()}`, { name, primary, secondary, loadType, equipment, pattern }, new Date().toISOString());
    setBusy(false);
    if (!r.ok) { setErr(r.message); return; }
    onSaved(r.exercise);
  }

  return (
    <Sheet title={initial ? 'Edit your exercise' : 'Create your own exercise'} onClose={onClose}
      actions={<Button variant="primary" block loading={busy} onClick={save}>Save exercise</Button>}>
      <label className="lbl" htmlFor="cx-name">Name</label>
      <input id="cx-name" className="text-input" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setErr(null); }}
        aria-invalid={!!err} aria-describedby={err ? 'cx-err' : undefined} placeholder="e.g. Landmine Fly" />
      {err && <p id="cx-err" className="field-error" role="alert">{err}</p>}
      <p className="lbl mt12" id="cx-primary">Main muscle</p>
      <div className="pill-row" role="group" aria-labelledby="cx-primary">
        {MUSCLES.map((g) => <Chip key={g} pressed={primary === g} onClick={() => { setPrimary(g); setSecondary((s) => s.filter((x) => x !== g)); setErr(null); }}>{MUSCLE_LABEL[g]}</Chip>)}
      </div>
      <p className="lbl mt12" id="cx-secondary">Also works (optional)</p>
      <div className="pill-row" role="group" aria-labelledby="cx-secondary">
        {MUSCLES.filter((g) => g !== primary).map((g) => <Chip key={g} pressed={secondary.includes(g)} onClick={() => setSecondary((s) => toggle(s, g))}>{MUSCLE_LABEL[g]}</Chip>)}
      </div>
      <label className="lbl mt12" htmlFor="cx-load">Weight type</label>
      <select id="cx-load" className="field" value={loadType} onChange={(e) => setLoadType(e.target.value as LoadType)}>
        {LOADS.map((l) => <option key={l} value={l}>{LOAD_TYPE_LABEL[l]}</option>)}
      </select>
      <label className="lbl mt12" htmlFor="cx-pattern">Movement</label>
      <select id="cx-pattern" className="field" value={pattern} onChange={(e) => setPattern(e.target.value as Pattern)}>
        {PATTERNS.map((p) => <option key={p} value={p}>{PATTERN_LABEL[p]}</option>)}
      </select>
      <p className="lbl mt12" id="cx-eq">Needs any of</p>
      <div className="pill-row" role="group" aria-labelledby="cx-eq">
        {EQUIPMENT_GROUPS.flatMap((g) => g.items).map((e) => <Chip key={e} pressed={equipment.includes(e)} onClick={() => setEquipment((x) => toggle(x, e))}>{EQUIPMENT_LABEL[e]}</Chip>)}
      </div>
      <p className="muted small mt12">The app sets the weight and raises it when you hit the top of your reps. It counts as an accessory.</p>
    </Sheet>
  );
}

/** Settings, Equipment: your own exercises (edit, delete; in use = archived). */
export function CustomExercisesCard() {
  const toast = useToast();
  const [list, setList] = useState<CustomExercise[] | null>(null);
  const [edit, setEdit] = useState<CustomExercise | 'new' | null>(null);
  const load = () => listCustomExercises(db).then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  return (
    <Card className="stack mt12" data-testid="custom-exercises">
      <h3>Your exercises</h3>
      {list && list.length === 0 && <p className="muted">None yet.</p>}
      {list && list.length > 0 && (
        <ul className="list">
          {list.map((c) => (
            <li key={c.id} className="row" style={{ minHeight: 52 }}>
              <button type="button" className="list-row grow" onClick={() => setEdit(c)}><span className="grow"><b>{c.name}</b> <span className="muted small">{MUSCLE_LABEL[c.primary]}</span></span></button>
              <button type="button" className="btn icon" aria-label={`Delete ${c.name}`} onClick={async () => {
                const r = await deleteCustomExercise(db, c.id, new Date().toISOString());
                toast({ message: r === 'archived' ? 'In use, so it was archived instead' : `Deleted ${c.name}` });
                load();
              }}><Trash2 aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <Button block onClick={() => setEdit('new')}>Create your own exercise</Button>
      {edit && <CustomExerciseSheet initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={(c) => { setEdit(null); toast({ message: `Saved ${c.name}` }); load(); }} />}
    </Card>
  );
}
