import { useDismissed } from './useDismissed';
import { useEffect, useState } from 'react';
import { CalendarX, Dumbbell, Feather, Info, Replace, Settings2, Sparkles, Timer } from 'lucide-react';
import { getExercise, isMainLift } from '../engine';
import type { EquipmentProfile, LiftState, LoggedSession, Mesocycle, Prescription } from '../engine';
import { equipmentSwaps, isPlanStale, getActiveMeso, getLogs, lastLoads, loadEquipment, nextPlannedSession, prescribeCycle, restoreEquipmentSwap, setExerciseOverride, swapForCycle } from '../data/app';
import type { EquipmentSwap } from '../data/app';
import { WeeklyVolume } from './PlanExplained';
import { BackfillNotice, BackfillSheet, useBackfillOffer } from './BackfillSheet';
import { StalePlanNotice } from './RebuildSheet';
import { db } from '../data/instance';
import { Badge, Button, Card, CadenceRing, cycleRing, InfoButton, Load, EmptyState, ExerciseInfoButton, Notice, Sheet, Skeleton, useToast } from './components';
import { DAY_INFO_TITLE, dayMeta, EQUIPMENT_LABEL, LOAD_TYPE_LABEL, MODEL_PLAIN, PLAN_INFO, goalBlend, phaseName, extraRepsNote, setsReps, whyLine } from './copy';
import { SwapSheet } from './session/SwapSheet';
import { CardioSection } from './runs/Runs';
import { useCardioWeek, WeekCalendarCard } from './runs/WeekCalendar';
import type { RunDraft } from '../data/app';
import type { Settings as AppSettings } from '../data/db';
import { PlanSettings } from './PlanSettings';
import { CustomPlanBuilder } from './custom/CustomPlanBuilder';
import { PLAN_SETTINGS_HASH } from './routes';
import { TrimNotice } from './TrimNotice';
import { dayNames, sessionName } from './dayName';
import { fmtShort, localDay, useUnits } from './util';
import { usePlanVersion } from './usePlanVersion';

/**
 * Plan tab: the cycle header, the one week calendar (lifting and cardio), then a Lifting section (weeks and sessions)
 * and a Cardio section. Plan settings is the sub-screen `#/plan/settings`.
 */
export function Plan({ settings, sub, focus, onChanged, onReview, onOpenRun }: {
  settings: AppSettings; sub?: string; focus?: string; onChanged: () => void; onReview: () => void; onOpenRun: (d: RunDraft) => void;
}) {
  if (sub === 'custom') return <CustomPlanBuilder onBack={() => { location.hash = PLAN_SETTINGS_HASH; }} onSaved={() => { onChanged(); location.hash = '#/plan'; }} />;
  if (sub === 'settings') return <PlanSettings settings={settings} onChanged={onChanged} onReview={onReview} onBack={() => { location.hash = '#/plan'; }} />;
  return <PlanMain focus={focus} onReview={onReview} onOpenRun={onOpenRun} />;
}

function PlanMain({ focus, onReview, onOpenRun }: { focus?: string; onReview: () => void; onOpenRun: (d: RunDraft) => void }) {
  const u = useUnits();
  const toast = useToast();
  const [meso, setMeso] = useState<Mesocycle | null>(null);
  const [logs, setLogs] = useState<LoggedSession[]>([]);
  const [rx, setRx] = useState<Record<string, Prescription[]>>({});
  const [last, setLast] = useState<Record<string, number>>({});
  const [lifts, setLifts] = useState<Record<string, LiftState>>({});
  const [history, setHistory] = useState<Mesocycle[]>([]);
  const [eq, setEq] = useState<EquipmentProfile | null>(null);
  const [week, setWeek] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [detail, setDetail] = useState<string | null>(null);
  const [swap, setSwap] = useState<string | null>(null);
  const { dismissed, dismiss } = useDismissed();
  const [eqSwaps, setEqSwaps] = useState<EquipmentSwap[]>([]);
  const [stale, setStale] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const [swapsOpen, setSwapsOpen] = useState(false);
  const offer = useBackfillOffer([logs]);
  const { state: calWeek, reload: reloadCal } = useCardioWeek();
  const version = usePlanVersion();

  async function load(silent = false) {
    if (!silent) setState('loading');
    try {
      const m = await getActiveMeso(db);
      setMeso(m);
      setHistory((await db.mesocycles.toArray()).filter((x) => x.status !== 'active').sort((a, b) => b.index - a.index));
      setEq(await loadEquipment(db));
      setEqSwaps(await equipmentSwaps(db));
      setStale(await isPlanStale(db));
      setLifts(Object.fromEntries((await db.lifts.toArray()).map((l) => [l.exerciseId, l])));
      if (m) {
        const l = await getLogs(db, m.id);
        setLogs(l);
        setLast(lastLoads(l));
        setRx(await prescribeCycle(db, m, new Date().toISOString(), localDay(new Date())));
        const next = nextPlannedSession(m, l);
        setWeek((w) => w ?? next?.week ?? m.weeks);
      }
      setState('ready');
    } catch {
      setState('error');
    }
  }
  useEffect(() => { load(true); }, [version]);

  // Landing on #/plan/cardio (the old Cardio route) brings the Cardio section into view.
  useEffect(() => {
    if (focus !== 'cardio' || state !== 'ready') return;
    document.getElementById('cardio')?.scrollIntoView({ block: 'start' });
  }, [focus, state]);

  if (state === 'loading') return <main className="app"><h1>Plan</h1><Skeleton blocks={[180, 72, 72, 72]} /></main>;
  if (state === 'error') {
    return <main className="app"><h1>Plan</h1><Notice tone="danger" title="Couldn't load your plan." action={<Button onClick={() => load()}>Try again</Button>}>Your data is safe on this device.</Notice></main>;
  }
  if (!meso) {
    return (
      <main className="app">
        <h1>Plan</h1>
        <EmptyState icon={<CalendarX aria-hidden />} title="No active cycle" help="Start a new cycle from your review." action={<Button variant="primary" onClick={onReview}>Start a new cycle</Button>} />
        <CardioSection w={calWeek} reloadWeek={reloadCal} onOpen={onOpenRun} />
      </main>
    );
  }

  const done = new Set(logs.map((l) => l.plannedSessionId));
  const next = nextPlannedSession(meso, logs);
  const nowWeek = next?.week ?? meso.weeks;
  const w = week ?? nowWeek;
  const weekSessions = meso.sessions.filter((s) => s.week === w);
  const deloadWeek = meso.sessions.find((s) => s.deload)?.week;
  const calibrating = Object.values(lifts).some((l) => isMainLift(l.exerciseId) && l.e1rm === null);
  const peakWeek = meso.model === 'dup' ? (deloadWeek ? deloadWeek - 1 : meso.weeks) : null;
  const weeks = Array.from({ length: meso.weeks }, (_, i) => i + 1);
  const detailLift = detail ? lifts[detail] : undefined;
  const detailRx = detail ? weekSessions.flatMap((s) => rx[s.id] ?? []).find((p) => p.exerciseId === detail) : undefined;
  const recent = detail ? logs.filter((l) => l.sets.some((s) => s.exerciseId === detail && !s.warmup)).slice(-3).reverse() : [];
  const ring = cycleRing(meso, done);
  const swapList = Object.entries(meso.substitutions ?? {});
  const cardioNow = calWeek?.now;

  return (
    <main className="app">
      <p className="eyebrow">Cycle {meso.index} · {goalBlend(meso.goals)}</p>
      <div className="row between" style={{ alignItems: 'center', gap: 12 }}>
        <h1>Plan</h1>
        <a className="btn sm" style={{ whiteSpace: 'nowrap', flex: 'none' }} href={PLAN_SETTINGS_HASH}><Settings2 size={18} aria-hidden />Plan settings</a>
      </div>
      <Card hero>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <CadenceRing states={ring.states} size={148} stroke={13} center={nowWeek} label={ring.label} />
        </div>
        <div style={{ textAlign: 'center' }}>
          <p className="eyebrow mt8">Week {nowWeek} of {meso.weeks}</p>
          <h2 style={{ marginTop: 2 }}>{next ? `${phaseName(meso, nowWeek)} week` : 'Cycle complete'}</h2>
          <p className="muted small num">{done.size} of {meso.sessions.length} lifting sessions done</p>
        </div>
        <div className="weeks num" role="group" aria-label="Weeks" style={{ gridTemplateColumns: `repeat(${meso.weeks}, 1fr)` }}>
          {weeks.map((n) => {
            const past = meso.sessions.filter((s) => s.week === n).every((s) => done.has(s.id));
            const label = past ? '✓' : n === nowWeek && next ? 'now' : n === deloadWeek ? 'deload' : n === peakWeek ? 'peak' : '';
            return (
              <button type="button" key={n} className={`wk${past ? ' past' : n === nowWeek && next ? ' now' : n === deloadWeek ? ' dl' : n === peakWeek ? ' pk' : ''}`} aria-pressed={n === w}
                aria-label={`Week ${n}${past ? ', done' : ''}${n === deloadWeek ? ', deload' : n === peakWeek ? ', peak' : ''}`} onClick={() => setWeek(n)}>
                {n}<small aria-hidden>{label}</small>
              </button>
            );
          })}
        </div>
        <p className="wk-legend" aria-hidden>
          <span><i style={{ '--c': 'var(--go)' } as React.CSSProperties} />Done</span>
          <span><i style={{ '--c': 'var(--accent)' } as React.CSSProperties} />Current</span>
          <span><i style={{ '--c': 'var(--line-strong)' } as React.CSSProperties} />Upcoming</span>
          {peakWeek && <span><i style={{ '--c': 'var(--warn)' } as React.CSSProperties} />Peak</span>}
          {deloadWeek && <span><i className="dl" style={{ '--c': 'var(--light)' } as React.CSSProperties} />Deload</span>}
        </p>
      </Card>

      {!next && (
        <Card hero className="mt12" aria-label="Review ready" data-testid="cycle-review">
          <p className="eyebrow">Review ready</p>
          <h3>Cycle {meso.index} done</h3>
          <p className="muted">See your review.</p>
          <Button variant="primary" block className="mt12" onClick={onReview}>See your review</Button>
        </Card>
      )}

      {eqSwaps.filter((s) => s.missing.length > 0 && !dismissed.has(`swap:${s.from}`)).map((s) => (
        <div className="mt12" key={s.from} data-testid="equipment-swap">
          <Notice tone="info" onDismiss={() => dismiss(`swap:${s.from}`)} title={`${getExercise(s.from).name} swapped for ${getExercise(s.to).name}`}
            action={<Button size="sm" onClick={async () => {
              const restored = await restoreEquipmentSwap(db, s.from, new Date().toISOString());
              toast({ message: `Restored ${restored.map((id) => getExercise(id).name).join(', ')}. Equipment updated.` });
              await load();
            }}>I have this</Button>}>
            Needs: {s.missing.map((m) => EQUIPMENT_LABEL[m].toLowerCase()).join(' and ')}.
          </Notice>
        </div>
      ))}
      {stale && <StalePlanNotice label="Open plan settings" onRebuild={() => { location.hash = PLAN_SETTINGS_HASH; }} />}
      {offer.gaps > 0 && <BackfillNotice days={offer.gaps} onOpen={() => setBackfill(true)} />}
      {backfill && <BackfillSheet onClose={() => setBackfill(false)} onDone={() => { setBackfill(false); load(); }} />}

      {calWeek && <WeekCalendarCard w={calWeek} onChanged={reloadCal} names={dayNames(meso.sessions.filter((s) => s.week === nowWeek))} />}
      <TrimNotice deps={[calWeek]} />

      <section aria-label="Lifting" data-testid="lifting-section">
        <p className="eyebrow group-title">Cycle {meso.index} · {done.size} of {meso.sessions.length} sessions</p>
        <h2 className="section-title"><Dumbbell size={22} className="trk lift" aria-hidden />Lifting</h2>
        <div className="chip-row" data-testid="plan-chips">
          <InfoButton about="this plan" title="Why this plan" rows={[
            { label: MODEL_PLAIN[meso.model], text: PLAN_INFO.goals },
            { label: 'Progression', text: PLAN_INFO.progression },
          ]} />
          {deloadWeek && next && <><Badge tone="light" icon={<Feather size={14} aria-hidden />}>Deload wk {deloadWeek}</Badge><InfoButton about="deload" title="Deload week" rows={[{ label: 'Easier week', text: PLAN_INFO.deload }]} /></>}
          {meso.model === 'lp' && <><Badge tone="accent">Beginner</Badge><InfoButton about="the beginner plan" title="Beginner plan" rows={[{ label: 'Steady steps', text: PLAN_INFO.beginner }]} /></>}
          {calibrating && <><Badge tone="accent" icon={<Sparkles size={14} aria-hidden />}>Learning</Badge><InfoButton about="learning your level" title="Learning your level" rows={[{ label: 'Weights firm up', text: PLAN_INFO.learning }]} /></>}
          {cardioNow && <span data-testid="cardio-position"><Badge icon={<Timer size={14} aria-hidden />}>Cardio{cardioNow.rx ? ` · wk ${cardioNow.rx.week} of ${cardioNow.cycle.weeks}` : ' · done'}</Badge></span>}
          {swapList.length > 0 && <button type="button" className="chip" onClick={() => setSwapsOpen(true)}><Replace size={16} aria-hidden />{swapList.length} swap{swapList.length > 1 ? 's' : ''}</button>}
        </div>
        {swapsOpen && (
          <Sheet title="Swapped for your equipment" onClose={() => setSwapsOpen(false)} cancelLabel="Close">
            <ul className="info-rows">{swapList.map(([a, b]) => <li key={a}><b>{getExercise(a).name}</b><span className="muted">now {getExercise(b).name}</span></li>)}</ul>
          </Sheet>
        )}

        <div className="row between" style={{ margin: '20px 0 8px' }}>
          <h3>Week {w} plan</h3>
          {w === deloadWeek && <Badge tone="light" icon={<Feather size={14} aria-hidden />}>Deload</Badge>}
          {w === peakWeek && <Badge tone="accent">Peak</Badge>}
        </div>
        <div className="stack">
          {weekSessions.map((s) => {
            const isDone = done.has(s.id);
            const isNext = next?.id === s.id;
            const sx = rx[s.id] ?? [];
            const back = sx.some((p) => p.reasons.some((r) => r.startsWith('Back after ')));
            const future = s.week > nowWeek;
            return (
              <div key={s.id} className="day-wrap" style={{ position: 'relative' }}>
              <details className="card day" open={isNext} style={{ padding: 0 }}>
                <summary style={{ paddingRight: 56 }}>
                  <span className={`dot${isDone ? ' ok' : isNext ? ' next' : ''}`} aria-hidden>{isDone ? '✓' : s.day}</span>
                  <div className="grow">
                    <b>Day {s.day} · {sessionName(s)}</b>
                    <div className="muted">{dayMeta(isDone ? 'Done' : isNext ? 'Next up' : 'Upcoming', s.exercises.length, isDone ? undefined : s.minutes)}</div>
                    {(back || !!s.lowVolume?.length || s.overTime) && (
                      <div className="chip-row" style={{ marginTop: 6 }}>
                        {back && <span data-testid="plan-reentry"><Badge tone="light">Lighter after your break</Badge></span>}
                        {!!s.lowVolume?.length && <span data-testid="low-volume"><Badge tone="light">Trimmed</Badge></span>}
                        {s.overTime && <span data-testid="over-time"><Badge tone="warn">~{s.minutes} min</Badge></span>}
                      </div>
                    )}
                  </div>
                </summary>
                {sx.map((p) => {
                  const prev = last[p.exerciseId];
                  const diff = prev !== undefined && p.load > 0 ? Math.round((p.load - prev) * 100) / 100 : null;
                  return (
                    <div key={p.exerciseId} className="exw"><button type="button" className="ex" onClick={() => setDetail(p.exerciseId)} aria-label={`${getExercise(p.exerciseId).name}: details`}>
                      <div><b>{getExercise(p.exerciseId).name}</b></div>
                      <div className="num">
                        <b>{setsReps(p)}</b><br />
                        {p.load > 0 ? <>{future && <span className="muted small">about </span>}<Load text={u.fmt(p.load)} size="s" /></> : <span className="muted">bodyweight</span>}<br />
                        {diff !== null && !isDone && (diff > 0 ? <span className="go-text">+{u.num(diff)}</span> : diff < 0 ? <span className="muted">{u.num(diff)}</span> : <span className="muted small">same</span>)}
                      </div>
                    </button><ExerciseInfoButton exerciseId={p.exerciseId} name={getExercise(p.exerciseId).name} /></div>
                  );
                })}
              </details>
                {(s.why || !!s.lowVolume?.length || s.overTime) && (
                  <span style={{ position: 'absolute', top: 8, right: 8 }}>
                      <InfoButton about={`Day ${s.day}`} title={DAY_INFO_TITLE(s.day, sessionName(s).toLowerCase())} testId="session-why" rows={[
                        ...(s.why ? [{ label: 'Why this day', text: s.why }] : []),
                        ...(s.lowVolume?.length ? [{ label: 'Trimmed for time', text: `${s.lowVolume.join(', ')} under 8 sets this week.` }] : []),
                        ...(s.overTime ? [{ label: 'Longer than planned', text: `About ${s.minutes} min, longer than your session length even after trimming.` }] : []),
                      ]} />
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt12"><WeeklyVolume meso={meso} current={nowWeek} /></div>
      </section>

      <CardioSection w={calWeek} reloadWeek={reloadCal} onOpen={onOpenRun} />

      {history.length > 0 && (
        <section className="mt24">
          <h3>Past cycles</h3>
          <Card flush className="mt8"><ul className="list">
            {history.map((h) => <li key={h.id} className="list-row"><span className="grow">{h.source ? 'Imported history (FitRPG)' : `Cycle ${h.index} · ${goalBlend(h.goals)}`}</span><span className="val num">{fmtShort(h.createdAt)}</span></li>)}
          </ul></Card>
        </section>
      )}

      {detail && !swap && (
        <Sheet title={getExercise(detail).name} onClose={() => setDetail(null)} actions={next && eq ? <Button block onClick={() => setSwap(detail)}>Swap for the rest of this cycle</Button> : undefined}>
          <p className="muted"><Info size={16} aria-hidden style={{ verticalAlign: 'middle' }} /> {LOAD_TYPE_LABEL[getExercise(detail).loadType]}</p>
          {detailLift?.e1rm && <p className="mt8">Estimated max: <b className="num">{u.fmt(Math.round(detailLift.e1rm * 2) / 2)}</b></p>}
          {detailRx && whyLine(detailRx) && (
            <>
              <h3 className="mt16">Why this weight</h3>
              <p className="muted" data-testid="why-this-weight">{whyLine(detailRx)}{extraRepsNote(detailRx) ? ` (${extraRepsNote(detailRx)})` : ''}</p>
            </>
          )}
          {next && detailRx && <CustomiseExercise key={detail} id={detail} rx={detailRx} onSaved={() => { setDetail(null); load(); }} />}
          <h3 className="mt16">Last sessions</h3>
          {recent.length === 0 ? <p className="muted">Not trained yet this cycle.</p> : (
            <ul className="list">{recent.map((l) => (
              <li key={l.id} className="row between" style={{ minHeight: 44 }}>
                <span>{fmtShort(l.date)}</span>
                <span className="num muted">{l.sets.filter((s) => s.exerciseId === detail && !s.warmup).map((s) => (s.load > 0 ? `${u.num(s.load)}×${s.reps}` : `${s.reps}`)).join(', ')}</span>
              </li>
            ))}</ul>
          )}
        </Sheet>
      )}
      {swap && eq && (() => {
        const sess = meso.sessions.find((s) => s.exercises.some((e) => e.exerciseId === swap))!;
        const pe = sess.exercises.find((e) => e.exerciseId === swap)!;
        return (
          <SwapSheet planned={pe} session={sess} root={swap} eq={eq} exclude={[]} opts={{}} cycleOnly onEquipment={setEq} onClose={() => { setSwap(null); setDetail(null); }}
            onPick={async (to, { anyway }) => {
              await swapForCycle(db, swap, to, new Date().toISOString(), swap, { anyway });
              toast({ message: `${getExercise(swap).name} swapped for ${getExercise(to).name}` });
              setSwap(null); setDetail(null); load();
            }} />
        );
      })()}
    </main>
  );
}

/** Fix sets and rep range for one exercise on the sessions still to do. A Rebuild plan resets them. */
function CustomiseExercise({ id, rx, onSaved }: { id: string; rx: Prescription; onSaved: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [sets, setSets] = useState(rx.sets);
  const [lo, setLo] = useState(rx.repMin);
  const [hi, setHi] = useState(rx.repMax);
  const [err, setErr] = useState('');
  const num = (label: string, v: number, set: (n: number) => void) => (
    <label className="row between" style={{ minHeight: 44 }}>{label}
      <input type="number" inputMode="numeric" className="num" style={{ width: 72 }} value={v} onChange={(e) => set(Number(e.target.value))} /></label>
  );
  if (!open) return <button type="button" className="link mt16" onClick={() => setOpen(true)}>Customise sets and reps</button>;
  return (
    <div className="mt16">
      <h3>Customise</h3>
      {num('Sets', sets, setSets)}{num('Lowest reps', lo, setLo)}{num('Top reps', hi, setHi)}
      {err && <p className="muted" role="alert">{err}</p>}
      <p className="muted small">Applies to sessions you have not done yet. Rebuilding your plan resets it.</p>
      <Button block onClick={async () => {
        const r = await setExerciseOverride(db, id, { sets, repMin: lo, repMax: hi }, new Date().toISOString());
        if (!r.ok) { setErr(r.reason); return; }
        toast({ message: `${getExercise(id).name} updated for ${r.changed} session${r.changed === 1 ? '' : 's'}` });
        onSaved();
      }}>Save</Button>
    </div>
  );
}
