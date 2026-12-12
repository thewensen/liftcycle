import { useEffect, useState } from 'react';
import { CalendarClock, FastForward, Feather, Footprints, History, Info, Play, Plus, RefreshCw, Repeat, Settings2, Shield } from 'lucide-react';
import { describeBlocks, modalityOf, nextRunDay, programRun, PROGRAM_WEEKS, repeatWeekRef, segmentsToStructure, totalSecs, weeksDone, WEEKDAY_SHORT } from '../../engine';
import type { CardioCycle, CardioPrescription, RunLog, RunProgramRef } from '../../engine';
import { deleteRun, draftFromPrescription, getRunDraft, listRuns, nextRun, repeatRunWeek, restoreRun, saveRun, saveRunPlan, skipRun } from '../../data/app';
import type { CardioWeek, RunDraft } from '../../data/app';
import { db } from '../../data/instance';
import { Badge, Button, CadenceRing, Card, Notice, Sheet, Skeleton, useToast } from '../components';
import type { RingState } from '../components';
import { fmtClock, fmtDate, fmtDay, uid } from '../util';
import { isC25k, programName, recoverName, rxLabel, segmentsText, sessionTitle, targetText, workName } from './cardioCopy';
import { CardioSetupSheet, setupOf } from './CardioSetup';
import { useCardioWeek } from './WeekCalendar';
import { MODALITY_LABEL, minsText, PastRunForm, parseIncline, parseKm, programLabel, structureText, toRunLog, unverifiedNote } from './RunForms';
import { LinkRunSheet, LinkSuggestion, ProgramRunRow } from './RunLink';
import { nudgeText, RunScheduleSheet } from './RunSchedule';
import { useRunPlan } from './useRunPlan';
import type { RunPlanState } from './useRunPlan';
import type { RunFormValue } from './RunForms';

/** A new run draft (not started) for a program run. */
export const newRunDraft = (p: RunProgramRef): RunDraft => ({ id: uid(), planned: p, structure: programRun(p.week, p.run), clock: null });

/** Runs, the next program run and any run in progress. */
export function useRuns(deps: unknown[] = []) {
  const [state, setState] = useState<{ runs: RunLog[]; next: RunProgramRef; draft: RunDraft | null } | null>(null);
  const load = async () => {
    const [runs, next, draft] = await Promise.all([listRuns(db), nextRun(db), getRunDraft(db)]);
    setState({ runs, next, draft });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(() => setState({ runs: [], next: { program: 'c25k', week: 1, run: 1 }, draft: null })); }, deps);
  return { state, reload: load };
}

/** When the next session is placed on the week calendar: "Today", "Tomorrow" or "Thu 17 Dec". */
export function whenText(w: CardioWeek): string | null {
  const rx = w.now.rx;
  if (!rx) return null;
  const day = w.days.find((d) => d.planned.some((p) => p.session.id === rx.sessionId));
  if (!day) return null;
  if (day.date === w.now.today) return 'Today';
  const tomorrow = w.days.find((d) => d.date > w.now.today);
  return tomorrow && tomorrow.date === day.date ? 'Tomorrow' : fmtDay(day.date);
}

/** One line for a prescription: "38 min · 4 × (5' run + 2' walk)". */
export const rxSummary = (rx: CardioPrescription) => `${minsText(rx.totalSecs)} · ${rx.structure ? describeBlocks(rx.structure) : segmentsText(rx.segments, rx.modality, rx.type)}`;

/**
 * Today card: the next prescribed cardio session ("Next run: Week 1 · Run 3"), or resume one in progress. Same shape as
 * the lifting card beside it. `compact` (after today's work is done) keeps it as an optional "Start early".
 */
export function NextRunCard({ onOpen, compact }: { onOpen: (d: RunDraft) => void; compact?: boolean }) {
  const { state } = useRuns();
  const { state: w } = useCardioWeek();
  if (!state || !w) return null;
  const { draft } = state;
  const { cycle, rx } = w.now;
  if (!draft && !rx) return null;
  const c25k = isC25k(cycle);
  const when = whenText(w);
  return (
    <Card className="mt12 session-card run-card" aria-label={c25k ? 'Next run' : 'Next cardio session'} data-testid="next-run-card">
      <div className="row">
        <span className="run-ic cardio" aria-hidden><Footprints size={22} /></span>
        <div className="grow">
          {draft ? (
            <>
              <p className="eyebrow">{draft.clock ? 'Cardio · in progress' : 'Cardio · ready'}</p>
              <h2 className="num">{draft.planned ? programLabel(draft.planned) : draftTitle(draft)}</h2>
            </>
          ) : rx && (
            <>
              <p className="eyebrow" data-testid="next-run-when">{c25k ? 'Next run' : 'Next cardio'}{when ? ` · ${when}` : ''}</p>
              <h2 className="num">{rxLabel(cycle, rx)}</h2>
              <p className="muted small num">{rxSummary(rx)}</p>
              {c25k && unverifiedNote(rx.week) && <p className="muted small">{unverifiedNote(rx.week)}</p>}
            </>
          )}
        </div>
      </div>
      <Button size="lg" variant={compact && !draft ? 'secondary' : 'primary'} block className="mt12" icon={<Play aria-hidden />} disabled={!draft && !!rx?.rest}
        onClick={() => onOpen(draft ?? draftFromPrescription(cycle, rx!, uid()))}>{draft ? 'Resume' : compact ? 'Start early' : 'Start'}</Button>
    </Card>
  );
}

/** Title of a draft that is not a program run. */
export const draftTitle = (d: RunDraft) => (d.sessionType && d.sessionType !== 'runwalk' ? sessionTitle(d.sessionType, d.modality ?? 'run') : 'Free run');

export function programRing(runs: RunLog[], next: RunProgramRef) {
  const done = weeksDone(runs);
  const states: RingState[] = Array.from({ length: PROGRAM_WEEKS }, (_, i) => (done[i] ? 'done' : i + 1 === next.week ? 'now' : 'todo'));
  return { states, label: `Couch-to-5K week ${next.week} of ${PROGRAM_WEEKS}.` };
}

const blankPast = (next: RunProgramRef): RunFormValue => {
  const structure = programRun(next.week, next.run);
  return { date: new Date().toISOString(), modality: 'run', planned: next, structure, durationSecs: totalSecs(structure), distance: '', incline: '', rpe: null, notes: '' };
};
const fromLog = (r: RunLog): RunFormValue => ({
  date: r.date, modality: modalityOf(r), planned: r.planned, structure: r.structure, durationSecs: r.durationSecs, distance: r.distanceKm !== undefined ? String(r.distanceKm) : '',
  incline: r.inclinePct !== undefined ? String(r.inclinePct) : '', rpe: r.rpe ?? null, notes: r.notes ?? '',
});

/** History row title: the program run, "Free run", "Incline walk" or "Cycling". */
export const logTitle = (r: RunLog) => (r.planned && modalityOf(r) === 'run' ? programLabel(r.planned)
  : r.cycleId && r.sessionType && r.sessionType !== 'runwalk' ? sessionTitle(r.sessionType, modalityOf(r))
    : modalityOf(r) === 'run' ? 'Free run' : MODALITY_LABEL[modalityOf(r)]);
/** History row detail after the date: intervals for a run, the incline for a walk. */
const logDetail = (r: RunLog) => (modalityOf(r) === 'run' ? describeBlocks(r.structure)
  : r.inclinePct !== undefined ? `${r.inclinePct.toLocaleString('en-AU')}% incline` : '');

/** Monday 00:00 local of the week containing `d`. */
const weekStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

/** Cardio-cycle progress ring: weeks done, this week, still to come. */
function cycleRingOf(cycle: CardioCycle, week: number) {
  const states: RingState[] = Array.from({ length: cycle.weeks }, (_, i) => (i + 1 < week ? 'done' : i + 1 === week ? 'now' : 'todo'));
  return { states, label: `${programName(cycle)} week ${week} of ${cycle.weeks}.` };
}

/** The phases of a prescription, grouped: warm-up, repeats of work and recovery, cool-down. */
function PhaseSummary({ rx }: { rx: CardioPrescription }) {
  const s = rx.structure ?? segmentsToStructure(rx.segments);
  const work = rx.segments.find((x) => x.kind === 'work');
  const w = workName(rx.modality, rx.type, work?.zone);
  const r = recoverName(rx.modality, rx.type);
  const warm = rx.type === 'runwalk' ? 'Warm-up walk' : 'Warm-up';
  const cool = rx.type === 'runwalk' ? 'Cool-down walk' : 'Cool-down';
  return (
    <ol className="phase-list num compact" data-testid="rx-phases" aria-label="Phases and intervals">
      {s.warmup > 0 && <li className="k-warmup"><span className="dot" aria-hidden /><span className="grow">{warm}</span><span className="muted">{fmtClock(s.warmup)}</span></li>}
      {s.blocks.map((b, i) => (
        <li key={i} className="k-run"><span className="dot" aria-hidden /><span className="grow">{b.reps > 1 ? `${b.reps} × ` : ''}{w} {fmtClock(b.run)}{b.walk ? ` + ${r.toLowerCase()} ${fmtClock(b.walk)}` : ''}</span></li>
      ))}
      {s.cooldown > 0 && <li className="k-cooldown"><span className="dot" aria-hidden /><span className="grow">{cool}</span><span className="muted">{fmtClock(s.cooldown)}</span></li>}
    </ol>
  );
}

/** "This week" hero: the next prescribed session with its structure, target effort and the reasons behind it. */
function NextCardioHero({ w, runs, onStart, onSetup }: { w: CardioWeek; runs: RunLog[]; onStart: (d: RunDraft) => void; onSetup: () => void }) {
  const { cycle, rx } = w.now;
  const c25k = isC25k(cycle);
  if (!rx) {
    return (
      <Card hero className="mt12" aria-label="Next session">
        <p className="eyebrow">{programName(cycle)}</p>
        <h2>Program complete. Nice work.</h2>
        <p className="muted">Choose your next cardio goal to keep going.</p>
        <Button variant="primary" size="lg" block className="mt16" onClick={onSetup}>Choose a cardio goal</Button>
      </Card>
    );
  }
  const ring = c25k ? programRing(runs, { program: 'c25k', week: rx.week, run: rx.slot }) : cycleRingOf(cycle, rx.week);
  const when = whenText(w);
  return (
    <Card hero className="mt12" aria-label={c25k ? 'Next run' : 'Next session'} data-testid="next-cardio">
      <div className="hero-row">
        <CadenceRing states={ring.states} size={108} stroke={10} center={rx.week} label={ring.label} />
        <div className="grow">
          <p className="eyebrow">{c25k ? 'Next run' : 'Next session'}{when ? ` · ${when}` : ''}</p>
          <h2 className="num">{rxLabel(cycle, rx)}</h2>
          <p className="muted small num">{rxSummary(rx)}</p>
          {c25k && unverifiedNote(rx.week) && <p className="muted small" data-testid="unverified-note">{unverifiedNote(rx.week)}</p>}
        </div>
      </div>
      <div className="row mt12" style={{ gap: 6, flexWrap: 'wrap' }}>
        {rx.recovery && <Badge tone="light" icon={<Feather size={14} aria-hidden />}>Recovery week</Badge>}
        {rx.taper && <Badge tone="light" icon={<Feather size={14} aria-hidden />}>Taper</Badge>}
        {rx.capped.length > 0 && <Badge tone="warn" icon={<Shield size={14} aria-hidden />}>Capped</Badge>}
      </div>
      <p className="small mt8" data-testid="rx-target"><b>{targetText(rx)}</b></p>
      <PhaseSummary rx={rx} />
      {rx.reasons.length > 0 && (
        <ul className="reasons small mt8" data-testid="rx-reasons" aria-label="Why this session">
          {rx.reasons.map((r) => <li key={r}><Info size={16} aria-hidden /><span>{r}</span></li>)}
        </ul>
      )}
      {rx.rest ? (
        <div className="mt12"><Notice tone="light" title="Rest today">This week's cardio minutes are used up. Move this session to next week.</Notice></div>
      ) : (
        <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => onStart(draftFromPrescription(cycle, rx, uid()))}>
          {rx.modality === 'run' ? 'Start run' : 'Start session'}
        </Button>
      )}
    </Card>
  );
}

/** Program card: the cycle, where you are, and the setup and rebuild actions. */
function ProgramCard({ w, onChange, onRebuild }: { w: CardioWeek; onChange: () => void; onRebuild: () => void }) {
  const { cycle, rx, saved } = w.now;
  return (
    <Card className="mt12" aria-label="Cardio program" data-testid="cardio-program">
      <div className="row between">
        <div className="grow">
          <p className="eyebrow">Program</p>
          <h3>{programName(cycle)}</h3>
          <p className="muted small num">{rx ? `Week ${rx.week} of ${cycle.weeks}` : 'Complete'} · {w.runPlan.runsPerWeek} session{w.runPlan.runsPerWeek > 1 ? 's' : ''} a week{cycle.rebuilds ? ` · rebuilt ${cycle.rebuilds}×` : ''}</p>
        </div>
      </div>
      <div className="row mt12" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Button size="sm" icon={<Settings2 size={18} aria-hidden />} onClick={onChange}>Change program</Button>
        {saved && <Button size="sm" icon={<RefreshCw size={18} aria-hidden />} onClick={onRebuild}>Rebuild cardio plan</Button>}
      </div>
      <p className="muted small mt8">Progress comes from your logged sessions, so a change or rebuild keeps them. Your lifting plan stays as it is.</p>
    </Card>
  );
}

/** Cardio tab: this week (next prescribed session and the shared calendar), the program, logging and history. */
export function Runs({ onOpen }: { onOpen: (d: RunDraft) => void }) {
  const toast = useToast();
  const { state, reload } = useRuns();
  const [sheet, setSheet] = useState<{ id: string; value: RunFormValue; source: RunLog['source']; existing?: RunLog } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [setup, setSetup] = useState<'change' | 'rebuild' | null>(null);
  const [linking, setLinking] = useState<RunLog | null>(null);
  const { state: ps, reload: reloadPlan } = useRunPlan();
  const { state: w, reload: reloadWeek } = useCardioWeek();
  const refresh = () => { reload(); reloadPlan(); reloadWeek(); };
  if (!state || !w) return <main className="app"><Skeleton /></main>;
  const { runs, next, draft } = state;
  const since = weekStart(new Date()).toISOString();
  const week = runs.filter((r) => r.date >= since);
  const km = week.reduce((a, r) => a + (r.distanceKm ?? 0), 0);
  const c25k = isC25k(w.now.cycle);

  async function submit() {
    if (!sheet) return;
    if (Number.isNaN(parseKm(sheet.value.distance))) { setError('Distance must be a number, like 3.8.'); return; }
    if (sheet.value.modality === 'incline-walk' && Number.isNaN(parseIncline(sheet.value.incline))) { setError('Incline must be a number from 0 to 40, like 12.'); return; }
    const r = await saveRun(db, toRunLog(sheet.value, sheet.id, sheet.source, sheet.existing), new Date().toISOString());
    if (!r.ok) { setError(r.message); return; }
    setSheet(null);
    toast({ message: sheet.existing ? 'Session updated' : 'Session logged' });
    refresh();
  }
  async function remove() {
    if (!sheet?.existing) return;
    const gone = await deleteRun(db, sheet.existing.id);
    setSheet(null);
    refresh();
    if (gone) toast({ message: 'Session deleted', undo: async () => { await restoreRun(db, gone); refresh(); } });
  }

  return (
    <main className="app">
      <p className="eyebrow">{programName(w.now.cycle)}</p>
      <h1>Cardio</h1>
      {draft ? (
        <Card hero className="mt12" aria-label="Run in progress">
          <p className="eyebrow">{draft.clock ? 'Session in progress' : 'Session ready'}</p>
          <h2 className="num" style={{ margin: '4px 0 4px' }}>{draft.planned ? programLabel(draft.planned) : draftTitle(draft)}</h2>
          <p className="muted">{structureText(draft.structure)}</p>
          <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => onOpen(draft)}>Resume</Button>
        </Card>
      ) : (
        <NextCardioHero w={w} runs={runs} onStart={onOpen} onSetup={() => setSetup('change')} />
      )}
      {w.recovery?.reason && (
        <div className="mt12" data-testid="recovery-align"><Notice tone="light" title={w.recovery.moved ? 'Line up your recovery week' : 'Recovery week lined up'}>
          {w.recovery.moved ? `Suggested: take your cardio recovery week the week of ${fmtDay(w.recovery.weekStart)}, the same week as your lifting deload. You can keep it where it is.` : w.recovery.reason}
        </Notice></div>
      )}
      {c25k && <LinkSuggestion runs={runs} onChanged={refresh} />}
      <Button block className="mt12" icon={<Plus aria-hidden />} onClick={() => { setError(null); setSheet({ id: uid(), value: blankPast(next), source: 'manual' }); }}>Log a cardio session</Button>
      <ProgramCard w={w} onChange={() => setSetup('change')} onRebuild={() => setSetup('rebuild')} />
      {ps && <ScheduleCard ps={ps} c25k={c25k} onEdit={() => setScheduling(true)} onChanged={refresh} />}

      <h2 className="group-title">History</h2>
      {week.length > 0 && <p className="muted num" data-testid="runs-week">This week: {week.length} session{week.length > 1 ? 's' : ''} · {minsText(week.reduce((a, r) => a + r.durationSecs, 0))}{km > 0 ? ` · ${km.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km` : ''}</p>}
      {runs.length === 0 ? (
        <Card className="mt8"><div className="row"><History aria-hidden className="muted" /><p className="muted grow">No cardio logged yet. Did a run, walk or ride before you started using the app? Add it with "Log a cardio session".</p></div></Card>
      ) : (
        <Card flush className="mt8">
          <ul className="list" data-testid="run-history">
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" className="list-row run-row" onClick={() => { setError(null); setSheet({ id: r.id, value: fromLog(r), source: r.source, existing: r }); }}>
                  <span className="grow">
                    <b className="num">{logTitle(r)}</b>
                    <span className="muted small num" style={{ display: 'block' }}>{[fmtDate(r.date), logDetail(r)].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="r num">
                    <b>{fmtClock(r.durationSecs)}</b>
                    <span className="muted small" style={{ display: 'block' }}>{[r.distanceKm !== undefined ? `${r.distanceKm.toLocaleString('en-AU')} km` : '', r.rpe ? `RPE ${r.rpe}` : ''].filter(Boolean).join(' · ') || ' '}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {scheduling && ps && <RunScheduleSheet state={ps} onClose={() => setScheduling(false)} onSaved={() => { setScheduling(false); refresh(); }} />}
      {setup && (
        <CardioSetupSheet initial={setupOf(w.now.cycle, w.runPlan.runsPerWeek, w.runPlan.runDays)} current={w.now.saved ? w.now.cycle : null} rebuild={setup === 'rebuild'}
          onClose={() => setSetup(null)} onDone={() => { setSetup(null); refresh(); }} />
      )}
      {sheet && (
        <Sheet title={sheet.existing ? 'Edit cardio session' : 'Log a cardio session'} onClose={() => setSheet(null)} actions={<>
          {error && <p className="field-error" role="alert">{error}</p>}
          <Button variant="primary" block onClick={submit}>{sheet.existing ? 'Save changes' : 'Save session'}</Button>
          {sheet.existing && <Button variant="danger-soft" block onClick={remove}>Delete session</Button>}
        </>}>
          {sheet.existing && modalityOf(sheet.existing) === 'run' && <div style={{ marginBottom: 12 }}><ProgramRunRow log={sheet.existing} onChange={() => { setLinking(sheet.existing!); setSheet(null); }} /></div>}
          <PastRunForm key={sheet.id} initial={sheet.value} onChange={(value) => { setError(null); setSheet((s) => (s ? { ...s, value } : s)); }} />
        </Sheet>
      )}
      {linking && <LinkRunSheet log={linking} runs={runs} onClose={() => setLinking(null)} onChanged={() => { setSheet(null); refresh(); }} />}
    </main>
  );
}

/** Schedule, next day and the program controls: skip a run, repeat a week. */
function ScheduleCard({ ps, c25k, onEdit, onChanged }: { ps: RunPlanState; c25k: boolean; onEdit: () => void; onChanged: () => void }) {
  const toast = useToast();
  const when = nextRunDay({ today: ps.today, runDays: ps.runDays, runsPerWeek: ps.plan.runsPerWeek, runDates: ps.runDates });
  const repeatTo = repeatWeekRef(ps.next).week;
  const act = async (fn: typeof skipRun, done: (p: typeof ps.next) => string) => {
    const before = ps.plan;
    const ref = await fn(db, new Date().toISOString());
    onChanged();
    toast({ message: done(ref), undo: async () => { await saveRunPlan(db, before, new Date().toISOString()); onChanged(); } });
  };
  return (
    <Card className="mt12" aria-label="Cardio schedule" data-testid="run-schedule">
      <div className="row between">
        <h3>Cardio schedule</h3>
        <button type="button" className="link" onClick={onEdit} aria-label="Edit cardio schedule"><CalendarClock size={18} aria-hidden />Edit</button>
      </div>
      <p className="num mt8" data-testid="schedule-summary">{ps.plan.runsPerWeek} run{ps.plan.runsPerWeek > 1 ? 's' : ''} a week · {[...ps.runDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(', ')}</p>
      {when && <p className="muted small num">Next planned: {when.daysAway === 0 ? 'today' : fmtDay(when.date)}</p>}
      {ps.nudges.map((n) => <p key={n.day} className="muted small mt8" data-testid="run-nudge">{nudgeText(n)}</p>)}
      {c25k && (
        <>
          <div className="row mt12" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" icon={<FastForward size={18} aria-hidden />} onClick={() => act(skipRun, (r) => `Skipped. Next is ${programLabel(r)}.`)}>Skip this run</Button>
            <Button size="sm" icon={<Repeat size={18} aria-hidden />} onClick={() => act(repeatRunWeek, (r) => `Repeating week ${r.week}. Next is ${programLabel(r)}.`)}>Repeat week {repeatTo}</Button>
          </div>
          <p className="muted small mt8">Skip or repeat only changes where you are in the program.</p>
        </>
      )}
    </Card>
  );
}
