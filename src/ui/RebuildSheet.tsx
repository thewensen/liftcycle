import { useEffect, useState } from 'react';
import { ALL_GROUPS, getExercise } from '../engine';
import { applyRebuild, previewRebuild } from '../data/app';
import type { RebuildResult } from '../data/app';
import { db } from '../data/instance';
import { Button, Notice, Sheet, useToast } from './components';
import { muscleName } from './charts/VolumeBars';

/**
 * Rebuild plan (spec addendum): preview weekly sets per muscle before -> after and exercises added or
 * removed, then confirm. Blocked while a session is in progress.
 */
export function RebuildSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [res, setRes] = useState<RebuildResult | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { previewRebuild(db, new Date().toISOString()).then(setRes); }, []);

  if (!res) return <Sheet title="Rebuild plan" onClose={onClose}><p className="muted">Working out the new plan…</p></Sheet>;
  if (!res.ok) {
    return (
      <Sheet title="Can't rebuild right now" onClose={onClose} cancelLabel="OK">
        <Notice tone="warn" title="Rebuild blocked" role="alert">{res.reason}</Notice>
      </Sheet>
    );
  }
  const p = res.preview;
  const changed = ALL_GROUPS.filter((g) => p.before[g] !== p.after[g]);
  return (
    <Sheet title="Rebuild your plan?" onClose={onClose} actions={
      <Button variant="primary" block loading={saving} onClick={async () => {
        setSaving(true);
        const r = await applyRebuild(db, p);
        setSaving(false);
        if (!r.ok) { setRes(r); return; }
        toast({ message: 'Plan rebuilt from this week' });
        onDone();
      }}>Rebuild from week {p.week}</Button>}>
      <div data-testid="rebuild-preview" className="stack">
        {p.notice && <Notice tone="warn" title="Using the app's plan">{p.notice}</Notice>}
        <p className="muted">Uses your current goals, days, equipment and priority muscles. Your logged sessions, estimated maxes and weights stay. Sessions you haven't done are replaced from week {p.week}; you keep your place in the cycle.</p>
        {p.priorities.length > 0 && <p className="small"><b>Priority:</b> {p.priorities.map(muscleName).join(', ')}</p>}
        <h3>Weekly sets, week {p.compareWeek}</h3>
        {changed.length === 0 ? <p className="muted">No change in sets per muscle.</p> : (
          <ul className="list num small" aria-label="Weekly sets before and after">
            {changed.map((g) => (
              <li key={g} className="row between" style={{ minHeight: 36 }}>
                <span>{muscleName(g)}</span>
                <span>{p.before[g]} → <b>{p.after[g]}</b> <span className={p.after[g] > p.before[g] ? 'go-text' : 'muted'}>({p.after[g] > p.before[g] ? '+' : ''}{Math.round((p.after[g] - p.before[g]) * 10) / 10})</span></span>
              </li>
            ))}
          </ul>
        )}
        {p.added.length > 0 && <p className="small"><b>Added:</b> {p.added.map((id) => getExercise(id).name).join(', ')}</p>}
        {p.removed.length > 0 && <p className="small"><b>Removed:</b> {p.removed.map((id) => getExercise(id).name).join(', ')}</p>}
      </div>
    </Sheet>
  );
}

/** "Your settings changed. Rebuild your plan?" */
export function StalePlanNotice({ onRebuild, label = 'Rebuild plan' }: { onRebuild: () => void; label?: string }) {
  return (
    <div className="mt12" data-testid="plan-stale">
      <Notice tone="info" title="Your settings changed. Rebuild your plan?" action={<Button size="sm" onClick={onRebuild}>{label}</Button>}>
        Your plan still follows your old settings until you rebuild it.
      </Notice>
    </div>
  );
}
