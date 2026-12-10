import { useEffect, useState } from 'react';
import { GOAL_KEYS, GOAL_LABELS, getExercise, weeklySets } from '../engine';
import type { Goals, WeaknessType } from '../engine';
import { acceptReview, draftReview, getProfile } from '../data/app';
import type { ReviewDraft } from '../data/app';
import { db } from '../data/instance';
import { uid } from './util';

const TYPE_LABEL: Record<WeaknessType, string> = {
  volume: 'Low volume', balance: 'Imbalance', ratio: 'Possible strength imbalance', stall: 'Stalled',
  retention: 'Strength dropping', adherence: 'Missed sessions',
};

const targetName = (t: string) => {
  try { return getExercise(t).name; } catch { return t.charAt(0).toUpperCase() + t.slice(1); }
};

export function Review({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [goals, setGoals] = useState<Goals | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [nextId] = useState(uid);
  const [saving, setSaving] = useState(false);

  useEffect(() => { getProfile(db).then((p) => p && setGoals(p.goals)); }, []);
  useEffect(() => {
    if (goals) draftReview(db, { goals, now: new Date().toISOString(), nextId }).then(setDraft);
  }, [goals, nextId]);

  if (!goals || !draft) return <main className="screen"><p className="muted">Analysing your cycle…</p></main>;
  const sum = GOAL_KEYS.reduce((a, k) => a + goals[k], 0) || 1;

  async function accept() {
    setSaving(true);
    await acceptReview(db, draft!, { now: new Date().toISOString(), reviewId: uid(), goals: goals! });
    onDone();
  }

  return (
    <main className="screen">
      <p className="eyebrow">End of cycle {draft.prev.index}</p>
      <h1>Cycle review</h1>

      <h2>Still the right goals?</h2>
      {GOAL_KEYS.map((k) => (
        <label key={k} className="field">
          <span>{GOAL_LABELS[k]} <b>{Math.round((goals[k] / sum) * 100)}%</b></span>
          <input type="range" min={0} max={1} step={0.1} value={goals[k]} onChange={(e) => {
            const g = { ...goals, [k]: Number(e.target.value) };
            if (GOAL_KEYS.some((x) => g[x] > 0)) setGoals(g);
          }} />
        </label>
      ))}

      <h2>What we found</h2>
      {draft.weaknesses.length === 0 && <p className="card">No clear weak points this cycle. The next cycle keeps the same structure with updated weights.</p>}
      <ul className="list">
        {draft.weaknesses.slice(0, 6).map((w, i) => (
          <li key={i}>
            <b>{TYPE_LABEL[w.type]}: {targetName(w.target)}</b>
            <span>{w.evidence}</span>
            <span className="muted">Confidence {w.confidence >= 0.7 ? 'high' : w.confidence >= 0.5 ? 'medium' : 'low'}</span>
          </li>
        ))}
      </ul>

      <h2>Next cycle</h2>
      <p className="muted">
        {draft.next.weeks} weeks · {draft.next.model === 'lp' ? 'beginner linear progression' : draft.next.model === 'block' ? `strength block (${draft.next.blockPhase})` : 'undulating'}
        {' · '}{weeklySets(draft.next)} sets in week 1 (was {weeklySets(draft.prev)})
      </p>
      {draft.changes.length === 0 && <p className="card">No program changes needed.</p>}
      <ul className="list">
        {draft.changes.map((c, i) => (
          <li key={i}><b>{c.detail}</b><span className="muted">Why: {c.reason}</span></li>
        ))}
      </ul>
      <p className="muted">Findings are estimates based on your logs, not a diagnosis. Strength ratios vary with body proportions.</p>
      <div className="row">
        <button onClick={onCancel}>Not yet</button>
        <button className="primary" disabled={saving} onClick={accept}>Start next cycle</button>
      </div>
    </main>
  );
}
