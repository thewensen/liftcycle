import { useEffect, useState } from 'react';
import { chooseSessionLength, planQuality, type PlanQuality } from '../data/app';
import { db } from '../data/instance';
import { Check, ChevronRight } from 'lucide-react';
import { Badge, Button, Card, Notice, Sheet } from './components';
import { muscleName } from './charts/VolumeBars';

/**
 * The plan check: what's in range, what's below and why (time, equipment, days), what the user could
 * change, and the session length the plan needs with a one-tap choice. Computed by the app from the
 * plan and the settings; nothing is tuned by hand.
 */
export function PlanCheck({ onChanged, refresh = 0 }: { onChanged?: () => void; refresh?: number }) {
  const [q, setQ] = useState<PlanQuality | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    // Let the screen paint first: the check generates the plan a few times.
    const t = setTimeout(() => { planQuality(db).then((r) => live && setQ(r)).catch(() => live && setQ(null)); }, 0);
    return () => { live = false; clearTimeout(t); };
  }, [tick, refresh]);
  if (!q) return null;
  const e = q.explanation;
  const { recommendedSessionMins: rec, tradeOff } = e.advice;
  const short = q.sessionMinutes < rec && !!tradeOff;
  const choose = async (c: { use: number } | { keep: number }) => { await chooseSessionLength(db, c); setTick((n) => n + 1); onChanged?.(); };
  const allGood = !e.below.length && !e.notes.length && !short && !e.problems.length && !e.summary;
  const looks = e.below.length + e.notes.length + (short ? 1 : 0) + e.problems.length + (e.summary ? 1 : 0);
  return (
    <>
      <Card flush data-testid="plan-check">
        <button type="button" className="list-row" onClick={() => setOpen(true)} aria-label="Plan check details">
          <span className="grow"><b>Plan check</b></span>
          {allGood ? <Badge tone="go" icon={<Check size={14} aria-hidden />}>All in range</Badge>
            : <Badge tone="warn">{short ? `Needs ~${rec} min` : `${looks} to look at`}</Badge>}
          <ChevronRight className="chev" aria-hidden />
        </button>
      </Card>
      {open && (
        <Sheet title="Plan check" onClose={() => setOpen(false)} cancelLabel="Close">
          <div className="stack">
            {allGood && <p className="muted">Everything is in range for your goals, days, equipment and session length.</p>}
            {e.problems.length > 0 && (
              <Notice tone="info" title="Made before the latest plan checks">
                {e.problems.slice(0, 2).join(' ')} Rebuild plan fixes this.
              </Notice>
            )}
            {e.below.length > 0 && (
              <ul className="info-rows" aria-label="Below target">
                {e.below.map((b) => (
                  <li key={b.group}>
                    <span className="row"><Badge tone="warn">{Math.round(b.sets)}/{Math.round(b.target)}</Badge><b>{muscleName(b.group)}</b></span>
                    <span className="muted">{b.why} {b.fix}</span>
                  </li>
                ))}
              </ul>
            )}
            {(e.summary || e.notes.length > 0) && (
              <div className="stack">
                <h3>More</h3>
                {e.summary && <p className="muted" data-testid="plan-summary">{e.summary}</p>}
                {e.notes.length > 0 && <ul className="info-rows" aria-label="Other notes">{e.notes.map((n) => <li key={n} className="muted">{n}</li>)}</ul>}
              </div>
            )}
            {short && (
              <div className="stack" data-testid="session-tradeoff">
                <p><b>Needs ~{rec} min a session.</b></p>
                <p className="muted small">{tradeOff}.</p>
                {q.accepted
                  ? <p className="muted small">You chose {q.sessionMinutes} min. <button type="button" className="link" onClick={() => choose({ use: rec })}>Use {rec} min</button></p>
                  : (
                    <div className="stack">
                      <Button variant="primary" block onClick={() => choose({ use: rec })}>Use {rec} min</Button>
                      <Button block onClick={() => choose({ keep: q.sessionMinutes })}>Keep {q.sessionMinutes}, accept less volume</Button>
                    </div>
                  )}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}
