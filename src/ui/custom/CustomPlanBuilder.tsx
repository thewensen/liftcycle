// Custom plan builder (spec 2): Step 1 split, Step 2 exercises per day (Auto sets and reps by default), Step 3 check.
// Safety caps block saving; everything else is a warning the user may keep. The app still sets every weight.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ListPlus, Plus, Sparkles, X } from 'lucide-react';
import { ALL_GROUPS, DAY_TYPE_NAME, DAY_TYPES, estimateMinutes, getExercise, MAX_PER_DAY, MIN_EXERCISES, searchLibrary, canDo, validRepRange } from '../../engine';
import type { CustomTemplate, EquipmentProfile, MuscleGroup, TemplateCheck, TemplateDayType, TemplateExercise } from '../../engine';
import { applyCustomPlan, checkTemplate, getProfile, loadEquipment, saveTemplateDraft, startTemplate } from '../../data/app';
import { db } from '../../data/instance';
import { Badge, Button, Card, Chip, EmptyState, Notice, OptionGroup, Segmented, Sheet, Skeleton, useToast } from '../components';
import { MUSCLE_LABEL } from '../copy';
import { uid } from '../util';
import { CustomExerciseSheet } from './CustomExerciseSheet';

type Step = 1 | 2 | 3;
const REP_CHIPS: [number, number][] = [[5, 8], [6, 8], [8, 12], [10, 15], [12, 20]];
const dayId = () => `d-${uid().slice(0, 8)}`;
const rowText = (e: TemplateExercise) => (e.sets === null && e.repMin === null ? null : `${e.sets ?? 'Auto'} × ${e.repMin !== null ? `${e.repMin}–${e.repMax}` : 'Auto'}`);

/** Editor for one exercise's sets and reps (spec 2.2). */
function EditSheet({ ex, onSave, onClose }: { ex: TemplateExercise; onSave: (e: TemplateExercise) => void; onClose: () => void }) {
  const [sets, setSets] = useState<number | null>(ex.sets);
  const [reps, setReps] = useState<[number, number] | null>(ex.repMin !== null ? [ex.repMin, ex.repMax!] : null);
  const [custom, setCustom] = useState(reps !== null && !REP_CHIPS.some(([a, b]) => a === reps[0] && b === reps[1]));
  const ok = reps === null || validRepRange(ex.exerciseId, reps[0], reps[1]);
  const name = getExercise(ex.exerciseId).name;
  return (
    <Sheet title={name} onClose={onClose} actions={<Button variant="primary" block disabled={!ok} onClick={() => onSave({ ...ex, sets, repMin: reps?.[0] ?? null, repMax: reps?.[1] ?? null })}>Done</Button>}>
      <h3>Sets</h3>
      <div className="row mt8">
        <Chip pressed={sets === null} onClick={() => setSets(sets === null ? 3 : null)}><Sparkles size={14} aria-hidden /> Auto<span className="sr-only"> (the app chooses)</span></Chip>
        <button type="button" className="btn icon" aria-label="Fewer sets" disabled={sets === null || sets <= 1} onClick={() => setSets((s) => Math.max(1, (s ?? 3) - 1))}>−</button>
        <output aria-live="polite" className="num"><b>{sets ?? 'Auto'}</b></output>
        <button type="button" className="btn icon" aria-label="More sets" disabled={sets !== null && sets >= 6} onClick={() => setSets((s) => Math.min(6, (s ?? 2) + 1))}>+</button>
      </div>
      <h3 className="mt16">Reps</h3>
      <div className="pill-row mt8" role="group" aria-label="Rep range">
        <Chip pressed={reps === null} onClick={() => { setReps(null); setCustom(false); }}><Sparkles size={14} aria-hidden /> Auto</Chip>
        {REP_CHIPS.map(([a, b]) => <Chip key={`${a}-${b}`} pressed={!custom && reps?.[0] === a && reps?.[1] === b} onClick={() => { setReps([a, b]); setCustom(false); }}>{a}–{b}</Chip>)}
        <Chip pressed={custom} onClick={() => { setCustom(true); setReps(reps ?? [8, 10]); }}>Custom</Chip>
      </div>
      {custom && reps && (
        <div className="row mt8">
          <label className="lbl" htmlFor="rep-min">From</label>
          <input id="rep-min" className="field num" inputMode="numeric" style={{ width: 72 }} value={reps[0]} onChange={(e) => setReps([Number(e.target.value) || 0, reps[1]])} />
          <label className="lbl" htmlFor="rep-max">to</label>
          <input id="rep-max" className="field num" inputMode="numeric" style={{ width: 72 }} value={reps[1]} onChange={(e) => setReps([reps[0], Number(e.target.value) || 0])} />
        </div>
      )}
      {!ok && <p className="field-error" role="alert">Use a range 2 to 8 reps wide{getExercise(ex.exerciseId).pattern !== 'isolation' ? ', from 3 reps' : ''}.</p>}
      <p className="muted small mt12">The app still sets the weight and raises it when you hit the top of the range.</p>
    </Sheet>
  );
}

/** Picker (spec 2.2): exercises your equipment allows; others dimmed with "Not in your gym" and usable anyway. */
function PickSheet({ eq, exclude, onPick, onClose }: { eq: EquipmentProfile; exclude: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<MuscleGroup | ''>('');
  const [create, setCreate] = useState(false);
  const found = useMemo(() => searchLibrary({ query, muscle: muscle || undefined, exclude }).sort((a, b) => Number(canDo(b, eq)) - Number(canDo(a, eq))), [query, muscle, exclude, eq]);
  if (create) return <CustomExerciseSheet onClose={() => setCreate(false)} onSaved={(c) => onPick(c.id)} />;
  return (
    <Sheet title="Add exercise" onClose={onClose}>
      <label className="lbl" htmlFor="pick-search">Search</label>
      <input id="pick-search" className="field" type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. hip thrust" />
      <div className="pill-row mt8" role="group" aria-label="Muscle">
        {ALL_GROUPS.map((g) => <Chip key={g} pressed={muscle === g} onClick={() => setMuscle(muscle === g ? '' : g)}>{MUSCLE_LABEL[g]}</Chip>)}
      </div>
      {found.length === 0 ? <p className="muted mt12">No exercises match. <Button size="sm" variant="ghost" onClick={() => { setQuery(''); setMuscle(''); }}>Clear search</Button></p> : (
        <ul className="list mt8" aria-label="Exercises">
          {found.slice(0, 40).map((ex) => {
            const here = canDo(ex, eq);
            return (
              <li key={ex.id} className="row" style={{ minHeight: 56, opacity: here ? 1 : 0.7 }}>
                <div className="grow"><b>{ex.name}</b><br /><span className="muted small">{MUSCLE_LABEL[ex.muscles[0].group]}</span>{!here && <> <Badge tone="warn">Not in your gym</Badge></>}</div>
                <Button size="sm" onClick={() => onPick(ex.id)} aria-label={`${here ? 'Add' : 'Use anyway'} ${ex.name}`}>{here ? 'Add' : 'Use anyway'}</Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt12"><Button block variant="ghost" onClick={() => setCreate(true)}>Create your own exercise</Button></p>
    </Sheet>
  );
}

export function CustomPlanBuilder({ onBack, onSaved }: { onBack: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [t, setT] = useState<CustomTemplate | null>(null);
  const [eq, setEq] = useState<EquipmentProfile | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [start, setStart] = useState<'app' | 'blank' | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [types, setTypes] = useState<TemplateDayType[]>([]);
  const [day, setDay] = useState(0);
  const [edit, setEdit] = useState<number | null>(null);
  const [pick, setPick] = useState(false);
  const [check, setCheck] = useState<TemplateCheck | null | 'error'>(null);
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [leave, setLeave] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    (async () => {
      setEq(await loadEquipment(db));
      const p = await getProfile(db);
      if (p?.customTemplateDraft) { setT(p.customTemplateDraft); setStep(2); }
      else { setDays(p?.daysPerWeek ?? 3); setTypes(Array.from({ length: p?.daysPerWeek ?? 3 }, (_, i) => (i % 2 ? 'lower' : 'upper'))); }
    })();
  }, []);

  // Autosave the draft on every change (spec 2.3).
  function change(next: CustomTemplate) {
    setT(next);
    dirty.current = true;
    saveTemplateDraft(db, next, new Date().toISOString()).catch(() => toast({ message: "Couldn't save your draft" }));
  }

  useEffect(() => {
    if (step !== 3 || !t) return;
    setCheck(null);
    const id = setTimeout(() => { checkTemplate(db, t, new Date().toISOString()).then((c) => setCheck(c ?? 'error')).catch(() => setCheck('error')); }, 0);
    return () => clearTimeout(id);
  }, [step, t]);

  if (!eq) return <main className="app"><Skeleton blocks={[120, 160]} /></main>;

  const header = (title: string, n: Step) => (
    <>
      <div className="row">
        <button type="button" className="btn icon" aria-label="Back" onClick={() => (n === 1 || (n === 2 && !days) ? (dirty.current ? setLeave(true) : onBack()) : setStep((n - 1) as Step))}><ArrowLeft aria-hidden /></button>
        <p className="eyebrow grow">Custom plan · Step {n} of 3</p>
      </div>
      <h1>{title}</h1>
    </>
  );
  const leaveSheet = leave && (
    <Sheet title="Save your draft?" onClose={() => setLeave(false)} cancelLabel="Keep editing" actions={<>
      <Button variant="primary" block onClick={onBack}>Save draft</Button>
      <Button block onClick={async () => { await saveTemplateDraft(db, null, new Date().toISOString()); onBack(); }}>Discard</Button>
    </>}><p className="muted">Your draft is kept on this device and your account.</p></Sheet>
  );

  if (step === 1) {
    const canNext = start !== null && days !== null;
    return (
      <main className="app with-footer" data-testid="custom-step-1">
        {header('Your split', 1)}
        <h3 className="mt12">Start from</h3>
        <div className="mt8"><OptionGroup label="Start from" value={start} onChange={setStart} options={[
          { value: 'app', title: "Start from the app's plan", desc: 'Suggested: edit what you have now.' },
          { value: 'blank', title: 'Start blank', desc: 'Pick every exercise yourself.' },
        ]} /></div>
        {start === 'blank' && (
          <>
            <h3 className="mt16">Days a week</h3>
            <div className="mt8"><Segmented label="Days a week" value={days} onChange={(d) => { setDays(d); setTypes(Array.from({ length: d }, (_, i) => types[i] ?? (i % 2 ? 'lower' : 'upper'))); }} options={[2, 3, 4, 5, 6].map((d) => ({ value: d, label: String(d) }))} /></div>
            {types.map((ty, i) => (
              <div key={i} className="mt12">
                <p className="lbl">Day {i + 1}</p>
                <div className="pill-row" role="group" aria-label={`Day ${i + 1} type`}>
                  {DAY_TYPES.map((d) => <Chip key={d} pressed={ty === d} onClick={() => setTypes(types.map((x, j) => (j === i ? d : x)))}>{DAY_TYPE_NAME[d]}</Chip>)}
                </div>
              </div>
            ))}
          </>
        )}
        <div className="footer above-tabs"><div className="inner"><Button variant="primary" block disabled={!canNext} onClick={async () => {
          const next = await startTemplate(db, start!, types, () => dayId());
          if (!next) { toast({ message: 'There is no active plan.' }); return; }
          change(next); setDay(0); setStep(2);
        }}>Next</Button></div></div>
        {leaveSheet}
      </main>
    );
  }

  if (!t) return <main className="app"><Skeleton blocks={[120]} /></main>;
  const d = t.days[Math.min(day, t.days.length - 1)];
  const setDayEx = (exs: TemplateExercise[]) => change({ ...t, days: t.days.map((x, i) => (i === day ? { ...x, exercises: exs } : x)) });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= d.exercises.length) return;
    const exs = [...d.exercises];
    [exs[i], exs[j]] = [exs[j], exs[i]];
    setDayEx(exs);
    setLive(`${getExercise(exs[j].exerciseId).name} moved to position ${j + 1} of ${exs.length}`);
  };

  if (step === 2) {
    const short = t.days.filter((x) => x.exercises.length < MIN_EXERCISES).length;
    const mins = estimateMinutes(d.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: e.sets ?? 3, repMin: e.repMin ?? 8, repMax: e.repMax ?? 12 })));
    return (
      <main className="app with-footer" data-testid="custom-step-2">
        {header(`Day ${day + 1} · ${DAY_TYPE_NAME[d.type]}`, 2)}
        <p className="muted">Order matters: heavy lifts first.</p>
        {t.days.length > 1 && <div className="mt12"><Segmented label="Day" value={day} onChange={setDay} options={t.days.map((_, i) => ({ value: i, label: String(i + 1), aria: `Day ${i + 1}` }))} /></div>}
        <Card className="mt12">
          {d.exercises.length === 0 ? (
            <EmptyState icon={<ListPlus aria-hidden />} title="No exercises yet" help={`Add at least ${MIN_EXERCISES}.`} action={<Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setPick(true)}>Add exercise</Button>} />
          ) : (
            <ul className="list" aria-label={`Day ${day + 1} exercises`}>
              {d.exercises.map((e, i) => {
                const name = getExercise(e.exerciseId).name;
                const txt = rowText(e);
                return (
                  <li key={e.exerciseId} className="row" style={{ minHeight: 60 }}>
                    <div className="grow"><b>{name}</b></div>
                    <button type="button" className="chip" onClick={() => setEdit(i)} aria-label={`${name}: ${txt ?? 'Auto, the app chooses'}. Edit sets and reps`}>
                      {txt ?? <><Sparkles size={14} aria-hidden /> Auto</>}
                    </button>
                    <button type="button" className="btn icon" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></button>
                    <button type="button" className="btn icon" aria-label={`Move ${name} down`} disabled={i === d.exercises.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></button>
                    <button type="button" className="btn icon" aria-label={`Remove ${name}`} onClick={() => setDayEx(d.exercises.filter((_, j) => j !== i))}><X aria-hidden /></button>
                  </li>
                );
              })}
            </ul>
          )}
          {d.exercises.length > 0 && d.exercises.length < MAX_PER_DAY && <Button block variant="ghost" className="mt8" icon={<Plus aria-hidden />} onClick={() => setPick(true)}>Add exercise</Button>}
        </Card>
        <p className="muted small mt8 num">{d.exercises.length} exercises · about {mins} min · <Sparkles size={12} aria-hidden /> Auto = app picks</p>
        <p className="sr-only" aria-live="polite">{live}</p>
        <div className="mt8" role="status">
          {short ? <Notice tone="warn" title={`${short} day${short > 1 ? 's need' : ' needs'} at least ${MIN_EXERCISES} exercises.`} /> : <Notice tone="go" title="Looks good so far." />}
        </div>
        <div className="footer above-tabs"><div className="inner"><Button variant="primary" block disabled={short > 0} onClick={() => setStep(3)}>Next: review</Button></div></div>
        {edit !== null && d.exercises[edit] && <EditSheet ex={d.exercises[edit]} onClose={() => setEdit(null)} onSave={(e) => { setDayEx(d.exercises.map((x, j) => (j === edit ? e : x))); setEdit(null); }} />}
        {pick && <PickSheet eq={eq} exclude={d.exercises.map((e) => e.exerciseId)} onClose={() => setPick(false)} onPick={(id) => {
          setPick(false);
          setDayEx([...d.exercises, { exerciseId: id, sets: null, repMin: null, repMax: null }]);
          toast({ message: `Added ${getExercise(id).name}` });
        }} />}
        {leaveSheet}
      </main>
    );
  }

  // Step 3: check
  const blockers = check && check !== 'error' ? check.blockers : [];
  const warnings = check && check !== 'error' ? check.warnings : [];
  const dismiss = (rule: string, dayKey?: string) => change({ ...t, dismissed: [...(t.dismissed ?? []), { day: dayKey ?? '', rule }] });
  return (
    <main className="app with-footer" data-testid="custom-step-3">
      {header('Check your plan', 3)}
      {check === null && <div role="status" aria-label="Checking your plan"><Skeleton blocks={[72, 72, 72]} /></div>}
      {check === 'error' && <Notice tone="danger" title="Couldn't check your plan. Your draft is saved." action={<Button onClick={() => setT({ ...t })}>Try again</Button>} />}
      {check && check !== 'error' && (
        <>
          {blockers.length === 0 ? <Card className="mt12"><p className="row"><Check color="var(--go)" aria-hidden /><b>No blockers</b></p></Card> : (
            <section className="mt12" aria-label="Must fix">
              <h3>Must fix</h3>
              {blockers.map((f, i) => <div key={i} className="mt8"><Notice tone="danger" title={f.message} /></div>)}
            </section>
          )}
          {warnings.length > 0 && (
            <section className="mt16" aria-label="Worth a look">
              <h3>Worth a look</h3>
              {warnings.map((f, i) => (
                <div key={i} className="mt8"><Notice tone="warn" title={f.message}
                  action={<Button size="sm" variant="ghost" onClick={() => dismiss(f.rule, f.day)}>Keep it</Button>} /></div>
              ))}
            </section>
          )}
          <Card className="mt16">
            <h3>Weekly sets</h3>
            <ul className="list">
              {ALL_GROUPS.filter((g) => check.targets[g]).map((g) => (
                <li key={g} className="row num" style={{ minHeight: 40 }}><span className="grow">{MUSCLE_LABEL[g]}</span><span>{Math.round(check.volume[g] ?? 0)} of {check.targets[g]}{(check.volume[g] ?? 0) < check.targets[g] - 0.5 ? <span className="warn-text"> · low</span> : ''}</span></li>
              ))}
            </ul>
          </Card>
          <Card className="mt12">
            <h3>Deload</h3>
            <div className="mt8"><Segmented label="Deload" value={t.deload} onChange={(v) => change({ ...t, deload: v })} options={[{ value: 'auto', label: `Auto, wk ${t.weeks}` }, { value: 'off', label: 'Off' }]} /></div>
          </Card>
        </>
      )}
      <div className="footer above-tabs"><div className="inner row">
        {blockers.length > 0 && <span className="muted small" aria-hidden>Fix the items above</span>}
        <Button variant="primary" className="grow" disabled={!check || check === 'error' || blockers.length > 0} onClick={() => { setSaveErr(null); setSave(true); }}>
          {blockers.length ? `Fix ${blockers.length} to save` : 'Save plan'}
        </Button>
      </div></div>
      {save && (
        <Sheet title="Start your custom plan?" onClose={() => !busy && setSave(false)} actions={<>
          <Button variant="primary" block loading={busy} onClick={async () => {
            setBusy(true);
            const r = await applyCustomPlan(db, t, 'now', new Date().toISOString());
            setBusy(false);
            if (!r.ok) { setSaveErr(r.reason); return; }
            toast({ message: 'Custom plan started' });
            onSaved();
          }}>Start from this week</Button>
          <Button block disabled={busy} onClick={async () => {
            const r = await applyCustomPlan(db, t, 'next', new Date().toISOString());
            if (!r.ok) { setSaveErr(r.reason); return; }
            toast({ message: 'Custom plan starts at your next cycle' });
            onSaved();
          }}>At my next cycle</Button>
        </>}>
          <ul className="muted" style={{ paddingLeft: 18 }}>
            <li>Sessions you haven't done are replaced.</li>
            <li>Logged sessions and weights stay.</li>
            <li>The app still sets every weight and the deload.</li>
          </ul>
          {saveErr && <Notice tone="danger" title={saveErr} />}
        </Sheet>
      )}
    </main>
  );
}
