import { useEffect, useState } from 'react';
import { alternativesFor, blockedAlternatives, getExercise } from '../../engine';
import type { EquipmentProfile, PlannedExercise, Prescription } from '../../engine';
import { prescribeSwap } from '../../data/app';
import { db } from '../../data/instance';
import { Button, ExerciseInfoButton, ExerciseInfoSheet, OptionGroup, Sheet } from '../components';
import { EQUIPMENT_LABEL, LOAD_TYPE_LABEL, setsReps } from '../copy';
import { useUnits } from '../util';

export type SwapScope = 'today' | 'cycle';

/**
 * Swap sheet (spec 3.3): alternatives for the equipment, each with its starting load; blocked ones
 * listed with the reason; then "Today only" or "For the rest of this cycle".
 */
export function SwapSheet({ planned, eq, exclude, opts, onPick, onClose, cycleOnly }: {
  planned: PlannedExercise; eq: EquipmentProfile; exclude: string[]; opts: { deload?: boolean; lightDay?: boolean };
  onPick: (toId: string, scope: SwapScope) => void; onClose: () => void; cycleOnly?: boolean;
}) {
  const u = useUnits();
  const [alts, setAlts] = useState<Prescription[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [scope, setScope] = useState<SwapScope>(cycleOnly ? 'cycle' : 'today');
  const name = getExercise(planned.exerciseId).name;
  const blocked = blockedAlternatives(planned.exerciseId, eq);

  useEffect(() => {
    const now = new Date().toISOString();
    Promise.all(alternativesFor(planned.exerciseId, eq, exclude).slice(0, 6).map((id) => prescribeSwap(db, planned, id, { ...opts, now }))).then(setAlts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planned.exerciseId]);

  if (info) return <ExerciseInfoSheet exerciseId={info} onClose={() => setInfo(null)} cancelLabel="Back to swap" />;

  if (chosen) {
    return (
      <Sheet title={`Use ${getExercise(chosen).name}`} onClose={() => setChosen(null)} cancelLabel="Back"
        actions={<Button variant="primary" block onClick={() => onPick(chosen, scope)}>Swap</Button>}>
        <p className="muted">How long for?</p>
        <p className="mt8"><Button size="sm" variant="ghost" onClick={() => setInfo(chosen)}>How to do {getExercise(chosen).name}</Button></p>
        <div className="mt12">
          <OptionGroup label="Swap for how long" value={scope} onChange={setScope} options={[
            ...(cycleOnly ? [] : [{ value: 'today' as const, title: 'Today only', desc: `Back to ${name} next session` }]),
            { value: 'cycle' as const, title: 'For the rest of this cycle', desc: 'Every remaining session uses the swap' },
          ]} />
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={`Swap ${name}`} onClose={onClose}>
      <p className="muted">Same muscles, and works with your equipment.</p>
      {alts === null ? <p className="muted mt12">Finding options…</p> : alts.length === 0 ? (
        <p className="mt12"><b>No alternatives with your equipment.</b> <span className="muted">Edit equipment in Settings.</span></p>
      ) : (
        <ul className="list mt8">
          {alts.map((p, i) => {
            const ex = getExercise(p.exerciseId);
            const start = ex.loadType === 'bodyweight' || ex.loadType === 'band' ? null : ex.loadType === 'dumbbell' ? `start ${u.fmt(p.load)} each` : ex.loadType === 'kettlebell' ? `start ${u.fmt(p.load)} kettlebell` : `start ${u.fmt(p.load)}`;
            const load = start ? `${setsReps(p)}, ${start}` : setsReps(p);
            return (
              <li key={p.exerciseId} className="row" style={{ minHeight: 64, padding: '8px 0' }}>
                <div className="grow"><b>{ex.name}</b><br /><span className="muted num">{LOAD_TYPE_LABEL[ex.loadType]} · {load}</span></div>
                <ExerciseInfoButton exerciseId={p.exerciseId} name={ex.name} onOpen={() => setInfo(p.exerciseId)} />
                <Button size="sm" variant={i === 0 ? 'primary' : 'secondary'} onClick={() => setChosen(p.exerciseId)} aria-label={`Use ${ex.name}`}>Use</Button>
              </li>
            );
          })}
        </ul>
      )}
      {blocked.length > 0 && (
        <p className="muted small mt12">
          Hidden: {blocked.map((b) => `${getExercise(b.id).name} (no ${b.missing.map((m) => EQUIPMENT_LABEL[m].toLowerCase()).join(' or ')} in your equipment)`).join('; ')}.
        </p>
      )}
    </Sheet>
  );
}
