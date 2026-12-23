// Quick workout (spec 3): where -> (equipment) -> how -> preview or pick -> start. A one-off session for today's
// equipment that logs like any session. Closing the flow keeps nothing.
import { useEffect, useMemo, useState } from 'react';
import { Dumbbell, Home, MapPin, Play, Repeat, SlidersHorizontal, Sparkles, ListChecks } from 'lucide-react';
import { alternativesFor, EQUIPMENT_GROUPS, getExercise, QUICK_MINUTES, quickCandidates } from '../../engine';
import type { Equipment, EquipmentProfile, PlannedExercise, Prescription, QuickFocus, SavedLocation, SessionZones } from '../../engine';
import { buildQuick, pickQuick, prescribeQuick, quickContext, quickDraftRef, saveLocation, temporaryEquipment } from '../../data/app';
import type { QuickContext } from '../../data/app';
import { db } from '../../data/instance';
import { Badge, Button, Chip, Notice, OptionGroup, Segmented, Sheet, Toggle, useToast } from '../components';
import { EQUIPMENT_LABEL, MUSCLE_LABEL, setsReps } from '../copy';
import { sessionName } from '../dayName';
import { newDraft } from '../session/draft';
import type { Draft } from '../session/draft';
import { localDay, uid, useUnits } from '../util';

type Step = 'where' | 'equip' | 'how' | 'preview' | 'pick' | 'fail';
type Where = 'usual' | 'pick' | string; // a saved location id

const PRESETS: { label: string; items: Equipment[] }[] = [
  { label: 'Dumbbells only', items: ['dumbbell', 'flat_bench'] },
  { label: 'Bodyweight', items: [] },
  { label: 'Bands', items: ['band'] },
];

/** A one-line summary of what a location has. */
export function equipmentSummary(eq: EquipmentProfile): string {
  const items = eq.available.filter((e) => e !== 'bodyweight');
  if (!items.length) return 'Bodyweight only';
  const names = items.slice(0, 3).map((e) => EQUIPMENT_LABEL[e].toLowerCase());
  return `${names.join(', ')}${items.length > 3 ? ` and ${items.length - 3} more` : ''}`.replace(/^./, (c) => c.toUpperCase());
}

export function QuickWorkout({ counts: defaultCounts, onClose, onStart }: {
  /** "Today's session" when today's planned session is not done, else "An extra". */
  counts: 'instead' | 'extra'; onClose: () => void; onStart: (d: Draft) => void;
}) {
  const u = useUnits();
  const toast = useToast();
  const [ctx, setCtx] = useState<QuickContext | null>(null);
  const [error, setError] = useState(false);
  const [step, setStep] = useState<Step>('where');
  const [where, setWhere] = useState<Where>('usual');
  const [available, setAvailable] = useState<Equipment[]>(['bodyweight']);
  const [saveAs, setSaveAs] = useState(false);
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'build' | 'pick'>('build');
  const [minutes, setMinutes] = useState<number>(45);
  const [focus, setFocus] = useState<QuickFocus>('today');
  const [seed, setSeed] = useState(0);
  const [built, setBuilt] = useState<{ exercises: PlannedExercise[]; zones: SessionZones; hints: Record<string, string>; minutes: number } | null>(null);
  const [rx, setRx] = useState<Prescription[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [counts, setCounts] = useState(defaultCounts);
  const [busy, setBusy] = useState(false);
  const [locationName, setLocationName] = useState<string | undefined>(undefined);
  const [locationId, setLocationId] = useState<string | undefined>(undefined);

  useEffect(() => {
    quickContext(db).then((c) => { setCtx(c); setMinutes(Math.min(60, Math.max(30, Math.round(c.sessionMinutes / 15) * 15))); }).catch(() => setError(true));
  }, []);

  const saved = ctx?.locations.find((l) => l.id === where);
  const eq: EquipmentProfile | null = !ctx ? null : where === 'usual' ? ctx.usual : saved ? saved.equipment : temporaryEquipment(ctx.usual, available);
  const plannedName = ctx?.planned ? sessionName(ctx.planned) : null;

  // Build (or re-roll) the workout when the preview opens.
  useEffect(() => {
    if (step !== 'preview' || !eq) return;
    let live = true;
    setBuilt(null);
    const now = new Date().toISOString();
    buildQuick(db, { equipment: eq, focus, minutes, seed, now, today: localDay(new Date()), dayOf: localDay }).then(async (r) => {
      if (!live) return;
      if (!r.ok) { setStep('fail'); return; }
      setBuilt(r);
      setRx(await prescribeQuick(db, r.exercises, eq, now));
    }).catch(() => live && setError(true));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, seed, focus, minutes, where]);

  const candidates = useMemo(() => (eq ? quickCandidates(eq) : []), [eq]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = candidates.filter((id) => words.every((w) => getExercise(id).name.toLowerCase().includes(w)));

  async function next() {
    if (step === 'where') { setStep(where === 'pick' ? 'equip' : 'how'); return; }
    if (step === 'equip') {
      if (saveAs) {
        if (!name.trim()) { setNameErr('Give it a name'); return; }
        const id = `loc-${uid()}`;
        const r = await saveLocation(db, id, name, temporaryEquipment(ctx!.usual, available), new Date().toISOString());
        if (!r.ok) { setNameErr(r.message); return; }
        setLocationId(id); setLocationName(r.location.name);
        toast({ message: `Saved ${r.location.name}` });
      }
      setStep('how');
      return;
    }
    if (step === 'how') setStep(mode === 'build' ? 'preview' : 'pick');
  }

  async function start(exercises: PlannedExercise[], zones: SessionZones, how: 'build' | 'pick') {
    if (!eq) return;
    setBusy(true);
    const now = new Date().toISOString();
    const ref = await quickDraftRef(db, {
      id: uid(), exercises, zones, equipment: eq, now,
      adhoc: { mode: how, counts, focus: how === 'pick' ? 'pick' : focus, ...(saved ? { locationId: saved.id, locationName: saved.name } : locationName ? { locationId, locationName } : where === 'pick' ? { locationName: 'Picked equipment' } : {}) },
    });
    setBusy(false);
    if ('error' in ref) { toast({ message: ref.error }); return; }
    onStart(newDraft(ref, now));
  }

  function swapRow(i: number) {
    if (!built || !eq) return;
    const cur = built.exercises[i];
    const alt = alternativesFor(cur.exerciseId, eq, built.exercises.map((e) => e.exerciseId))[0];
    if (!alt) { toast({ message: 'No other option with this equipment' }); return; }
    const exercises = built.exercises.map((e, j) => (j === i ? { ...e, exerciseId: alt } : e));
    setBuilt({ ...built, exercises });
    prescribeQuick(db, exercises, eq, new Date().toISOString()).then(setRx).catch(() => undefined);
  }

  const countsControl = (
    <div className="mt12">
      <h3>Counts as</h3>
      <div className="mt8">
        <Segmented label="Counts as" value={counts} onChange={setCounts} options={[{ value: 'instead', label: "Today's session" }, { value: 'extra', label: 'An extra' }]} />
      </div>
      {counts === 'instead' && ctx?.planned && <p className="muted small mt8">Day {ctx.planned.day} stays next up for your next training day.</p>}
    </div>
  );

  if (error) {
    return (
      <Sheet title="Quick workout" onClose={onClose}>
        <Notice tone="danger" title="Couldn't build a workout. Try again or pick your own." />
      </Sheet>
    );
  }

  if (step === 'where') {
    const locs: SavedLocation[] = ctx?.locations ?? [];
    return (
      <Sheet key="where" title="Where are you training?" onClose={onClose} actions={<Button variant="primary" block onClick={next} disabled={!ctx}>Next</Button>}>
        <p className="muted">Only for this workout, unless you save it.</p>
        <div className="mt12">
          <OptionGroup label="Where are you training" value={where} onChange={setWhere} options={[
            { value: 'usual', title: 'Usual gym', desc: 'Your saved equipment', icon: <Dumbbell aria-hidden /> },
            ...locs.map((l) => ({ value: l.id, title: l.name, desc: equipmentSummary(l.equipment), icon: l.name.toLowerCase().includes('home') ? <Home aria-hidden /> : <MapPin aria-hidden /> })),
            { value: 'pick', title: 'Pick equipment', desc: 'Choose what you have today', icon: <SlidersHorizontal aria-hidden /> },
          ]} />
        </div>
      </Sheet>
    );
  }

  if (step === 'equip') {
    const toggle = (e: Equipment) => setAvailable((a) => (a.includes(e) ? a.filter((x) => x !== e) : [...a, e]));
    return (
      <Sheet key="equip" title="What do you have?" onClose={onClose} cancelLabel="Close"
        actions={<><Button variant="primary" block onClick={next}>Next</Button><Button block onClick={() => setStep('where')}>Back</Button></>}>
        <div className="pill-row" role="group" aria-label="Quick start">
          {PRESETS.map((p) => <Chip key={p.label} pressed={false} onClick={() => setAvailable(['bodyweight', ...p.items])}>{p.label}</Chip>)}
          <Chip pressed={false} onClick={() => setAvailable(ctx!.usual.available)}>Same as usual</Chip>
        </div>
        {EQUIPMENT_GROUPS.map((g) => (
          <div key={g.id} className="mt12" role="group" aria-label={g.label}>
            <p className="lbl">{g.label}</p>
            <div className="stack">{g.items.filter((e) => e !== 'bodyweight').map((e) => <Toggle key={e} pressed={available.includes(e)} onClick={() => toggle(e)}>{EQUIPMENT_LABEL[e]}</Toggle>)}</div>
          </div>
        ))}
        <p className="sr-only" role="status" aria-live="polite">{available.length} items selected</p>
        <label className="check card mt12"><input type="checkbox" checked={saveAs} onChange={(e) => setSaveAs(e.target.checked)} /><span>Save as a location</span></label>
        {saveAs && (
          <div className="mt8">
            <label className="lbl" htmlFor="loc-name">Name</label>
            <input id="loc-name" className="text-input" value={name} maxLength={40} aria-describedby={nameErr ? 'loc-name-err' : undefined} aria-invalid={!!nameErr}
              onChange={(e) => { setName(e.target.value); setNameErr(null); }} placeholder="e.g. Hotel gym" />
            {nameErr && <p id="loc-name-err" className="field-error" role="alert">{nameErr}</p>}
          </div>
        )}
        <p className="muted small mt12">Dumbbell sizes, plates and bars come from your usual equipment.</p>
      </Sheet>
    );
  }

  if (step === 'how') {
    return (
      <Sheet key="how" title="How do you want to build it?" onClose={onClose} cancelLabel="Close"
        actions={<><Button variant="primary" block onClick={next}>Next</Button><Button block onClick={() => setStep(where === 'pick' ? 'equip' : 'where')}>Back</Button></>}>
        <OptionGroup label="How to build it" value={mode} onChange={setMode} options={[
          { value: 'build', title: 'Build it for me', desc: plannedName ? `${plannedName}, to match today.` : 'The app picks for today.', icon: <Sparkles aria-hidden /> },
          { value: 'pick', title: "I'll pick", desc: 'Choose your own exercises.', icon: <ListChecks aria-hidden /> },
        ]} />
        {mode === 'build' && (
          <>
            <h3 className="mt16">Time</h3>
            <div className="mt8"><Segmented label="Time" value={minutes} onChange={setMinutes} options={QUICK_MINUTES.map((m) => ({ value: m, label: `${m} min` }))} /></div>
            <h3 className="mt16">Focus</h3>
            <div className="pill-row mt8" role="group" aria-label="Focus">
              {([['today', "Today's muscles"], ['full', 'Full body'], ['upper', 'Upper'], ['lower', 'Lower']] as [QuickFocus, string][]).map(([v, l]) => (
                <Chip key={v} pressed={focus === v} onClick={() => setFocus(v)}>{l}</Chip>
              ))}
            </div>
          </>
        )}
      </Sheet>
    );
  }

  if (step === 'fail') {
    return (
      <Sheet key="fail" title="Not enough equipment" onClose={onClose} cancelLabel="Close"
        actions={<><Button block onClick={() => { setStep('equip'); setWhere('pick'); }}>Add equipment</Button><Button block onClick={() => { setMode('pick'); setStep('pick'); }}>I'll pick</Button></>}>
        <Notice tone="warn" title="Not enough equipment for a full session.">Add a few items, or pick your own exercises.</Notice>
      </Sheet>
    );
  }

  if (step === 'pick') {
    const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    return (
      <Sheet key="pick" title="Pick your exercises" onClose={onClose} cancelLabel="Close"
        actions={<>
          <Segmented label="Counts as" value={counts} onChange={setCounts} options={[{ value: 'instead', label: "Today's session" }, { value: 'extra', label: 'An extra' }]} />
          <Button variant="primary" block disabled={!picked.length} loading={busy} icon={<Play aria-hidden />}
            onClick={async () => { const p = await pickQuick(db, picked); await start(p.exercises, p.zones, 'pick'); }}>
            Start with {picked.length} exercise{picked.length === 1 ? '' : 's'}
          </Button>
          <Button block onClick={() => setStep('how')}>Back</Button>
        </>}>
        <label className="lbl" htmlFor="quick-search">Search</label>
        <input id="quick-search" className="field" type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. press, curl" />
        {matches.length === 0 ? (
          <p className="muted mt12">No exercises match. <Button size="sm" variant="ghost" onClick={() => setQuery('')}>Clear</Button></p>
        ) : (
          <ul className="list mt8" aria-label="Exercises for this equipment">
            {matches.slice(0, 60).map((id) => {
              const ex = getExercise(id);
              return (
                <li key={id}>
                  <label className="check" style={{ minHeight: 52 }}>
                    <input type="checkbox" checked={picked.includes(id)} onChange={() => toggle(id)} />
                    <span><b>{ex.name}</b> <span className="muted small">{MUSCLE_LABEL[ex.muscles[0].group]}</span></span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </Sheet>
    );
  }

  // preview
  const where_ = saved?.name ?? locationName ?? (where === 'usual' ? 'Usual gym' : 'Picked equipment');
  return (
    <Sheet key="preview" title="Your workout" onClose={onClose} cancelLabel="Close"
      actions={<div className="row">
        <Button className="grow" icon={<Repeat aria-hidden />} onClick={() => setSeed((s) => s + 1)} disabled={!built}>Rebuild</Button>
        <Button className="grow" variant="primary" icon={<Play aria-hidden />} disabled={!built} loading={busy} onClick={() => built && start(built.exercises, built.zones, 'build')}>Start</Button>
      </div>}>
      <div className="pill-row">
        <Badge tone="accent" icon={<MapPin size={14} aria-hidden />}>{where_}</Badge>
        {built && <Badge>~{built.minutes} min</Badge>}
        <Badge>{focus === 'today' ? plannedName ?? 'Full body' : focus === 'full' ? 'Full body' : focus === 'upper' ? 'Upper body' : 'Lower body'}</Badge>
      </div>
      {!built ? <p className="muted mt12" role="status">Building your workout…</p> : (
        <ul className="list mt8" aria-label="Exercises" data-testid="quick-preview">
          {built.exercises.map((e, i) => {
            const p = rx.find((x) => x.exerciseId === e.exerciseId);
            const ex = getExercise(e.exerciseId);
            return (
              <li key={e.exerciseId} className="row" style={{ minHeight: 64, padding: '8px 0' }}>
                <div className="grow"><b>{ex.name}</b>{built.hints[e.exerciseId] && <><br /><span className="muted small">{built.hints[e.exerciseId]}</span></>}</div>
                <div className="r num">
                  <b>{p ? setsReps(p) : `${e.sets} × ${e.repMin}–${e.repMax}`}</b><br />
                  <span className="muted small">{p && p.load > 0 ? `${u.fmt(p.load)}${ex.loadType === 'dumbbell' ? ' each' : ''}` : 'Bodyweight'}</span>
                </div>
                <button type="button" className="btn icon" aria-label={`Swap ${ex.name}`} onClick={() => swapRow(i)}><Repeat aria-hidden /></button>
              </li>
            );
          })}
        </ul>
      )}
      {countsControl}
    </Sheet>
  );
}
