import { useState } from 'react';
import { peakWeek, planRationale } from '../engine';
import type { DayFocus, Mesocycle } from '../engine';
import { Card, Segmented } from './components';
import { VolumeBars, muscleName } from './charts/VolumeBars';
import { goalBlend, MODEL_PLAIN } from './copy';
import { PlanCheck } from './PlanCheck';

const FOCUS: Record<DayFocus, string> = { full: 'Full body', upper: 'Upper body', lower: 'Lower body' };

/** "Weekly volume per muscle": planned sets vs the target band, and why some muscles differ. */
export function WeeklyVolume({ meso, title = 'Weekly volume per muscle', current = 1 }: { meso: Mesocycle; title?: string; current?: number }) {
  const peak = peakWeek(meso);
  const [week, setWeek] = useState(current);
  const options = [...new Set([1, current, peak])].filter((w) => w >= 1 && w <= meso.weeks).sort((a, b) => a - b)
    .map((w) => ({ value: w, label: w === peak && peak > 1 ? `Peak (week ${w})` : w === current && w > 1 ? `This week (${w})` : `Week ${w}` }));
  const r = planRationale(meso, week);
  const marks = Object.fromEntries((meso.priorities ?? []).map((g) => [g, 'Priority']));
  return (
    <Card className="stack" data-testid="weekly-volume">
      <h3>{title}</h3>
      {options.length > 1 && <Segmented label="Show week" value={week} onChange={setWeek} options={options} />}
      <p className="muted small">Hard sets planned in week {week}. Green band: {r.band[0]}–{r.band[1]} sets a week for your goals. ½ set = muscle worked secondarily.</p>
      <VolumeBars data={r.volume} target={r.band} marks={marks} />
      {r.emphasis.length > 0 && (
        <ul className="list small" aria-label="Why some muscles differ">
          {r.emphasis.map((e) => <li key={e.group} style={{ padding: '6px 0' }}><b>{muscleName(e.group)}:</b> <span className="muted">{e.why}</span></li>)}
        </ul>
      )}
    </Card>
  );
}

/** Final onboarding step (spec 3.1): goals -> split, volume vs target, priorities, progression, deload. */
export function PlanExplained({ meso }: { meso: Mesocycle }) {
  const r = planRationale(meso);
  const counts = r.days.reduce<Record<string, number>>((a, d) => ({ ...a, [d]: (a[d] ?? 0) + 1 }), {});
  const split = Object.entries(counts).map(([d, n]) => `${n} ${FOCUS[d as DayFocus].toLowerCase()} day${n > 1 ? 's' : ''}`).join(', ');
  return (
    <section className="stack" data-testid="plan-explained">
      <h1>Your plan explained</h1>
      <Card className="stack">
        <h3>Goals to split</h3>
        <p className="muted">Your goals ({goalBlend(meso.goals)}) set the rep ranges and weekly sets. With {r.days.length} days a week you get {split}. Style: {MODEL_PLAIN[meso.model]}.</p>
        <ol className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
          {r.days.map((d, i) => <li key={i}>Day {i + 1}: {FOCUS[d]}</li>)}
        </ol>
      </Card>
      <WeeklyVolume meso={meso} />
      <PlanCheck />
      <Card className="stack">
        <h3>How it progresses</h3>
        <p className="muted">
          When you make all your reps with reps to spare, the weight goes up next time: never more than 5% (upper body) or 7.5% (lower body) in one session.
          If your next weight step is bigger than that, the weight holds and you add reps first.
          Tell us honestly how many reps you had left; the plan learns from it.
        </p>
      </Card>
      <Card className="stack">
        <h3>Recovery</h3>
        <p className="muted">
          {r.deloadWeek ? `Week ${r.deloadWeek} of ${r.weeks} is a deload: half the sets and a bit lighter so you recover.` : `This ${r.weeks}-week cycle has no deload week.`}
          {r.rampWeek ? ` Sets rise from week ${r.rampWeek}.` : ''} Then a short review sets up your next cycle.
        </p>
      </Card>
    </section>
  );
}
