import { useEffect, useState } from 'react';
import { Scissors } from 'lucide-react';
import type { AccessoryTrimPlan } from '../engine';
import { accessoryTrimPlan } from '../data/app';
import { db } from '../data/instance';
import { Notice } from './components';
import { localDay } from './util';

/**
 * Accessory trims for this week, with their reasons (only when the user set a weekly time budget). Main lifts are
 * never trimmed; with the switch off it says the week is over budget and nothing was changed.
 */
export function TrimNotice({ sessionId, deps = [] }: { sessionId?: string; deps?: unknown[] }) {
  const [plan, setPlan] = useState<AccessoryTrimPlan | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { accessoryTrimPlan(db, localDay(new Date()), localDay).then(setPlan).catch(() => setPlan(null)); }, deps);
  if (!plan || !plan.reason) return null;
  const trims = sessionId ? plan.trims.filter((t) => t.sessionId === sessionId) : plan.trims;
  if (plan.enabled && !trims.length && !plan.uncoveredMinutes) return null;
  return (
    <div className="mt12" data-testid="trim-notice">
      <Notice tone="light" title={plan.enabled ? 'Accessories trimmed to fit your weekly time' : 'Over your weekly time budget'}>
        <p>{plan.reason}</p>
        {trims.length > 0 && (
          <ul className="reasons small mt8">
            {trims.map((t) => <li key={`${t.sessionId}-${t.exerciseId}`}><Scissors size={16} aria-hidden /><span className="num">{sessionId ? '' : `Day ${t.day}: `}{t.name} {t.fromSets} → {t.toSets} {t.toSets === 1 ? 'set' : 'sets'}</span></li>)}
          </ul>
        )}
        <p className="small mt8">Main lifts are kept. Change this in Settings, Goals, days and timers.</p>
      </Notice>
    </div>
  );
}
