import { monFirst, normaliseRunPlan, WEEKDAY_SHORT } from '../engine';
import { saveRunPlan } from '../data/app';
import { db } from '../data/instance';
import { Chip, useToast } from './components';
import { useRunPlan } from './runs/useRunPlan';

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const list = (days: number[]) => [...days].sort((a, b) => monFirst(a) - monFirst(b)).map((d) => WEEKDAY_SHORT[d]).join(', ');

/** The weekdays you lift on. The one place they are set; the week calendar places cardio around them. Saved on the run schedule. */
export function LiftDays({ onSaved }: { onSaved?: () => void }) {
  const toast = useToast();
  const { state, reload } = useRunPlan();
  if (!state) return null;
  const days = state.liftDays;
  async function toggle(d: number) {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    await saveRunPlan(db, normaliseRunPlan({ ...state!.plan, liftDays: next }), new Date().toISOString());
    toast({ message: 'Lifting days saved' });
    await reload();
    onSaved?.();
  }
  return (
    <div data-testid="lift-days">
      <p className="muted mt8">Which days you lift. Cardio is placed around them{state.liftDaysAssumed ? `; until you choose, we assume ${list(days)}` : ''}.</p>
      <div className="pill-row mt8" role="group" aria-label="Lifting days">
        {ORDER.map((d) => <Chip key={d} pressed={days.includes(d)} onClick={() => toggle(d)}>{WEEKDAY_SHORT[d]}</Chip>)}
      </div>
    </div>
  );
}
