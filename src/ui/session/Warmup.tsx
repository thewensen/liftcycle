import { useEffect, useState } from 'react';
import { Check, ChevronDown, SkipForward } from 'lucide-react';
import { barWeightFor, platesOnOneSide, generalWarmup, generalWarmupMinutes, getExercise } from '../../engine';
import type { EquipmentProfile, WarmupSet } from '../../engine';
import { Button } from '../components';
import { useUnits } from '../util';
import { plateText } from './PlateMath';
import { rampKey } from './draft';
import type { WarmState } from './draft';

/** Collapsible general warm-up (easy cardio + mobility) with ticks. Open until the first working set is logged. */
export function GeneralWarmupCard({ exerciseIds, warm, working, onTick }: {
  exerciseIds: string[]; warm: WarmState | undefined; /** A working set is logged. */ working: boolean; onTick: (key: string, on: boolean) => void;
}) {
  const [open, setOpen] = useState(!working);
  useEffect(() => { if (working) setOpen(false); }, [working]);
  const g = generalWarmup(exerciseIds);
  const keys = ['cardio', ...g.moves.map((m) => m.id)];
  const done = keys.filter((k) => warm?.general[k]).length;
  const item = (key: string, title: string, dose: string, cue: string) => (
    <li key={key} className="wu-item">
      <label className="check">
        <input type="checkbox" checked={!!warm?.general[key]} onChange={(e) => onTick(key, e.target.checked)} />
        <span className="grow"><b>{title}</b> <span className="muted num">· {dose}</span><br /><span className="muted small">{cue}</span></span>
      </label>
    </li>
  );
  return (
    <details className="card mt12 wu-card" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} style={{ padding: 0 }}>
      <summary className="row" style={{ padding: 16, minHeight: 56, cursor: 'pointer', listStyle: 'none' }}>
        <h3 className="grow">Warm-up</h3>
        <span className="muted small num">{generalWarmupMinutes(g)} min · {done} of {keys.length}</span>
        <ChevronDown size={20} aria-hidden />
      </summary>
      <ul className="list wu-list">
        {item('cardio', `Easy cardio`, `${g.cardioMinutes} min`, g.cardio)}
        {g.moves.map((m) => item(m.id, m.name, m.dose, m.cue))}
      </ul>
      <p className="muted small" style={{ padding: '0 16px 16px' }}>Optional. Skip anything that doesn't suit you today.</p>
    </details>
  );
}

/** Ramp-up sets under an exercise: lighter than working sets, one tap to log or skip. */
export function RampSets({ exerciseId, sets, eq, warm, onSet }: {
  exerciseId: string; sets: WarmupSet[]; eq: EquipmentProfile; warm: WarmState | undefined;
  onSet: (key: string, set: { exerciseId: string; load: number; reps: number }, state: 'done' | 'skipped' | null) => void;
}) {
  const u = useUnits();
  if (sets.length === 0) return null;
  const states = sets.map((_, i) => warm?.ramp[rampKey(exerciseId, i)]?.state);
  const pending = states.some((s) => !s);
  return (
    <section className="mt16 ramp" aria-label="Warm-up sets">
      <div className="row between">
        <h3>{sets.length === 1 && sets[0].kind === 'feel' ? 'Feel set' : 'Warm-up sets'}</h3>
        {pending && <Button size="sm" variant="ghost" onClick={() => sets.forEach((s, i) => { if (!states[i]) onSet(rampKey(exerciseId, i), { exerciseId, load: s.load, reps: s.reps }, 'skipped'); })}>Skip all</Button>}
      </div>
      <div className="sets num">
        {sets.map((s, i) => {
          const key = rampKey(exerciseId, i);
          const barbell = getExercise(exerciseId).loadType === 'barbell';
          const state = states[i];
          const set = { exerciseId, load: s.load, reps: s.reps };
          const what = s.kind === 'bar' ? `Empty bar × ${s.reps}` : `${u.fmt(s.load)} × ${s.reps}`;
          return (
            <div key={key} className={`wset${state ? ` ${state}` : ''}`}>
              <span className="n">{state === 'done' ? <Check size={14} strokeWidth={3} aria-hidden /> : `W${i + 1}`}</span>
              <span className="grow"><b>{what}</b>{s.kind !== 'bar' && barbell && <span className="muted small"> {plateText(eq, s.load, barWeightFor(exerciseId, eq), platesOnOneSide(exerciseId))}</span>}{state === 'skipped' && <span className="muted small"> · skipped</span>}</span>
              {state ? (
                <Button size="sm" variant="ghost" onClick={() => onSet(key, set, null)} aria-label={`Undo warm-up set ${i + 1}`}>Undo</Button>
              ) : (
                <>
                  <Button size="sm" variant="ghost" onClick={() => onSet(key, set, 'skipped')} aria-label={`Skip warm-up set ${i + 1}`} icon={<SkipForward size={18} aria-hidden />}>Skip</Button>
                  <Button size="sm" onClick={() => onSet(key, set, 'done')} aria-label={`Log warm-up set ${i + 1}: ${what}`}>Done</Button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

