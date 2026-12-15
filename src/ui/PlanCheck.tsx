import { useEffect, useState } from 'react';
import { chooseSessionLength, planQuality, type PlanQuality } from '../data/app';
import { db } from '../data/instance';
import { Button, Card, Notice } from './components';
import { muscleName } from './charts/VolumeBars';

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The plan check: what's in range, what's below and why (time, equipment, days), what the user could
 * change, and the session length the plan needs with a one-tap choice. Computed by the app from the
 * plan and the settings; nothing is tuned by hand.
 */
export function PlanCheck({ onChanged, refresh = 0 }: { onChanged?: () => void; refresh?: number }) {
  const [q, setQ] = useState<PlanQuality | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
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
  return (
    <Card className="stack" data-testid="plan-check">
      <h3>Plan check</h3>
      {allGood && <p className="muted">Everything is in range for your goals, days, equipment and session length.</p>}
      {e.problems.length > 0 && (
        <Notice tone="info" title="Made before the latest plan checks">
          {e.problems.slice(0, 2).join(' ')} Rebuild plan fixes this.
        </Notice>
      )}
      {!allGood && e.inRange.length > 0 && <p className="muted"><b>In range:</b> {list(e.inRange.map(muscleName))}.</p>}
      {e.summary && <p className="muted" data-testid="plan-summary">{e.summary}</p>}
      {e.below.length > 0 && (
        <ul className="list small" aria-label="Below target">
          {e.below.map((b) => (
            <li key={b.group} style={{ padding: '6px 0' }}>
              <b>{muscleName(b.group)}:</b> <span className="muted">{Math.round(b.sets)} of {Math.round(b.target)} sets a week. {b.why} {b.fix}</span>
            </li>
          ))}
        </ul>
      )}
      {e.notes.length > 0 && <ul className="list small" aria-label="Other notes">{e.notes.map((n) => <li key={n} className="muted" style={{ padding: '6px 0' }}>{n}</li>)}</ul>}
      {short && (
        <div className="stack" data-testid="session-tradeoff">
          <p><b>Session length:</b> your plan needs about {rec} min.</p>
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
    </Card>
  );
}
