import { getExercise } from '../engine';
import type { ImportPreview } from '../data/importers/ironLedger';
import { Notice } from './components';
import { fmtDate } from './util';

const day = (d: string) => fmtDate(`${d}T12:00:00.000Z`);

/** What an Iron Ledger import will bring in: sessions, dates, and how each exercise maps. */
export function IronLedgerPreview({ p, counts }: {
  p: ImportPreview; counts?: { added: number; updated: number; unchanged: number; skippedOlder: number };
}) {
  return (
    <div data-testid="il-preview">
      {counts && (counts.updated + counts.unchanged + counts.skippedOlder > 0) && (
        <p className="num" data-testid="il-conflicts" style={{ fontWeight: 600 }}>
          {counts.added} new · {counts.updated} sessions updated / {counts.unchanged} unchanged / {counts.skippedOlder} skipped (older)
        </p>
      )}
      <ul className="list muted num">
        <li className="row between" style={{ minHeight: 40 }}><span>Sessions</span><b>{p.sessions}</b></li>
        <li className="row between" style={{ minHeight: 40 }}><span>Sets</span><b>{p.sets}</b></li>
        {p.from && p.to && <li className="row between" style={{ minHeight: 40 }}><span>Dates</span><b>{day(p.from)} – {day(p.to)}</b></li>}
      </ul>
      {p.mapped.length > 0 && (
        <details className="mt12">
          <summary className="link">{p.mapped.length} exercise{p.mapped.length > 1 ? 's' : ''} matched</summary>
          <ul className="list small">
            {p.mapped.map((m) => <li key={m.name} className="row between" style={{ minHeight: 36 }}><span>{m.name}</span><span className="muted">→ {getExercise(m.id).name}</span></li>)}
          </ul>
        </details>
      )}
      {p.unmapped.length > 0 && (
        <div className="mt12">
          <Notice tone="warn" title={`${p.unmapped.length} exercise${p.unmapped.length > 1 ? 's' : ''} not matched`}>
            These have no LiftCycle equivalent, so their sets are not imported: {p.unmapped.map((u) => `${u.name} (${u.sets} set${u.sets > 1 ? 's' : ''})`).join(', ')}.
          </Notice>
        </div>
      )}
      {p.ignored > 0 && <p className="muted small mt8">Runs, cardio and skipped exercises are left out ({p.ignored}).</p>}
    </div>
  );
}
