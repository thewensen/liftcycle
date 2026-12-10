import { useEffect, useState } from 'react';
import { autoregulate, checkOverride, getExercise, initialTrack } from '../engine';
import type { LoggedSet, PlannedSession, Prescription } from '../engine';
import { DRAFT_KEY, finishDraft, getProfile, weeksSince } from '../data/app';
import { setMeta } from '../data/db';
import { db } from '../data/instance';
import { kg, uid } from './util';

export interface Entry {
  exerciseId: string;
  target: number; // prescribed load for this set (after autoregulation)
  reps: number;
  load: string;
  repsDone: string;
  rir: string;
  pain: boolean;
  done: boolean;
  override?: boolean;
}

export interface Draft {
  mesoId: string;
  session: PlannedSession;
  prescriptions: Prescription[];
  readiness: number;
  entries: Entry[];
}

export { DRAFT_KEY };

function initialEntries(rx: Prescription[]): Entry[] {
  return rx.flatMap((p) => Array.from({ length: p.sets }, () => ({
    exerciseId: p.exerciseId, target: p.load, reps: p.scheme === 'dp' ? p.repMax : p.reps,
    load: String(p.load), repsDone: String(p.scheme === 'dp' ? p.repMax : p.reps), rir: String(p.targetRir), pain: false, done: false,
  })));
}

export function Session({ draft, onExit }: { draft: Draft; onExit: () => void }) {
  const [entries, setEntries] = useState<Entry[]>(draft.entries.length ? draft.entries : initialEntries(draft.prescriptions));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [offers, setOffers] = useState<Record<string, number>>({});
  const [ctx, setCtx] = useState({ novice: false, weeksInApp: 99 });
  const [saving, setSaving] = useState(false);
  const [painLifts, setPainLifts] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    (async () => {
      const p = await getProfile(db);
      const now = new Date().toISOString();
      if (p) setCtx({ novice: initialTrack(p.experienceMonths) === 'novice', weeksInApp: weeksSince(p.createdAt, now) });
      const lifts = await db.lifts.bulkGet(draft.prescriptions.map((x) => x.exerciseId));
      setPainLifts(new Set(lifts.filter((l) => l?.painFlag).map((l) => l!.exerciseId)));
    })();
  }, [draft.prescriptions]);

  useEffect(() => {
    setMeta(db, DRAFT_KEY, { ...draft, entries });
  }, [entries, draft]);

  const update = (i: number, patch: Partial<Entry>) => setEntries((es) => es.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  function complete(i: number) {
    const e = entries[i];
    const load = Number(e.load);
    const reps = Number(e.repsDone);
    if (!(load >= 0) || !(reps >= 0) || e.load === '' || e.repsDone === '') return;
    const check = checkOverride(e.target, load, { ...ctx, painFlag: painLifts.has(e.exerciseId) });
    let override = false;
    if (check.status === 'blocked') {
      alert(check.message);
      update(i, { load: String(e.target) });
      return;
    }
    if (check.status === 'confirm') {
      if (!confirm(`${check.message} Log it anyway?`)) return;
      override = check.pct > 0;
    }
    const rx = draft.prescriptions.find((p) => p.exerciseId === e.exerciseId)!;
    const rir = e.rir === '' ? undefined : Number(e.rir);
    const adj = autoregulate({ exerciseId: e.exerciseId, load: e.target, reps: e.reps, targetRir: rx.targetRir }, { reps, rir });
    setEntries((es) => es.map((x, j) => {
      if (j === i) return { ...x, done: true, override };
      if (adj.kind === 'down' && x.exerciseId === e.exerciseId && !x.done && j > i) {
        return { ...x, target: adj.load, load: String(adj.load) };
      }
      return x;
    }));
    setNotes((n) => ({ ...n, [e.exerciseId]: adj.message ?? '' }));
    setOffers((o) => ({ ...o, [e.exerciseId]: adj.kind === 'offer_up' ? adj.load : 0 }));
  }

  function applyOffer(exerciseId: string) {
    const load = offers[exerciseId];
    setEntries((es) => es.map((x) => (x.exerciseId === exerciseId && !x.done ? { ...x, target: load, load: String(load) } : x)));
    setOffers((o) => ({ ...o, [exerciseId]: 0 }));
  }

  async function finish() {
    const done = entries.filter((e) => e.done);
    if (done.length === 0 && !confirm('No sets logged. Save this session as skipped?')) return;
    setSaving(true);
    const sets: LoggedSet[] = done.map((e) => ({
      exerciseId: e.exerciseId, load: Number(e.load), reps: Number(e.repsDone),
      rir: e.rir === '' ? undefined : Number(e.rir), pain: e.pain || undefined, override: e.override || undefined,
    }));
    try {
      const res = await finishDraft(db, draft, { id: uid(), sets, now: new Date().toISOString() });
      if (!res.ok) {
        alert(res.message);
        setSaving(false);
        return;
      }
    } catch {
      alert('Could not save this session. Your sets are kept as a draft; try again.');
      setSaving(false);
      return;
    }
    onExit();
  }

  async function discard() {
    if (!confirm('Discard this session? Nothing will be saved.')) return;
    await db.kv.delete(DRAFT_KEY);
    onExit();
  }

  return (
    <main className="screen">
      <p className="eyebrow">Week {draft.session.week}, day {draft.session.day}{draft.session.deload ? ' · Deload' : ''}</p>
      {draft.prescriptions.map((p) => (
        <section key={p.exerciseId} className="card">
          <h2>{getExercise(p.exerciseId).name}</h2>
          <p className="muted">
            Target {p.scheme === 'dp' ? `${p.repMin}–${p.repMax}` : p.reps} reps @ {kg(p.load)}, RIR {p.targetRir}
            {painLifts.has(p.exerciseId) ? ' · pain flagged last time' : ''}
          </p>
          <details><summary>Why this weight?</summary><ul>{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul></details>
          {entries.map((e, i) => e.exerciseId !== p.exerciseId ? null : (
            <div key={i} className={`set ${e.done ? 'done' : ''}`}>
              <input aria-label="kg" inputMode="decimal" value={e.load} disabled={e.done} onChange={(ev) => update(i, { load: ev.target.value })} />
              <span>kg ×</span>
              <input aria-label="reps" inputMode="numeric" value={e.repsDone} disabled={e.done} onChange={(ev) => update(i, { repsDone: ev.target.value })} />
              <label className="rir">RIR
                <select value={e.rir} disabled={e.done} onChange={(ev) => update(i, { rir: ev.target.value })}>
                  <option value="">?</option>
                  {[0, 1, 2, 3, 4, 5].map((r) => <option key={r} value={r}>{r === 5 ? '5+' : r}</option>)}
                </select>
              </label>
              <label className="pain" title="Pain on this set"><input type="checkbox" checked={e.pain} disabled={e.done} onChange={(ev) => update(i, { pain: ev.target.checked })} />Pain</label>
              {e.done
                ? <button onClick={() => update(i, { done: false })} aria-label="Undo set">Undo</button>
                : <button className="primary small" onClick={() => complete(i)}>Done</button>}
            </div>
          ))}
          {notes[p.exerciseId] && <p className="note">{notes[p.exerciseId]}</p>}
          {offers[p.exerciseId] > 0 && <button onClick={() => applyOffer(p.exerciseId)}>Use {kg(offers[p.exerciseId])} for the remaining sets</button>}
        </section>
      ))}
      <p className="muted">RIR = reps in reserve: how many more reps you could have done with good form. Tick Pain if anything hurt; that exercise will not get heavier until it is pain-free.</p>
      <div className="row">
        <button onClick={discard}>Discard</button>
        <button className="primary" disabled={saving} onClick={finish}>Finish session</button>
      </div>
    </main>
  );
}
