import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarCheck, Check, Dumbbell, Feather, Footprints, Play, Trophy, Zap } from 'lucide-react';
import { getExercise, isMainLift, isStalled, reentryFactor, sessionWarmupMinutes, shouldReactiveDeload, waitingFor } from '../engine';
import type { EquipmentProfile } from '../engine';
import type { LoggedSession, Mesocycle, PlannedSession, Prescription } from '../engine';
import {
  countsAsSession, DRAFT_KEY, getActiveMeso, getAllLogs, getLogs, getSettings, isExtra, isPlanStale, lastLoads, loadEquipment, pickSession, prescribeSession, weekChoices, daysOffFor } from '../data/app';
import { QuickWorkout } from './quick/QuickWorkout';
import { getMeta, setMeta } from '../data/db';
import { db } from '../data/instance';
import { Badge, Button, CadenceRing, Card, cycleRing, Load, EmptyState, ExerciseInfoButton, Notice, OutgrownHint, Segmented, Sheet, Skeleton } from './components';
import { BackfillNotice, BackfillSheet, useBackfillOffer } from './BackfillSheet';
import { extraRepsNote, setsReps } from './copy';
import { newDraft } from './session/draft';
import type { Draft } from './session/draft';
import { daysAgo, fmtDay, localDay, useUnits } from './util';
import { useDismissed } from './useDismissed';
import { usePlanVersion } from './usePlanVersion';
import { dayNames, sessionName } from './dayName';
import { useStoredInAccount } from './account/storedIn';
import { TrimNotice } from './TrimNotice';
import { StalePlanNotice } from './RebuildSheet';
import { PlanStartNotice } from './StartWeek';
import { useCardioWeek, WeekCalendarCard } from './runs/WeekCalendar';
import { logTitle } from './runs/CardioLog';
import { NextRunCard } from './runs/Runs';
import { MODALITY_NOUN, sessionLabel } from './runs/cardioCopy';
import { WEEKDAY_SHORT } from '../engine';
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
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [last, setLast] = useState<Record<string, number>>({});
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [daysOff, setDaysOff] = useState<number | undefined>(undefined);
  const [rx, setRx] = useState<Prescription[]>([]);
  const [readiness, setReadiness] = useState<number | null>(null);
  const { dismissed, dismiss } = useDismissed();
  const [deloadNow, setDeloadNow] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [nudge, setNudge] = useState(false);
  const [warmEnv, setWarmEnv] = useState<{ eq: EquipmentProfile; general: boolean } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [backfill, setBackfill] = useState(false);
  const [stale, setStale] = useState(false);
  const [quick, setQuick] = useState(false);
  const inAccount = useStoredInAccount();
  const offer = useBackfillOffer([logs]);
  const version = usePlanVersion();
  const { state: week, reload: reloadWeek } = useCardioWeek([logs]);

  const session: PlannedSession | null = meso ? pickSession(meso, logs, chosenId) : null;
  const choices = meso ? weekChoices(meso, logs) : [];
  const effective = session ? { ...session, deload: session.deload || deloadNow } : null;
  const lightDay = readiness !== null && readiness <= 2 && !effective?.deload;
  // Days since the last session: 14+ makes the first session back lighter (re-entry after a break).
  const reentry = !effective?.deload && daysOff !== undefined;

  async function load() {
    setError(false);
    try {
      const [m, all] = await Promise.all([getActiveMeso(db), getAllLogs(db)]);
      setMeso(m);
      setStale(await isPlanStale(db));
      setWarmEnv({ eq: await loadEquipment(db), general: (await getSettings(db)).generalWarmup });
      setLast(lastLoads(all));
      setLastDate(all.length ? all[all.length - 1].date : null);
      setDaysOff(daysOffFor(all, new Date().toISOString()));
      if (m) {
        const l = await getLogs(db, m.id);
        setLogs(l);
        const lifts = await db.lifts.toArray();
        const stalled = lifts.filter((s) => isStalled(s, isMainLift(s.exerciseId) ? (s.track === 'novice' ? 'lp' : 'dup') : 'dp')).length;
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
  useEffect(() => { load(); }, [version]);

  useEffect(() => {
    if (!effective) return;
    prescribeSession(db, effective, { lightDay, daysOff: reentry ? daysOff : undefined, now: new Date().toISOString(), today: localDay(new Date()) }).then(setRx).catch(() => setError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, deloadNow, lightDay, reentry, version]);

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

  // The ring counts planned sessions only: a Quick workout never advances the cycle.
  const ring = cycleRing(meso, new Set(logs.map((l) => l.plannedSessionId)));
  const backupCard = nudge && !inAccount && (
    <div className="mt12"><Notice tone="info" title="Back up your training" action={<div className="row"><a className="btn sm primary" href="#/settings">Back up now</a><Button size="sm" variant="ghost" onClick={dismissNudge}>Not now</Button></div>}>
      Your training is stored only on this phone. A backup file keeps it safe.
    </Notice></div>
  );

  // Resume an in-progress session
  if (draft) {
    const done = draft.entries.filter((e) => e.done).length;
    return (
      <main className="app">
        <p className="eyebrow">{draft.adhoc ? 'Quick workout' : `Week ${draft.session.week} · Day ${draft.session.day}`}</p>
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
        {confirmDiscard && (
          <Sheet title="Discard this session?" onClose={() => setConfirmDiscard(false)} actions={<Button variant="danger" block onClick={discard}>Discard</Button>}>
            <p className="muted">The sets you've logged today won't be saved.</p>
          </Sheet>
        )}
      </main>
    );
  }

  // Cycle complete: the review is ready
  if (!session) {
    return (
      <main className="app">
        <p className="eyebrow">Cycle {meso.index}</p>
        <h1>Today</h1>
        <Card hero data-testid="review-ready">
          <Trophy size={32} aria-hidden />
          <p className="eyebrow mt8">Review ready</p>
          <h2 style={{ margin: '2px 0 4px' }}>Cycle {meso.index} done. Nice work.</h2>
          <p className="muted">Your review covers lifting and cardio, and builds a better next cycle.</p>
          <Button variant="primary" size="lg" block className="mt16" onClick={onReview}>See your review</Button>
        </Card>
        {onRun && <NextRunCard onOpen={onRun} />}
        {backupCard}
      </main>
    );
  }

  const name = sessionName(effective!);
  const today = week?.now.today ?? localDay(new Date());
  // The plan starts in a later week: nothing is due yet, but the first day can be done early.
  const waiting = waitingFor(meso, today);
  const todayView = week?.days.find((d) => d.date === today);
  const todayLogs = logs.filter((l) => localDay(l.date) === today);
  // A Quick workout counted as "An extra" sits on top of the plan: it does not fill today's slot.
  const loggedToday = todayLogs.filter(countsAsSession);
  const extrasToday = todayLogs.filter(isExtra);
  const liftDone = loggedToday.length > 0;
  const cardioDone = todayView?.done ?? [];
  const liftPending = !!todayView?.lift && !liftDone;
  const cardioPending = (todayView?.planned.length ?? 0) > 0;
  // Everything planned for today is logged: say so, and say what is next.
  const allDone = (liftDone || cardioDone.length > 0) && !liftPending && !cardioPending;
  // A run-only day leads with the run; otherwise lifting leads (when they share a day, lift first).
  const runFirst = cardioPending && !liftPending && !liftDone;
  const names = dayNames(choices.map((c) => c.session));
  const upcoming = week?.days.find((d) => d.date > today && ((d.lift && !d.liftDone) || d.planned.length > 0));
  const nextUp = upcoming && week
    ? `${WEEKDAY_SHORT[upcoming.weekday]}: ${[
      upcoming.lift && !upcoming.liftDone ? `Day ${upcoming.lift.day}${names[upcoming.lift.day] ? ` · ${names[upcoming.lift.day]}` : ''}` : '',
      ...upcoming.planned.map((p) => `${MODALITY_NOUN[p.session.modality]} · ${sessionLabel(week.now.cycle, p.session)}`),
    ].filter(Boolean).join(' and ')}`
    : `${waiting ? `${fmtDay(waiting)}: ` : ''}Day ${session.day} · ${name}`;

  // When the lifting day is planned, so the card says so when it isn't today's job.
  const liftDay = week?.days.find((d) => d.lift && !d.liftDone && d.lift.day === session.day && d.date >= today)?.date;
  const liftWhen = waiting ? ` · Week of ${fmtDay(waiting)}` : !liftDay ? '' : liftDay === today ? ' · Today' : ` · ${liftDay === week?.days.find((d) => d.date > today)?.date ? 'Tomorrow' : fmtDay(liftDay)}`;
  // Name each day only when the days differ ("Full body" three times says nothing).
  const mixedDays = new Set(Object.values(names)).size > 1;

  const doneCard = (key: string, kind: string, icon: ReactNode, title: string, detail: string) => (
    <Card key={key} className="mt12 session-card done" aria-label={`${kind}, done`}>
      <div className="row">
        <span className="run-ic" aria-hidden>{icon}</span>
        <div className="grow"><p className="eyebrow">Done today</p><h2 className="num">{title}</h2><p className="muted small num">{detail}</p></div>
        <Badge tone="go" icon={<Check size={14} aria-hidden />}>Done</Badge>
      </div>
    </Card>
  );
  const loggedSession = meso.sessions.find((x) => x.id === loggedToday[0]?.plannedSessionId);
  const quickButton = (
    <Button block className="mt8" variant={allDone ? 'primary' : undefined} icon={<Zap aria-hidden />} onClick={() => setQuick(true)} data-testid="quick-workout">Quick workout</Button>
  );

  const liftCard = liftDone
    ? doneCard('lift-done', 'Lifting', <Dumbbell size={22} />, loggedSession ? sessionName(loggedSession) : loggedToday[0]?.adhoc ? 'Quick workout' : 'Lifting', `${loggedToday.reduce((a, l) => a + l.sets.filter((x) => !x.warmup).length, 0)} sets logged`)
    : (
      <Card key="lift" className="mt12 session-card" aria-label="Lifting session" data-testid="lift-card">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <span className="run-ic" aria-hidden><Dumbbell size={22} /></span>
          <div className="grow">
            <p className="eyebrow num">Lifting · Day {session.day}{liftWhen}</p>
            <h2>{name}</h2>
            <p className="muted small num">{rx.length} exercises · about {minutesFor(rx, warmEnv ? sessionWarmupMinutes(rx.map((p) => ({ exerciseId: p.exerciseId, load: p.load })), warmEnv.eq, warmEnv.general) : 5)} min</p>
            {session.why && <p className="muted small" data-testid="session-why">{session.why}</p>}
            {!!session.lowVolume?.length && <p className="small" role="note" data-testid="low-volume">Trimmed to fit your session length, so {session.lowVolume.join(', ')} {session.lowVolume.length > 1 ? 'get' : 'gets'} under 8 sets this week. A longer session length in Settings brings them back.</p>}
            {session.overTime && <p className="small" role="note" data-testid="over-time">About {session.minutes} min: longer than your session length even after trimming. Skip the last isolation if you're short on time.</p>}
          </div>
          {effective!.deload && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Deload</Badge>}
          {lightDay && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Light day</Badge>}
        </div>
        {choices.length > 1 && (
          <div className="mt12">
            <Segmented label="Choose a session" scroll value={session.id} onChange={setChosenId}
              options={choices.map((c) => ({
                value: c.session.id, disabled: c.done,
                label: <>{c.done && <Check className="tick" size={16} aria-hidden />}{mixedDays ? <span className="day-pill">Day {c.session.day}<small>{names[c.session.day].replace(' body', '')}</small></span> : `Day ${c.session.day}`}</>,
                aria: `Day ${c.session.day}${mixedDays ? `, ${names[c.session.day]}` : ''}${c.done ? ', done' : ''}`,
              }))} />
          </div>
        )}
        {effective!.deload && !dismissed.has(`deload:${meso.id}:${effective!.week}`) && (
          <div className="mt12"><Notice tone="light" onDismiss={() => dismiss(`deload:${meso.id}:${effective!.week}`)} title="Deload week: half the sets, a bit lighter.">An easy week so you recover and come back stronger.</Notice></div>
        )}
        {suggestion && !session.deload && !dismissed.has(`easier:${meso.id}:${session.week}`) && (
          <div className="mt12">
            <Notice tone="warn" onDismiss={() => dismiss(`easier:${meso.id}:${session.week}`)} title="Consider an easier session" action={
              <label className="check"><input type="checkbox" checked={deloadNow} onChange={(e) => setDeloadNow(e.target.checked)} /><span>Make this a deload session</span></label>
            }>{suggestion}.</Notice>
          </div>
        )}
        {allDone || waiting ? (
          <><Button size="lg" block className="mt12" disabled={!rx.length} icon={<Play aria-hidden />}
            onClick={() => onStart(newDraft({ mesoId: meso.id, session: effective!, prescriptions: rx, readiness: readiness ?? 3, lightDay, ...(reentry ? { daysOff } : {}) }, new Date().toISOString()))}>
            Start early
          </Button>{!allDone && quickButton}</>
        ) : (
          <>
            <h3 className="mt16">How are you feeling?</h3>
            <div className="faces mt8" role="group" aria-label="Readiness">
              {FACES.map((f) => (
                <button type="button" key={f.v} aria-pressed={readiness === f.v} onClick={() => setReadiness(readiness === f.v ? null : f.v)}>
                  <b className="num">{f.v}</b>{f.label}
                </button>
              ))}
            </div>
            {reentry && <div className="mt12" data-testid="reentry"><Notice tone="light" title="Welcome back">It's been {daysOff} days, so today's weights are about {Math.round((1 - reentryFactor(daysOff)) * 100)}% lighter. Normal progression picks up next session.</Notice></div>}
            {lightDay && <div className="mt12"><Notice tone="light" title="Light day">We'll drop a set and leave an extra rep in the tank.</Notice></div>}
            {/* One filled button on the screen: on a run-only day the run has it. */}
            <Button variant={runFirst ? 'outline' : 'primary'} size="lg" block className="mt12" disabled={!rx.length} icon={<Play aria-hidden />}
              onClick={() => onStart(newDraft({ mesoId: meso.id, session: effective!, prescriptions: rx, readiness: readiness ?? 3, lightDay, ...(reentry ? { daysOff } : {}) }, new Date().toISOString()))}>
              Start session
            </Button>
            {quickButton}
          </>
        )}
      </Card>
    );
  const runCard = cardioDone.length > 0 && !cardioPending
    ? doneCard('run-done', 'Cardio', <Footprints size={22} />, logTitle(cardioDone[cardioDone.length - 1]), `${cardioDone.length} cardio session${cardioDone.length > 1 ? 's' : ''} logged`)
    : (onRun ? <NextRunCard key="run" onOpen={onRun} compact={allDone} quiet={!liftDone && !runFirst} /> : null);
  const extraCards = extrasToday.map((l) => doneCard(`extra-${l.id}`, 'Quick workout', <Zap size={22} />, 'Quick workout · extra', `${l.sets.filter((x) => !x.warmup).length} sets logged`));
  // The exercise list sits right under its session card, above cardio and the week strip.
  const exercisesCard = !liftDone && !allDone ? (
        <Card key="exercises" className="mt12" data-testid="exercise-list">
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
  ) : null;
  const cards = runFirst ? [runCard, liftCard, exercisesCard, ...extraCards] : [liftCard, exercisesCard, ...extraCards, runCard];

  return (
    <main className="app">
      <div className="today-head num">
        <div className="grow">
          <p className="eyebrow">{fmtDay(today)}</p>
          <h1>Today</h1>
          <b>Week {ring.nowWeek} of {meso.weeks}</b>
          <p className="muted">{ring.doneCount} of {ring.total} sessions done</p>
        </div>
        <CadenceRing states={ring.states} part={ring.part} size={124} stroke={15} center={ring.nowWeek} label={ring.label} />
      </div>
      {allDone && (
        <Card hero className="mt12" data-testid="done-today">
          <div className="row"><Check size={28} color="var(--go)" aria-hidden /><div className="grow"><h2>Done for today</h2><p className="muted num">Next up: {nextUp}</p></div></div>
        </Card>
      )}
      {stale && <StalePlanNotice label="Open plan" onRebuild={() => { location.hash = '#/cycle'; }} />}
      <PlanStartNotice meso={meso} />
      {!allDone && !waiting && lastDate && !liftDone && Date.now() - Date.parse(lastDate) > 5 * 86400000 && <p className="muted mt12">Last trained {daysAgo(lastDate)}. Pick up where you left off.</p>}
      {offer.gaps > 0 && offer.workouts > 0 && <BackfillNotice days={offer.gaps} onOpen={() => setBackfill(true)} />}
      {backfill && <BackfillSheet onClose={() => setBackfill(false)} onDone={() => { setBackfill(false); load(); onChanged(); }} />}
      {allDone && <h2 className="group-title">Next up</h2>}
      {cards}
      {(allDone || liftDone) && quickButton}
      {quick && <QuickWorkout counts={liftPending ? 'instead' : 'extra'} onClose={() => setQuick(false)} onStart={(d) => { setQuick(false); onStart(d); }} />}
      {week && <WeekCalendarCard w={week} compact onChanged={reloadWeek} names={names} />}

      <TrimNotice sessionId={session.id} deps={[rx]} />
      <OutgrownHint rx={rx} />
      {backupCard}
    </main>
  );
}
