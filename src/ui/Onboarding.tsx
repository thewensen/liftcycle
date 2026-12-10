import { useState } from 'react';
import { GOAL_KEYS, GOAL_LABELS, MAIN_LIFTS, getExercise, initialTrack } from '../engine';
import type { Goals } from '../engine';
import { onboard } from '../data/app';
import { db } from '../data/instance';
import { uid } from './util';

const HEALTH_QUESTIONS = [
  'Has a doctor ever said you have a heart condition or high blood pressure?',
  'Do you feel pain in your chest at rest, during daily activities or when you exercise?',
  'Do you lose balance because of dizziness, or have you lost consciousness in the last 12 months?',
  'Do you have a bone, joint or muscle problem that could be made worse by exercise?',
  'Are you pregnant, recovering from surgery, or taking medication for a chronic condition?',
];

const PRESETS: { label: string; goals: Goals }[] = [
  { label: 'Build muscle', goals: { hyp: 100, str: 0, fit: 0, fat: 0 } },
  { label: 'Get strong', goals: { hyp: 0, str: 100, fit: 0, fat: 0 } },
  { label: 'Balanced', goals: { hyp: 60, str: 40, fit: 0, fat: 0 } },
  { label: 'Get fit', goals: { hyp: 0, str: 0, fit: 100, fat: 0 } },
  { label: 'Lean out', goals: { hyp: 40, str: 0, fit: 0, fat: 60 } },
];

type Baseline = { load: string; reps: string };

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const [answers, setAnswers] = useState<boolean[]>(HEALTH_QUESTIONS.map(() => false));
  const [goals, setGoals] = useState<Goals>(PRESETS[2].goals);
  const [months, setMonths] = useState(0);
  const [days, setDays] = useState(3);
  const [bodyweight, setBodyweight] = useState('');
  const [baselines, setBaselines] = useState<Record<string, Baseline>>({});
  const [saving, setSaving] = useState(false);
  const healthFlag = answers.some(Boolean);
  const goalSum = GOAL_KEYS.reduce((a, k) => a + goals[k], 0);
  const novice = initialTrack(months) === 'novice';

  async function finish() {
    setSaving(true);
    const parsed: Record<string, { load: number; reps: number } | null> = {};
    for (const id of MAIN_LIFTS) {
      const b = baselines[id];
      const load = Number(b?.load);
      const reps = Number(b?.reps);
      parsed[id] = load > 0 && reps > 0 && reps <= 12 ? { load, reps } : null;
    }
    await onboard(db, {
      experienceMonths: months, goals, daysPerWeek: days, bodyweight: Number(bodyweight) || undefined,
      healthFlag, baselines: parsed, now: new Date().toISOString(), mesoId: uid(),
    });
    onDone();
  }

  return (
    <main className="screen">
      <p className="eyebrow">Set up · step {step + 1} of 4</p>
      {step === 0 && (
        <section>
          <h1>Before you start</h1>
          <div className="card warn">
            <p><strong>Important: read this first.</strong></p>
            <p>LiftCycle gives general training suggestions. It is not medical advice and does not replace a doctor, physiotherapist or qualified coach. Strength training carries a risk of injury.</p>
            <p>Warm up, use safe technique and safety equipment (spotter, safety bars), and stop any exercise that causes pain. Suggested weights are estimates: you are responsible for choosing loads you can lift safely.</p>
          </div>
          <h2>Quick health check</h2>
          <p className="muted">Your answers stay on this device.</p>
          {HEALTH_QUESTIONS.map((q, i) => (
            <label key={q} className="check">
              <input type="checkbox" checked={answers[i]} onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.checked : a)))} />
              <span>{q}</span>
            </label>
          ))}
          {healthFlag && (
            <div className="card warn" role="alert">
              Please see your GP or an Accredited Exercise Physiologist before starting a new training program. The app will keep the starting plan conservative.
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            <span>I understand and accept that I train at my own risk.</span>
          </label>
          <button className="primary" disabled={!accepted} onClick={() => setStep(1)}>Continue</button>
        </section>
      )}
      {step === 1 && (
        <section>
          <h1>Your goals</h1>
          <p className="muted">Pick a preset or mix your own. The plan and the end-of-cycle review follow these weights.</p>
          <div className="chips">
            {PRESETS.map((p) => (
              <button key={p.label} className="chip" onClick={() => setGoals(p.goals)}>{p.label}</button>
            ))}
          </div>
          {GOAL_KEYS.map((k) => (
            <label key={k} className="field">
              <span>{GOAL_LABELS[k]} <b>{goalSum ? Math.round((goals[k] / goalSum) * 100) : 0}%</b></span>
              <input type="range" min={0} max={100} step={10} value={goals[k]} onChange={(e) => setGoals({ ...goals, [k]: Number(e.target.value) })} />
            </label>
          ))}
          <div className="row">
            <button onClick={() => setStep(0)}>Back</button>
            <button className="primary" disabled={goalSum === 0} onClick={() => setStep(2)}>Continue</button>
          </div>
        </section>
      )}
      {step === 2 && (
        <section>
          <h1>About you</h1>
          <label className="field">
            <span>How long have you been lifting regularly?</span>
            <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              <option value={0}>Just starting</option>
              <option value={3}>Less than 6 months</option>
              <option value={9}>6 to 12 months</option>
              <option value={24}>1 to 3 years</option>
              <option value={48}>More than 3 years</option>
            </select>
          </label>
          <label className="field">
            <span>Training days per week</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Bodyweight (kg, optional)</span>
            <input inputMode="decimal" value={bodyweight} onChange={(e) => setBodyweight(e.target.value)} />
          </label>
          {novice && <p className="card">You will start on the beginner track: simple, steady weight increases. Each lift moves to the full model when its progress slows.</p>}
          <div className="row">
            <button onClick={() => setStep(1)}>Back</button>
            <button className="primary" onClick={() => setStep(3)}>Continue</button>
          </div>
        </section>
      )}
      {step === 3 && (
        <section>
          <h1>Starting weights</h1>
          <p className="muted">Optional. Enter a recent set you did with good form (12 reps or fewer). Leave blank if unsure: the app starts light and learns from your first sessions.</p>
          {MAIN_LIFTS.map((id) => (
            <div key={id} className="baseline">
              <span>{getExercise(id).name}</span>
              <input aria-label={`${getExercise(id).name} kg`} placeholder="kg" inputMode="decimal" value={baselines[id]?.load ?? ''}
                onChange={(e) => setBaselines({ ...baselines, [id]: { load: e.target.value, reps: baselines[id]?.reps ?? '' } })} />
              <span>×</span>
              <input aria-label={`${getExercise(id).name} reps`} placeholder="reps" inputMode="numeric" value={baselines[id]?.reps ?? ''}
                onChange={(e) => setBaselines({ ...baselines, [id]: { reps: e.target.value, load: baselines[id]?.load ?? '' } })} />
            </div>
          ))}
          <div className="row">
            <button onClick={() => setStep(2)}>Back</button>
            <button className="primary" disabled={saving} onClick={finish}>{saving ? 'Creating plan…' : 'Create my plan'}</button>
          </div>
        </section>
      )}
    </main>
  );
}
