import { useState } from 'react';
import { CalendarClock, FastForward, RefreshCw, Repeat, Settings2 } from 'lucide-react';
import { nextRunDay, repeatWeekRef, WEEKDAY_SHORT } from '../../engine';
import { repeatRunWeek, saveRunPlan, skipRun } from '../../data/app';
import type { CardioWeek } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Skeleton, useToast } from '../components';
import { fmtDay } from '../util';
import { isC25k, programName } from './cardioCopy';
import { CardioSetupSheet, setupOf } from './CardioSetup';
import { programLabel } from './RunForms';
import { nudgeText, RunScheduleSheet } from './RunSchedule';
import { useRunPlan } from './useRunPlan';
import type { RunPlanState } from './useRunPlan';
import { useCardioWeek } from './WeekCalendar';

/** Program card: the cycle, where you are, and the setup and rebuild actions. */
function ProgramCard({ w, onChange, onRebuild }: { w: CardioWeek; onChange: () => void; onRebuild: () => void }) {
  const { cycle, rx, saved } = w.now;
  return (
    <Card aria-label="Cardio program" data-testid="cardio-program">
      <p className="eyebrow">Cardio program</p>
      <h3>{programName(cycle)}</h3>
      <p className="muted small num">{rx ? `Week ${rx.week} of ${cycle.weeks}` : 'Complete'} · {w.runPlan.runsPerWeek} session{w.runPlan.runsPerWeek > 1 ? 's' : ''} a week{cycle.rebuilds ? ` · rebuilt ${cycle.rebuilds}×` : ''}</p>
      <div className="row mt12" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Button size="sm" icon={<Settings2 size={18} aria-hidden />} onClick={onChange}>Change program</Button>
        {saved && <Button size="sm" icon={<RefreshCw size={18} aria-hidden />} onClick={onRebuild}>Rebuild cardio plan</Button>}
      </div>
      <p className="muted small mt8">Progress comes from your logged sessions, so a change or rebuild keeps them. Your lifting plan stays as it is.</p>
    </Card>
  );
}

/** Schedule, next day and the program controls: skip a run, repeat a week. */
function ScheduleCard({ ps, c25k, onEdit, onChanged }: { ps: RunPlanState; c25k: boolean; onEdit: () => void; onChanged: () => void }) {
  const toast = useToast();
  const when = nextRunDay({ today: ps.today, runDays: ps.runDays, runsPerWeek: ps.plan.runsPerWeek, runDates: ps.runDates });
  const repeatTo = repeatWeekRef(ps.next).week;
  const act = async (fn: typeof skipRun, done: (p: typeof ps.next) => string) => {
    const before = ps.plan;
    const ref = await fn(db, new Date().toISOString());
    onChanged();
    toast({ message: done(ref), undo: async () => { await saveRunPlan(db, before, new Date().toISOString()); onChanged(); } });
  };
  return (
    <Card aria-label="Cardio schedule" data-testid="run-schedule">
      <div className="row between">
        <h3>Cardio schedule</h3>
        <button type="button" className="link" onClick={onEdit} aria-label="Edit cardio schedule"><CalendarClock size={18} aria-hidden />Edit</button>
      </div>
      <p className="num mt8" data-testid="schedule-summary">{ps.plan.runsPerWeek} run{ps.plan.runsPerWeek > 1 ? 's' : ''} a week · {[...ps.runDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(', ')}</p>
      {when && <p className="muted small num">Next planned: {when.daysAway === 0 ? 'today' : fmtDay(when.date)}</p>}
      {ps.nudges.map((n) => <p key={n.day} className="muted small mt8" data-testid="run-nudge">{nudgeText(n)}</p>)}
      {c25k && (
        <>
          <div className="row mt12" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" icon={<FastForward size={18} aria-hidden />} onClick={() => act(skipRun, (r) => `Skipped. Next is ${programLabel(r)}.`)}>Skip this run</Button>
            <Button size="sm" icon={<Repeat size={18} aria-hidden />} onClick={() => act(repeatRunWeek, (r) => `Repeating week ${r.week}. Next is ${programLabel(r)}.`)}>Repeat week {repeatTo}</Button>
          </div>
          <p className="muted small mt8">Skip or repeat only changes where you are in the program.</p>
        </>
      )}
    </Card>
  );
}

/** Plan settings: the cardio program (change, rebuild) and its schedule (days, skip, repeat). The one home for both. */
export function CardioPlanSettings({ onChanged }: { onChanged?: () => void }) {
  const { state: w, reload: reloadWeek } = useCardioWeek();
  const { state: ps, reload: reloadPlan } = useRunPlan();
  const [setup, setSetup] = useState<'change' | 'rebuild' | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const refresh = () => { reloadPlan(); reloadWeek(); onChanged?.(); };
  if (!w) return <Skeleton blocks={[140, 140]} />;
  return (
    <div className="stack">
      <ProgramCard w={w} onChange={() => setSetup('change')} onRebuild={() => setSetup('rebuild')} />
      {ps && <ScheduleCard ps={ps} c25k={isC25k(w.now.cycle)} onEdit={() => setScheduling(true)} onChanged={refresh} />}
      {scheduling && ps && <RunScheduleSheet state={ps} onClose={() => setScheduling(false)} onSaved={() => { setScheduling(false); refresh(); }} />}
      {setup && (
        <CardioSetupSheet initial={setupOf(w.now.cycle, w.runPlan.runsPerWeek, w.runPlan.runDays)} current={w.now.saved ? w.now.cycle : null} rebuild={setup === 'rebuild'}
          onClose={() => setSetup(null)} onDone={() => { setSetup(null); refresh(); }} />
      )}
    </div>
  );
}
