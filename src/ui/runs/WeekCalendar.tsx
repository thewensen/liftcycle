import { useEffect, useState } from 'react';
import { Check, Dumbbell, Footprints, Move } from 'lucide-react';
import { modalityOf, WEEKDAY_LONG, WEEKDAY_SHORT } from '../../engine';
import { moveCardioSession } from '../../data/app';
import { weekCalendar } from '../../data/selectors';
import type { CalendarSession, CardioWeek } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Chip, Sheet, useToast } from '../components';
import { PLAN_HASH } from '../routes';
import { fmtShort, localDay } from '../util';
import { usePlanVersion } from '../usePlanVersion';
import { MODALITY_NOUN, sessionLabel } from './cardioCopy';

/** This week's lifting and cardio on one calendar (`cardioWeek`), reloaded when `deps` change. */
export function useCardioWeek(deps: unknown[] = []) {
  const [state, setState] = useState<CardioWeek | null>(null);
  const version = usePlanVersion();
  const reload = async () => setState(await weekCalendar(db, localDay(new Date()), localDay));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload().catch(() => setState(null)); }, [version, ...deps]);
  return { state, reload };
}

const fmtNum = (n: number) => Math.round(n).toLocaleString('en-AU');

/** Combined weekly load (session RPE x minutes), information only. */
function LoadView({ w }: { w: CardioWeek }) {
  const { lifting, cardio, total, liftingEstimated } = w.load.thisWeek;
  const max = Math.max(1, total, w.load.previousAverage ?? 0);
  return (
    <div className="mt16" data-testid="weekly-load">
      <h3>Training effort this week</h3>
      {total === 0 ? <p className="muted small">Nothing logged yet this week. Each session adds how hard it felt × its minutes.</p> : <>
      <p className="muted small">How hard each session felt × its minutes. For information only.</p>
      <div className="load-bars num mt8" role="img" aria-label={`Lifting ${fmtNum(lifting)}, cardio ${fmtNum(cardio)}, total ${fmtNum(total)}${w.load.previousAverage !== null ? `, last 3 weeks average ${fmtNum(w.load.previousAverage)}` : ''}`}>
        <div className="load-row"><span>Lifting</span><span className="load-track"><i className="lift" style={{ width: `${(lifting / max) * 100}%` }} /></span><b>{lifting > 0 ? fmtNum(lifting) : '–'}</b></div>
        <div className="load-row"><span>Cardio</span><span className="load-track"><i className="cardio" style={{ width: `${(cardio / max) * 100}%` }} /></span><b>{cardio > 0 ? fmtNum(cardio) : '–'}</b></div>
      </div>
      <p className="muted small mt8 num">
        Total {fmtNum(total)}{w.load.previousAverage !== null ? ` · last 3 weeks ${fmtNum(w.load.previousAverage)} on average` : ''}.
        {liftingEstimated > 0 ? ' Lifting effort is estimated (RPE 7).' : ''}
      </p></>}
    </div>
  );
}

/** Move a planned cardio session to another day this week (remembered for later weeks), or let the app place it. */
function MoveSheet({ w, item, names, onClose, onMoved }: { w: CardioWeek; item: CalendarSession; names?: Record<number, string>; onClose: () => void; onMoved: () => void }) {
  const toast = useToast();
  const label = sessionLabel(w.now.cycle, item.session);
  const taken = new Set(w.days.filter((d) => d.planned.some((p) => p.session.id !== item.session.id)).map((d) => d.weekday));
  const move = async (weekday: number | null) => {
    await moveCardioSession(db, item.session.slot, weekday, new Date().toISOString());
    toast({ message: weekday === null ? 'The app will place it' : `Moved to ${WEEKDAY_LONG[weekday]}` });
    onMoved();
  };
  return (
    <Sheet title={`Move ${label}`} onClose={onClose} actions={item.placement.chosen ? <Button block onClick={() => move(null)}>Let the app choose the day</Button> : undefined}>
      <div className="stack">
        <p className="muted">Pick a free day. Your choice is kept for this session in later weeks too.</p>
        <div className="pill-row" role="group" aria-label="Move to">
          {w.freeDays.map((d) => {
            const lift = w.days.find((x) => x.weekday === d)?.lift;
            return (
              <Chip key={d} pressed={item.placement.weekday === d} disabled={taken.has(d)} onClick={() => move(d)}>
                {WEEKDAY_SHORT[d]}{lift ? ` · ${names?.[lift.day] ?? 'lift'}` : ''}
              </Chip>
            );
          })}
        </div>
        <p className="muted small">Hard sessions go best away from heavy leg days. If you share a day, lift first.</p>
      </div>
    </Sheet>
  );
}

/**
 * The week with both tracks (spec 6.1): lifting days and cardio placed by `planCalendarWeek`. Compact is a 7-day strip
 * (Today); full lists each day with tap-to-move, the engine's warnings and the weekly load.
 */
export function WeekCalendarCard({ w, compact, onChanged, names }: { w: CardioWeek; compact?: boolean; onChanged: () => void; names?: Record<number, string> }) {
  const [moving, setMoving] = useState<CalendarSession | null>(null);
  const today = w.now.today;
  if (compact) {
    return (
      <Card className="mt12" aria-label="This week" data-testid="week-strip">
        <div className="row between"><h3>This week</h3><a className="link" href={PLAN_HASH}>Open plan</a></div>
        <ol className="week-strip num">
          {w.days.map((d) => {
            const items = [d.lift && 'Lift', ...d.done.map(() => 'Done'), ...d.planned.map((p) => MODALITY_NOUN[p.session.modality])].filter(Boolean);
            return (
              <li key={d.date} className={`${d.date === today ? 'today' : ''}${d.date < today ? ' past' : ''}`} aria-label={`${WEEKDAY_LONG[d.weekday]}: ${items.length ? items.join(', ') : 'rest'}`}>
                <b aria-hidden>{WEEKDAY_SHORT[d.weekday].slice(0, 2)}</b>
                <span className="marks" aria-hidden>
                  {d.lift && <i className={`mk lift${d.liftDone ? ' done' : ''}`}><Dumbbell size={12} /></i>}
                  {d.done.map((l) => <i key={l.id} className="mk cardio done"><Check size={12} strokeWidth={3} /></i>)}
                  {d.planned.map((p) => <i key={p.session.id} className={`mk cardio${p.placement.hardness !== 'easy' ? ' hard' : ''}`}><Footprints size={12} /></i>)}
                  {!d.lift && !d.done.length && !d.planned.length && <i className="mk rest" />}
                </span>
              </li>
            );
          })}
        </ol>
      </Card>
    );
  }
  return (
    <Card className="mt12" aria-label="This week" data-testid="week-agenda">
      <h3>This week</h3>
      <ul className="list agenda mt8">
        {w.days.map((d) => (
          <li key={d.date} className={`agenda-row${d.date === today ? ' today' : ''}`} data-testid={`agenda-${WEEKDAY_SHORT[d.weekday].toLowerCase()}`}>
            <span className="agenda-day num"><b>{WEEKDAY_SHORT[d.weekday]}</b><span className="muted small">{fmtShort(`${d.date}T12:00:00`)}</span></span>
            <span className="agenda-items">
              {d.lift && <span className={`badge ${d.liftDone ? 'go' : 'accent'}`}>{d.liftDone ? <Check size={14} aria-hidden /> : <Dumbbell size={14} aria-hidden />}Day {d.lift.day}{!w.startsOn && names?.[d.lift.day] ? ` · ${names[d.lift.day]}` : ''}{d.liftDone ? ' done' : ''}</span>}
              {d.done.map((l) => <span key={l.id} className="badge go"><Check size={14} aria-hidden />{MODALITY_NOUN[modalityOf(l)]} done</span>)}
              {d.planned.map((p) => (
                <button type="button" key={p.session.id} className={`badge light cal-move${p.next ? ' next' : ''}`} onClick={() => setMoving(p)}
                  aria-label={`${MODALITY_NOUN[p.session.modality]} · ${sessionLabel(w.now.cycle, p.session)}, ${p.minutes} min. Move`}>
                  <Footprints size={14} aria-hidden />{MODALITY_NOUN[p.session.modality]} · {sessionLabel(w.now.cycle, p.session)}<Move size={12} aria-hidden />
                </button>
              ))}
              {d.rest && <span className="muted small">Rest</span>}
            </span>
          </li>
        ))}
      </ul>
      {w.warnings.map((t) => <p key={t} className="muted small mt8" data-testid="calendar-warning">{t}</p>)}
      {w.calendar.unplaced.length > 0 && <p className="muted small mt8">{w.calendar.unplaced.length} session{w.calendar.unplaced.length > 1 ? 's' : ''} didn't fit this week.</p>}
      <p className="muted small mt8">Tap a cardio session to move it.</p>
      <LoadView w={w} />
      {moving && <MoveSheet w={w} item={moving} names={names} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); onChanged(); }} />}
    </Card>
  );
}
