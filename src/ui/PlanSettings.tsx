import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type { Goals } from '../engine';
import { chooseSessionLength, getActiveMeso, getLogs, getProfile, isPlanStale, nextPlannedSession, saveTimeBudget, updateProfile } from '../data/app';
import type { StoredProfile } from '../data/backup';
import type { Settings as AppSettings } from '../data/db';
import { db } from '../data/instance';
import { LiftDays } from './LiftDays';
import { PriorityPicker } from './PriorityPicker';
import { RebuildSheet, StalePlanNotice } from './RebuildSheet';
import { Button, Card, openEquipmentSettings, Segmented, Sheet, Skeleton, useToast } from './components';
import { goalBlend } from './copy';
import { PlanCheck } from './PlanCheck';
import { SESSION_LENGTHS } from '../engine';
import { CardioPlanSettings } from './runs/CardioPlanSettings';
import { PlanTypeCard } from './custom/PlanTypeCard';

const GOAL_CHOICES: [string, Goals][] = [
  ['Build muscle', { hyp: 1, str: 0, fit: 0, fat: 0 }], ['Get strong', { hyp: 0, str: 1, fit: 0, fat: 0 }], ['Balanced', { hyp: 0.6, str: 0.4, fit: 0, fat: 0 }],
  ['Get fit', { hyp: 0, str: 0, fit: 1, fat: 0 }], ['Lean out', { hyp: 0.4, str: 0, fit: 0, fat: 0.6 }],
];

/** Weekly time budget and the accessory-trim switch (stored on the profile, so backups carry them). */
function TimeBudget({ profile, onSaved }: { profile: StoredProfile; onSaved: (p: StoredProfile) => void }) {
  const toast = useToast();
  const [text, setText] = useState(profile.weeklyBudgetMins ? String(profile.weeklyBudgetMins) : '');
  const [err, setErr] = useState<string | null>(null);
  const saveBudget = async () => {
    const t = text.trim();
    const n = t ? Number(t) : null;
    if (n !== null && !(Number.isFinite(n) && n >= 30 && n <= 2000)) { setErr('Enter minutes from 30 to 2000, or leave it blank.'); return; }
    setErr(null);
    if ((n ?? undefined) === profile.weeklyBudgetMins) return;
    const p = await saveTimeBudget(db, { weeklyBudgetMins: n === null ? null : Math.round(n) }, new Date().toISOString());
    if (p) { onSaved(p); toast({ message: n === null ? 'Time budget cleared' : `Weekly time budget: ${Math.round(n)} min` }); }
  };
  return (
    <Card className="stack" data-testid="time-budget">
      <h3>Weekly time budget</h3>
      <p className="muted">Lifting and cardio together, in minutes. Leave it blank for no budget.</p>
      <div className="row">
        <input id="time-budget" aria-label="Weekly time budget in minutes" className="text-input num" inputMode="numeric" autoComplete="off" placeholder="e.g. 300" value={text}
          onChange={(e) => setText(e.target.value)} onBlur={saveBudget} onKeyDown={(e) => { if (e.key === 'Enter') saveBudget(); }} />
        <span className="muted">min a week</span>
      </div>
      {err && <p className="field-error" role="alert">{err}</p>}
      <label className="check card"><input type="checkbox" checked={profile.trimAccessories !== false} onChange={async (e) => {
        const p = await saveTimeBudget(db, { trimAccessories: e.target.checked }, new Date().toISOString());
        if (p) onSaved(p);
      }} /><span>Trim lifting accessories if my weekly time budget is exceeded</span></label>
      <p className="muted small">Only accessories lose a set or two, with the reason shown on the session. Main lifts are never trimmed. With no budget or the switch off, cardio never changes your lifting.</p>
    </Card>
  );
}

/**
 * Plan settings: everything that shapes the plan, in one place. Goals, priority muscles, training days, session length,
 * time budget, the cardio program and schedule, a link to equipment, Rebuild plan and the review.
 */
export function PlanSettings({ settings, onChanged, onReview, onBack }: { settings: AppSettings; onChanged: () => void; onReview: () => void; onBack: () => void }) {
  const toast = useToast();
  const [profile, setProfile] = useState<StoredProfile | null>(null);
  const [goalSheet, setGoalSheet] = useState<Goals | null>(null);
  const [rebuild, setRebuild] = useState(false);
  const [stale, setStale] = useState(false);
  const [endEarly, setEndEarly] = useState(false);
  const [review, setReview] = useState<'none' | 'early' | 'ready'>('none');
  const [checked, setChecked] = useState(0);
  useEffect(() => { getProfile(db).then(setProfile); }, []);
  useEffect(() => { isPlanStale(db).then(setStale); }, [rebuild, checked]);
  useEffect(() => {
    getActiveMeso(db).then(async (m) => {
      if (!m) { setReview('none'); return; }
      setReview(nextPlannedSession(m, await getLogs(db, m.id)) ? 'early' : 'ready');
    });
  }, [rebuild]);
  if (!profile) return <main className="app"><Skeleton blocks={[120, 160, 160]} /></main>;

  return (
    <main className="app">
      <div className="row"><button type="button" className="btn icon" aria-label="Back to plan" onClick={onBack}><ArrowLeft aria-hidden /></button><p className="eyebrow">Plan</p></div>
      <h1>Plan settings</h1>
      {stale && <StalePlanNotice onRebuild={() => setRebuild(true)} />}

      <p className="eyebrow group-title">Lifting</p>
      <div style={{ marginBottom: 12 }}><PlanTypeCard onChanged={onChanged} /></div>
      <Card className="stack">
        <h3>Goals</h3>
        <p className="muted">Now: {goalBlend(profile.goals)}</p>
        <div className="pill-row">
          {GOAL_CHOICES.map(([l, g]) => (
            <button type="button" key={l} className="chip" aria-pressed={goalBlend(g) === goalBlend(profile.goals)} onClick={() => setGoalSheet(g)}>{l}</button>
          ))}
        </div>
      </Card>
      <Card className="stack mt12">
        <h3>Priority muscles</h3>
        <p className="muted">What do you want to bring up? Applies from your next cycle.</p>
        <PriorityPicker value={profile.priorities ?? []} onChange={async (priorities) => {
          setProfile(await updateProfile(db, { priorities }, new Date().toISOString()));
        }} />
      </Card>
      <Card className="stack mt12">
        <h3>Training days</h3>
        <Segmented label="Training days per week" value={profile.daysPerWeek} options={[2, 3, 4, 5, 6].map((d) => ({ value: d, label: String(d) }))}
          onChange={async (d) => { setProfile(await updateProfile(db, { daysPerWeek: d }, new Date().toISOString())); toast({ message: 'Training days change from your next cycle' }); }} />
        <LiftDays onSaved={onChanged} />
      </Card>
      <Card className="stack mt12">
        <h3>Session length</h3>
        <Segmented label="Session length" value={settings.sessionMinutes} scroll options={SESSION_LENGTHS.map((d) => ({ value: d, label: `${d} min` }))}
          onChange={async (m) => { await chooseSessionLength(db, { use: m }); setChecked((n) => n + 1); onChanged(); }} />
        <p className="muted small">A new length applies when you rebuild your plan.</p>
      </Card>
      <div className="mt12"><PlanCheck refresh={checked} onChanged={() => { setChecked((n) => n + 1); onChanged(); }} /></div>

      <p className="eyebrow group-title">Time</p>
      <TimeBudget profile={profile} onSaved={setProfile} />

      <p className="eyebrow group-title">Cardio</p>
      <CardioPlanSettings onChanged={onChanged} />

      <p className="eyebrow group-title">Equipment</p>
      <Card flush><ul className="list"><li><button type="button" className="list-row" onClick={() => openEquipmentSettings()}>
        <span className="grow">Equipment and weights</span><ChevronRight className="chev" aria-hidden />
      </button></li></ul></Card>

      <p className="eyebrow group-title">Plan actions</p>
      <Card className="stack">
        <h3>Rebuild plan</h3>
        <p className="muted">Regenerates the sessions you haven't done with your current settings. Your logged sessions and weights stay.</p>
        <Button block icon={<RefreshCw aria-hidden />} onClick={() => setRebuild(true)}>Rebuild plan</Button>
      </Card>
      {review !== 'none' && (
        <Card className="stack mt12" data-testid="review-entry">
          <h3>Cycle review</h3>
          <p className="muted">{review === 'ready' ? 'Your cycle is finished. The review covers lifting and cardio and builds your next cycle.' : 'Ends this cycle now and reviews it, lifting and cardio, to build your next one. Nothing changes until you confirm.'}</p>
          <Button block onClick={() => (review === 'ready' ? onReview() : setEndEarly(true))}>{review === 'ready' ? 'See your review' : 'End cycle early and review'}</Button>
        </Card>
      )}

      {rebuild && <RebuildSheet onClose={() => setRebuild(false)} onDone={() => { setRebuild(false); onChanged(); }} />}
      {endEarly && (
        <Sheet title="End this cycle early?" onClose={() => setEndEarly(false)} actions={<Button variant="primary" block onClick={onReview}>Review now</Button>}>
          <p className="muted">Your review looks at the sessions you've done so far and builds the next cycle. Nothing changes until you confirm.</p>
        </Sheet>
      )}
      {goalSheet && (
        <Sheet title={`Switch to ${goalBlend(goalSheet)}?`} onClose={() => setGoalSheet(null)} actions={<>
          <Button variant="primary" block onClick={async () => { await updateProfile(db, { goals: goalSheet }, new Date().toISOString()); setGoalSheet(null); onReview(); }}>Apply now (review and start a new cycle)</Button>
          <Button block onClick={async () => { setProfile(await updateProfile(db, { goals: goalSheet }, new Date().toISOString())); setGoalSheet(null); toast({ message: 'Goals saved for your next cycle' }); }}>At my next cycle</Button>
        </>}>
          <p className="muted">Your current cycle was built for your old goals. Apply now ends it early with a review.</p>
        </Sheet>
      )}
    </main>
  );
}
