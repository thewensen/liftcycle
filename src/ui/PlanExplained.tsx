import { useState } from 'react';
import { peakWeek, planRationale, unplannedMuscles } from '../engine';
import type { DayFocus, Mesocycle } from '../engine';
import { Badge, Card, InfoButton, Segmented } from './components';
import { VolumeBars, muscleName } from './charts/VolumeBars';
import { goalBlend, MODEL_PLAIN, PLAN_INFO } from './copy';
import { PlanCheck } from './PlanCheck';

const FOCUS: Record<DayFocus, string> = { full: 'Full body', upper: 'Upper body', lower: 'Lower body' };

/** "Weekly volume per muscle": planned sets vs the target band. The caption and why some muscles differ sit behind (i). */
export function WeeklyVolume({ meso, title = 'Weekly volume per muscle', current = 1 }: { meso: Mesocycle; title?: string; current?: number }) {
  const peak = peakWeek(meso);
  const [week, setWeek] = useState(current);
  const options = [...new Set([1, current, peak])].filter((w) => w >= 1 && w <= meso.weeks).sort((a, b) => a - b)
    .map((w) => ({ value: w, label: w === peak && peak > 1 ? `Peak (week ${w})` : w === current && w > 1 ? `This week (${w})` : `Week ${w}` }));
  const r = planRationale(meso, week);
  const marks = Object.fromEntries((meso.priorities ?? []).map((g) => [g, 'Priority']));
  return (
    <Card className="stack" data-testid="weekly-volume">
      <div className="row between">
        <h3>{title}</h3>
        <InfoButton about="weekly volume" title="Weekly volume" rows={[
          { label: `Target ${r.band[0]}–${r.band[1]} sets`, text: PLAN_INFO.volume },
          ...r.emphasis.map((e) => ({ label: muscleName(e.group), text: e.why })),
        ]} />
      </div>
      {options.length > 1 && <Segmented label="Show week" value={week} onChange={setWeek} options={options} />}
      <p className="muted small">Outlined band is your target.</p>
      <VolumeBars data={r.volume} target={r.band} marks={marks} unplanned={unplannedMuscles(meso)} />
    </Card>
  );
}

/** Final onboarding step (spec 3.1): goals -> split, volume vs target, plan check, progression, recovery as chips and tiles. */
export function PlanExplained({ meso }: { meso: Mesocycle }) {
  const r = planRationale(meso);
  const counts = r.days.reduce<Record<string, number>>((a, d) => ({ ...a, [d]: (a[d] ?? 0) + 1 }), {});
  return (
    <section className="stack" data-testid="plan-explained">
      <h1>Your plan explained</h1>
      <Card className="stack">
        <div className="row between">
          <h3>Goals to split</h3>
          <InfoButton about="your split" title="Your split" rows={[{ label: MODEL_PLAIN[meso.model], text: PLAN_INFO.goals }]} />
        </div>
        <div className="chip-row" style={{ marginTop: 0 }}>
          <Badge tone="accent">{goalBlend(meso.goals)}</Badge>
          <Badge>{r.days.length} days</Badge>
          {Object.entries(counts).map(([d, n]) => <Badge key={d}>{n} {FOCUS[d as DayFocus].split(' ')[0].toLowerCase()}</Badge>)}
        </div>
        <ol className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
          {r.days.map((d, i) => <li key={i}>Day {i + 1}: {FOCUS[d]}</li>)}
        </ol>
      </Card>
      <WeeklyVolume meso={meso} />
      <PlanCheck />
      <Card className="stack">
        <div className="row between">
          <h3>How it progresses</h3>
          <InfoButton about="how it progresses" title="How it progresses" rows={[{ label: 'Your reps left', text: PLAN_INFO.progress }]} />
        </div>
        <div className="stat-tiles">
          <div className="stat-tile"><b>+5%</b><span>upper max</span></div>
          <div className="stat-tile"><b>+7.5%</b><span>lower max</span></div>
          <div className="stat-tile"><b>Reps</b><span>then weight</span></div>
        </div>
      </Card>
      <Card className="stack">
        <div className="row between">
          <h3>Recovery</h3>
          <InfoButton about="recovery" title="Recovery" rows={[{ label: 'Deload and review', text: PLAN_INFO.deload }, { label: 'Rising sets', text: PLAN_INFO.recovery }]} />
        </div>
        <div className="chip-row" style={{ marginTop: 0 }}>
          {r.deloadWeek ? <Badge tone="light">Deload wk {r.deloadWeek}</Badge> : <Badge>No deload</Badge>}
          {r.rampWeek ? <Badge>Sets rise from wk {r.rampWeek}</Badge> : null}
          <Badge>Review after wk {r.weeks}</Badge>
        </div>
      </Card>
    </section>
  );
}
