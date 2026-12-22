import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Feather, Flag, Info, Link2, Repeat, Scale } from 'lucide-react';
import { autoregulate, checkOverride, getExercise, initialTrack, isLoadable, isOutlierSet, isNewExercise, MAX_REPS_FOR_E1RM, nextLoad, rampSets, swapPlanned } from '../../engine';
import type { EquipmentProfile, LoggedSet, MuscleGroup, Prescription } from '../../engine';
import {
  DRAFT_KEY, findPRs, finishDraft, getAllLogs, getProfile, loadEquipment, prescribeExercise, prescribeSwap, setStartingWeight, swapForCycle, weeksSince,
} from '../../data/app';
import type { Settings } from '../../data/db';
import { setMeta } from '../../data/db';
import { db } from '../../data/instance';
import { Badge, Button, effortLabel, Card, ExerciseInfoButton, ExerciseInfoSheet, Notice, OutgrownHint, Sheet, Stepper, useToast } from '../components';
import { aimOf, explain, extraRepsNote, goUpHint, repsText, setsReps } from '../copy';
import { uid, useUnits } from '../util';

/** Muscles an exercise works most (for the Quick workout summary). */
const muscleOf = (id: string): MuscleGroup[] => getExercise(id).muscles.filter((m) => m.weight >= 1 && m.group !== 'core').map((m) => m.group);
import { Dock } from './Dock';
import type { DockValue } from './Dock';
import { afterSet, entriesFor, exerciseDone, partnerOf, togglePair, reorderDraft, rootOf, warmupSetsToLog, withGeneralTick, withRampState, withSwap } from './draft';
import { GeneralWarmupCard, RampSets } from './Warmup';
import type { Draft } from './draft';
import { PlateMath } from './PlateMath';
import { RestTimer } from './RestTimer';
import { SetRow } from './SetRow';
import { SwapSheet } from './SwapSheet';
import type { SwapChoice } from './SwapSheet';
import type { SummaryData } from './Summary';

type Note = { kind: 'down'; exerciseId: string; load: number; undo: Draft['entries'] } | { kind: 'up'; exerciseId: string; load: number } | null;
type SheetState =
  | { kind: 'over'; idx: number; pct: number; pain: boolean }
  | { kind: 'blocked'; idx: number; message: string }
  | { kind: 'outlier'; idx: number; pain: boolean; value: DockValue }
  | { kind: 'pain' } | { kind: 'swap' } | { kind: 'info' } | { kind: 'start'; load: number; reps: number; error?: string; confirm?: string } | { kind: 'finish'; missing: number } | { kind: 'stale'; message: string } | null;

const restFor = (id: string, s: Settings) => (getExercise(id).main ? s.restDefaults.main : s.restDefaults.accessory);
const restText = (id: string) => (getExercise(id).main ? 'rest 2–3 min' : 'rest 60–90 s');

/** Active session (spec 3.3, mockup active-session.html). */
export function Session({ draft: initial, settings, onPause, onFinished, onPlates }: {
  draft: Draft; settings: Settings; onPause: () => void; onFinished: (s: SummaryData) => void;
  /** "Can't load this?": pause (the draft is kept) and open Settings, Equipment, Plates. */
  onPlates?: () => void;
}) {
  const u = useUnits();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(initial);
  const [eq, setEq] = useState<EquipmentProfile | null>(null);
  const [ctx, setCtx] = useState<{ novice: boolean; weeksInApp: number; priorities?: MuscleGroup[] }>({ novice: false, weeksInApp: 99 });
  const [loggedIds, setLoggedIds] = useState<ReadonlySet<string> | null>(null);
  const [painLifts, setPainLifts] = useState<Set<string>>(() => new Set());
  const [e1rms, setE1rms] = useState<Map<string, number>>(() => new Map());
  const [edit, setEdit] = useState<number | null>(null);
  const [dock, setDock] = useState<DockValue>({ load: 0, reps: 0 });
  const [note, setNote] = useState<Note>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [saving, setSaving] = useState(false);
  const [, setTick] = useState(0);
  const lastLog = useRef(0);
  const exRef = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);

  // Load context once.
  useEffect(() => {
    (async () => {
      setEq(initial.equipment ?? await loadEquipment(db));
      setLoggedIds(new Set((await getAllLogs(db)).flatMap((l) => l.sets.filter((x) => !x.warmup).map((x) => x.exerciseId))));
      const p = await getProfile(db);
      if (p) setCtx({ novice: initialTrack(p.experienceMonths) === 'novice', weeksInApp: weeksSince(p.createdAt, new Date().toISOString()), priorities: p.priorities });
      const lifts = await db.lifts.bulkGet(initial.prescriptions.map((x) => x.exerciseId));
      setPainLifts(new Set(lifts.filter((l) => l?.painFlag).map((l) => l!.exerciseId)));
      setE1rms(new Map(lifts.flatMap((l) => (l && l.e1rm !== null ? [[l.exerciseId, l.e1rm] as [string, number]] : []))));
    })();
  }, [initial.prescriptions]);

  // Persist every change so a killed tab resumes exactly here.
  useEffect(() => { setMeta(db, DRAFT_KEY, draft); }, [draft]);

  // Elapsed time display, and the dock height for toast placement.
  useEffect(() => {
    const iv = setInterval(() => setTick((t) => t + 1), 30000);
    return () => { clearInterval(iv); document.documentElement.style.removeProperty('--dock-h'); };
  }, []);

  // Keep the screen awake during the session (released on leave / background).
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const get = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    get();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, []);

  const rx = draft.prescriptions;
  const cur = Math.min(draft.current, rx.length - 1);
  const p: Prescription = rx[cur];
  const ex = getExercise(p.exerciseId);
  const idxs = draft.entries.map((e, i) => (e.exerciseId === p.exerciseId ? i : -1)).filter((i) => i >= 0);
  const stopped = draft.stopped?.includes(p.exerciseId) ?? false;
  const nextIdx = stopped ? undefined : idxs.find((i) => !draft.entries[i].done);
  const active = edit ?? nextIdx;
  const setNo = active === undefined ? idxs.length : idxs.indexOf(active) + 1;
  const resting = !!draft.restEndsAt && Date.parse(draft.restEndsAt) > Date.now() && edit === null;
  const allDone = rx.every((x) => exerciseDone(draft, x.exerciseId));
  const bodyweight = !isLoadable(p.exerciseId);
  const working = draft.entries.some((e) => e.done);
  const canPair = !!partnerOf(draft, p.exerciseId) || !!rx[draft.current + 1];
  const canSwap = !idxs.some((i) => draft.entries[i].done);

  // Pre-fill the dock with the prescription for the current (or edited) set.
  useEffect(() => {
    if (active === undefined) return;
    const e = draft.entries[active];
    setDock({ load: e.load, reps: e.reps, rir: e.rir });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, cur, draft.entries[active ?? 0]?.target]);

  // Height of whichever bar is pinned at the bottom (rest timer or dock): toasts sit just above it.
  useEffect(() => {
    document.documentElement.style.setProperty('--dock-h', resting ? '112px' : '240px');
  }, [resting]);

  // Bring the exercise into view when it changes, and when the first set closes the warm-up above it.
  // The next frame, so the warm-up has already collapsed. Not on opening the screen.
  useEffect(() => {
    const key = `${cur}:${working}`;
    if (shown.current === null || shown.current === key) { shown.current = key; return; }
    shown.current = key;
    const f = requestAnimationFrame(() => exRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(f);
  }, [cur, working]);

  const update = (fn: (d: Draft) => Draft) => setDraft((d) => fn(d));

  // Resumed after rest ran out (or tab kill): move on from a finished exercise.
  useEffect(() => {
    if (active === undefined && !allDone && !resting) setDraft((d) => advance(d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, allDone, resting]);

  const advance = useCallback((d: Draft): Draft => {
    if (!exerciseDone(d, d.prescriptions[d.current].exerciseId)) return d;
    const next = d.prescriptions.findIndex((x, i) => i > d.current && !exerciseDone(d, x.exerciseId));
    const any = next >= 0 ? next : d.prescriptions.findIndex((x) => !exerciseDone(d, x.exerciseId));
    return any >= 0 ? { ...d, current: any } : d;
  }, []);

  function commit(idx: number, override: boolean, pain: boolean, value: DockValue = dock, confirmed = false) {
    const e = draft.entries[idx];
    if (edit !== null) {
      update((d) => ({ ...d, entries: d.entries.map((x, j) => (j === idx ? { ...x, ...value, override, pain: pain || x.pain, confirmed: confirmed || undefined } : x)) }));
      setEdit(null);
      toast({ message: 'Set updated' });
      return;
    }
    const adj = eq ? autoregulate({ exerciseId: e.exerciseId, load: e.target, reps: e.targetReps, targetRir: p.targetRir }, { reps: value.reps, rir: value.rir }, eq) : { kind: 'none' as const, load: e.target };
    update((d) => {
      const before = d.entries;
      let entries = before.map((x, j) => (j === idx ? { ...x, ...value, done: true, override: override || undefined, pain: pain || undefined, confirmed: confirmed || undefined } : x));
      if (adj.kind === 'down' && adj.load < e.target) {
        entries = entries.map((x, j) => (x.exerciseId === e.exerciseId && !x.done && j > idx ? { ...x, target: adj.load, load: adj.load } : x));
        setNote({ kind: 'down', exerciseId: e.exerciseId, load: adj.load, undo: before.map((x, j) => (j === idx ? entries[j] : x)) });
      } else if (adj.kind === 'offer_up') {
        setNote({ kind: 'up', exerciseId: e.exerciseId, load: adj.load });
      } else setNote(null);
      const finishedAll = d.prescriptions.every((x) => (x.exerciseId === e.exerciseId ? entries.filter((y) => y.exerciseId === x.exerciseId).every((y) => y.done) : exerciseDone(d, x.exerciseId)));
      const secs = restFor(e.exerciseId, settings);
      const go = afterSet(d, e.exerciseId, entries);
      return {
        ...d, entries, current: go.current,
        restEndsAt: finishedAll || !go.rest ? undefined : new Date(Date.now() + secs * 1000).toISOString(), restTotal: secs,
      };
    });
  }

  function logSet(pain = false) {
    const nowMs = Date.now();
    if (nowMs - lastLog.current < 600 || active === undefined) return; // double-tap guard
    lastLog.current = nowMs;
    const e = draft.entries[active];
    const check = checkOverride(e.target, dock.load, { ...ctx, painFlag: painLifts.has(e.exerciseId) });
    if (check.status === 'blocked') return setSheet({ kind: 'blocked', idx: active, message: check.message! });
    if (check.status === 'confirm' && check.pct > 0) return setSheet({ kind: 'over', idx: active, pct: check.pct, pain });
    // Outlier guard (G2): far above this lift's estimated max. Ask now, so a real set counts today.
    if (isOutlierSet(e1rms.get(e.exerciseId) ?? null, p, { ...dock })) return setSheet({ kind: 'outlier', idx: active, pain, value: { ...dock } });
    commit(active, false, pain);
  }

  function endRest() {
    update((d) => advance({ ...d, restEndsAt: undefined }));
  }

  function deleteSet(i: number) {
    const before = draft;
    update((d) => ({ ...d, entries: d.entries.map((x, j) => (j === i ? { ...x, done: false, load: x.target, reps: x.reps, pain: undefined, override: undefined, confirmed: undefined } : x)) }));
    setEdit(null);
    toast({ message: 'Set removed', undo: () => setDraft(before) });
  }

  async function swap(toId: string, { scope, anyway }: SwapChoice) {
    setSheet(null);
    const fromId = p.exerciseId;
    const planned = draft.session.exercises.find((x) => x.exerciseId === fromId) ?? { ...p, reasons: [] };
    const now = new Date().toISOString();
    const next = await prescribeSwap(db, planned, toId, { deload: draft.session.deload, lightDay: draft.lightDay, daysOff: draft.daysOff, now, session: draft.session, equipment: draft.equipment });
    // Future sessions hold fromId (after a cycle swap) or the root (after a today-only swap); both become toId.
    if (scope === 'cycle') await swapForCycle(db, fromId, toId, now, rootOf(draft, fromId), { anyway });
    update((d) => reorderDraft({
      ...d,
      session: { ...d.session, exercises: d.session.exercises.map((x) => (x.exerciseId === fromId ? swapPlanned(x, toId, d.session) : x)) },
      prescriptions: d.prescriptions.map((x) => (x.exerciseId === fromId ? next : x)),
      entries: d.entries.flatMap((x, j) => (x.exerciseId !== fromId ? [x] : d.entries.findIndex((y) => y.exerciseId === fromId) === j ? entriesFor(next) : [])),
      // Both scopes are saved on the log (finishDraft) so merge replay sees what was actually done.
      ...withSwap(d, rootOf(d, fromId), toId, scope),
    }, ctx.priorities));
    toast({ message: `Swapped to ${getExercise(toId).name}${scope === 'cycle' ? ' for the rest of this cycle' : ' for today'}` });
  }

  /** "Set my starting weight": the user's own set becomes this lift's baseline; re-prescribe it for today. */
  async function saveStart(load: number, reps: number, confirmed = false) {
    const now = new Date().toISOString();
    const res = await setStartingWeight(db, p.exerciseId, { load, reps }, now, { confirmed });
    // Refused or implausibly high: say so inside the sheet (confirm keeps the values for a second tap).
    if (!res.ok) { setSheet({ kind: 'start', load, reps, ...(res.confirm ? { confirm: res.message } : { error: res.message }) }); return; }
    setSheet(null);
    const id = p.exerciseId;
    const planned = draft.session.exercises.find((x) => x.exerciseId === id) ?? { ...p, reasons: [] };
    const next = await prescribeExercise(db, planned, { deload: draft.session.deload, lightDay: draft.lightDay, daysOff: draft.daysOff, now, equipment: draft.equipment });
    update((d) => ({
      ...d,
      prescriptions: d.prescriptions.map((x) => (x.exerciseId === id ? next : x)),
      entries: d.entries.flatMap((x, j) => (x.exerciseId !== id ? [x] : d.entries.findIndex((y) => y.exerciseId === id) === j ? entriesFor(next) : [])),
    }));
    toast({ message: `Starting weight saved: today's target is ${u.fmt(next.load)}` });
  }

  function stopExercise() {
    setSheet(null);
    update((d) => {
      const lastDone = d.entries.map((e, i) => (e.exerciseId === p.exerciseId && e.done ? i : -1)).filter((i) => i >= 0).pop();
      const entries = d.entries.map((e, i) => (i === lastDone ? { ...e, pain: true } : e));
      return advance({ ...d, entries, stopped: [...(d.stopped ?? []), p.exerciseId], restEndsAt: undefined });
    });
    toast({ message: `${ex.name} stopped for today` });
  }

  function requestFinish() {
    const missing = draft.entries.filter((e) => !e.done && !draft.stopped?.includes(e.exerciseId)).length;
    if (missing > 0) setSheet({ kind: 'finish', missing });
    else finish();
  }

  async function finish() {
    setSheet(null);
    setSaving(true);
    const done = draft.entries.filter((e) => e.done);
    const sets: LoggedSet[] = done.map((e) => ({
      exerciseId: e.exerciseId, load: e.load, reps: e.reps, rir: e.rir, pain: e.pain || undefined, override: e.override || undefined, confirmed: e.confirmed || undefined,
    }));
    // Each exercise's warm-up sets come before its work sets. They carry warmup: true and never count as work.
    const warmLogged = warmupSetsToLog(draft);
    const logged: LoggedSet[] = draft.prescriptions.flatMap((x) => [...warmLogged.filter((w) => w.exerciseId === x.exerciseId), ...sets.filter((w) => w.exerciseId === x.exerciseId)]);
    try {
      const previous = await getAllLogs(db);
      const now = new Date().toISOString();
      const logId = uid();
      const res = await finishDraft(db, draft, { id: logId, sets: logged, now });
      if (!res.ok) { setSaving(false); setSheet({ kind: 'stale', message: res.message }); return; }
      const below = draft.prescriptions.flatMap((x) => {
        const es = draft.entries.filter((e) => e.exerciseId === x.exerciseId);
        const missed = es.filter((e) => !e.done).length;
        const short = es.filter((e) => e.done && e.reps < e.targetReps).length;
        const name = getExercise(x.exerciseId).name;
        return [
          ...(missed ? [`${name}: ${missed} set${missed > 1 ? 's' : ''} not logged`] : []),
          ...(short ? [`${name}: ${short} set${short > 1 ? 's' : ''} under the target reps`] : []),
        ];
      });
      onFinished({
        minutes: Math.max(1, Math.round((Date.parse(now) - Date.parse(draft.startedAt)) / 60000)),
        sets: sets.length, planned: draft.entries.length, prs: findPRs(previous, logged), below, next: res.steps,
        short: done.filter((e) => e.reps < e.targetReps).length,
        lightDay: !!draft.lightDay, deload: draft.session.deload,
        ...(draft.adhoc ? { adhoc: { logId, counts: draft.adhoc.counts, at: now, muscles: [...new Set(logged.filter((x) => !x.warmup).flatMap((x) => muscleOf(x.exerciseId)))] } } : {}),
      });
    } catch {
      setSaving(false);
      toast({ message: "Couldn't save. Your sets are kept; try again." });
    }
  }

  async function discard() {
    await db.kv.delete(DRAFT_KEY);
    onPause();
  }

  const elapsed = Math.max(0, Math.round((Date.now() - Date.parse(draft.startedAt)) / 60000));
  const ramp = eq ? rampSets(ex, eq, p.load) : [];
  const exclude = useMemo(() => rx.map((x) => x.exerciseId), [rx]);
  const effort = effortLabel(p.targetRir, settings.effortScale);
  const repsLabel = repsText(p);
  const hint = goUpHint(p);

  return (
    <>
      <main className="app with-dock" style={{ paddingBottom: 280 }}>
        <div className="hdr">
          <button type="button" className="btn icon" aria-label="Pause and leave" onClick={onPause}><ArrowLeft aria-hidden /></button>
          <div className="grow hdr-title">
            <p className="eyebrow num nowrap">{draft.adhoc ? `Quick workout · ${draft.adhoc.locationName ?? 'Usual gym'}` : `Wk ${draft.session.week} · Day ${draft.session.day}`}</p>
            <p className="muted small num nowrap">{elapsed} min</p>
          </div>
          {draft.lightDay && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Light day</Badge>}
          {draft.session.deload && <Badge tone="light" icon={<Feather size={16} aria-hidden />}>Deload</Badge>}
          <Button size="sm" variant="ghost" onClick={requestFinish}>Finish</Button>
        </div>

        <nav className="exnav" aria-label="Exercises">
          {rx.map((x, i) => {
            const d = exerciseDone(draft, x.exerciseId);
            return (
              <button type="button" key={x.exerciseId} className={d ? 'dn' : undefined} aria-current={i === cur ? 'step' : undefined}
                onClick={() => { setEdit(null); update((dr) => ({ ...dr, current: i })); }}>
                {d && <Check size={16} strokeWidth={3} aria-hidden />}{getExercise(x.exerciseId).name}
                {d && <span className="sr-only"> (done)</span>}
              </button>
            );
          })}
        </nav>

        {draft.lightDay && (
          <div className="mt12"><Notice tone="light" title="Light day: one set fewer, stop a rep earlier.">
            Your readiness was low, so today keeps the habit without digging a hole. Progress continues next session.
          </Notice></div>
        )}
        {draft.session.deload && (
          <div className="mt12"><Notice tone="light" title="Deload: half the sets, lighter weight.">An easy week so you recover and come back stronger.</Notice></div>
        )}

        {settings.generalWarmup && (
          <GeneralWarmupCard exerciseIds={draft.session.exercises.map((x) => x.exerciseId)} warm={draft.warm}
            working={working} onTick={(key, on) => update((d) => withGeneralTick(d, key, on))} />
        )}

        <div ref={exRef} className="ex-anchor" />
        <Card className="mt12">
          {/* The name gets the full width; the actions sit on their own row so they never squeeze it. */}
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <h2>{ex.name}</h2>
              <p className="muted" style={{ marginTop: 2 }}>{stopped ? 'Stopped for today' : `Set ${Math.min(setNo, idxs.length)} of ${idxs.length} · ${restText(p.exerciseId)}${extraRepsNote(p) ? ` · ${extraRepsNote(p)}` : ''}`}</p>
            </div>
            <ExerciseInfoButton exerciseId={p.exerciseId} name={ex.name} />
          </div>
          {/* Swap is only offered before any set of this exercise is logged: logged sets must stay with
              the exercise they were done on (guarded in e2e: screens.spec.ts "swap hidden after a set"). */}
          {(canPair || canSwap) && (
            <div className="row mt8" data-testid="exercise-actions">
              {canSwap && <Button size="sm" onClick={() => setSheet({ kind: 'swap' })} icon={<Repeat size={20} aria-hidden />}>Swap</Button>}
              {canPair && (
                <Button size="sm" variant="ghost" data-testid="superset" aria-pressed={!!partnerOf(draft, p.exerciseId)}
                  onClick={() => update((d) => togglePair(d, p.exerciseId))} icon={<Link2 size={20} aria-hidden />}>
                  {partnerOf(draft, p.exerciseId) ? 'Unpair' : 'Superset'}
                </Button>
              )}
            </div>
          )}
          {isNewExercise(p.exerciseId, loggedIds) && (
            <button type="button" className="newex mt8" onClick={() => setSheet({ kind: 'info' })}>
              <Info size={20} aria-hidden /><span>New exercise. <u>See how</u></span>
            </button>
          )}
          {/* First encounter only: before any set of it is logged, here or in history. */}
          {isNewExercise(p.exerciseId, loggedIds) && !bodyweight && !idxs.some((i) => draft.entries[i].done) && (
            <button type="button" className="newex mt8" onClick={() => setSheet({ kind: 'start', load: p.load, reps: p.reps })}>
              <Scale size={20} aria-hidden /><span>Know your weight? <u>Set my starting weight</u></span>
            </button>
          )}
          <div className="target num">
            {!bodyweight && <div><small>Target</small><b>{u.fmt(draft.entries[active ?? idxs[0]]?.target ?? p.load)}</b></div>}
            <div><small>Reps</small><b>{repsLabel}</b></div>
            <div><small>Effort</small><b>{effort}</b></div>
          </div>
          {partnerOf(draft, p.exerciseId) && <p className="small mt8" data-testid="superset-note">Superset with {getExercise(partnerOf(draft, p.exerciseId)!).name}: one set of each, then rest.</p>}
          {hint && <p className="muted small mt8">{hint}</p>}
          <details className="why-box mt8">
            <summary><Info size={18} aria-hidden />{bodyweight ? 'Why these reps?' : `Why ${u.fmt(p.load)}?`}</summary>
            <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>{p.reasons.map((r) => <li key={r}>{explain(r)}</li>)}</ul>
          </details>
        </Card>

        <OutgrownHint rx={[p]} onOpen={onPause} />

        {note && note.exerciseId === p.exerciseId && note.kind === 'down' && (
          <div className="mt12"><Notice tone="warn" title={`That was harder than planned. Next sets drop to ${u.fmt(note.load)}.`}
            action={<Button size="sm" onClick={() => { update((d) => ({ ...d, entries: note.undo })); setNote(null); }}>Undo</Button>} /></div>
        )}
        {note && note.exerciseId === p.exerciseId && note.kind === 'up' && (
          <div className="mt12"><Notice tone="go" title={`Felt easy. Use ${u.fmt(note.load)} for the rest?`} action={
            <div className="row">
              <Button size="sm" variant="primary" onClick={() => { update((d) => ({ ...d, entries: d.entries.map((x) => (x.exerciseId === note.exerciseId && !x.done ? { ...x, target: note.load, load: note.load } : x)) })); setNote(null); }}>Use {u.fmt(note.load)}</Button>
              <Button size="sm" onClick={() => setNote(null)}>Keep {u.fmt(p.load)}</Button>
            </div>} /></div>
        )}

        {eq && <PlateMath exerciseId={p.exerciseId} load={dock.load || p.load} eq={eq} onCantLoad={onPlates} />}

        {eq && (
          <RampSets exerciseId={p.exerciseId} sets={ramp} eq={eq} warm={draft.warm}
            onSet={(key, set, state) => update((d) => withRampState(d, key, set, state))} />
        )}

        <section className="mt16">
          <h3>Sets</h3>
          <div className="sets num">
            {idxs.map((i, k) => (
              <SetRow scale={settings.effortScale} key={i} n={k + 1} e={draft.entries[i]} range={repsLabel} aim={aimOf(p)} rir={p.targetRir} current={i === nextIdx && edit === null} editing={edit === i} bodyweight={bodyweight}
                onEdit={() => setEdit(edit === i ? null : i)} onDelete={() => deleteSet(i)} />
            ))}
          </div>
        </section>
        {!stopped && (
          <p className="muted mt12">
            Something hurt? <button type="button" className="link danger" onClick={() => setSheet({ kind: 'pain' })}><Flag size={16} aria-hidden />Flag pain</button>
            <br />This lift won't get heavier until it feels fine.
          </p>
        )}
        {allDone && <Button variant="primary" size="lg" block className="mt16" onClick={requestFinish} loading={saving}>Finish session</Button>}
      </main>

      {resting && draft.restEndsAt ? (
        <RestTimer endsAt={draft.restEndsAt} sound={settings.sound} onDone={endRest}
          onAdjust={(s) => update((d) => ({ ...d, restEndsAt: new Date(Math.max(Date.now(), Date.parse(d.restEndsAt!) + s * 1000)).toISOString() }))} />
      ) : active !== undefined && eq ? (
        <Dock scale={settings.effortScale} exerciseId={p.exerciseId} eq={eq} value={dock} onChange={setDock} onLog={() => logSet()}
          note={`${setsReps(p)} · ${effort}${hint ? ` · ${hint}` : ''}`}
          label={edit !== null ? `Update set ${setNo}` : `Log set ${setNo}`}
          extra={edit !== null ? <Button block className="mt8" style={{ marginBottom: 8 }} onClick={() => setEdit(null)}>Cancel edit</Button> : undefined} />
      ) : null}

      {sheet?.kind === 'over' && (
        <Sheet title={`That's ${Math.round(sheet.pct * 100)}% over today's target. Log it anyway?`} onClose={() => setSheet(null)}
          actions={<>
            <Button variant="primary" block onClick={() => { setSheet(null); commit(sheet.idx, true, sheet.pain); }}>Log it</Button>
            <Button block onClick={() => { const v = { ...dock, load: draft.entries[sheet.idx].target }; setDock(v); setSheet(null); commit(sheet.idx, false, sheet.pain, v); }}>Use {u.fmt(draft.entries[sheet.idx].target)}</Button>
          </>}>
          <p className="muted">Heavier sets than planned don't count towards your estimated max, so one big day can't push the plan too far.</p>
        </Sheet>
      )}
      {sheet?.kind === 'outlier' && (
        <Sheet title={`${u.fmt(sheet.value.load)} × ${sheet.value.reps} is well above what you've done on ${ex.name}. Is that right?`} onClose={() => setSheet(null)} hideCancel
          actions={<>
            <Button variant="primary" block onClick={() => { setSheet(null); commit(sheet.idx, false, sheet.pain, sheet.value, true); }}>Yes, it's right</Button>
            <Button block onClick={() => setSheet(null)}>Fix it</Button>
          </>}>
          <p className="muted">If it's right, it counts from today and your plan catches up. If it was a typo, fix the weight or reps first.</p>
        </Sheet>
      )}
      {sheet?.kind === 'blocked' && (
        <Sheet title="Let's keep to the plan" onClose={() => setSheet(null)} hideCancel
          actions={<Button variant="primary" block onClick={() => { setDock({ ...dock, load: draft.entries[sheet.idx].target }); setSheet(null); }}>Use {u.fmt(draft.entries[sheet.idx].target)}</Button>}>
          <p className="muted">{sheet.message}</p>
        </Sheet>
      )}
      {sheet?.kind === 'pain' && (
        <Sheet title="Something hurt?" onClose={() => setSheet(null)} actions={<>
          {active !== undefined && <Button variant="danger-soft" block onClick={() => { setSheet(null); logSet(true); }}>Log this set and flag it</Button>}
          <Button variant="danger-soft" block onClick={stopExercise}>Stop this exercise for today</Button>
        </>}>
          <p className="muted">This lift won't get heavier until it feels fine. If pain persists, see a health professional.</p>
        </Sheet>
      )}
      {sheet?.kind === 'info' && <ExerciseInfoSheet exerciseId={p.exerciseId} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'start' && eq && (
        <Sheet title={`Set my starting weight: ${ex.name}`} onClose={() => setSheet(null)}
          actions={sheet.confirm
            ? <Button variant="primary" block onClick={() => saveStart(sheet.load, sheet.reps, true)}>Yes, use {u.fmt(sheet.load)} × {sheet.reps}</Button>
            : <Button variant="primary" block onClick={() => saveStart(sheet.load, sheet.reps)}>Use this starting weight</Button>}>
          <p className="muted">A weight you can lift for these reps with good form, close to your limit. We plan from it instead of the estimate.</p>
          <div className="mt12">
            <Stepper label="Starting weight" unit="kg" value={sheet.load} step={(v, d) => nextLoad(p.exerciseId, eq, v, d)}
              onChange={(load) => setSheet({ kind: 'start', load, reps: sheet.reps })} describe={(v) => `Weight ${v} kg`} />
          </div>
          <div className="mt12">
            <Stepper label="Reps" unit="reps" value={sheet.reps} min={1} step={(v, d) => Math.min(MAX_REPS_FOR_E1RM, Math.max(1, v + d))}
              onChange={(reps) => setSheet({ kind: 'start', load: sheet.load, reps })} describe={(v) => `${v} reps`} />
          </div>
          {sheet.error && <div className="mt12"><Notice tone="danger" role="alert" title={sheet.error} /></div>}
          {sheet.confirm && (
            <div className="mt12"><Notice tone="warn" role="alert" title={sheet.confirm}>
              If it's right, we start from it and the usual per-session limits still apply after that.
            </Notice></div>
          )}
        </Sheet>
      )}
      {sheet?.kind === 'swap' && eq && (
        <SwapSheet planned={draft.session.exercises.find((x) => x.exerciseId === p.exerciseId) ?? { ...p, reasons: [] }} eq={eq} session={draft.session}
          root={rootOf(draft, p.exerciseId)} exclude={exclude} opts={{ deload: draft.session.deload, lightDay: draft.lightDay }} todayOnly={!!draft.adhoc}
          onPick={swap} onEquipment={setEq} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'finish' && (
        <Sheet title={`${sheet.missing} set${sheet.missing > 1 ? 's' : ''} not logged. Finish anyway?`} onClose={() => setSheet(null)} cancelLabel="Keep training"
          actions={<Button variant="primary" block onClick={finish} loading={saving}>Finish session</Button>}>
          <p className="muted">Sets you didn't log are treated as skipped. That's fine; we'll pick up from here next time.</p>
        </Sheet>
      )}
      {sheet?.kind === 'stale' && (
        <Sheet title="This session can't be saved" onClose={() => setSheet(null)} actions={<Button variant="danger" block onClick={discard}>Discard session</Button>}>
          <p className="muted">{sheet.message}</p>
        </Sheet>
      )}
    </>
  );
}
