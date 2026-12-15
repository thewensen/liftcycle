import { useEffect, useMemo, useState } from 'react';
import { alternativesFor, blockedAlternatives, ALL_GROUPS, EQUIPMENT_GROUPS, getExercise, missingFor, searchLibrary } from '../../engine';
import type { Equipment, EquipmentProfile, MuscleGroup, Pattern, PlannedExercise, PlannedSession, Prescription } from '../../engine';
import { addMissingEquipment, prescribeSwap, swapVolumeChanges, swapWarnings } from '../../data/app';
import { db } from '../../data/instance';
import { Button, ExerciseInfoButton, ExerciseInfoSheet, Notice, OptionGroup, Sheet } from '../components';
import { EQUIPMENT_LABEL, LOAD_TYPE_LABEL, MUSCLE_LABEL, PATTERN_LABEL, setsReps, volumeNote } from '../copy';
import { useUnits } from '../util';
import { CustomExerciseSheet } from '../custom/CustomExerciseSheet';

export type SwapScope = 'today' | 'cycle';
/** `anyway`: the exercise needs equipment the user has not added and they chose to continue. */
export interface SwapChoice { scope: SwapScope; anyway: boolean }

const PAGE = 20;
const PATTERNS = Object.keys(PATTERN_LABEL) as Pattern[];
const MUSCLES: MuscleGroup[] = [...ALL_GROUPS, 'core'];
const needs = (id: string, eq: EquipmentProfile) => missingFor(id, eq).map((m) => EQUIPMENT_LABEL[m]).join(' + ');

/**
 * Swap sheet (spec 3.3): suggested alternatives for the equipment, each with its starting load; blocked ones
 * listed with the reason; then "Choose any exercise" (the whole library, searchable, even where the equipment
 * is missing); then "Today only" or "For the rest of this cycle".
 */
export function SwapSheet({ planned, session, eq: eqIn, exclude, opts, root, onPick, onEquipment, onClose, cycleOnly, todayOnly }: {
  planned: PlannedExercise; session: PlannedSession; eq: EquipmentProfile; exclude: string[]; opts: { deload?: boolean; lightDay?: boolean };
  /** Planned exercise this one came from in this session (after earlier swaps). */
  root: string;
  onPick: (toId: string, choice: SwapChoice) => void; onEquipment: (eq: EquipmentProfile) => void; onClose: () => void; cycleOnly?: boolean;
  /** A Quick workout: swaps are for today only (there is no plan to change). */
  todayOnly?: boolean;
}) {
  const u = useUnits();
  const [eq, setEq] = useState(eqIn);
  const [alts, setAlts] = useState<Prescription[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [scope, setScope] = useState<SwapScope>(cycleOnly ? 'cycle' : 'today');
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<MuscleGroup | ''>('');
  const [equipment, setEquipment] = useState<Equipment | ''>('');
  const [pattern, setPattern] = useState<Pattern | ''>('');
  const [shown, setShown] = useState(PAGE);
  const [rx, setRx] = useState<Prescription | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [block, setBlock] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [create, setCreate] = useState(false);
  const name = getExercise(planned.exerciseId).name;
  const blocked = blockedAlternatives(planned.exerciseId, eq);
  const found = useMemo(
    () => searchLibrary({ query, muscle: muscle || undefined, equipment: equipment || undefined, pattern: pattern || undefined, exclude: [...exclude, planned.exerciseId] }),
    [query, muscle, equipment, pattern, exclude, planned.exerciseId],
  );

  useEffect(() => {
    const now = new Date().toISOString();
    Promise.all(alternativesFor(planned.exerciseId, eq, exclude).slice(0, 6).map((id) => prescribeSwap(db, planned, id, { ...opts, now, session, ...(todayOnly ? { equipment: eq } : {}) }))).then(setAlts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planned.exerciseId]);

  // The chosen exercise's own prescription (never the replaced exercise's load) and the weekly-volume effect of the scope.
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    const now = new Date().toISOString();
    prescribeSwap(db, planned, chosen, { ...opts, now, session, ...(todayOnly ? { equipment: eq } : {}) }).then((r) => live && setRx(r));
    swapVolumeChanges(db, session, planned.exerciseId, chosen, scope, root).then((c) => live && setNote(volumeNote(c)));
    swapWarnings(db, session, planned.exerciseId, chosen, scope, root).then((w) => { if (live) { setWarn(w.warn); setBlock(w.block); } }).catch(() => undefined);
    return () => { live = false; setRx(null); setNote(null); setWarn([]); setBlock([]); setConfirm(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, scope, eq]);

  const resetPage = () => setShown(PAGE);
  const startLine = (p: Prescription) => {
    const ex = getExercise(p.exerciseId);
    const start = ex.loadType === 'bodyweight' || ex.loadType === 'band' ? null : ex.loadType === 'dumbbell' ? `start ${u.fmt(p.load)} each` : ex.loadType === 'kettlebell' ? `start ${u.fmt(p.load)} kettlebell` : `start ${u.fmt(p.load)}`;
    return start ? `${setsReps(p)}, ${start}` : setsReps(p);
  };

  if (info) return <ExerciseInfoSheet exerciseId={info} onClose={() => setInfo(null)} cancelLabel="Back to swap" />;
  if (create) return <CustomExerciseSheet onClose={() => setCreate(false)} onSaved={(c) => { setCreate(false); setChosen(c.id); }} />;

  if (chosen) {
    const missing = missingFor(chosen, eq);
    return (
      <Sheet key="chosen" title={`Use ${getExercise(chosen).name}`} onClose={() => setChosen(null)} cancelLabel="Back"
        actions={<Button variant="primary" block disabled={block.length > 0}
          onClick={() => { if (warn.length && !confirm) { setConfirm(true); return; } onPick(chosen, { scope, anyway: missing.length > 0 }); }}>
          {block.length ? "Can't swap" : warn.length && !confirm ? 'Review and swap' : warn.length ? 'Swap anyway' : missing.length ? 'Use anyway' : 'Swap'}</Button>}>
        {missing.length > 0 && (
          <Notice tone="warn" title={`Needs: ${needs(chosen, eq)}. You haven't added it`}
            action={<Button size="sm" onClick={async () => { const next = await addMissingEquipment(db, chosen, new Date().toISOString()); setEq(next); onEquipment(next); }}>I have this</Button>}>
            "I have this" adds it to your equipment. "Use anyway" keeps your equipment as it is; loads come from what you have, or a light start.
          </Notice>
        )}
        <p className="muted mt12">{rx ? `Starts at ${startLine(rx)}. How long for?` : 'How long for?'}</p>
        {note && <p className="small mt8" role="status">{note}</p>}
        {block.length > 0 && <p className="small mt8 warn-text" role="alert" data-testid="swap-blocked">This swap would break a safety limit: {block.slice(0, 2).join(' ')} Pick another exercise.</p>}
        {!block.length && warn.length > 0 && <p className="small mt8 warn-text" role="note" data-testid="swap-warning">{confirm ? 'Are you sure? ' : 'Heads up: '}{warn.slice(0, 2).join(' ')}</p>}
        <p className="mt8"><Button size="sm" variant="ghost" onClick={() => setInfo(chosen)}>How to do {getExercise(chosen).name}</Button></p>
        <div className="mt12">
          <OptionGroup label="Swap for how long" value={scope} onChange={setScope} options={[
            ...(cycleOnly ? [] : [{ value: 'today' as const, title: 'Today only', desc: `Back to ${name} next session` }]),
            ...(todayOnly ? [] : [{ value: 'cycle' as const, title: 'For the rest of this cycle', desc: 'Every remaining session uses the swap' }]),
          ]} />
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet key="list" title={`Swap ${name}`} onClose={onClose}>
      <p className="muted">Same muscles, and works with your equipment.</p>
      {alts === null ? <p className="muted mt12">Finding options…</p> : alts.length === 0 ? (
        <p className="mt12"><b>No alternatives with your equipment.</b> <span className="muted">Pick any exercise below, or edit equipment in Settings.</span></p>
      ) : (
        <ul className="list mt8">
          {alts.map((p, i) => {
            const ex = getExercise(p.exerciseId);
            return (
              <li key={p.exerciseId} className="row" style={{ minHeight: 64, padding: '8px 0' }}>
                <div className="grow"><b>{ex.name}</b><br /><span className="muted num">{LOAD_TYPE_LABEL[ex.loadType]} · {startLine(p)}</span></div>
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

      <h3 className="mt24">Choose any exercise</h3>
      <p className="muted small">The whole library, including exercises your equipment doesn't cover.</p>
      <div className="mt8">
        <label className="lbl" htmlFor="swap-search">Search</label>
        <input id="swap-search" className="field" type="search" inputMode="search" autoComplete="off" placeholder="e.g. fly, curl, squat" value={query}
          onChange={(e) => { setQuery(e.target.value); resetPage(); }} />
      </div>
      <div className="filters mt8">
        <div>
          <label className="lbl" htmlFor="swap-muscle">Muscle</label>
          <select id="swap-muscle" className="field" value={muscle} onChange={(e) => { setMuscle(e.target.value as MuscleGroup | ''); resetPage(); }}>
            <option value="">All muscles</option>
            {MUSCLES.map((g) => <option key={g} value={g}>{MUSCLE_LABEL[g]}</option>)}
          </select>
        </div>
        <div>
          <label className="lbl" htmlFor="swap-move">Movement</label>
          <select id="swap-move" className="field" value={pattern} onChange={(e) => { setPattern(e.target.value as Pattern | ''); resetPage(); }}>
            <option value="">All movements</option>
            {PATTERNS.map((p) => <option key={p} value={p}>{PATTERN_LABEL[p]}</option>)}
          </select>
        </div>
        <div className="wide">
          <label className="lbl" htmlFor="swap-equip">Equipment</label>
          <select id="swap-equip" className="field" value={equipment} onChange={(e) => { setEquipment(e.target.value as Equipment | ''); resetPage(); }}>
            <option value="">All equipment</option>
            {EQUIPMENT_GROUPS.map((g) => (
              <optgroup key={g.id} label={g.label}>{g.items.map((i) => <option key={i} value={i}>{EQUIPMENT_LABEL[i]}</option>)}</optgroup>
            ))}
          </select>
        </div>
      </div>
      <p className="muted small mt12" role="status">{found.length} exercise{found.length === 1 ? '' : 's'}</p>
      <ul className="list" aria-label="All exercises">
        {found.slice(0, shown).map((ex) => {
          const lack = needs(ex.id, eq);
          return (
            <li key={ex.id} className="row" style={{ minHeight: 64, padding: '8px 0' }}>
              <div className="grow">
                <b>{ex.name}</b><br />
                <span className="muted small">{ex.muscles.filter((m) => m.weight >= 1).map((m) => MUSCLE_LABEL[m.group]).join(', ')} · {LOAD_TYPE_LABEL[ex.loadType]}</span>
                {lack && <><br /><span className="small" style={{ color: 'var(--warn)' }}>Needs: {lack}. You haven't added it</span></>}
              </div>
              <ExerciseInfoButton exerciseId={ex.id} name={ex.name} onOpen={() => setInfo(ex.id)} />
              <Button size="sm" onClick={() => setChosen(ex.id)} aria-label={`Use ${ex.name}`}>Use</Button>
            </li>
          );
        })}
      </ul>
      {found.length === 0 && <p className="muted mt12">Nothing matches. Clear a filter or change the search.</p>}
      {found.length > shown && <p className="mt8"><Button block onClick={() => setShown(shown + PAGE)}>Show more ({found.length - shown} left)</Button></p>}
      <p className="mt8"><Button block variant="ghost" onClick={() => setCreate(true)}>Create your own exercise</Button></p>
    </Sheet>
  );
}
