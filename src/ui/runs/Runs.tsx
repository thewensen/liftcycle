import { useEffect, useState } from 'react';
import { Feather, Footprints, History, Info, Play, Plus, Shield } from 'lucide-react';
import { describeBlocks, programRun, PROGRAM_WEEKS, segmentsToStructure, weeksDone } from '../../engine';
import type { CardioCycle, CardioPrescription, RunLog, RunProgramRef } from '../../engine';
import { draftFromPrescription, listRuns, nextRun } from '../../data/app';
import type { CardioWeek, RunDraft } from '../../data/app';
import { db } from '../../data/instance';
import { Badge, Button, CadenceRing, Card, Notice, Skeleton } from '../components';
import { ringJoins } from '../ringJoins';
import type { RingState } from '../components';
import { PLAN_SETTINGS_HASH } from '../routes';
import { fmtClock, fmtDay, uid } from '../util';
import { draftWords, isC25k, programName, recoverName, rxLabel, segmentsText, sessionTitle, targetText, workName } from './cardioCopy';
import { useCardioLog } from './CardioLog';
import { minsText, programLabel, structureText, unverifiedNote } from './RunForms';
import { LinkSuggestion } from './RunLink';
import { useCardioWeek } from './WeekCalendar';
import { usePlanVersion } from '../usePlanVersion';

/** A new run draft (not started) for a program run. */
export const newRunDraft = (p: RunProgramRef): RunDraft => ({ id: uid(), planned: p, structure: programRun(p.week, p.run), clock: null });

/** Runs, the next program run and any run in progress. */
export function useRuns(deps: unknown[] = []) {
  const [state, setState] = useState<{ runs: RunLog[]; next: RunProgramRef } | null>(null);
  const version = usePlanVersion();
  const load = async () => {
    const [runs, next] = await Promise.all([listRuns(db), nextRun(db)]);
    setState({ runs, next });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(() => setState({ runs: [], next: { program: 'c25k', week: 1, run: 1 } })); }, [version, ...deps]);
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
export function NextRunCard({ onOpen, compact, quiet }: { onOpen: (d: RunDraft) => void; compact?: boolean; /** Lifting is still to do today: it keeps the one filled button. */ quiet?: boolean }) {
  const { state: w } = useCardioWeek();
  if (!w) return null;
  const { cycle, rx, draft } = w.now;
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
      <Button size="lg" variant={draft ? 'primary' : compact ? 'secondary' : quiet ? 'outline' : 'primary'} block className="mt12" icon={<Play aria-hidden />} disabled={!draft && !!rx?.rest}
        onClick={() => onOpen(draft ?? draftFromPrescription(cycle, rx!, uid()))}>{draft ? 'Resume' : compact ? 'Start early' : 'Start'}</Button>
    </Card>
  );
}

/** Title of a draft that is not a program run. */
export const draftTitle = (d: RunDraft) => (d.sessionType && d.sessionType !== 'runwalk' ? sessionTitle(d.sessionType, d.modality ?? 'run') : 'Free run');

export function programRing(runs: RunLog[], next: RunProgramRef) {
  const done = weeksDone(runs);
  const states: RingState[] = Array.from({ length: PROGRAM_WEEKS }, (_, i) => (done[i] ? 'done' : i + 1 === next.week ? 'now' : 'todo'));
  const joins = ringJoins(states.map((s) => s === 'done'), new Set(), runs.map((r) => ({ week: r.planned?.week, date: r.date })));
  return { states, joins, part: (next.run - 1) / 3, label: `Couch-to-5K week ${next.week} of ${PROGRAM_WEEKS}.` };
}

/** Monday 00:00 local of the week containing `d`. */
const weekStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

/** Cardio-cycle progress ring: weeks done, this week, still to come. */
function cycleRingOf(cycle: CardioCycle, runs: RunLog[], week: number, slot: number) {
  const states: RingState[] = Array.from({ length: cycle.weeks }, (_, i) => (i + 1 < week ? 'done' : i + 1 === week ? 'now' : 'todo'));
  const weekOf = new Map([...(cycle.retired ?? []), ...cycle.sessions].map((s) => [s.id, s.week]));
  const joins = ringJoins(states.map((s) => s === 'done'), new Set(cycle.sessions.filter((s) => s.recovery).map((s) => s.week)),
    runs.map((r) => ({ week: r.plannedSessionId ? weekOf.get(r.plannedSessionId) : undefined, date: r.date })));
  const inWeek = cycle.sessions.filter((s) => s.week === week).length;
  return { states, joins, part: inWeek ? (slot - 1) / inWeek : 0, label: `${programName(cycle)} week ${week} of ${cycle.weeks}.` };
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
  const ring = c25k ? programRing(runs, { program: 'c25k', week: rx.week, run: rx.slot }) : cycleRingOf(cycle, runs, rx.week, rx.slot);
  const when = whenText(w);
  return (
    <Card hero className="mt12" aria-label={c25k ? 'Next run' : 'Next session'} data-testid="next-cardio">
      <div className="hero-row">
        <CadenceRing states={ring.states} part={ring.part} joins={ring.joins} size={108} stroke={12} center={rx.week} label={ring.label} />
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
        {rx.needsConfirm && <Badge tone="warn" icon={<Shield size={14} aria-hidden />}>Long run</Badge>}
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
        <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => {
          // Long-run advice: a continuous run well over this month's longest asks first (never trimmed).
          if (rx.needsConfirm && !window.confirm('This run is longer than your longest this month. Start it anyway?')) return;
          onStart(draftFromPrescription(cycle, rx, uid()));
        }}>
          {rx.modality === 'run' ? 'Start run' : 'Start session'}
        </Button>
      )}
    </Card>
  );
}


/** Cardio section of the Plan tab: this week's next session, where you are in the program, logging and a link to history. */
export function CardioSection({ w, reloadWeek, onOpen }: { w: CardioWeek | null; reloadWeek: () => void; onOpen: (d: RunDraft) => void }) {
  const { state, reload } = useRuns();
  const refresh = () => { reload(); reloadWeek(); };
  const log = useCardioLog(state?.runs ?? [], state?.next ?? { program: 'c25k', week: 1, run: 1 }, refresh);
  if (!state || !w) return <section aria-label="Cardio"><h2 className="group-title">Cardio</h2><Skeleton blocks={[180]} /></section>;
  const { runs } = state;
  const { draft } = w.now;
  const since = weekStart(new Date()).toISOString();
  const week = runs.filter((r) => r.date >= since);
  const km = week.reduce((a, r) => a + (r.distanceKm ?? 0), 0);
  const c25k = isC25k(w.now.cycle);
  return (
    <section id="cardio" aria-label="Cardio" data-testid="cardio-section" className="scroll-anchor">
      <p className="eyebrow group-title">{programName(w.now.cycle)}</p>
      <h2 className="sr-only">Cardio</h2>
      {draft ? (
        <Card hero className="mt12" aria-label="Run in progress">
          <p className="eyebrow">{draft.clock ? 'Session in progress' : 'Session ready'}</p>
          <h2 className="num" style={{ margin: '4px 0 4px' }}>{draft.planned ? programLabel(draft.planned) : draftTitle(draft)}</h2>
          <p className="muted">{structureText(draft.structure, draftWords(draft))}</p>
          <Button variant="primary" size="lg" block className="mt16" icon={<Play aria-hidden />} onClick={() => onOpen(draft)}>Resume</Button>
        </Card>
      ) : (
        <NextCardioHero w={w} runs={runs} onStart={onOpen} onSetup={() => { location.hash = PLAN_SETTINGS_HASH; }} />
      )}
      {w.recovery?.reason && (
        <div className="mt12" data-testid="recovery-align"><Notice tone="light" title={w.recovery.moved ? 'Line up your recovery week' : 'Recovery week lined up'}>
          {w.recovery.moved ? `Suggested: take your cardio recovery week the week of ${fmtDay(w.recovery.weekStart)}, the same week as your lifting deload. You can keep it where it is.` : w.recovery.reason}
        </Notice></div>
      )}
      {c25k && <LinkSuggestion runs={runs} onChanged={refresh} />}
      <Button block className="mt12" icon={<Plus aria-hidden />} onClick={log.openNew}>Log a cardio session</Button>
      <div className="row between mt8">
        <p className="muted num" data-testid="runs-week">{week.length > 0 ? `This week: ${week.length} session${week.length > 1 ? 's' : ''} · ${minsText(week.reduce((a, r) => a + r.durationSecs, 0))}${km > 0 ? ` · ${km.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km` : ''}` : <><History size={16} aria-hidden /> {runs.length} logged so far</>}</p>
        <a className="link" href="#/progress/cardio">Cardio history</a>
      </div>
      {log.node}
    </section>
  );
}
