import { useEffect, useState } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { getExercise, isAdhocId, isMainLift, runStats, unplannedMuscles, weeklyVolume } from '../engine';
import type { CycleChange, Goals, LiftState, LoggedSession, MuscleGroup, RunLog, Weakness } from '../engine';
import { acceptReview, draftReview, getLogs, getProfile, listRuns, setsTarget } from '../data/app';
import type { ReviewDraft } from '../data/app';
import { db } from '../data/instance';
import { VolumeBars, muscleName } from './charts/VolumeBars';
import { Badge, Button, Card, Notice, Segmented } from './components';
import { MODEL_PLAIN, goalBlend } from './copy';
import { minsText } from './runs/RunForms';
import { StartWeekPicker } from './StartWeek';
import { fmtDay, localDay, uid, useUnits } from './util';

const TITLE: Record<Weakness['type'], (t: string) => string> = {
  volume: (t) => `${muscleName(t as MuscleGroup)} got less work than your goals need`,
  balance: (t) => `${muscleName(t as MuscleGroup)} got less work than its opposite muscle`,
  ratio: (t) => `${getExercise(t).name} may be lagging behind your other lifts`,
  stall: (t) => `${getExercise(t).name} hasn't moved lately`,
  retention: (t) => `${getExercise(t).name} strength dropped`,
  adherence: () => 'Some sessions were missed',
};
const STEPS = ['Report card', 'What we found', 'Next cycle', 'Confirm'];

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values); const hi = Math.max(...values, lo + 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 80},${22 - ((v - lo) / (hi - lo)) * 20}`).join(' ');
  return <svg width="80" height="24" aria-hidden><polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" /></svg>;
}

/** End-of-cycle review (spec 3.5): 4 steps; nothing is applied until confirm. */
export function Review({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const u = useUnits();
  const [step, setStep] = useState(0);
  const [goals, setGoals] = useState<Goals | null>(null);
  const [origGoals, setOrigGoals] = useState<Goals | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [lifts, setLifts] = useState<LiftState[]>([]);
  const [runs, setRuns] = useState<RunLog[]>([]);
  const [nextId] = useState(uid);
  const [startsOn, setStartsOn] = useState<string | null>(null);
  const [appBuilt, setAppBuilt] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'saving' | 'done'>('loading');

  useEffect(() => { getProfile(db).then((p) => { if (p) { setGoals(p.goals); setOrigGoals(p.goals); } }); db.lifts.toArray().then(setLifts); listRuns(db).then(setRuns).catch(() => setRuns([])); }, []);
  useEffect(() => {
    if (!goals) return;
    draftReview(db, { goals, now: new Date().toISOString(), nextId, skip, appBuilt })
      .then(async (d) => { setDraft(d); if (d) setLogs(await getLogs(db, d.prev.id)); setState('ready'); })
      .catch(() => setState('error'));
  }, [goals, nextId, skip, appBuilt]);

  if (state === 'error') return <main className="app"><h1>Cycle review</h1><Notice tone="danger" title="Couldn't review your cycle." action={<Button onClick={() => setSkip([...skip])}>Try again</Button>}>Nothing was changed.</Notice></main>;
  if (!draft || !goals) return <main className="app"><h1>Reviewing your cycle…</h1></main>;

  async function accept() {
    setState('saving');
    try {
      await acceptReview(db, startsOn ? { ...draft!, next: { ...draft!.next, startsOn } } : draft!, { now: new Date().toISOString(), reviewId: uid(), goals: goals! });
      setState('done');
    } catch { setState('ready'); }
  }

  if (state === 'done') {
    return (
      <main className="app with-footer">
        <h1>Cycle {draft.next.index} is ready</h1>
        <Notice tone="go" title="Your new plan is saved.">{startsOn ? `It starts ${fmtDay(startsOn)}. ` : ''}Today shows your first session.</Notice>
        <div className="mt12"><Notice tone="info" title="Good time to back up" action={<a className="btn sm primary" href="#/settings">Back up now</a>}>Settings, Backup and data.</Notice></div>
        <div className="footer"><div className="inner"><Button variant="primary" block onClick={onDone}>Go to Today</Button></div></div>
      </main>
    );
  }

  const planned = draft.prev.sessions.length;
  const done = new Set(logs.map((l) => l.plannedSessionId).filter((id) => !isAdhocId(id))).size;
  const from = draft.prev.createdAt;
  // The same average the findings on the next page use, so the two pages always agree.
  const vol = weeklyVolume(draft.prev, logs);
  const mainLifts = lifts.filter((l) => isMainLift(l.exerciseId) && l.e1rm);
  const toggleable = (c: CycleChange) => draft.weaknesses.some((w) => w.evidence === c.reason);
  const skippedChanges = skip.map((ev) => draft.weaknesses.find((w) => w.evidence === ev)).filter(Boolean) as Weakness[];
  const cardio = runs.filter((r) => r.date >= from);
  const cs = runStats(cardio, localDay, localDay(new Date()), 1);
  const goalsChanged = origGoals && goalBlend(origGoals) !== goalBlend(goals);

  return (
    <main className="app with-footer">
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn icon" aria-label={step ? 'Back' : 'Close review'} onClick={() => (step ? setStep(step - 1) : onCancel())}><ArrowLeft aria-hidden /></button>
        <div className="grow">
          <p className="eyebrow">Cycle {draft.prev.index} review · {STEPS[step]}</p>
          <div className="progress mt8" aria-hidden><i style={{ width: `${((step + 1) / 4) * 100}%` }} /></div>
        </div>
      </div>

      {step === 0 && (
        <section className="stack">
          <h1>Report card</h1>
          <Card><p className="eyebrow">Sessions</p><p className="display num">{done}<span className="muted"> of {planned}</span></p></Card>
          {mainLifts.length > 0 && (
            <Card className="stack">
              <h3>Estimated max</h3>
              {mainLifts.map((l) => {
                const start = draft.prev.startE1rm[l.exerciseId];
                const d = start ? l.e1rm! - start : 0;
                return (
                  <div key={l.exerciseId} className="row">
                    <span className="grow">{getExercise(l.exerciseId).name}</span>
                    <Spark values={l.e1rmHistory.filter((h) => h.date >= from).map((h) => h.value)} />
                    <b className="num" style={{ minWidth: 72, textAlign: 'right' }}>{u.fmt(Math.round(l.e1rm! * 2) / 2)}</b>
                    {start ? <span className={`num small ${d >= 0 ? 'go-text' : 'warn-text'}`} style={{ minWidth: 48, textAlign: 'right' }}>{d >= 0 ? '+' : ''}{u.num(Math.round(d * 2) / 2)}</span> : <span style={{ minWidth: 48 }} />}
                  </div>
                );
              })}
            </Card>
          )}
          {cardio.length > 0 && (
            <Card className="stack" data-testid="review-cardio">
              <h3>Cardio</h3>
              <ul className="list num">
                <li className="row between" style={{ minHeight: 40 }}><span>Sessions</span><b>{cs.totalSessions}</b></li>
                <li className="row between" style={{ minHeight: 40 }}><span>Time</span><b>{minsText(cs.totalSecs)}</b></li>
                {cs.longest && <li className="row between" style={{ minHeight: 40 }}><span>Longest continuous run</span><b>{minsText(cs.longest.secs)}</b></li>}
                {cs.totalKm > 0 && <li className="row between" style={{ minHeight: 40 }}><span>Distance</span><b>{cs.totalKm.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km</b></li>}
              </ul>
              <p className="muted small">Cardio follows its own program, so it doesn't change your lifting plan.</p>
            </Card>
          )}
          <Card className="stack"><h3>Sets per muscle each week</h3><VolumeBars data={vol} target={setsTarget(origGoals ?? goals)} unplanned={unplannedMuscles(draft.prev)} /></Card>
        </section>
      )}

      {step === 1 && (
        <section className="stack">
          <h1>What we found</h1>
          {draft.weaknesses.length === 0 ? <Notice tone="go" title="No weak spots this time.">We'll keep building.</Notice> : draft.weaknesses.slice(0, 6).map((w, i) => (
            <Card key={i}>
              <div className="row between" style={{ alignItems: 'flex-start' }}>
                <b>{TITLE[w.type](w.target)}</b>
                <Badge tone={w.confidence >= 0.6 ? 'warn' : undefined}>{w.confidence >= 0.6 ? 'Likely' : 'Possible'}</Badge>
              </div>
              <p className="muted mt8">{w.evidence}</p>
            </Card>
          ))}
          <p className="muted small">Findings are estimates from your logs, not a diagnosis. Strength ratios vary with body proportions.</p>
        </section>
      )}

      {step === 2 && (
        <section className="stack">
          <h1>Next cycle changes</h1>
          <p className="muted">{MODEL_PLAIN[draft.next.model]} · {draft.next.weeks} weeks</p>
          {draft.changes.length === 0 && skippedChanges.length === 0 && <Notice tone="info" title="No program changes needed.">Same structure, updated weights.</Notice>}
          {draft.changes.map((c, i) => (
            <Card key={i} className="row" style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div className="grow">
                <b>{c.kind === 'graduate' ? `${c.detail}: weights now follow your estimated max` : c.detail}</b>
                <p className="muted mt8">{c.reason}</p>
              </div>
              {toggleable(c) && (
                <label className="check" style={{ flex: 'none' }}><input type="checkbox" checked onChange={() => setSkip([...skip, c.reason])} aria-label={`Keep change: ${c.detail}`} /></label>
              )}
            </Card>
          ))}
          {skippedChanges.map((w) => (
            <Card key={w.evidence} className="row" style={{ display: 'flex', alignItems: 'flex-start', gap: 12, opacity: 0.7 }}>
              <div className="grow"><b>Skipped: {TITLE[w.type](w.target)}</b><p className="muted mt8">{w.evidence}</p></div>
              <label className="check" style={{ flex: 'none' }}><input type="checkbox" checked={false} onChange={() => setSkip(skip.filter((s) => s !== w.evidence))} aria-label="Turn this change back on" /></label>
            </Card>
          ))}
          <Card className="stack">
            <h3>Still want {goalBlend(goals)}?</h3>
            <div className="pill-row">
              {([['Keep', origGoals!], ['Build muscle', { hyp: 1, str: 0, fit: 0, fat: 0 }], ['Get strong', { hyp: 0, str: 1, fit: 0, fat: 0 }], ['Balanced', { hyp: 0.6, str: 0.4, fit: 0, fat: 0 }], ['Get fit', { hyp: 0, str: 0, fit: 1, fat: 0 }], ['Lean out', { hyp: 0.4, str: 0, fit: 0, fat: 0.6 }]] as [string, Goals][]).map(([l, g]) => (
                <button type="button" key={l} className="chip" aria-pressed={goalBlend(g) === goalBlend(goals) && (l === 'Keep') === !goalsChanged} onClick={() => setGoals(g)}>{l}</button>
              ))}
            </div>
          </Card>
        </section>
      )}

      {step === 3 && (
        <section className="stack">
          <h1>Start cycle {draft.next.index}</h1>
          {draft.notice && <Notice tone="warn" title="Using the app's plan">{draft.notice}</Notice>}
          <Card className="stack">
            <p><b>{MODEL_PLAIN[draft.next.model]}</b></p>
            <p className="muted">{draft.next.weeks} weeks · {goalBlend(draft.next.goals)}</p>
            <ul className="list">{draft.changes.map((c, i) => <li key={i} className="row" style={{ minHeight: 40 }}><Check size={18} color="var(--go)" aria-hidden />{c.detail}</li>)}</ul>
          </Card>
          <Card className="stack mt12" data-testid="start-week">
            <h3>Starting week</h3>
            <StartWeekPicker value={startsOn} onChange={setStartsOn} />
          </Card>
          {draft.prev.authoring === 'custom' && (
            <Card className="stack mt12" data-testid="next-plan-type">
              <h3>Next cycle's plan</h3>
              <Segmented label="Next cycle's plan" value={appBuilt ? 'app' : 'custom'} onChange={(v) => setAppBuilt(v === 'app')}
                options={[{ value: 'custom', label: 'Keep my custom plan' }, { value: 'app', label: 'Let the app build it' }]} />
            </Card>
          )}
        </section>
      )}

      <div className="footer"><div className="inner">
        {step < 3
          ? <Button variant="primary" block onClick={() => setStep(step + 1)}>Continue</Button>
          : <Button variant="primary" block loading={state === 'saving'} onClick={accept}>Start cycle {draft.next.index}</Button>}
      </div></div>
    </main>
  );
}
