import { useEffect, useState } from 'react';
import { CheckCircle2, Trophy } from 'lucide-react';
import { getExercise } from '../../engine';
import type { MuscleGroup, NextStep } from '../../engine';
import { COUNTS_EDIT_MS, getActiveMeso, getAllLogs, getProfile, latestRankUps, getLogs, nextPlannedSession, setAdhocCounts, weekSetsNow } from '../../data/app';
import { nextStepCopy } from '../copy';
import type { PR, RankUp } from '../../data/app';
import { db } from '../../data/instance';
import { Badge, Button, CadenceRing, Card, cycleRing, Segmented } from '../components';
import { MUSCLE_LABEL } from '../copy';
import { RANK_LABEL, RANKED_LIFT_LABEL, RankShield } from '../Ranks';
import { sessionName } from '../dayName';
import { localDay } from '../util';
import { useStoredInAccount } from '../account/storedIn';
import { useUnits } from '../util';

export interface SummaryData {
  minutes: number;
  sets: number;
  planned: number;
  prs: PR[];
  /** One line per exercise with sets not logged or short of the target reps. */
  below: string[];
  /** Logged sets under the target reps. */
  short: number;
  /** One "Next time" step per exercise logged. */
  next?: NextStep[];
  lightDay: boolean;
  deload: boolean;
  /** A Quick workout: its log, what it counts as, when it was saved and the muscles it worked. */
  adhoc?: { logId: string; counts: 'instead' | 'extra'; at: string; muscles: MuscleGroup[] };
}

const COUNTS_LABEL = { instead: "Counted as today's session", extra: 'Counted as an extra' } as const;

/** Done screen extras for a Quick workout: what it counted as (changeable for 10 minutes), this week's sets, next up. */
function QuickDone({ adhoc }: { adhoc: NonNullable<SummaryData['adhoc']> }) {
  const [counts, setCounts] = useState(adhoc.counts);
  const [week, setWeek] = useState<Record<MuscleGroup, number> | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const editable = Date.now() - Date.parse(adhoc.at) < COUNTS_EDIT_MS;
  useEffect(() => {
    weekSetsNow(db, localDay(new Date())).then(setWeek).catch(() => undefined);
    getActiveMeso(db).then(async (m) => {
      const s = m ? nextPlannedSession(m, await getLogs(db, m.id)) : null;
      setNext(s ? `Day ${s.day} · ${sessionName(s)}` : null);
    }).catch(() => undefined);
  }, [counts]);
  return (
    <Card className="mt16 stack" data-testid="quick-done">
      <Badge tone="go" icon={<CheckCircle2 size={14} aria-hidden />}>{COUNTS_LABEL[counts]}</Badge>
      {editable && (
        <Segmented label="Counts as" value={counts} options={[{ value: 'instead', label: "Today's session" }, { value: 'extra', label: 'An extra' }]}
          onChange={async (c) => { if (await setAdhocCounts(db, adhoc.logId, c, new Date().toISOString())) setCounts(c); }} />
      )}
      {week && adhoc.muscles.length > 0 && (
        <ul className="list" aria-label="Sets this week">
          {adhoc.muscles.map((g) => <li key={g} className="row num" style={{ minHeight: 40 }}><span className="grow">{MUSCLE_LABEL[g]}</span><b>{Math.round(week[g] ?? 0)} sets this week</b></li>)}
        </ul>
      )}
      {next && <p className="muted num">Next up: {next}</p>}
    </Card>
  );
}

/** The cycle ring with what is left. Only the gold this session earned moves, once: this week's arc, or the join that closes the week. */
function CycleDone() {
  const [ring, setRing] = useState<(ReturnType<typeof cycleRing> & { flow?: { week: number; from: number } }) | null>(null);
  useEffect(() => {
    getActiveMeso(db).then(async (m) => {
      if (!m) return;
      const logs = await getLogs(db, m.id);
      const last = logs.reduce<(typeof logs)[number] | undefined>((a, l) => (!a || l.updatedAt > a.updatedAt ? l : a), undefined);
      const week = m.sessions.find((s) => s.id === last?.plannedSessionId)?.week;
      setRing({ ...cycleRing(m, logs), flow: week ? { week, from: cycleRing(m, logs.filter((l) => l !== last)).part } : undefined });
    }).catch(() => undefined);
  }, []);
  if (!ring) return null;
  const { leftThisWeek: week, doneCount, total } = ring;
  const left = total - doneCount;
  // `nowWeek` is the first unfinished week, so a week with nothing logged means the last one was just completed.
  const title = left === 0 ? 'Cycle complete' : ring.part === 0 ? 'Week complete' : `${week} session${week > 1 ? 's' : ''} left this week`;
  return (
    <Card hero className="mt12 ring-hero" data-testid="cycle-done">
      <CadenceRing states={ring.states} part={ring.part} joins={ring.joins} flow={ring.flow} draw={false} size={224} stroke={27} center={doneCount} sub={`of ${total} sessions`} label={ring.label} />
      <h2>{title}</h2>
      {left > 0 && <p className="muted num">{left} left in this cycle</p>}
    </Card>
  );
}

/** Ranks this session reached. Nothing when there are none, or when ranks are not set up. */
function RankUps() {
  const [ups, setUps] = useState<RankUp[]>([]);
  useEffect(() => {
    Promise.all([getAllLogs(db), getProfile(db)]).then(([logs, profile]) => setUps(latestRankUps(logs, profile))).catch(() => undefined);
  }, []);
  if (!ups.length) return null;
  return (
    <section className="stack mt16" data-testid="rank-ups">
      <h3>Rank up</h3>
      {ups.map((r) => (
        <Card key={r.lift} className="row">
          <RankShield rank={r.rank} size={44} />
          <p className="grow"><b>{r.lift === 'overall' ? `You are now ${RANK_LABEL[r.rank]} overall` : `${RANKED_LIFT_LABEL[r.lift]} is now ${RANK_LABEL[r.rank]}`}</b></p>
        </Card>
      ))}
    </section>
  );
}

/** Session summary (spec 3.3): duration, sets, PR cards, next time's weights first, then time, sets and one line for what was missed. */
export function Summary({ data, onDone }: { data: SummaryData; onDone: () => void }) {
  const u = useUnits();
  const inAccount = useStoredInAccount();
  const missed = Math.max(0, data.planned - data.sets);
  return (
    <main className="app with-footer">
      <p className="eyebrow">Session saved</p>
      <h1>{data.adhoc ? 'Quick workout done' : 'Session done'}</h1>
      {!data.adhoc && <CycleDone />}
      {data.adhoc && <QuickDone adhoc={data.adhoc} />}
      <RankUps />
      {data.prs.length > 0 && (
        <section className="stack mt16">
          <h3>New bests</h3>
          {data.prs.map((p) => (
            <Card key={p.exerciseId + p.kind} className="row" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <Trophy color="var(--go)" aria-hidden />
              <div className="grow">
                <Badge tone="go">New best!</Badge>
                <p className="mt8"><b>{getExercise(p.exerciseId).name} {p.kind === 'e1rm' ? 'estimated max' : 'heaviest set'} {u.fmt(Math.round(p.value * 2) / 2)}</b></p>
                <p className="muted num">Was {u.fmt(Math.round(p.previous * 2) / 2)}</p>
              </div>
            </Card>
          ))}
        </section>
      )}
      {data.next && data.next.length > 0 && (
        <Card className="mt16">
          <h3>Next time</h3>
          <ul className="stack" style={{ margin: '8px 0 0', paddingLeft: 0, listStyle: 'none' }}>
            {data.next.map((n) => (
              <li key={n.exerciseId}><b>{getExercise(n.exerciseId).name}</b><br /><span className="muted num">{nextStepCopy(n, u.fmt)}</span></li>
            ))}
          </ul>
        </Card>
      )}
      <div className="row mt12" style={{ gap: 12 }}>
        <Card className="grow"><p className="eyebrow">Time</p><p className="display num">{data.minutes}<span className="muted"> min</span></p></Card>
        <Card className="grow"><p className="eyebrow">Sets</p><p className="display num">{data.sets}<span className="muted"> / {data.planned}</span></p></Card>
      </div>
      {data.below.length > 0 && (
        <details className="why-box mt12" data-testid="below-target">
          <summary>{[missed > 0 ? `${missed} set${missed > 1 ? 's' : ''} not logged` : '', data.short > 0 ? `${data.short} under the target reps` : ''].filter(Boolean).join(', ')}. The plan adjusts.</summary>
          <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>{data.below.map((b) => <li key={b}>{b}</li>)}</ul>
        </details>
      )}
      {(data.lightDay || data.deload) && <p className="muted mt16">{data.deload ? 'Deload session done: recovery is part of getting stronger.' : 'Light day done: the habit counts.'}</p>}
      <p className="row mt16 go-text"><CheckCircle2 aria-hidden />{inAccount ? 'Saved. It goes to your account by itself.' : 'Saved on this phone'}</p>
      <div className="footer"><div className="inner"><Button variant="primary" block onClick={onDone}>Done</Button></div></div>
    </main>
  );
}
