import { useState } from 'react';
import { describeBlocks, modalityOf, programRun, totalSecs } from '../../engine';
import type { RunLog, RunProgramRef } from '../../engine';
import { deleteRun, restoreRun, saveRun } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Sheet, useToast } from '../components';
import { fmtClock, fmtDate, uid } from '../util';
import { sessionTitle } from './cardioCopy';
import { MODALITY_LABEL, PastRunForm, parseIncline, parseKm, programLabel, toRunLog } from './RunForms';
import type { RunFormValue } from './RunForms';
import { LinkRunSheet, ProgramRunRow } from './RunLink';

const blankPast = (next: RunProgramRef): RunFormValue => {
  const structure = programRun(next.week, next.run);
  return { date: new Date().toISOString(), modality: 'run', planned: next, structure, durationSecs: totalSecs(structure), distance: '', incline: '', rpe: null, notes: '' };
};
const fromLog = (r: RunLog): RunFormValue => ({
  date: r.date, modality: modalityOf(r), planned: r.planned, structure: r.structure, durationSecs: r.durationSecs, distance: r.distanceKm !== undefined ? String(r.distanceKm) : '',
  incline: r.inclinePct !== undefined ? String(r.inclinePct) : '', rpe: r.rpe ?? null, notes: r.notes ?? '',
});

/** History row title: the program run, "Free run", "Incline walk" or "Cycling". */
export const logTitle = (r: RunLog) => (r.planned && modalityOf(r) === 'run' ? programLabel(r.planned)
  : r.cycleId && r.sessionType && r.sessionType !== 'runwalk' ? sessionTitle(r.sessionType, modalityOf(r))
    : modalityOf(r) === 'run' ? 'Free run' : MODALITY_LABEL[modalityOf(r)]);
/** History row detail after the date: intervals for a run, the incline for a walk. */
const logDetail = (r: RunLog) => (modalityOf(r) === 'run' ? describeBlocks(r.structure)
  : r.inclinePct !== undefined ? `${r.inclinePct.toLocaleString('en-AU')}% incline` : '');

/** Log a cardio session after the fact, or edit or delete one. `node` holds the sheets: render it once on the screen. */
export function useCardioLog(runs: RunLog[], next: RunProgramRef, refresh: () => void) {
  const toast = useToast();
  const [sheet, setSheet] = useState<{ id: string; value: RunFormValue; source: RunLog['source']; existing?: RunLog } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState<RunLog | null>(null);

  async function submit() {
    if (!sheet) return;
    if (Number.isNaN(parseKm(sheet.value.distance))) { setError('Distance must be a number, like 3.8.'); return; }
    if (sheet.value.modality === 'incline-walk' && Number.isNaN(parseIncline(sheet.value.incline))) { setError('Incline must be a number from 0 to 40, like 12.'); return; }
    const r = await saveRun(db, toRunLog(sheet.value, sheet.id, sheet.source, sheet.existing), new Date().toISOString());
    if (!r.ok) { setError(r.message); return; }
    setSheet(null);
    toast({ message: sheet.existing ? 'Session updated' : 'Session logged' });
    refresh();
  }
  async function remove() {
    if (!sheet?.existing) return;
    const gone = await deleteRun(db, sheet.existing.id);
    setSheet(null);
    refresh();
    if (gone) toast({ message: 'Session deleted', undo: async () => { await restoreRun(db, gone); refresh(); } });
  }

  const node = (
    <>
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
    </>
  );
  return {
    node,
    openNew: () => { setError(null); setSheet({ id: uid(), value: blankPast(next), source: 'manual' }); },
    openExisting: (r: RunLog) => { setError(null); setSheet({ id: r.id, value: fromLog(r), source: r.source, existing: r }); },
  };
}

/** Cardio sessions, newest first, tap to edit. Shows 10 until "Show all". */
export function CardioHistory({ runs, onOpen, limit = 10 }: { runs: RunLog[]; onOpen: (r: RunLog) => void; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? runs : runs.slice(0, limit);
  if (runs.length === 0) {
    return <Card className="mt8"><p className="muted">No cardio logged yet. Did a run, walk or ride before you started using the app? Add it with "Log a cardio session" on the Plan tab.</p></Card>;
  }
  return (
    <>
      <Card flush className="mt8">
        <ul className="list" data-testid="run-history">
          {shown.map((r) => (
            <li key={r.id}>
              <button type="button" className="list-row run-row" onClick={() => onOpen(r)}>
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
      {runs.length > limit && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${runs.length}`}</button>}
    </>
  );
}
