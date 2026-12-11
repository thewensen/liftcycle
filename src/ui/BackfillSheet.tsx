import { useEffect, useState } from 'react';
import { getExercise } from '../engine';
import type { LoggedSession } from '../engine';
import { applyBackfill, backfillOffer, previewBackfill } from '../data/app';
import type { BackfillResult } from '../data/app';
import { unmatchedExercises } from '../engine';
import { db } from '../data/instance';
import { Button, Notice, Sheet, useToast } from './components';
import { fmtShort } from './util';

const names = (ids: string[]) => ids.map((id) => getExercise(id).name).join(', ');
const workingSets = (l: LoggedSession) => l.sets.filter((s) => !s.warmup).length;

/**
 * "Fill in earlier days from my history": preview which imported workout each undone day before a
 * done day would use, let the user skip a day or pick another workout, then mark the days done.
 * Only marks days done: lift states and e1RM already came from the import.
 */
export function BackfillSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [res, setRes] = useState<BackfillResult | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({}); // session id -> log id, '' = skip
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    previewBackfill(db, new Date().toISOString()).then((r) => {
      setRes(r);
      if (r.ok) setPick(Object.fromEntries(r.preview.days.map((d) => [d.session.id, d.log?.id ?? ''])));
    });
  }, []);

  if (!res) return <Sheet title="Fill in earlier days" onClose={onClose}><p className="muted">Looking through your imported history…</p></Sheet>;
  if (!res.ok) {
    return (
      <Sheet title="Nothing to fill in" onClose={onClose} cancelLabel="OK">
        <Notice tone="info" title="No matching workouts" role="status">{res.reason}</Notice>
      </Sheet>
    );
  }
  const p = res.preview;
  const links = p.days.filter((d) => pick[d.session.id]).map((d) => ({ sessionId: d.session.id, logId: pick[d.session.id] }));
  const dup = new Set(links.map((l) => l.logId)).size !== links.length;
  const label = (l: LoggedSession) => `${fmtShort(l.date)}: ${names([...new Set(l.sets.filter((s) => !s.warmup).map((s) => s.exerciseId))])} (${workingSets(l)} sets)`;
  return (
    <Sheet title={`Fill in Days ${p.days.map((d) => d.session.day).join(', ')}?`} onClose={onClose} actions={
      <Button variant="primary" block loading={saving} disabled={!links.length || dup} onClick={async () => {
        setSaving(true);
        const n = await applyBackfill(db, links, new Date().toISOString());
        setSaving(false);
        toast({ message: n ? `${n} day${n > 1 ? 's' : ''} marked done from your history` : 'Nothing changed' });
        onDone();
      }}>Mark {links.length} day{links.length === 1 ? '' : 's'} done</Button>}>
      <div data-testid="backfill-preview" className="stack">
        <p className="muted">These days of week {p.week} come before a day you've done. Each can use an imported workout from this week. Your estimated maxes and weights stay as they are: the sets were already counted when you imported.</p>
        {dup && <Notice tone="warn" title="One workout is used twice" role="alert">Pick a different workout or skip a day.</Notice>}
        <ul className="list">
          {p.days.map((d) => {
            const chosen = p.candidates.find((c) => c.id === pick[d.session.id]);
            const extra = chosen ? unmatchedExercises(d.session, chosen) : [];
            return (
              <li key={d.session.id} className="stack" style={{ padding: '8px 0' }}>
                <b>Day {d.session.day}</b>
                <label className="small">Imported workout
                  <select value={pick[d.session.id] ?? ''} onChange={(e) => setPick({ ...pick, [d.session.id]: e.target.value })} style={{ display: 'block', minHeight: 44, width: '100%' }}>
                    <option value="">Skip this day</option>
                    {p.candidates.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}
                  </select>
                </label>
                {chosen && extra.length > 0 && <p className="muted small">Not in the plan for this day: {names(extra)}.</p>}
                {!chosen && <p className="muted small">Skipped. This day stays to do.</p>}
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}

/** Offer shown on Today and Cycle when earlier days of this week can be filled in. */
export function BackfillNotice({ days, onOpen }: { days: number; onOpen: () => void }) {
  return (
    <div className="mt12" data-testid="backfill-offer">
      <Notice tone="info" title={`Fill in earlier days from my history?`} action={<Button size="sm" onClick={onOpen}>Review</Button>}>
        {days} earlier day{days > 1 ? 's' : ''} this week can use workouts you imported.
      </Notice>
    </div>
  );
}

export function useBackfillOffer(deps: unknown[]) {
  const [offer, setOffer] = useState({ gaps: 0, workouts: 0 });
  useEffect(() => { backfillOffer(db, new Date().toISOString()).then(setOffer, () => undefined); }, deps);
  return offer;
}
