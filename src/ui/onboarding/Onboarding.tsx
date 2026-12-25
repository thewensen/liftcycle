import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Check, Dumbbell, FileUp, Flame, HeartPulse, Scale, Shield, Smartphone, Sparkles, Target, Trophy,
} from 'lucide-react';
import { DEFAULT_EQUIPMENT, EMPTY_ADJUSTMENTS, recommendedSessionMins, SESSION_LENGTHS, GOAL_KEYS, GOAL_LABELS, getExercise, initialTrack, isLoadable, nextLoad, normaliseGoals, snapLoad } from '../../engine';
import type { EquipmentProfile, Goals, Mesocycle, MuscleGroup } from '../../engine';
import { applyIronLedger, baselineLifts, onboard, readIronLedger, saveSettings, setPlanStart, weaknessesFromImport } from '../../data/app';
import { ImportError, recentBest } from '../../data/importers/ironLedger';
import type { IronLedgerImport } from '../../data/importers/ironLedger';
import { IronLedgerPreview } from '../IronLedgerPreview';
import { PlanExplained } from '../PlanExplained';
import { PriorityPicker } from '../PriorityPicker';
import { StartWeekPicker } from '../StartWeek';
import { db } from '../../data/instance';
import { Button, Card, Chip, Lockup, Notice, OptionGroup, Segmented, Stepper } from '../components';
import { DISCLAIMER, MODEL_PLAIN, SAFETY_NOTICE, goalBlend } from '../copy';
import { WelcomeSignIn } from '../account/WelcomeSignIn';
import { uid } from '../util';
import { EquipmentEditor, equipmentError } from './EquipmentEditor';

type PresetKey = 'hyp' | 'str' | 'fit' | 'fat' | 'bal' | 'mix';
const PRESETS: { value: PresetKey; title: string; desc: string; icon: React.ReactNode; goals: Goals }[] = [
  { value: 'hyp', title: 'Build muscle', desc: 'Grow muscle with moderate reps', icon: <Dumbbell aria-hidden />, goals: { hyp: 1, str: 0, fit: 0, fat: 0 } },
  { value: 'str', title: 'Get strong', desc: 'Lift heavier on the big lifts', icon: <Trophy aria-hidden />, goals: { hyp: 0, str: 1, fit: 0, fat: 0 } },
  { value: 'fit', title: 'Get fit', desc: 'Feel fitter and move well', icon: <HeartPulse aria-hidden />, goals: { hyp: 0, str: 0, fit: 1, fat: 0 } },
  { value: 'fat', title: 'Lean out', desc: 'Keep your muscle while you lean out', icon: <Flame aria-hidden />, goals: { hyp: 0.4, str: 0, fit: 0, fat: 0.6 } },
  { value: 'bal', title: 'Balanced', desc: 'Muscle and strength together', icon: <Scale aria-hidden />, goals: { hyp: 0.6, str: 0.4, fit: 0, fat: 0 } },
];
const EXPERIENCE = [
  { value: 0, title: 'Just starting', desc: 'New to lifting weights' },
  { value: 3, title: 'Under 6 months' },
  { value: 9, title: '6–12 months' },
  { value: 24, title: '1–3 years' },
  { value: 48, title: '3+ years' },
];
const TITLES = ['Welcome', 'Before you start', 'Goals', 'Equipment', 'About you', 'Starting point', 'Your plan', 'Your plan explained'];
type BaselineMode = 'known' | 'test' | 'learn' | 'import';
interface Lift { load: number; reps: number; skip: boolean }

/** Onboarding (spec 3.1): 7 steps, safety before any plan. */
export function Onboarding({ onDone, accountEmpty }: { onDone: () => void; accountEmpty?: boolean }) {
  const [step, setStep] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const [preset, setPreset] = useState<PresetKey | null>(null);
  const [mix, setMix] = useState<Goals>({ hyp: 50, str: 50, fit: 0, fat: 0 });
  const [eq, setEq] = useState<EquipmentProfile>({ ...DEFAULT_EQUIPMENT });
  const [months, setMonths] = useState<number | null>(null);
  const [days, setDays] = useState(3);
  const [minutes, setMinutes] = useState(60);
  const [minutesTouched, setMinutesTouched] = useState(false);
  const [bw, setBw] = useState<number | null>(null);
  const [mode, setMode] = useState<BaselineMode | null>(null);
  const [lifts, setLifts] = useState<Record<string, Lift>>({});
  const [il, setIl] = useState<IronLedgerImport | null>(null);
  const [ilError, setIlError] = useState<string | null>(null);
  const [priorities, setPriorities] = useState<MuscleGroup[]>([]);
  const [suggested, setSuggested] = useState<MuscleGroup[]>([]);
  const [plan, setPlan] = useState<{ status: 'building' | 'done' | 'error'; meso?: Mesocycle }>({ status: 'building' });

  const goals: Goals | null = preset === 'mix' ? (GOAL_KEYS.some((k) => mix[k] > 0) ? mix : null) : PRESETS.find((p) => p.value === preset)?.goals ?? null;
  const novice = months !== null && initialTrack(months) === 'novice';
  const liftIds = baselineLifts(eq).filter((id) => isLoadable(id));

  // The session length the plan needs for these goals, days and equipment, pre-filled until the user picks one.
  const recommended = useMemo(() => {
    if (step !== 4 || !goals) return null;
    try {
      return recommendedSessionMins({
        id: 'onboarding', index: 1, goals: normaliseGoals(goals), daysPerWeek: days, liftTracks: {}, defaultTrack: novice ? 'novice' : 'main',
        adjustments: EMPTY_ADJUSTMENTS, liftStates: [], now: '', equipment: eq, priorities,
      }).recommendedSessionMins;
    } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, JSON.stringify(goals), days, eq, novice, priorities]);
  useEffect(() => { if (recommended && !minutesTouched) setMinutes(Math.min(recommended, SESSION_LENGTHS[SESSION_LENGTHS.length - 1])); }, [recommended, minutesTouched]);

  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  useEffect(() => {
    if (step === 5 && mode === null) setMode(novice ? 'learn' : 'known');
    if (step === 5) {
      setLifts((cur) => Object.fromEntries(liftIds.map((id) => [id, cur[id] ?? { load: snapLoad(id, eq, getExercise(id).loadType === 'barbell' ? 40 : 10), reps: 5, skip: false }])));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const [startsOn, setStartsOn] = useState<string | null>(null);
  async function build() {
    setPlan({ status: 'building' });
    const started = Date.now();
    try {
      const baselines: Record<string, { load: number; reps: number } | null> = {};
      if (mode === 'known') for (const id of liftIds) baselines[id] = lifts[id] && !lifts[id].skip ? { load: lifts[id].load, reps: lifts[id].reps } : null;
      // Imported history replaces baseline testing: start from the best recent set of each lift.
      if (mode === 'import' && il) Object.assign(baselines, recentBest(il, liftIds));
      // The plan is generated for the chosen session length, so save it first.
      await saveSettings(db, { sessionMinutes: minutes });
      const meso = await onboard(db, {
        experienceMonths: months ?? 0, goals: goals!, daysPerWeek: days, bodyweight: bw ?? undefined,
        baselines, now: new Date().toISOString(), mesoId: uid(), equipment: eq,
        preferred: mode === 'import' && il ? il.preview.mapped.map((m) => m.id) : undefined,
        priorities,
      });
      if (mode === 'import' && il) await applyIronLedger(db, il, new Date(Date.now() + 1).toISOString());
      await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - started))));
      setPlan({ status: 'done', meso });
    } catch {
      setPlan({ status: 'error' });
    }
  }
  useEffect(() => { if (step === 6) build(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [step]);

  const canContinue = [
    true,
    accepted,
    goals !== null,
    equipmentError(eq) === null,
    months !== null,
    mode !== null && (mode !== 'import' || (il?.preview.sessions ?? 0) > 0),
    plan.status === 'done',
    true,
  ][step];

  const next = () => (step === 7 ? onDone() : setStep(step + 1));
  const footerLabel = step === 0 ? 'Get started' : step === 5 ? 'Build my plan' : step === 6 ? 'Why this plan?' : step === 7 ? 'Start training' : 'Continue';

  return (
    <main className="app with-footer">
      {step > 0 && (
        <div className="row" style={{ marginBottom: 12 }}>
          {step < 6 || plan.status === 'error' ? <button type="button" className="btn icon" aria-label="Back" onClick={() => setStep(step - 1)}><ArrowLeft aria-hidden /></button> : <span style={{ width: 44 }} />}
          <div className="grow">
            <p className="eyebrow">Step {step + 1} of 8 · {TITLES[step]}</p>
            <div className="progress mt8" role="progressbar" aria-valuemin={1} aria-valuemax={8} aria-valuenow={step + 1} aria-label="Setup progress"><i style={{ width: `${((step + 1) / 8) * 100}%` }} /></div>
          </div>
        </div>
      )}

      {step === 0 && (
        <section style={{ paddingTop: 48 }}>
          <h1><Lockup className="lockup" /></h1>
          <p style={{ fontSize: 20, lineHeight: '27px' }}>A training plan that adjusts to you, week by week.</p>
          <p className="muted mt24 row"><Smartphone size={18} aria-hidden />Your data stays on this phone.</p>
          <WelcomeSignIn accountEmpty={accountEmpty} />
        </section>
      )}

      {step === 1 && (
        <section className="stack">
          <h1>Before you start</h1>
          <Notice tone="warn" title="Important: read this first.">{DISCLAIMER.map((d) => <p key={d} className="mt8">{d}</p>)}</Notice>
          <p className="mt12"><b>{SAFETY_NOTICE}</b></p>
          <label className="check card">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            <span>I understand and accept that I train at my own risk.</span>
          </label>
        </section>
      )}

      {step === 2 && (
        <section className="stack">
          <h1>What's your main goal?</h1>
          <p className="muted">Pick what matters most. You can change this at each review.</p>
          <OptionGroup label="Goal" value={preset} onChange={setPreset}
            options={[...PRESETS, { value: 'mix' as const, title: 'Mix my own', desc: 'Set your own blend', icon: <Sparkles aria-hidden /> }]} />
          {preset === 'mix' && (
            <Card className="stack">
              {GOAL_KEYS.map((k) => {
                const sum = GOAL_KEYS.reduce((a, x) => a + mix[x], 0) || 1;
                return (
                  <label key={k} style={{ display: 'block' }}>
                    <span className="row between"><span>{GOAL_LABELS[k]}</span><b className="num">{Math.round((mix[k] / sum) * 100)}%</b></span>
                    <input type="range" min={0} max={100} step={10} value={mix[k]} style={{ width: '100%', minHeight: 44, accentColor: 'var(--accent)' }}
                      onChange={(e) => setMix({ ...mix, [k]: Number(e.target.value) })} />
                  </label>
                );
              })}
              {goals && <p className="muted">Your blend: {goalBlend(normaliseGoals(goals))}</p>}
            </Card>
          )}
        </section>
      )}

      {step === 3 && (
        <section>
          <h1>Where do you train?</h1>
          <p className="muted" style={{ marginBottom: 16 }}>We only plan exercises and weights you can actually do with your kit.</p>
          <EquipmentEditor value={eq} onChange={setEq} />
        </section>
      )}

      {step === 4 && (
        <section className="stack">
          <h1>About you</h1>
          <h3 className="mt12">How long have you been lifting?</h3>
          <OptionGroup label="Experience" value={months} onChange={setMonths} options={EXPERIENCE} />
          {novice && <Notice tone="info" title="Beginner track">Simple, steady weight increases each session. Each lift moves to the full plan when its progress slows.</Notice>}
          <h3 className="mt12">Days per week</h3>
          <Segmented label="Days per week" value={days} onChange={setDays} options={[2, 3, 4, 5, 6].map((d) => ({ value: d, label: String(d) }))} />
          <h3 className="mt12">Session length</h3>
          <Segmented label="Session length" value={minutes} scroll onChange={(m) => { setMinutes(m); setMinutesTouched(true); }} options={SESSION_LENGTHS.map((d) => ({ value: d, label: `${d} min` }))} />
          {recommended && <p className="muted small" data-testid="recommended-length">Your goals and days need about {recommended} min a session.{minutes < recommended ? ' Shorter works too: a few muscles get less than their target, and your plan says which.' : ''}</p>}
          <h3 className="mt12">Bodyweight <span className="muted">(optional)</span></h3>
          {bw === null ? <Button onClick={() => setBw(75)}>Add bodyweight</Button> : (
            <>
              <Stepper label="Bodyweight" unit="kg" value={bw} step={(v, d) => Math.max(30, v + d)} onChange={setBw} describe={(v) => `Bodyweight ${v} kg`} />
              <button type="button" className="link" onClick={() => setBw(null)}>Remove</button>
            </>
          )}
        </section>
      )}

      {step === 5 && (
        <section className="stack">
          <h1>Your starting point</h1>
          <OptionGroup label="Starting point" value={mode} onChange={setMode} options={[
            { value: 'known', title: 'I know a recent set', desc: 'Enter a set you did with good form', icon: <Target aria-hidden /> },
            { value: 'test', title: 'Test it in my first sessions', desc: 'Work up to a hard set, about 2 reps left. Never a true max.', icon: <Trophy aria-hidden /> },
            { value: 'learn', title: 'Start light and learn', desc: 'We start light and learn from your sets', icon: <Shield aria-hidden /> },
            { value: 'import', title: 'Import history from FitRPG', desc: 'Use your FitRPG / Iron Ledger log instead of testing', icon: <FileUp aria-hidden /> },
          ]} />
          {mode === 'import' && (
            <Card className="stack">
              <p className="muted">In FitRPG open Settings and tap "Export my data". Then pick the downloaded file (iron-ledger-….json).</p>
              <label className="btn block">{il ? 'Choose a different file' : 'Choose export file'}
                <input type="file" accept="application/json,.json" className="sr-only" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setIlError(null);
                  if (!f) return;
                  try {
                    const imp = readIronLedger(await f.text(), new Date().toISOString());
                    setIl(imp);
                    // Weaknesses in the history pre-select the priority muscles (editable below).
                    const found = weaknessesFromImport(imp, goals ?? { hyp: 1 }).priorities;
                    setSuggested(found);
                    setPriorities(found);
                  } catch (err) { setIl(null); setIlError(err instanceof ImportError ? err.message : "Couldn't read that file."); }
                }} />
              </label>
              {ilError && <Notice tone="danger" title="Couldn't import that file" role="alert">{ilError}</Notice>}
              {il && (il.preview.sessions || il.runs.length ? <IronLedgerPreview p={il.preview} /> : <p className="muted">No workouts found in this file.</p>)}
            </Card>
          )}
          {mode === 'test' && <Notice tone="info" title="Your first sessions find your level">Each lift starts light and climbs as you report reps left honestly. Use safety bars or a spotter on heavy sets.</Notice>}
          {mode === 'known' && liftIds.map((id) => {
            const l = lifts[id];
            if (!l) return null;
            const big = l.load > (bw ? bw * 2.5 : 250);
            return (
              <Card key={id} className="stack">
                <div className="row between"><h3>{getExercise(id).name}</h3><Chip pressed={l.skip} onClick={() => setLifts({ ...lifts, [id]: { ...l, skip: !l.skip } })}>Not sure</Chip></div>
                {!l.skip && (
                  <div className="steppers">
                    <Stepper label={`${getExercise(id).name} weight`} unit="kg" value={l.load} step={(v, d) => nextLoad(id, eq, v, d)}
                      onChange={(load) => setLifts({ ...lifts, [id]: { ...l, load } })} describe={(v) => `Weight ${v} kg`} />
                    <Stepper label={`${getExercise(id).name} reps`} unit="reps" value={l.reps} min={1} step={(v, d) => Math.min(12, Math.max(1, v + d))}
                      onChange={(reps) => setLifts({ ...lifts, [id]: { ...l, reps } })} describe={(v) => `${v} reps`} />
                  </div>
                )}
                {!l.skip && big && <p className="warn-text small" role="alert">That's a big number. Double-check it's kg and a set you did recently.</p>}
              </Card>
            );
          })}
        </section>
      )}

      {step === 5 && (
        <section className="stack mt16">
          <h3>What do you want to bring up?</h3>
          <PriorityPicker value={priorities} onChange={setPriorities} suggested={suggested} />
        </section>
      )}

      {step === 6 && (
        <section className="stack">
          {plan.status === 'building' && (
            <>
              <h1>Building your plan…</h1>
              <ul className="list ticks" aria-live="polite">
                {['Goals', 'Equipment', 'Weights'].map((t) => <li key={t}><Check aria-hidden />{t}</li>)}
              </ul>
            </>
          )}
          {plan.status === 'error' && (
            <Notice tone="danger" title="Couldn't save your plan." action={<Button onClick={build}>Try again</Button>}>Nothing was lost; try again.</Notice>
          )}
          {plan.status === 'done' && plan.meso && (
            <>
              <h1>Your plan is ready</h1>
              <Card hero>
                <p className="eyebrow">Cycle 1 · {goalBlend(plan.meso.goals)}</p>
                <h2 style={{ fontSize: 22, margin: '4px 0' }}>{MODEL_PLAIN[plan.meso.model]}</h2>
                <p className="muted num">{plan.meso.weeks} weeks · {days} days a week</p>
                <p className="mt12"><b>First session:</b> {plan.meso.sessions[0].exercises.map((e) => getExercise(e.exerciseId).name).join(', ')}</p>
              </Card>
              {plan.meso.dropped && plan.meso.dropped.length > 0 && (
                <Notice tone="info" title="Some exercises left out">Your equipment has no option for: {plan.meso.dropped.map((d) => getExercise(d).name).join(', ')}.</Notice>
              )}
              <Card className="stack">
                <h3>Starting week</h3>
                <StartWeekPicker value={startsOn} onChange={async (d) => { setStartsOn(d); await setPlanStart(db, d, new Date().toISOString()); }} />
              </Card>
              <InstallCard />
            </>
          )}
        </section>
      )}

      {step === 7 && plan.meso && <PlanExplained meso={plan.meso} />}

      <div className="footer"><div className="inner">
        <Button variant="primary" block disabled={!canContinue} onClick={next}>{footerLabel}</Button>
      </div></div>
    </main>
  );
}

interface BIPEvent extends Event { prompt: () => Promise<void> }

/** Backup / install card: iOS instructions, install button elsewhere, persistent storage request. */
function InstallCard() {
  const [bip, setBip] = useState<BIPEvent | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); setBip(e as BIPEvent); };
    addEventListener('beforeinstallprompt', on);
    navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    return () => removeEventListener('beforeinstallprompt', on);
  }, []);
  return (
    <Card className="stack">
      <h3>Keep your data safe</h3>
      <p className="muted">Everything lives on this phone. Installing the app makes the browser less likely to clear it.</p>
      {ios ? <p><b>On iPhone:</b> tap Share, then Add to Home Screen.</p> : bip && <Button onClick={() => bip.prompt()}>Install app</Button>}
      {persisted === false && <Button onClick={async () => setPersisted((await navigator.storage?.persist?.()) ?? false)}>Protect my data</Button>}
      {persisted && <p className="go-text row"><Check aria-hidden />Protected storage is on</p>}
    </Card>
  );
}
