import { useEffect, useState } from 'react';
import { AlertTriangle, CalendarCheck, Check, Feather, Play, Trophy } from 'lucide-react';
import { getExercise, isStalled, sessionWarmupMinutes, shouldReactiveDeload } from '../engine';
import type { EquipmentProfile } from '../engine';
import type { LoggedSession, Mesocycle, PlannedSession, Prescription } from '../engine';
import {
  DRAFT_KEY, getActiveMeso, getAllLogs, getLogs, getProfile, getSettings, lastLoads, loadEquipment, pickSession, prescribeSession, weekChoices,
} from '../data/app';
import type { StoredProfile } from '../data/backup';
import { getMeta, setMeta } from '../data/db';
import { db } from '../data/instance';
import { Badge, Button, Card, CadenceRing, Load, cycleRing, EmptyState, ExerciseInfoButton, Notice, OutgrownHint, Segmented, Sheet, Skeleton } from './components';
import { BackfillNotice, BackfillSheet, useBackfillOffer } from './BackfillSheet';
import { extraRepsNote, setsReps } from './copy';
import { newDraft } from './session/draft';
import type { Draft } from './session/draft';
import { daysAgo, useUnits } from './util';
import { NextRunCard } from './runs/Runs';
import type { RunDraft } from '../data/app';

const FACES = [
  { v: 1, label: 'Rough' }, { v: 2, label: 'Low' }, { v: 3, label: 'OK' }, { v: 4, label: 'Good' }, { v: 5, label: 'Great' },
];
const NUDGE_KEY = 'backupNudgeUntil';

/** Minutes estimate: about 2.5 min per working set, plus the warm-up (general warm-up when on, and ramp-up sets). */
const minutesFor = (rx: Prescription[], warmMinutes: number) => Math.round((warmMinutes + rx.reduce((a, p) => a + p.sets, 0) * 2.5) / 5) * 5;

/** Today (spec 3.2). */
export function Today({ draft, onStart, onReview, onChanged, onRun }: {
  draft: Draft | null; onStart: (d: Draft) => void; onReview: () => void; onChanged: () => void; onRun?: (d: RunDraft) => void;
}) {
  const u = useUnits();
  const [meso, setMeso] = useState<Mesocycle | null>(null);
  const [profile, setProfile] = useState<StoredProfile | null>(null);
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [last, setLast] = useState<Record<string, number>>({});
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [rx, setRx] = useState<Prescription[]>([]);
  const [readiness, setReadiness] = useState<number | null>(null);
  const [deloadNow, setDeloadNow] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [nudge, setNudge] = useState(false);
  const [warmEnv, setWarmEnv] = useState<{ eq: EquipmentProfile; general: boolean } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [backfill, setBackfill] = useState(false);
  const offer = useBackfillOffer([logs]);

  const session: PlannedSession | null = meso ? pickSession(meso, logs, chosenId) : null;
  const choices = meso ? weekChoices(meso, logs) : [];
  const effective = session ? { ...session, deload: session.deload || deloadNow } : null;
  const lightDay = readiness !== null && readiness <= 2 && !effective?.deload;

  async function load() {
    setError(false);
    try {
      const [m, p, all] = await Promise.all([getActiveMeso(db), getProfile(db), getAllLogs(db)]);
      setMeso(m);
      setProfile(p);
      setWarmEnv({ eq: await loadEquipment(db), general: (await getSettings(db)).generalWarmup });
      setLast(lastLoads(all));
      setLastDate(all.length ? all[all.length - 1].date : null);
      if (m) {
        const l = await getLogs(db, m.id);
        setLogs(l);
        const lifts = await db.lifts.toArray();
        const stalled = lifts.filter((s) => isStalled(s, getExercise(s.exerciseId).main ? (s.track === 'novice' ? 'lp' : 'dup') : 'dp')).length;
        const recent = [...l].sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => x.readiness).filter((r): r is number => r !== undefined);
        const r = shouldReactiveDeload({ stalledLifts: stalled, recentReadiness: recent, painFlaggedExercises: lifts.filter((s) => s.painFlag).length });
        setSuggestion(m.model !== 'lp' ? r.reason : null);
      }
      const lastBackup = await getMeta<string>(db, 'lastBackupAt');
      const until = await getMeta<string>(db, NUDGE_KEY);
      const stale = !lastBackup || Date.now() - Date.parse(lastBackup) > 14 * 86400000;
      setNudge(stale && all.length > 0 && (!until || Date.parse(until) < Date.now()));
    } catch {
      setError(true);
    }
    setLoaded(true);
  }
  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!effective) return;
    prescribeSession(db, effective, { lightDay, now: new Date().toISOString() }).then(setRx).catch(() => setError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, deloadNow, lightDay]);

  async function discard() {
    await db.kv.delete(DRAFT_KEY);
    setConfirmDiscard(false);
    onChanged();
  }

  async function dismissNudge() {
    await setMeta(db, NUDGE_KEY, new Date(Date.now() + 7 * 86400000).toISOString());
    setNudge(false);
  }

  if (error) {
    return (
      <main className="app">
        <h1>Today</h1>
        <Notice tone="danger" title="Couldn't load your plan." action={<Button onClick={load}>Try again</Button>}>Your data is safe on this device.</Notice>
      </main>
    );
  }
  if (!loaded) return <main className="app"><Skeleton /></main>;
  if (!meso) {
    return (
      <main className="app">
        <EmptyState icon={<CalendarCheck aria-hidden />} title="No active plan" help="Start a new cycle to get today's session."
          action={<Button variant="primary" onClick={onReview}>Start a new cycle</Button>} />
      </main>
    );
  }

  const doneCount = new Set(logs.map((l) => l.plannedSessionId)).size;
  const healthRow = profile?.healthFlag && (
    <div className="row mt12 warn-text" role="note"><AlertTriangle size={18} aria-hidden /><span className="small">Health check flagged: your plan stays conservative. Clear it in Settings.</span></div>
  );
  const backupCard = nudge && (
    <div className="mt12"><Notice tone="info" title="Back up your training" action={<div className="row"><a className="btn sm primary" href="#/settings">Back up now</a><Button size="sm" variant="ghost" onClick={dismissNudge}>Not now</Button></div>}>
      Your data lives only on this phone. A backup file keeps it safe.
    </Notice></div>
  );

  // Resume an in-progress session
  if (draft) {
    const done = draft.entries.filter((e) => e.done).length;
    return (
      <main className="app">
        <p className="eyebrow">Week {draft.session.week} · Day {draft.session.day}</p>
        <h1>Today</h1>
        <Card hero>
          <p className="eyebrow">Session in progress</p>
          <h2 className="num" style={{ margin: '4px 0 12px' }}>{done} of {draft.entries.length} sets</h2>
          <div className="progress" aria-hidden><i style={{ width: `${(done / Math.max(1, draft.entries.length)) * 100}%` }} /></div>
          <div className="row mt16">
            <Button variant="primary" size="lg" className="grow" onClick={() => onStart(draft)} icon={<Play aria-hidden />}>Resume</Button>
          </div>
        </Card>
        <Button variant="ghost" block className="mt12" onClick={() => setConfirmDiscard(true)}>Discard session</Button>
        {healthRow}
        {confirmDiscard && (
          <Sheet title="Discard this session?" onClose={() => setConfirmDiscard(false)} actions={<Button variant="danger" block onClick={discard}>Discard</Button>}>
            <p className="muted">The sets you've logged today won't be saved.</p>
          </Sheet>
        )}
      </main>
    );
  }

  // Cycle complete
  if (!session) {
    return (
      <main className="app">
        <p className="eyebrow">Cycle {meso.index}</p>
        <h1>Today</h1>
        <Card hero>
          <Trophy size={32} aria-hidden />
          <h2 style={{ margin: '8px 0 4px' }}>Cycle {meso.index} done. Nice work.</h2>
          <p className="muted">See how it went and get a better next cycle.</p>
          <Button variant="primary" size="lg" block className="mt16" onClick={onReview}>See your review</Button>
        </Card>
        {onRun && <NextRunCard onOpen={onRun} />}
        {backupCard}
        {healthRow}
      </main>
    );
  }

  const name = (() => {
    const ids = effective!.exercises.map((e) => getExercise(e.exerciseId));
    const lower = ids.filter((e) => e.lower).length;
    return lower === ids.length ? 'Lower body' : lower === 0 ? 'Upper body' : 'Full body';
  })();

  return (
    <main className="app" style={{ paddingBottom: 190 }}>
      <p className="eyebrow num">Week {session.week} · Day {session.day}</p>
      <div className="row between">
        <h1>{name}</h1>
        {effective!.deload && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Deload</Badge>}
        {lightDay && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Light day</Badge>}
      </div>
      <p className="muted num">{rx.length} exercises · about {minutesFor(rx, warmEnv ? sessionWarmupMinutes(rx.map((p) => ({ exerciseId: p.exerciseId, load: p.load })), warmEnv.eq, warmEnv.general) : 5)} min · {doneCount} of {meso.sessions.length} sessions done</p>
      {choices.length > 1 && (
        <div className="mt12">
          <Segmented label="Choose a session" scroll value={session.id} onChange={setChosenId}
            options={choices.map((c) => ({
              value: c.session.id, disabled: c.done,
              label: <>{c.done && <Check className="tick" size={16} aria-hidden />}Day {c.session.day}</>,
              aria: c.done ? `Day ${c.session.day}, done` : `Day ${c.session.day}`,
            }))} />
        </div>
      )}
      {(() => {
        const ring = cycleRing(meso, new Set(logs.map((l) => l.plannedSessionId)));
        return (
          <Card hero className="mt16" aria-label="Cycle progress">
            <div className="hero-row">
              <CadenceRing states={ring.states} size={108} stroke={10} center={ring.nowWeek} label={ring.label} />
              <div className="grow">
                <p className="eyebrow">Cycle {meso.index}</p>
                <h2 className="num">{doneCount} of {meso.sessions.length} sessions</h2>
                <p className="muted small">Week {ring.nowWeek} of {meso.weeks}.</p>
              </div>
            </div>
          </Card>
        );
      })()}
      {lastDate && <p className="muted mt12">Last trained {daysAgo(lastDate)}. {Date.now() - Date.parse(lastDate) > 5 * 86400000 ? 'Pick up where you left off.' : ''}</p>}
      {healthRow}
      {offer.gaps > 0 && offer.workouts > 0 && <BackfillNotice days={offer.gaps} onOpen={() => setBackfill(true)} />}
      {backfill && <BackfillSheet onClose={() => setBackfill(false)} onDone={() => { setBackfill(false); load(); onChanged(); }} />}

      {effective!.deload && (
        <div className="mt12"><Notice tone="light" title="Deload week: half the sets, a bit lighter.">An easy week so you recover and come back stronger.</Notice></div>
      )}
      {suggestion && !session.deload && (
        <div className="mt12">
          <Notice tone="warn" title="Consider an easier session" action={
            <label className="check"><input type="checkbox" checked={deloadNow} onChange={(e) => setDeloadNow(e.target.checked)} /><span>Make this a deload session</span></label>
          }>{suggestion}.</Notice>
        </div>
      )}

      <Card className="mt12">
        <h3>How are you feeling?</h3>
        <div className="faces mt12" role="group" aria-label="Readiness">
          {FACES.map((f) => (
            <button type="button" key={f.v} aria-pressed={readiness === f.v} onClick={() => setReadiness(readiness === f.v ? null : f.v)}>
              <b className="num">{f.v}</b>{f.label}
            </button>
          ))}
        </div>
        {lightDay && <div className="mt12"><Notice tone="light" title="Light day">We'll drop a set and leave an extra rep in the tank.</Notice></div>}
      </Card>
      {/* Call to action sits right under readiness so it's in reach without scrolling (design QA). */}
      <div className="mt12">
        <Button variant="primary" size="lg" block disabled={!rx.length} icon={<Play aria-hidden />}
          onClick={() => onStart(newDraft({ mesoId: meso.id, session: effective!, prescriptions: rx, readiness: readiness ?? 3, lightDay }, new Date().toISOString()))}>
          Start session
        </Button>
      </div>
      {onRun && <NextRunCard onOpen={onRun} />}

      <Card className="mt12">
        <h3>Exercises</h3>
        <div>
          {rx.map((p) => {
            const ex = getExercise(p.exerciseId);
            const prev = last[p.exerciseId];
            const diff = prev !== undefined && p.load > 0 ? Math.round((p.load - prev) * 100) / 100 : 0;
            return (
              <div key={p.exerciseId} className="ex-row">
                <div><div className="ex-name"><b>{ex.name}</b><ExerciseInfoButton exerciseId={p.exerciseId} name={ex.name} /></div><div className="muted num">{setsReps(p)}{extraRepsNote(p) && <span className="small"> · {extraRepsNote(p)}</span>}</div></div>
                <div className="r num">
                  {p.load > 0 ? <Load text={u.fmt(p.load)} size="m" /> : <span className="muted">Bodyweight</span>}
                  {diff > 0 && <div className="go-text small">+{u.num(diff)}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
      <OutgrownHint rx={rx} />
      {backupCard}

    </main>
  );
}
