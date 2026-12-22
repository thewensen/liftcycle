import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type { Goals, SplitId } from '../engine';
import { chooseSessionLength, setHardSessionLimit, setPeriodisation, getActiveMeso, getLogs, getProfile, isPlanStale, nextPlannedSession, saveTimeBudget, updateProfile } from '../data/app';
import type { StoredProfile } from '../data/backup';
import type { Settings as AppSettings } from '../data/db';
import { db } from '../data/instance';
import { LiftDays } from './LiftDays';
import { PriorityPicker } from './PriorityPicker';
import { RebuildSheet, StalePlanNotice } from './RebuildSheet';
import { Badge, Button, Card, InfoButton, openEquipmentSettings, OptionGroup, Segmented, Sheet, Skeleton, useToast } from './components';
import { goalBlend, PLAN_INFO } from './copy';
import { PlanCheck } from './PlanCheck';
import { SESSION_LENGTHS, SPLITS } from '../engine';
import { CardioPlanSettings } from './runs/CardioPlanSettings';
import { PlanTypeCard } from './custom/PlanTypeCard';

const GOAL_CHOICES: [string, Goals][] = [
  ['Build muscle', { hyp: 1, str: 0, fit: 0, fat: 0 }], ['Get strong', { hyp: 0, str: 1, fit: 0, fat: 0 }], ['Balanced', { hyp: 0.6, str: 0.4, fit: 0, fat: 0 }],
  ['Get fit', { hyp: 0, str: 0, fit: 1, fat: 0 }], ['Lean out', { hyp: 0.4, str: 0, fit: 0, fat: 0.6 }],
];

const SPLIT_CHOICES: { value: SplitId | 'standard'; title: string; desc: string }[] = [
  { value: 'standard', title: 'Upper / Lower', desc: 'Every muscle about twice a week.' },
  { value: 'pplu', title: 'Push / Legs / Pull / Upper', desc: 'More chest, shoulders and triceps. Legs once a week.' },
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
      <div className="row between"><h3>Weekly time budget</h3><InfoButton about="the time budget" title="Weekly time budget" rows={[{ label: 'Lifting and cardio together', text: 'Leave it blank for no budget.' }, { label: 'Trimming', text: PLAN_INFO.budget }]} /></div>
      <div className="row">
        <input id="time-budget" aria-label="Weekly time budget in minutes" className="text-input num" inputMode="numeric" autoComplete="off" placeholder="e.g. 300" value={text}
          onChange={(e) => setText(e.target.value)} onBlur={saveBudget} onKeyDown={(e) => { if (e.key === 'Enter') saveBudget(); }} />
        <span className="muted">min a week</span>
      </div>
      {err && <p className="field-error" role="alert">{err}</p>}
      <label className="check card"><input type="checkbox" checked={profile.trimAccessories !== false} onChange={async (e) => {
        const p = await saveTimeBudget(db, { trimAccessories: e.target.checked }, new Date().toISOString());
        if (p) onSaved(p);
      }} /><span>Trim accessories if over budget</span></label>
    </Card>
  );
}

/**
 * Plan settings: everything that shapes the plan, in one place. Goals, priority muscles, training days, session length,
 * time budget, the cardio program and schedule, a link to equipment, Rebuild plan and the review.
 */
const PERIODISATION_TEXT: Record<string, string> = {
  auto: 'Picked from your goals: blocks when strength leads, daily otherwise.',
  dup: 'Daily: heavy, medium and lighter days in the same week. Good for size and all-round strength.',
  block: 'Blocks: a few weeks of volume, then heavier, then a peak. Good when getting stronger is the main goal.',
};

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
        <div className="row between"><h3>Goals</h3><Badge tone="accent">{goalBlend(profile.goals)}</Badge></div>
        <div className="pill-row">
          {GOAL_CHOICES.map(([l, g]) => (
            <button type="button" key={l} className="chip" aria-pressed={goalBlend(g) === goalBlend(profile.goals)} onClick={() => setGoalSheet(g)}>{l}</button>
          ))}
        </div>
      </Card>
      <Card className="stack mt12">
        <div className="row between"><h3>Priority muscles</h3><InfoButton about="priority muscles" title="Priority muscles" rows={[{ label: 'Bring a muscle up', text: PLAN_INFO.priority }]} /></div>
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
      {profile.daysPerWeek === SPLITS.pplu.days && (
        <Card className="stack mt12" data-testid="split">
          <div className="row between"><h3>Split</h3><InfoButton about="your split" title="Split" rows={[{ label: 'When it applies', text: PLAN_INFO.split }]} /></div>
          <OptionGroup label="Split" value={profile.split ?? 'standard'} onChange={async (v) => {
            setProfile(await updateProfile(db, { split: v === 'standard' ? undefined : v }, new Date().toISOString()));
            toast({ message: 'Your split changes from your next cycle' });
          }} options={SPLIT_CHOICES} />
        </Card>
      )}
      <Card className="stack mt12">
        <div className="row between"><h3>Session length</h3><InfoButton about="session length" title="Session length" rows={[{ label: 'When it applies', text: PLAN_INFO.length }]} /></div>
        <Segmented label="Session length" value={settings.sessionMinutes} scroll options={SESSION_LENGTHS.map((d) => ({ value: d, label: `${d} min` }))}
          onChange={async (m) => { await chooseSessionLength(db, { use: m }); setChecked((n) => n + 1); onChanged(); }} />
        <label className="check"><input type="checkbox" checked={!!settings.hardSessionLimit} onChange={async (e) => { await setHardSessionLimit(db, e.target.checked); setChecked((n) => n + 1); onChanged(); }} />
          <span>Hard limit: never plan a longer session. Some muscles may get fewer sets.</span></label>
      </Card>
      <Card className="stack mt12" data-testid="periodisation">
        <h3>How weights vary</h3>
        <Segmented label="Periodisation" value={settings.periodisation ?? 'auto'} options={[
          { value: 'auto', label: 'Auto' }, { value: 'dup', label: 'Daily' }, { value: 'block', label: 'Blocks' },
        ]} onChange={async (v) => { await setPeriodisation(db, v === 'auto' ? undefined : v as 'dup' | 'block'); onChanged(); }} />
        <p className="muted small">{PERIODISATION_TEXT[settings.periodisation ?? 'auto']} New lifters add weight every session until progress slows, whichever you pick. Applies when you rebuild your plan.</p>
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
      <Card flush><ul className="list">
        <li><button type="button" className="list-row" onClick={() => setRebuild(true)}>
          <RefreshCw size={20} aria-hidden /><span className="grow">Rebuild plan<span className="row-sub">Redo days you haven't done</span></span><ChevronRight className="chev" aria-hidden />
        </button></li>
        {review !== 'none' && (
          <li data-testid="review-entry"><button type="button" className="list-row" onClick={() => (review === 'ready' ? onReview() : setEndEarly(true))}>
            <span className="grow">{review === 'ready' ? 'See your review' : 'End cycle early and review'}<span className="row-sub">Cycle review</span></span><ChevronRight className="chev" aria-hidden />
          </button></li>
        )}
      </ul></Card>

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
