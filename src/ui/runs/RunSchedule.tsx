import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { liftWeek, MAX_RUNS_PER_WEEK, monFirst, normaliseRunPlan, resolveRunDays, runNudges, suggestRunDays, WEEKDAY_LONG, WEEKDAY_SHORT } from '../../engine';
import type { RunPlan } from '../../engine';
import { saveRunPlan } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Chip, Notice, Segmented, Sheet, useToast } from '../components';
import type { RunPlanState } from './useRunPlan';

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const list = (days: number[]) => [...days].sort((a, b) => monFirst(a) - monFirst(b)).map((d) => WEEKDAY_SHORT[d]).join(', ');

/** The gentle suggestion text for a run the day before a heavy lower-body session. */
export function nudgeText(n: { day: number; heavyDay: number; moveTo: number | null }) {
  return `${WEEKDAY_LONG[n.day]}'s run is the day before ${WEEKDAY_LONG[n.heavyDay]}'s heavy leg session.${n.moveTo !== null ? ` ${WEEKDAY_LONG[n.moveTo]} might suit it better.` : ''} Your call.`;
}

/** Edit sessions per week and the cardio weekdays. Lifting days are not edited here (they are a plan setting). */
export function RunScheduleSheet({ state, onClose, onSaved }: { state: RunPlanState; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [plan, setPlan] = useState<RunPlan>(state.plan);
  const liftDays = plan.liftDays.length ? plan.liftDays : state.liftDays;
  const lifts = liftWeek(state.sessions, liftDays);
  const days = resolveRunDays(plan, lifts);
  const nudges = runNudges(days, lifts);
  const full = plan.runDays.length >= plan.runsPerWeek;
  const toggle = (key: 'runDays' | 'liftDays', d: number) => setPlan((p) => {
    const has = p[key].includes(d);
    return normaliseRunPlan({ ...p, [key]: has ? p[key].filter((x) => x !== d) : [...p[key], d] });
  });

  async function save() {
    await saveRunPlan(db, plan, new Date().toISOString());
    toast({ message: 'Cardio schedule saved' });
    onSaved();
  }

  return (
    <Sheet title="Cardio schedule" onClose={onClose} actions={<Button variant="primary" block onClick={save}>Save schedule</Button>}>
      <div className="stack">
        <div>
          <p className="lbl">Sessions a week</p>
          <Segmented label="Sessions a week" value={plan.runsPerWeek} onChange={(n) => setPlan((p) => normaliseRunPlan({ ...p, runsPerWeek: n }))}
            options={Array.from({ length: MAX_RUNS_PER_WEEK }, (_, i) => ({ value: i + 1, label: String(i + 1), aria: `${i + 1} session${i ? 's' : ''} a week` }))} />
        </div>
        <div>
          <p className="lbl">Cardio days</p>
          <div className="pill-row" role="group" aria-label="Cardio days">
            {ORDER.map((d) => <Chip key={d} pressed={plan.runDays.includes(d)} disabled={full && !plan.runDays.includes(d)} onClick={() => toggle('runDays', d)}>{WEEKDAY_SHORT[d]}</Chip>)}
          </div>
          <p className="muted small mt8" data-testid="run-days-summary">
            {plan.runDays.length >= plan.runsPerWeek ? `Running ${list(days)}.` : `Pick up to ${plan.runsPerWeek}. Days you leave open are suggested: ${list(days)}.`}
          </p>
          <Button variant="ghost" size="sm" icon={<Sparkles size={18} aria-hidden />} onClick={() => setPlan((p) => normaliseRunPlan({ ...p, runDays: suggestRunDays(p.runsPerWeek, lifts) }))}>Suggest the best days</Button>
        </div>
        <p className="muted small" data-testid="lift-days-note">Lifting days: {list(liftDays)}{plan.liftDays.length ? '' : ' (assumed)'}. Change them in Settings, Training.</p>
        {nudges.map((n) => <Notice key={n.day} tone="light" title="A gentle suggestion">{nudgeText(n)}</Notice>)}
      </div>
    </Sheet>
  );
}

