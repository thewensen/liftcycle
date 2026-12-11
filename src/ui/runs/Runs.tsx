import { useEffect, useState } from 'react';
import { CalendarClock, FastForward, Footprints, History, Play, Plus, Repeat } from 'lucide-react';
import { describeBlocks, modalityOf, nextRunDay, programRun, PROGRAM_WEEKS, repeatWeekRef, totalSecs, weeksDone, WEEKDAY_SHORT } from '../../engine';
import type { RunLog, RunProgramRef } from '../../engine';
import { deleteRun, getRunDraft, listRuns, nextRun, repeatRunWeek, restoreRun, saveRun, saveRunPlan, skipRun } from '../../data/app';
import type { RunDraft } from '../../data/app';
import { db } from '../../data/instance';
import { Button, CadenceRing, Card, Sheet, Skeleton, useToast } from '../components';
import type { RingState } from '../components';
import { fmtClock, fmtDate, fmtDay, uid } from '../util';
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

/** Today card: "Next run: Week 1 · Run 2", or resume a run in progress. */
export function NextRunCard({ onOpen }: { onOpen: (d: RunDraft) => void }) {
  const { state } = useRuns();
  const { state: ps } = useRunPlan();
  if (!state) return null;
  const { next, draft } = state;
  const s = programRun(next.week, next.run);
  const when = ps ? nextRunDay({ today: ps.today, runDays: ps.runDays, runsPerWeek: ps.plan.runsPerWeek, runDates: ps.runDates }) : null;
  const whenText = when ? (when.daysAway === 0 ? 'Today' : when.daysAway === 1 ? 'Tomorrow' : fmtDay(when.date)) : null;
  return (
    <Card className="mt12 run-card" aria-label="Next run" data-testid="next-run-card">
      <div className="row">
        <span className="run-ic" aria-hidden><Footprints size={22} /></span>
        <div className="grow">
          {draft ? (
            <>
              <p className="eyebrow">{draft.clock ? 'Run in progress' : 'Run ready'}</p>
              <h3 className="num">{draft.planned ? programLabel(draft.planned) : 'Free run'}</h3>
            </>
          ) : (
            <>
              <p className="eyebrow" data-testid="next-run-when">Next run{whenText ? ` · ${whenText}` : ''}</p>
              <h3 className="num">{programLabel(next)}</h3>
              <p className="muted small num">{minsText(totalSecs(s))} · {describeBlocks(s)}</p>
              {unverifiedNote(next.week) && <p className="muted small">{unverifiedNote(next.week)}</p>}
            </>
          )}
        </div>
        <Button size="sm" variant="primary" icon={<Play size={18} aria-hidden />} onClick={() => onOpen(draft ?? newRunDraft(next))}>{draft ? 'Resume' : 'Start'}</Button>
      </div>
    </Card>
  );
}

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
const logTitle = (r: RunLog) => (modalityOf(r) === 'run' ? (r.planned ? programLabel(r.planned) : 'Free run') : MODALITY_LABEL[modalityOf(r)]);
/** History row detail after the date: intervals for a run, the incline for a walk. */
const logDetail = (r: RunLog) => (modalityOf(r) === 'run' ? describeBlocks(r.structure)
  : r.inclinePct !== undefined ? `${r.inclinePct.toLocaleString('en-AU')}% incline` : '');

/** Monday 00:00 local of the week containing `d`. */
const weekStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

/** Cardio tab: next Couch-to-5K run, log a cardio session (running, incline walk or cycling), history. */
export function Runs({ onOpen }: { onOpen: (d: RunDraft) => void }) {
  const toast = useToast();
  const { state, reload } = useRuns();
  const [sheet, setSheet] = useState<{ id: string; value: RunFormValue; source: RunLog['source']; existing?: RunLog } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [linking, setLinking] = useState<RunLog | null>(null);
  const { state: ps, reload: reloadPlan } = useRunPlan();
  const refresh = () => { reload(); reloadPlan(); };
  if (!state) return <main className="app"><Skeleton /></main>;
  const { runs, next, draft } = state;
  const s = programRun(next.week, next.run);
  const ring = programRing(runs, next);
  const since = weekStart(new Date()).toISOString();
  const week = runs.filter((r) => r.date >= since);
  const km = week.reduce((a, r) => a + (r.distanceKm ?? 0), 0);

  async function submit() {
    if (!sheet) return;
    if (Number.isNaN(parseKm(sheet.value.distance))) { setError('Distance must be a number, like 3.8.'); return; }
    if (sheet.value.modality === 'incline-walk' && Number.isNaN(parseIncline(sheet.value.incline))) { setError('Incline must be a number from 0 to 40, like 12.'); return; }
    const r = await saveRun(db, toRunLog(sheet.value, sheet.id, sheet.source, sheet.existing), new Date().toISOString());
    if (!r.ok) { setError(r.message); return; }
    setSheet(null);
    toast({ message: sheet.existing ? 'Session updated' : 'Session logged' });
    reload();
  }
  async function remove() {
    if (!sheet?.existing) return;
    const gone = await deleteRun(db, sheet.existing.id);
    setSheet(null);
    reload();
    if (gone) toast({ message: 'Session deleted', undo: async () => { await restoreRun(db, gone); reload(); } });
  }

  return (
    <main className="app">
      <p className="eyebrow">Couch-to-5K</p>
      <h1>Cardio</h1>
      {draft ? (
        <Card hero className="mt12" aria-label="Run in progress">
          <p className="eyebrow">{draft.clock ? 'Run in progress' : 'Run ready'}</p>
          <h2 className="num" style={{ margin: '4px 0 4px' }}>{draft.planned ? programLabel(draft.planned) : 'Free run'}</h2>
          <p className="muted">{structureText(draft.structure)}</p>
          <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => onOpen(draft)}>Resume</Button>
        </Card>
      ) : (
        <Card hero className="mt12" aria-label="Next run">
          <div className="hero-row">
            <CadenceRing states={ring.states} size={108} stroke={10} center={next.week} label={ring.label} />
            <div className="grow">
              <p className="eyebrow">Next run</p>
              <h2 className="num">{programLabel(next)}</h2>
              <p className="muted small num">{minsText(totalSecs(s))} · {describeBlocks(s)}</p>
              {unverifiedNote(next.week) && <p className="muted small" data-testid="unverified-note">{unverifiedNote(next.week)}</p>}
            </div>
          </div>
          <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => onOpen(newRunDraft(next))}>Start run</Button>
        </Card>
      )}
      <LinkSuggestion runs={runs} onChanged={refresh} />
      <Button block className="mt12" icon={<Plus aria-hidden />} onClick={() => { setError(null); setSheet({ id: uid(), value: blankPast(next), source: 'manual' }); }}>Log a cardio session</Button>
      {ps && <ScheduleCard ps={ps} onEdit={() => setScheduling(true)} onChanged={refresh} />}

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
      <p className="muted small mt16">Cardio is kept apart from your lifting: it doesn't change your weights, sets or plan.</p>

      {scheduling && ps && <RunScheduleSheet state={ps} onClose={() => setScheduling(false)} onSaved={() => { setScheduling(false); refresh(); }} />}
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
function ScheduleCard({ ps, onEdit, onChanged }: { ps: RunPlanState; onEdit: () => void; onChanged: () => void }) {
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
    <Card className="mt12" aria-label="Run schedule" data-testid="run-schedule">
      <div className="row between">
        <h3>Schedule</h3>
        <button type="button" className="link" onClick={onEdit}><CalendarClock size={18} aria-hidden />Edit schedule</button>
      </div>
      <p className="num mt8" data-testid="schedule-summary">{ps.plan.runsPerWeek} run{ps.plan.runsPerWeek > 1 ? 's' : ''} a week · {[...ps.runDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(', ')}</p>
      {when && <p className="muted small num">Next planned: {when.daysAway === 0 ? 'today' : fmtDay(when.date)}</p>}
      {ps.nudges.map((n) => <p key={n.day} className="muted small mt8" data-testid="run-nudge">{nudgeText(n)}</p>)}
      <div className="row mt12" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Button size="sm" icon={<FastForward size={18} aria-hidden />} onClick={() => act(skipRun, (r) => `Skipped. Next is ${programLabel(r)}.`)}>Skip this run</Button>
        <Button size="sm" icon={<Repeat size={18} aria-hidden />} onClick={() => act(repeatRunWeek, (r) => `Repeating week ${r.week}. Next is ${programLabel(r)}.`)}>Repeat week {repeatTo}</Button>
      </div>
      <p className="muted small mt8">Runs move you on by themselves as you log them. Skip or repeat only changes where you are in the program.</p>
    </Card>
  );
}
