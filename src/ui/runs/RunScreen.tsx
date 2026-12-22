import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, HelpCircle, Pause, Play, Square } from 'lucide-react';
import { ceilSecs, elapsedMs, expandPhases, LEGACY_C25K_CYCLE_ID, pauseClock, phaseAt, programRun, resumeClock, startClock, structureError, totalSecs } from '../../engine';
import type { RunPhaseKind } from '../../engine';
import { clearRunDraft, saveRun, saveSettings, setRunDraft } from '../../data/app';
import type { RunDraft } from '../../data/app';
import type { Settings } from '../../data/db';
import { db } from '../../data/instance';
import { Badge, Button, CadenceRing, Card, Chip, Notice, Sheet, useToast } from '../components';
import type { RingState } from '../components';
import { fmtClock } from '../util';
import { countdownCue, finishCue, phaseCue, unlockAudio, canVibrate } from './cues';
import { DistanceNotes, IntervalEditor, minsText, parseKm, ProgramPicker, programLabel, RpePicker, structureText, toRunLog } from './RunForms';
import type { RunFormValue } from './RunForms';
import { draftWords, recoverName, workName } from './cardioCopy';
import { draftTitle } from './Runs';

export const PHASE_NAME: Record<RunPhaseKind, string> = { warmup: 'Warm-up', run: 'Run', walk: 'Walk', cooldown: 'Cool-down' };
const PHASE_LONG: Record<RunPhaseKind, string> = { warmup: 'Warm-up walk', run: 'Run', walk: 'Walk', cooldown: 'Cool-down walk' };

/** A general session (not run/walk): the draft follows a prescribed plan of segments. */
const isGeneral = (d: RunDraft) => !!d.sessionType && d.sessionType !== 'runwalk';

/** Phase names for a draft: run/walk keeps Run and Walk; other sessions say Hard, Steady, Uphill, Ride or Easy spin. */
function phaseNames(d: RunDraft): { short: Record<RunPhaseKind, string>; long: Record<RunPhaseKind, string> } {
  if (!isGeneral(d)) return { short: PHASE_NAME, long: PHASE_LONG };
  const m = d.modality ?? 'run';
  const zone = d.plan?.find((x) => x.kind === 'work')?.zone;
  const names = { warmup: 'Warm-up', run: workName(m, d.sessionType, zone), walk: recoverName(m, d.sessionType), cooldown: 'Cool-down' };
  return { short: names, long: { ...names, warmup: 'Warm-up, easy', cooldown: 'Cool-down, easy' } };
}

/** Help for the run screen, including what a web app can't do with the screen locked. */
function RunHelp({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="About the run timer" onClose={onClose} cancelLabel="Close">
      <div className="stack">
        <p className="muted">The timer works from the clock, not by counting ticks, so the time stays right if the screen locks or you switch apps. Pause stops it. Your run is saved as you go, so closing the app or refreshing doesn't lose it.</p>
        <p className="muted">At each change you get a beep{canVibrate ? ' and a vibration (turn either off below the controls)' : ' (turn it off below the controls)'}, and a 3-2-1 countdown before it.</p>
        <Notice tone="warn" title="On iPhone, keep the screen on">
          Web apps can't always play sounds or vibrate while the screen is locked or the app is in the background, and iPhones don't vibrate for web apps at all. The app asks to keep the screen on during a run; keep the volume up. The times on screen are always right.
        </Notice>
        <p className="muted small">Go at a pace where you could still talk. Walk whenever you need to.</p>
      </div>
    </Sheet>
  );
}

/** The run timer (Couch-to-5K): big phase display, time left, Cadence Ring of phases, cues, then the summary to save. */
export function RunScreen({ draft: initial, settings, onLeave, onSaved, onDiscarded, onSettingsChanged }: {
  draft: RunDraft; settings: Settings; onLeave: () => void; onSaved: () => void; onDiscarded: () => void; onSettingsChanged: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<RunDraft>(initial);
  const [cues, setCues] = useState({ beep: settings.runBeep, vibrate: settings.runVibrate });
  const [, setTick] = useState(0);
  const [sheet, setSheet] = useState<'help' | 'stop' | 'change' | 'discard' | null>(null);
  const [announce, setAnnounce] = useState('');
  const [form, setForm] = useState<Pick<RunFormValue, 'distance' | 'rpe' | 'notes'>>({ distance: '', rpe: null, notes: '' });
  const [pain, setPain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<RunDraft | null>(null);

  const phases = expandPhases(draft.structure);
  const { short: NAME, long: LONG } = phaseNames(draft);
  const general = isGeneral(draft);
  const now = Date.now();
  const elapsed = draft.clock ? elapsedMs(draft.clock, now) / 1000 : 0;
  const st = phaseAt(phases, elapsed);
  const running = !!draft.clock && draft.clock.pausedAt === null && !draft.ended;
  const paused = !!draft.clock && draft.clock.pausedAt !== null && !draft.ended;

  // Persist every change so a refresh or a killed tab resumes exactly here.
  useEffect(() => { setRunDraft(db, draft); }, [draft]);

  // Re-render a few times a second while running. The time shown comes from the clock, not from these ticks.
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(iv);
  }, [running]);

  // Keep the screen on while running (where supported; released when paused, finished or left).
  useEffect(() => {
    if (!running) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const get = async () => {
      try { const l = await navigator.wakeLock?.request('screen'); if (gone) l?.release().catch(() => {}); else lock = l ?? null; } catch { /* not allowed or unsupported */ }
    };
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    get();
    document.addEventListener('visibilitychange', vis);
    return () => { gone = true; document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, [running]);

  // Cues at each phase change and for the last 3 seconds of a phase. Starts from where the run is (no cue storm after a reload).
  const lastIdx = useRef(st.index);
  const lastCount = useRef(ceilSecs(st.left));
  const cuesRef = useRef(cues);
  cuesRef.current = cues;
  useEffect(() => {
    if (!running) { lastIdx.current = st.index; lastCount.current = ceilSecs(st.left); return; }
    if (st.index !== lastIdx.current) {
      lastIdx.current = st.index;
      lastCount.current = ceilSecs(st.left);
      if (st.done) {
        finishCue(cuesRef.current);
        setAnnounce('Run complete');
        setDraft((d) => ({ ...d, ended: true, clock: d.clock && pauseClock(d.clock, d.clock.startedAt + d.clock.pausedMs + totalSecs(d.structure) * 1000) }));
      } else {
        phaseCue(st.phase!.kind, cuesRef.current);
        setAnnounce(`${LONG[st.phase!.kind]}, ${minsText(st.phase!.secs)}`);
      }
      return;
    }
    const c = ceilSecs(st.left);
    if (c !== lastCount.current) {
      lastCount.current = c;
      if (c >= 1 && c <= 3) { countdownCue(cuesRef.current); setAnnounce(String(c)); }
    }
  });

  const start = () => {
    unlockAudio();
    const t = Date.now();
    lastIdx.current = 0;
    lastCount.current = ceilSecs(phases[0]?.secs ?? 0);
    phaseCue(phases[0].kind, cues);
    setAnnounce(`${LONG[phases[0].kind]}, ${minsText(phases[0].secs)}`);
    setDraft((d) => ({ ...d, clock: startClock(t), startedIso: new Date(t).toISOString() }));
  };
  const pause = () => { setDraft((d) => ({ ...d, clock: d.clock && pauseClock(d.clock, Date.now()) })); setAnnounce('Paused'); };
  const resume = () => { unlockAudio(); setDraft((d) => ({ ...d, ended: false, clock: d.clock && resumeClock(d.clock, Date.now()) })); setAnnounce('Resumed'); };
  const stopNow = () => { setDraft((d) => ({ ...d, ended: true, clock: d.clock && pauseClock(d.clock, Date.now()) })); setSheet(null); };
  const toggleCue = async (k: 'beep' | 'vibrate') => {
    const next = { ...cues, [k]: !cues[k] };
    setCues(next);
    if (next.beep) unlockAudio();
    await saveSettings(db, { runBeep: next.beep, runVibrate: next.vibrate });
    onSettingsChanged();
  };
  const discard = async () => { await clearRunDraft(db); onDiscarded(); };

  async function save() {
    if (Number.isNaN(parseKm(form.distance))) { setError('Distance must be a number, like 3.8.'); return; }
    setSaving(true);
    const v: RunFormValue = { date: draft.startedIso ?? new Date().toISOString(), modality: draft.modality ?? 'run', incline: '', planned: draft.planned, structure: draft.structure, durationSecs: Math.max(1, elapsed), ...form };
    const log = toRunLog(v, draft.id, 'timer');
    // Keep the plan reference so the log feeds replay (a Couch-to-5K run is relinked from its program run when saved).
    const followsPlan = draft.cycleId && (draft.cycleId !== LEGACY_C25K_CYCLE_ID || draft.planned);
    if (followsPlan) {
      Object.assign(log, { cycleId: draft.cycleId, plannedSessionId: draft.plannedSessionId, ...(draft.sessionType ? { sessionType: draft.sessionType } : {}), ...(draft.plan ? { plan: draft.plan } : {}) });
    }
    if (elapsed < st.total - 0.5) log.stoppedEarly = true;
    if (pain) log.pain = true;
    const r = await saveRun(db, log, new Date().toISOString());
    setSaving(false);
    if (!r.ok) { setError(r.message); return; }
    await clearRunDraft(db);
    toast({ message: 'Run saved' });
    onSaved();
  }

  const title = draft.planned ? programLabel(draft.planned) : draftTitle(draft);
  const noun = (draft.modality ?? 'run') === 'run' ? 'run' : 'session';
  const header = (
    <div className="row">
      <button type="button" className="btn icon" aria-label="Back to Cardio" onClick={onLeave}><ArrowLeft aria-hidden /></button>
      <div className="grow"><p className="eyebrow">{draft.planned ? 'Couch-to-5K' : general ? 'Cardio' : 'Run'}</p></div>
      <button type="button" className="btn icon" aria-label="About the run timer" onClick={() => setSheet('help')}><HelpCircle aria-hidden /></button>
    </div>
  );
  const help = sheet === 'help' && <RunHelp onClose={() => setSheet(null)} />;
  const live = <span className="sr-only" aria-live="assertive" role="status">{announce}</span>;

  // Finished or stopped: confirm and save.
  if (draft.ended) {
    const complete = elapsed >= st.total - 0.5;
    return (
      <main className="app run-screen with-footer">
        {header}
        <h1>{complete ? `${noun === 'run' ? 'Run' : 'Session'} done. Nice work.` : `${noun === 'run' ? 'Run' : 'Session'} stopped`}</h1>
        <p className="muted">{title} · {structureText(draft.structure, draftWords(draft))}</p>
        <div className="row mt12" style={{ gap: 12 }}>
          <Card className="grow"><p className="eyebrow">Time</p><p className="display num" data-testid="run-duration">{fmtClock(Math.floor(elapsed))}</p></Card>
          <Card className="grow"><p className="eyebrow">{general ? NAME.run : 'Running'}</p><p className="display num">{fmtClock(Math.floor(phases.filter((p, i) => p.kind === 'run' && (i < st.index || st.done)).reduce((a, p) => a + p.secs, 0) + (st.phase?.kind === 'run' ? st.phase.secs - st.left : 0)))}</p></Card>
        </div>
        {!complete && <Button block variant="ghost" className="mt8" icon={<Play aria-hidden />} onClick={resume}>Keep going</Button>}
        <Card className="stack mt12">
          <DistanceNotes v={{ ...form, date: '', modality: 'run', incline: '', structure: draft.structure, durationSecs: 0 }} set={(p) => { setError(null); setForm((f) => ({ ...f, ...p })); }} />
          <RpePicker value={form.rpe} onChange={(rpe) => setForm((f) => ({ ...f, rpe }))} />
          {draft.targetRpe !== undefined && <p className="muted small">Planned effort: RPE {draft.targetRpe}. At or under it, the next session steps up; harder, it holds.</p>}
          <label className="check"><input type="checkbox" checked={pain} onChange={(e) => setPain(e.target.checked)} /><span>I had pain during this {noun}</span></label>
          {pain && <p className="muted small">The next sessions stay easier until one is pain-free. Rest, and stop if it comes back.</p>}
        </Card>
        {error && <p className="field-error" role="alert">{error}</p>}
        <Button variant="ghost" block className="mt12" onClick={() => setSheet('discard')}>Discard this {noun}</Button>
        <div className="footer"><div className="inner">
          <Button variant="primary" size="lg" block loading={saving} icon={<Check aria-hidden />} onClick={save}>{noun === 'run' ? 'Save run' : 'Save session'}</Button>
        </div></div>
        {sheet === 'discard' && (
          <Sheet title={`Discard this ${noun}?`} onClose={() => setSheet(null)} actions={<Button variant="danger" block onClick={discard}>Discard</Button>}>
            <p className="muted">It won't be saved to your history.</p>
          </Sheet>
        )}
        {help}
        {live}
      </main>
    );
  }

  const states: RingState[] = phases.map((_, i) => (!draft.clock ? 'todo' : i < st.index ? 'done' : i === st.index ? 'now' : 'todo'));
  const phase = st.phase ?? phases[0];
  const left = draft.clock ? st.left : phase.secs;
  const next = phases[(draft.clock ? st.index : 0) + 1];
  const count = ceilSecs(left);

  return (
    <main className="app run-screen">
      {header}
      <h1 className="run-title num">{title}</h1>
      {draft.targetRpe !== undefined && <p className="muted small num" style={{ textAlign: 'center' }} data-testid="run-target">Target effort: RPE {draft.targetRpe}</p>}
      <div className="run-hero">
        <p className={`run-phase ${phase.kind}${paused ? ' is-paused' : ''}`} data-testid="run-phase">{NAME[phase.kind]}</p>
        <div className="run-ring">
          <CadenceRing states={states} weights={phases.map((p) => p.secs)} size={248} stroke={14} gap={30} draw={false}
            label={`Phase ${Math.min(st.index + 1, phases.length)} of ${phases.length}`} />
          <div className="run-ring-c" aria-hidden>
            <span className={`run-left${running && count <= 3 ? ' soon' : ''}`}>{fmtClock(count)}</span>
            <span className="eyebrow">{draft.clock ? (paused ? 'Paused' : 'left') : 'ready'}</span>
          </div>
        </div>
        <p className="muted num run-next">{next ? <>Next: <b>{LONG[next.kind]}</b> · {fmtClock(next.secs)}</> : 'Last one'}</p>
      </div>
      <div className="run-stats num" role="group" aria-label="Run time">
        <div><small>Elapsed</small><b data-testid="run-elapsed">{fmtClock(Math.floor(st.elapsed))}</b></div>
        <div><small>Remaining</small><b>{fmtClock(Math.ceil(st.total - st.elapsed))}</b></div>
        <div><small>Total</small><b>{fmtClock(st.total)}</b></div>
      </div>

      <div className="row mt16">
        {!draft.clock && <Button variant="primary" size="lg" className="grow" icon={<Play aria-hidden />} onClick={start} disabled={!!structureError(draft.structure)}>Start timer</Button>}
        {running && <Button variant="primary" size="lg" className="grow" icon={<Pause aria-hidden />} onClick={pause}>Pause</Button>}
        {paused && <Button variant="primary" size="lg" className="grow" icon={<Play aria-hidden />} onClick={resume}>Resume</Button>}
        {draft.clock && <Button variant="danger-soft" size="lg" icon={<Square aria-hidden />} onClick={() => setSheet('stop')}>Stop</Button>}
      </div>
      <div className="row mt12 run-cues" role="group" aria-label="Cues">
        <Chip pressed={cues.beep} onClick={() => toggleCue('beep')}>Beep</Chip>
        {canVibrate && <Chip pressed={cues.vibrate} onClick={() => toggleCue('vibrate')}>Vibrate</Chip>}
        {paused && <Badge tone="warn">Paused</Badge>}
      </div>

      {!draft.clock && (
        <div className="row between mt12" style={{ alignItems: 'flex-start' }}>
          <p className="muted small grow num" style={{ paddingTop: 12 }}>{structureText(draft.structure, draftWords(draft))}</p>
          {!general && <button type="button" className="link" onClick={() => { setEditing(draft); setSheet('change'); }}>Change</button>}
        </div>
      )}

      <Card className="mt16" aria-label="Phases">
        <h3>Phases</h3>
        <ol className="phase-list num" data-testid="phase-list">
          {phases.map((p, i) => {
            const state = !draft.clock ? '' : i < st.index ? 'done' : i === st.index ? 'cur' : '';
            return (
              <li key={i} className={`${state} k-${p.kind}`} aria-current={state === 'cur' ? 'step' : undefined}>
                <span className="dot" aria-hidden>{state === 'done' ? <Check size={14} strokeWidth={3} /> : null}</span>
                <span className="grow">{LONG[p.kind]}</span>
                <span className="muted">{fmtClock(p.secs)}</span>
                {state === 'done' && <span className="sr-only">, done</span>}
              </li>
            );
          })}
        </ol>
      </Card>
      {!draft.clock && <Button variant="ghost" block className="mt12" onClick={discard}>Cancel</Button>}

      {sheet === 'stop' && (
        <Sheet title={`Stop this ${noun}?`} onClose={() => setSheet(null)} actions={<>
          <Button variant="primary" block onClick={stopNow}>Stop and log it</Button>
          <Button variant="danger-soft" block onClick={() => setSheet('discard')}>Discard {noun}</Button>
        </>} cancelLabel="Keep going">
          <p className="muted num">You're {fmtClock(Math.floor(st.elapsed))} in. You can log what you've done so far.</p>
        </Sheet>
      )}
      {sheet === 'discard' && (
        <Sheet title={`Discard this ${noun}?`} onClose={() => setSheet(null)} actions={<Button variant="danger" block onClick={discard}>Discard</Button>}>
          <p className="muted">It won't be saved to your history.</p>
        </Sheet>
      )}
      {sheet === 'change' && editing && (
        <Sheet title="Choose your run" onClose={() => setSheet(null)} actions={
          <Button variant="primary" block disabled={!!structureError(editing.structure)} onClick={() => { setDraft(editing); setSheet(null); }}>Use this run</Button>}>
          <div className="stack">
            <label className="check"><input type="checkbox" checked={!!editing.planned} onChange={(e) => setEditing({ ...editing, planned: e.target.checked ? (draft.planned ?? { program: 'c25k', week: 1, run: 1 }) : undefined })} /><span>Part of Couch-to-5K</span></label>
            {editing.planned && <ProgramPicker value={editing.planned} onPick={(p) => setEditing({ ...editing, planned: p, structure: programRun(p.week, p.run) })} />}
            <IntervalEditor value={editing.structure} week={editing.planned?.week} onChange={(s) => setEditing({ ...editing, structure: s })} />
          </div>
        </Sheet>
      )}
      {help}
      {live}
    </main>
  );
}
