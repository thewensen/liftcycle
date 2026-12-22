import { useState } from 'react';
import { Footprints } from 'lucide-react';
import { runStats } from '../../engine';
import type { RunLog, RunProgramRef } from '../../engine';
import { CadenceRing, Card } from '../components';
import { RunBars } from '../charts/RunBars';
import { fmtShort, localDay } from '../util';
import { minsText } from './RunForms';
import { programRing } from './Runs';

const km = (v: number) => `${v.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km`;

/** Progress for cardio: weekly time and distance (every modality), longest continuous run, Couch-to-5K progress. Separate from every lifting chart. */
export function RunProgress({ runs, next, today }: { runs: RunLog[]; next: RunProgramRef; today?: string }) {
  const [table, setTable] = useState(false);
  const s = runStats(runs, localDay, today ?? localDay(new Date()), 8);
  const week = s.weeks[s.weeks.length - 1];
  const ring = programRing(runs, next);
  return (
    <section className="mt24" aria-label="Cardio progress" data-testid="run-progress">
      <h3 className="row" style={{ gap: 8 }}><Footprints size={20} aria-hidden />Cardio</h3>
      <Card className="mt8">
        <div className="hero-row">
          <CadenceRing states={ring.states} part={ring.part} joins={ring.joins} size={96} stroke={10} center={next.week} label={ring.label} />
          <div className="grow">
            <p className="eyebrow">Couch-to-5K</p>
            <h3 className="num" data-testid="c25k-progress">{s.program.completed} of {s.program.total} weeks done</h3>
            <p className="muted small num">Next: week {next.week}, run {next.run}</p>
          </div>
        </div>
        <div className="stat-grid mt12">
          <div className="stat"><span className="muted small">This week</span><b className="num" data-testid="run-week-time">{week.secs ? minsText(week.secs) : '0 min'}</b><span className="muted small num">{week.sessions} session{week.sessions === 1 ? '' : 's'}{week.km > 0 ? ` · ${km(week.km)}` : ''}</span></div>
          <div className="stat"><span className="muted small">Longest continuous run</span><b className="num" data-testid="run-longest">{s.longest ? minsText(s.longest.secs) : 'None yet'}</b><span className="muted small num">{s.longest ? fmtShort(s.longest.date) : ' '}</span></div>
          <div className="stat"><span className="muted small">All cardio</span><b className="num">{s.totalSessions}</b><span className="muted small num">{minsText(s.totalSecs)}</span></div>
          <div className="stat"><span className="muted small">Distance</span><b className="num">{s.totalKm > 0 ? km(s.totalKm) : 'Not logged'}</b><span className="muted small">{s.totalKm > 0 ? 'where you logged it' : ' '}</span></div>
        </div>
      </Card>
      <Card className="mt12">
        <h3>Weekly cardio time</h3>
        {table ? (
          <table className="data-table num mt8"><thead><tr><th>Week of</th><th>Sessions</th><th>Time</th><th>Distance</th></tr></thead>
            <tbody>{s.weeks.map((w) => <tr key={w.start}><td>{fmtShort(`${w.start}T12:00:00`)}</td><td>{w.sessions}</td><td>{minsText(w.secs)}</td><td>{w.km > 0 ? km(w.km) : '-'}</td></tr>)}</tbody></table>
        ) : <RunBars weeks={s.weeks} ariaLabel={`Cardio time by week for the last ${s.weeks.length} weeks: ${s.weeks.map((w) => `${Math.round(w.secs / 60)} minutes`).join(', ')}`} />}
        <button type="button" className="link" onClick={() => setTable(!table)}>{table ? 'Show as chart' : 'Show as table'}</button>
        <p className="muted small">Cardio is kept apart from your lifting. It doesn't count towards weekly sets or balance.</p>
      </Card>
    </section>
  );
}
