import { useEffect, useState } from 'react';
import { Bike, Footprints, Mountain, TrendingUp } from 'lucide-react';
import { CARDIO_GOAL_LABELS, MAX_RUNS_PER_WEEK, monFirst, WEEKDAY_SHORT } from '../../engine';
import type { CardioCycle, CardioGoal, CardioModality } from '../../engine';
import { applyCardioSetup, previewCardioSetup } from '../../data/app';
import type { CardioSetup, CardioSetupResult, CardioWeekSummary } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Chip, Notice, OptionGroup, Segmented, Sheet, useToast } from '../components';
import { localDay } from '../util';
import { isC25k, MODALITY_NOUN, programName, sessionTitle } from './cardioCopy';
import { MODALITY_LABEL } from './RunForms';
import type { CardioSessionType } from '../../engine';

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const GOAL_DESC: Record<CardioGoal, string> = {
  c25k: '9 weeks of run/walk sessions, 3 a week. Keeps your place.',
  base: 'Easy sessions and one longer one. Builds slowly, with a lighter week every 4th.',
  '5k': 'Easy running, intervals and a long run, then a lighter week before your 5K.',
  '10k': 'Easy running, tempo and a long run, then a lighter run-in to your 10K.',
};
const GOAL_ICON: Record<CardioGoal, typeof Footprints> = { c25k: Footprints, base: TrendingUp, '5k': Footprints, '10k': Footprints };

/** The current setup of a cycle, to prefill the picker. */
export function setupOf(cycle: CardioCycle, runsPerWeek: number, runDays: number[]): CardioSetup {
  const modality = cycle.sessions[0]?.modality ?? 'run';
  const goal = (['c25k', 'base', '5k', '10k'] as const).includes(cycle.goal as CardioGoal) ? (cycle.goal as CardioGoal) : 'base';
  return { goal, modality, sessionsPerWeek: isC25k(cycle) ? runsPerWeek : cycle.sessions.filter((s) => s.week === 1).length || runsPerWeek, days: runDays };
}

function WeekList({ title, w, modality }: { title: string; w: CardioWeekSummary; modality: CardioModality }) {
  return (
    <div>
      <p className="lbl">{title}</p>
      <ul className="list num small">
        {w.sessions.map((s, i) => (
          <li key={i} className="row between" style={{ minHeight: 32 }}>
            <span>{sessionTitle(s.type as CardioSessionType, modality)}</span>
            <span className="muted">{s.minutes} min · RPE {s.rpe}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Cardio program setup (goal, sessions a week, days, modality) and "Rebuild cardio plan". Previews first: the
 * engine's notes, the week before and after, and for Couch to 5K the run you stay at. Never resets Couch-to-5K progress.
 */
export function CardioSetupSheet({ initial, current, rebuild, onClose, onDone }: {
  initial: CardioSetup; current: CardioCycle | null; rebuild?: boolean; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [v, setV] = useState<CardioSetup>(initial);
  const [res, setRes] = useState<CardioSetupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<CardioSetup>) => setV((x) => ({ ...x, ...p, days: (p.days ?? x.days).slice(0, p.sessionsPerWeek ?? x.sessionsPerWeek) }));
  const runningOnly = v.goal === 'c25k' || v.goal === '5k' || v.goal === '10k';

  async function preview(setup = v) {
    setBusy(true);
    setRes(await previewCardioSetup(db, setup, new Date().toISOString(), localDay(new Date()), localDay));
    setBusy(false);
  }
  // "Rebuild cardio plan" goes straight to the preview with the current settings.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (rebuild) preview(initial); }, []);

  if (res && !res.ok) {
    return (
      <Sheet title="Can't change the cardio plan right now" onClose={onClose} cancelLabel="OK">
        <Notice tone="warn" title="Not changed" role="alert">{res.reason}</Notice>
      </Sheet>
    );
  }
  if (res?.ok) {
    const p = res.preview;
    const mod = p.cycle.sessions[0]?.modality ?? 'run';
    const action = p.kind === 'rebuild' ? `Rebuild from week ${p.fromWeek}` : p.kind === 'new' ? 'Start this plan' : p.kind === 'c25k-resume' ? 'Back to Couch-to-5K' : 'Save schedule';
    return (
      <Sheet title={p.kind === 'rebuild' ? 'Rebuild your cardio plan?' : 'Your cardio plan'} onClose={onClose} actions={
        <Button variant="primary" block loading={busy} onClick={async () => {
          setBusy(true);
          const r = await applyCardioSetup(db, p, new Date().toISOString());
          setBusy(false);
          if (!r.ok) { setRes(r); return; }
          toast({ message: p.kind === 'rebuild' ? 'Cardio plan rebuilt' : p.kind === 'new' ? 'New cardio plan saved' : 'Cardio schedule saved' });
          onDone();
        }}>{action}</Button>}>
        <div className="stack" data-testid="cardio-setup-preview">
          <p className="eyebrow">{programName(p.cycle)}</p>
          {p.kind === 'rebuild' && <p className="muted">Sessions you've logged stay, with what they followed. Sessions not yet done are replaced from week {p.fromWeek}. Your lifting plan doesn't change.</p>}
          {p.kind === 'new' && <p className="muted">{p.cycle.weeks} weeks, {p.after?.sessions.length ?? 0} sessions a week.{p.archive ? ` Your ${programName(p.archive)} plan is put away with its logs${isC25k(p.archive) ? ', and your Couch-to-5K place is kept if you come back to it' : ''}.` : ''} Your lifting plan doesn't change.</p>}
          {(p.kind === 'c25k-keep' || p.kind === 'c25k-resume') && (
            <Notice tone="go" title={`You stay at ${p.keepAt}`}>Couch-to-5K progress comes from your logged runs, so changing the plan never resets it.</Notice>
          )}
          {p.notes.map((n) => <Notice key={n} tone="info" title="Note">{n}</Notice>)}
          {p.before && p.after && p.kind === 'rebuild' && <><WeekList title={`Week ${p.fromWeek} now`} w={p.before} modality={mod} /><WeekList title={`Week ${p.fromWeek} after`} w={p.after} modality={mod} /></>}
          {p.after && p.kind === 'new' && <WeekList title="Week 1" w={p.after} modality={mod} />}
          <p className="muted small">{p.runPlan.runsPerWeek} session{p.runPlan.runsPerWeek > 1 ? 's' : ''} a week{p.runPlan.runDays.length ? ` · ${[...p.runPlan.runDays].sort((a, b) => monFirst(a) - monFirst(b)).map((d) => WEEKDAY_SHORT[d]).join(', ')}` : ' · days suggested around your lifting'}.</p>
          {!rebuild && <Button variant="ghost" block onClick={() => setRes(null)}>Change choices</Button>}
        </div>
      </Sheet>
    );
  }
  if (rebuild) return <Sheet title="Rebuild cardio plan" onClose={onClose}><p className="muted">Working out the new plan…</p></Sheet>;

  return (
    <Sheet title={current ? 'Change cardio program' : 'Set up cardio'} onClose={onClose} actions={<Button variant="primary" block loading={busy} onClick={() => preview()}>Preview plan</Button>}>
      <div className="stack" data-testid="cardio-setup">
        <OptionGroup<CardioGoal> label="Cardio goal" value={v.goal} onChange={(goal) => set({ goal, ...(goal === 'c25k' ? { sessionsPerWeek: 3, modality: 'run' as CardioModality } : {}), ...(goal !== 'base' ? { modality: 'run' as CardioModality } : {}) })}
          options={(['c25k', 'base', '5k', '10k'] as const).map((g) => { const I = GOAL_ICON[g]; return { value: g, title: CARDIO_GOAL_LABELS[g], desc: GOAL_DESC[g], icon: <I /> }; })} />
        <div>
          <p className="lbl">Type</p>
          <Segmented label="Cardio type" value={v.modality} onChange={(modality) => set({ modality })}
            options={(['run', 'incline-walk', 'cycle'] as const).map((m) => ({ value: m, label: <>{m === 'cycle' ? <Bike size={16} aria-hidden /> : m === 'incline-walk' ? <Mountain size={16} aria-hidden /> : <Footprints size={16} aria-hidden />}{MODALITY_LABEL[m]}</>, aria: MODALITY_LABEL[m], disabled: runningOnly && m !== 'run' }))} />
          {runningOnly && <p className="muted small mt8">{CARDIO_GOAL_LABELS[v.goal]} is a running goal. Pick Build a base for incline walking or cycling.</p>}
        </div>
        <div>
          <p className="lbl">Sessions a week</p>
          <Segmented label="Sessions a week" value={v.sessionsPerWeek} onChange={(n) => set({ sessionsPerWeek: n })}
            options={Array.from({ length: MAX_RUNS_PER_WEEK }, (_, i) => ({ value: i + 1, label: String(i + 1), aria: `${i + 1} session${i ? 's' : ''} a week`, disabled: (v.goal === '5k' || v.goal === '10k') && i === 0 }))} />
          <p className="muted small mt8">{v.goal === 'c25k' ? 'Couch-to-5K plans 3 runs a week; you can do them over more days.' : 'Your time for cardio is set here: more sessions, a bigger share of your week.'}</p>
        </div>
        <div>
          <p className="lbl">Days</p>
          <div className="pill-row" role="group" aria-label="Cardio days">
            {ORDER.map((d) => (
              <Chip key={d} pressed={v.days.includes(d)} disabled={!v.days.includes(d) && v.days.length >= v.sessionsPerWeek}
                onClick={() => set({ days: v.days.includes(d) ? v.days.filter((x) => x !== d) : [...v.days, d] })}>{WEEKDAY_SHORT[d]}</Chip>
            ))}
          </div>
          <p className="muted small mt8">Pick up to {v.sessionsPerWeek}. Days you leave open are placed around your lifting, with hard sessions away from heavy leg days.</p>
        </div>
        <p className="muted small">{MODALITY_NOUN[v.modality]}s are planned by time and effort (RPE), with no pace targets.</p>
      </div>
    </Sheet>
  );
}
