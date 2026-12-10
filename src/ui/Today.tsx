import { useEffect, useState } from 'react';
import { getExercise, isStalled, shouldReactiveDeload } from '../engine';
import type { LoggedSession, Mesocycle, PlannedSession, Prescription } from '../engine';
import { getActiveMeso, getLogs, nextPlannedSession, prescribeSession } from '../data/app';
import { db } from '../data/instance';
import type { Draft } from './Session';
import { kg } from './util';

const MODEL_LABEL = { lp: 'Beginner linear progression', dup: 'Undulating (heavy and moderate days)', block: 'Strength block' };

export function Today({ onStart, onReview }: { onStart: (d: Draft) => void; onReview: () => void }) {
  const [meso, setMeso] = useState<Mesocycle | null>(null);
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [rx, setRx] = useState<Prescription[]>([]);
  const [readiness, setReadiness] = useState(3);
  const [deloadNow, setDeloadNow] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const session: PlannedSession | null = meso ? nextPlannedSession(meso, logs) : null;
  const effective = session ? { ...session, deload: session.deload || deloadNow } : null;
  const lightDay = readiness <= 2 && !effective?.deload;

  useEffect(() => {
    (async () => {
      const m = await getActiveMeso(db);
      setMeso(m);
      if (m) {
        const l = await getLogs(db, m.id);
        setLogs(l);
        const lifts = await db.lifts.toArray();
        const stalled = lifts.filter((s) => isStalled(s, getExercise(s.exerciseId).main ? (s.track === 'novice' ? 'lp' : 'dup') : 'dp')).length;
        const recent = [...l].sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => x.readiness).filter((r): r is number => r !== undefined);
        const r = shouldReactiveDeload({ stalledLifts: stalled, recentReadiness: recent, painFlaggedExercises: lifts.filter((s) => s.painFlag).length });
        setSuggestion(m.model !== 'lp' ? r.reason : null);
      }
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (!effective) return;
    prescribeSession(db, effective, { lightDay, now: new Date().toISOString() }).then(setRx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, deloadNow, lightDay]);

  if (!loaded) return <main className="screen"><p className="muted">Loading…</p></main>;
  if (!meso) return <main className="screen"><p>No active plan.</p></main>;

  const doneCount = new Set(logs.map((l) => l.plannedSessionId)).size;

  return (
    <main className="screen">
      <p className="eyebrow">Cycle {meso.index} · {MODEL_LABEL[meso.model]}{meso.blockPhase ? ` (${meso.blockPhase})` : ''}</p>
      <div className="progress" aria-label={`${doneCount} of ${meso.sessions.length} sessions done`}>
        <div style={{ width: `${(doneCount / meso.sessions.length) * 100}%` }} />
      </div>
      <p className="muted">{doneCount} of {meso.sessions.length} sessions done</p>

      {!session ? (
        <section className="card">
          <h1>Cycle complete</h1>
          <p>Nice work. Review how it went and get your next cycle.</p>
          <button className="primary" onClick={onReview}>Review cycle</button>
        </section>
      ) : (
        <section>
          <h1>Week {session.week}, day {session.day}{effective?.deload ? ' · Deload' : ''}</h1>
          {suggestion && !session.deload && (
            <div className="card warn">
              <p>Consider a lighter week: {suggestion.toLowerCase()}.</p>
              <label className="check"><input type="checkbox" checked={deloadNow} onChange={(e) => setDeloadNow(e.target.checked)} /><span>Make this a deload session</span></label>
            </div>
          )}
          <label className="field">
            <span>How do you feel today? <b>{readiness}/5</b></span>
            <input type="range" min={1} max={5} value={readiness} onChange={(e) => setReadiness(Number(e.target.value))} />
          </label>
          {lightDay && <p className="card">Low readiness: today is a lighter day (one set fewer, a little further from failure).</p>}
          <ul className="list">
            {rx.map((p) => (
              <li key={p.exerciseId}>
                <b>{getExercise(p.exerciseId).name}</b>
                <span>{p.sets} × {p.scheme === 'dp' ? `${p.repMin}–${p.repMax}` : p.reps} @ {kg(p.load)} · RIR {p.targetRir}</span>
              </li>
            ))}
          </ul>
          <button className="primary" disabled={!rx.length} onClick={() => onStart({ mesoId: meso.id, session: effective!, prescriptions: rx, readiness, entries: [] })}>
            Start session
          </button>
          <button className="link" onClick={onReview}>End this cycle early and review</button>
        </section>
      )}
    </main>
  );
}
