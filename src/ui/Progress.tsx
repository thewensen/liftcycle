import { useEffect, useState } from 'react';
import { usePlanVersion } from './usePlanVersion';
import { LineChart as LineIcon, Trash2 } from 'lucide-react';
import { ALL_GROUPS, weekVolume, estimate1RM, getExercise, repPrs, liftWeeklyVolume, isMainLift, isStalled, MAIN_LIFTS } from '../engine';
import type { LiftState, LoggedSession, Mesocycle } from '../engine';
import { bestE1rm, exerciseName, deleteLog, getActiveMeso, getAllLogs, getProfile, restoreLog, setsTarget, weeklySetsByMuscle } from '../data/app';
import type { StoredProfile } from '../data/backup';
import { db } from '../data/instance';
import { LineChart } from './charts/LineChart';
import { Radar } from './charts/Radar';
import { BodyHeatmap } from './charts/BodyHeatmap';
import { VolumeBars, muscleName } from './charts/VolumeBars';
import { Badge, Button, Card, EmptyState, Notice, Segmented, Sheet, Skeleton, useToast } from './components';
import { fmtShort, useUnits } from './util';
import { CardioHistory, useCardioLog } from './runs/CardioLog';
import { RunProgress } from './runs/RunProgress';
import { listRuns, nextRun } from '../data/app';
import type { RunLog, RunProgramRef } from '../engine';

const SHORT: Record<string, string> = { squat: 'Squat', bench: 'Bench', deadlift: 'Deadlift', ohp: 'OHP', row: 'Row' };
const DAY = 86400000;

/** Progress (spec 3.6, mockup progress.html). */
export function Progress({ onGoToday, sub }: { onGoToday: () => void; sub?: string }) {
  const u = useUnits();
  const toast = useToast();
  const [lifts, setLifts] = useState<LiftState[] | null>(null);
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [mesos, setMesos] = useState<Mesocycle[]>([]);
  const [profile, setProfile] = useState<StoredProfile | null>(null);
  const [active, setActive] = useState<Mesocycle | null>(null);
  const [lift, setLift] = useState<string | null>(null);
  const [range, setRange] = useState<'week' | 'avg4'>('week');
  const [tables, setTables] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<LoggedSession | null>(null);
  const [runs, setRuns] = useState<RunLog[]>([]);
  const [nextR, setNextR] = useState<RunProgramRef>({ program: 'c25k', week: 1, run: 1 });
  const [pick, setPick] = useState<'strength' | 'cardio' | null>(sub === 'cardio' ? 'cardio' : null);
  const [allHistory, setAllHistory] = useState(false);

  async function load() {
    const [l, g, m, p, a] = await Promise.all([db.lifts.toArray(), getAllLogs(db), db.mesocycles.toArray(), getProfile(db), getActiveMeso(db)]);
    setLifts(l); setLogs(g); setMesos(m); setProfile(p); setActive(a);
    setRuns(await listRuns(db)); setNextR(await nextRun(db));
  }
  const version = usePlanVersion();
  useEffect(() => { load(); }, [version]);
  const cardioLog = useCardioLog(runs, nextR, load);

  if (!lifts) return <main className="app"><h1>Progress</h1><Skeleton blocks={[48, 220, 260]} /></main>;
  // A cardio-only user lands on Cardio; everyone else on Strength. Either can be switched.
  const track = pick ?? (!logs.length && runs.length ? 'cardio' : 'strength');
  const switcher = (
    <div className="mt12"><Segmented label="Track" value={track} onChange={setPick}
      options={[{ value: 'strength' as const, label: 'Strength' }, { value: 'cardio' as const, label: 'Cardio' }]} /></div>
  );
  if (track === 'cardio') {
    return (
      <main className="app">
        <h1>Progress</h1>
        {switcher}
        {runs.length > 0 ? <RunProgress runs={runs} next={nextR} /> : (
          <EmptyState icon={<LineIcon aria-hidden />} title="No cardio logged yet" help="Log a run, walk or ride from the Plan tab and it shows up here."
            action={<a className="btn primary" href="#/plan/cardio">Go to cardio</a>} />
        )}
        <section className="mt24" aria-label="Cardio history">
          <h3>History</h3>
          <CardioHistory runs={runs} onOpen={cardioLog.openExisting} />
        </section>
        {cardioLog.node}
      </main>
    );
  }
  if (!logs.length) {
    return <main className="app"><h1>Progress</h1>{switcher}<EmptyState icon={<LineIcon aria-hidden />} title="Log your first session to see progress here" action={<Button variant="primary" onClick={onGoToday}>Go to Today</Button>} /></main>;
  }

  const trained = lifts.filter((l) => l.e1rmHistory.length > 0 && (isMainLift(l.exerciseId) || (MAIN_LIFTS as readonly string[]).includes(l.exerciseId)));
  const cur = trained.find((l) => l.exerciseId === lift) ?? trained[0];
  const toggle = (k: string) => setTables({ ...tables, [k]: !tables[k] });

  // e1RM series with the source set for each point
  const points = (cur?.e1rmHistory ?? []).map((h) => {
    const log = logs.find((l) => l.date === h.date);
    const sets = log?.sets.filter((s) => s.exerciseId === cur!.exerciseId && !s.warmup) ?? [];
    const best = sets.reduce<(typeof sets)[number] | null>((b, s) => ((estimate1RM(s.load, s.reps, s.rir ?? 2) ?? 0) > (b ? estimate1RM(b.load, b.reps, b.rir ?? 2) ?? 0 : 0) ? s : b), null);
    return { date: h.date, value: Math.round(h.value * 2) / 2, note: best ? `from ${u.num(best.load)} × ${best.reps}${best.rir !== undefined ? `, ${best.rir} left` : ''}` : undefined };
  });
  const sessionsById = new Map(mesos.flatMap((m) => m.sessions.map((s) => [s.id, s])));
  const bands = logs.filter((l) => sessionsById.get(l.plannedSessionId)?.deload).map((l) => [l.date, new Date(Date.parse(l.date) + DAY).toISOString()] as [string, string]);
  const change = points.length > 1 ? points[points.length - 1].value - points[0].value : 0;
  const weeksSpan = points.length > 1 ? Math.max(1, Math.round((Date.parse(points[points.length - 1].date) - Date.parse(points[0].date)) / (7 * DAY))) : 0;
  const rough = cur?.track === 'novice';
  const stalled = cur && isStalled(cur, cur.track === 'novice' ? 'lp' : 'dup');

  // Anchor to the latest session so a break from training doesn't blank the chart.
  const endMs = Date.parse(logs[logs.length - 1].date) + DAY;
  const end = new Date(endMs).toISOString();
  const vol = weeklySetsByMuscle(logs, new Date(endMs - (range === 'week' ? 7 : 28) * DAY).toISOString(), end);
  const goals = profile?.goals ?? { hyp: 1, str: 0, fit: 0, fat: 0 };
  const target = setsTarget(goals);
  // Muscles the active plan gives no sets (e.g. calves on some templates): shown as "not in this plan", not as a miss.
  const planVol = active ? weekVolume(active, 1) : null;
  const unplanned = planVol ? ALL_GROUPS.filter((g) => !planVol[g]) : [];

  // Retention for lean-out goals
  const retention = goals.fat > 0 && active ? Object.entries(active.startE1rm).map(([id, start]) => (lifts.find((l) => l.exerciseId === id)?.e1rm ?? start) / start) : [];
  const kept = retention.length ? Math.round((retention.reduce((a, b) => a + b, 0) / retention.length) * 100) : null;

  // PRs: best estimated max per exercise
  const prs = [...new Set(logs.flatMap((l) => l.sets.filter((s) => !s.warmup).map((s) => s.exerciseId)))].map((id) => {
    let best = 0; let date = '';
    for (const l of logs) { const e = bestE1rm(l.sets.filter((s) => s.exerciseId === id)); if (e && e > best) { best = e; date = l.date; } }
    return { id, best, date };
  }).filter((p) => p.best > 0).sort((a, b) => b.best - a.best).slice(0, 8);

  async function remove(l: LoggedSession) {
    setOpen(null);
    const gone = await deleteLog(db, l.id, new Date().toISOString());
    await load();
    toast({ message: 'Session deleted', undo: async () => { if (gone) { await restoreLog(db, gone, new Date().toISOString()); load(); } } });
  }

  return (
    <main className="app">
      <h1>Progress</h1>
      {switcher}
      {kept !== null && <div className="mt8"><Notice tone={kept >= 95 ? 'go' : 'warn'} title={`Strength kept: ${kept}%`}>Compared with the start of this cycle.</Notice></div>}

      {trained.length > 0 && cur ? (
        <>
          <div className="mt12"><Segmented scroll label="Lift" value={cur.exerciseId} onChange={setLift}
            options={trained.map((l) => ({ value: l.exerciseId, label: SHORT[l.exerciseId] ?? getExercise(l.exerciseId).name }))} /></div>
          <Card className="mt12">
            <p className="eyebrow">Estimated max</p>
            <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
              <span className="display num">{u.fmt(points[points.length - 1].value)}</span>
              {change !== 0 && <Badge tone={change > 0 ? 'go' : 'warn'}>{change > 0 ? '+' : ''}{u.fmt(change)} · {weeksSpan} wk{weeksSpan === 1 ? '' : 's'}</Badge>}
              {rough && <Badge>rough</Badge>}
            </div>
            {tables.e1rm ? (
              <table className="data-table num mt8"><thead><tr><th>Date</th><th>Estimated max</th></tr></thead>
                <tbody>{points.map((p) => <tr key={p.date}><td>{fmtShort(p.date)}</td><td>{u.fmt(p.value)}</td></tr>)}</tbody></table>
            ) : (
              <LineChart points={points} bands={bands} rough={rough} fmt={u.fmt}
                label={`${getExercise(cur.exerciseId).name} estimated max ${points.length > 1 ? `went from ${u.fmt(points[0].value)} to ${u.fmt(points[points.length - 1].value)}` : `is ${u.fmt(points[0].value)}`}`} />
            )}
            {points.length < 3 && <p className="muted small">A trend needs about 3 sessions.</p>}
            <p className="muted mt8">Estimated from your sets. It's not a tested max.</p>
            <button type="button" className="link" onClick={() => toggle('e1rm')}>{tables.e1rm ? 'Show as chart' : 'Show as table'}</button>
          </Card>
          {(() => {
            const rp = repPrs(logs, cur.exerciseId).slice(0, 8);
            const wv = liftWeeklyVolume(logs, cur.exerciseId).slice(-6).reverse();
            return rp.length ? (
              <Card className="mt12">
                <p className="eyebrow">Best reps at each weight</p>
                <table className="data-table num mt8"><thead><tr><th>Weight</th><th>Best reps</th><th>When</th></tr></thead>
                  <tbody>{rp.map((r) => <tr key={r.load}><td>{u.fmt(r.load)}</td><td>{r.reps}</td><td>{fmtShort(r.date)}</td></tr>)}</tbody></table>
                <p className="eyebrow mt12">Recent weeks</p>
                <table className="data-table num mt8"><thead><tr><th>Week of</th><th>Sets</th><th>Total lifted</th></tr></thead>
                  <tbody>{wv.map((w) => <tr key={w.week}><td>{fmtShort(w.week)}</td><td>{w.sets}</td><td>{u.fmt(Math.round(w.tonnage))}</td></tr>)}</tbody></table>
              </Card>
            ) : null;
          })()}
          {stalled && <div className="mt12"><Notice tone="warn" title={`${SHORT[cur.exerciseId] ?? getExercise(cur.exerciseId).name} hasn't moved in a few weeks.`}>Your review will suggest a fix.</Notice></div>}
        </>
      ) : <p className="muted mt12">Your estimated max appears once a main lift has a few sessions.</p>}

      <Card className="mt12 stack">
        <div className="row between"><h3>Weekly sets per muscle</h3></div>
        <Segmented label="Period" value={range} onChange={setRange} options={[{ value: 'week', label: 'Latest week' }, { value: 'avg4', label: 'Last 4 weeks avg' }]} />
        <VolumeBars data={vol} target={target} unplanned={unplanned} />
        <p className="muted small">Green band: {target[0]}–{target[1]} sets a week for your goals.</p>
      </Card>

      <Card className="mt12">
        <h3>Body heatmap</h3>
        <p className="muted small">Red and amber muscles need more sets; green is on target, teal is above it ({range === 'week' ? 'latest week' : 'last 4 weeks avg'}).</p>
        <BodyHeatmap data={vol} target={target[0]} unplanned={unplanned} />
      </Card>

      <Card className="mt12">
        <h3>Balance</h3>
        {tables.radar ? (
          <ul className="list mt8">{Object.entries(vol).map(([g, v]) => <li key={g} className="row between" style={{ minHeight: 40 }}><span>{muscleName(g as never)}</span><span className="num">{Math.round((v / target[0]) * 100)}% of target</span></li>)}</ul>
        ) : <Radar data={vol} target={target[0]} />}
        <button type="button" className="link" onClick={() => toggle('radar')}>{tables.radar ? 'Show as chart' : 'Show as list'}</button>
      </Card>

      {prs.length > 0 && (
        <section className="mt24">
          <h3>Best estimated max</h3>
          <Card flush className="mt8"><ul className="list">{prs.map((p) => (
            <li key={p.id} className="list-row"><span className="grow">{getExercise(p.id).name}</span><span className="num"><b>{u.fmt(Math.round(p.best * 2) / 2)}</b> <span className="muted small">{fmtShort(p.date)}</span></span></li>
          ))}</ul></Card>
        </section>
      )}

      <section className="mt24">
        <h3>History</h3>
        <Card flush className="mt8"><ul className="list">{[...logs].reverse().slice(0, allHistory ? undefined : 10).map((l) => {
          const s = sessionsById.get(l.plannedSessionId);
          return (
            <li key={l.id}><button type="button" className="list-row" onClick={() => setOpen(l)}>
              <span className="grow">{fmtShort(l.date)}{s ? ` · Week ${s.week} day ${s.day}` : l.adhoc ? ' · Quick workout' : ''}</span>
              <span className="val num">{l.sets.filter((s) => !s.warmup).length} sets</span>
            </button></li>
          );
        })}</ul></Card>
        {logs.length > 10 && <button type="button" className="link" onClick={() => setAllHistory(!allHistory)}>{allHistory ? 'Show fewer' : `Show all ${logs.length}`}</button>}
      </section>

      {open && (
        <Sheet title={`Session ${fmtShort(open.date)}`} onClose={() => setOpen(null)}
          actions={<Button variant="danger-soft" block icon={<Trash2 size={20} aria-hidden />} onClick={() => remove(open)}>Delete session</Button>}>
          <ul className="list">{open.sets.map((s, i) => (
            <li key={i} className="row between num" style={{ minHeight: 40, ...(s.warmup ? { opacity: 0.75 } : {}) }}><span>{s.warmup ? 'Warm-up: ' : ''}{exerciseName(s.exerciseId)}</span><span className="muted">{s.load > 0 ? `${u.fmt(s.load)} × ${s.reps}` : `${s.reps} reps`}{s.rir !== undefined ? ` · ${s.rir} left` : ''}</span></li>
          ))}</ul>
        </Sheet>
      )}
    </main>
  );
}
