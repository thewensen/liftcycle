import { getExercise } from '../engine';
import type { ImportPreview, RunImportCounts } from '../data/importers/ironLedger';
import { Notice } from './components';
import { fmtDate } from './util';

const day = (d: string) => fmtDate(`${d}T12:00:00.000Z`);

/** What an Iron Ledger import will bring in: sessions, dates, and how each exercise maps. */
export function IronLedgerPreview({ p, counts, runCounts }: {
  p: ImportPreview; counts?: { added: number; updated: number; unchanged: number; skippedOlder: number }; runCounts?: RunImportCounts;
}) {
  const other = p.otherCardio.inclineWalks + p.otherCardio.rides;
  return (
    <div data-testid="il-preview">
      {counts && (counts.updated + counts.unchanged + counts.skippedOlder > 0) && (
        <p className="num" data-testid="il-conflicts" style={{ fontWeight: 600 }}>
          {counts.added} new · {counts.updated} sessions updated / {counts.unchanged} unchanged / {counts.skippedOlder} skipped (older)
        </p>
      )}
      {runCounts && (runCounts.updated + runCounts.unchanged + runCounts.skippedOlder > 0) && (
        <p className="num" data-testid="il-run-conflicts" style={{ fontWeight: 600 }}>
          Cardio: {runCounts.added} new · {runCounts.updated} updated / {runCounts.unchanged} unchanged / {runCounts.skippedOlder} skipped (older)
        </p>
      )}
      <ul className="list muted num">
        <li className="row between" style={{ minHeight: 40 }}><span>Sessions</span><b>{p.sessions}</b></li>
        <li className="row between" style={{ minHeight: 40 }}><span>Sets</span><b>{p.sets}</b></li>
        {p.from && p.to && <li className="row between" style={{ minHeight: 40 }}><span>Dates</span><b>{day(p.from)} – {day(p.to)}</b></li>}
        <li className="row between" style={{ minHeight: 40 }} data-testid="il-runs"><span>Runs</span><b>{p.runs.count}{p.runs.count > 0 ? ` · ${p.runs.km} km · ${p.runs.minutes} min` : ''}</b></li>
        {p.runs.from && p.runs.to && <li className="row between" style={{ minHeight: 40 }}><span>Run dates</span><b>{day(p.runs.from)} – {day(p.runs.to)}</b></li>}
        {other > 0 && <li className="row between" style={{ minHeight: 40 }} data-testid="il-other-cardio"><span>Incline walks and rides</span><b>{other} · {p.otherCardio.minutes} min</b></li>}
      </ul>
      {p.runs.count > 0 && <p className="muted small mt8">Runs import as run logs, kept apart from your lifting. {p.runs.fromRunDocs} from run logs, {p.runs.fromCardio} from running cardio. They don't move your Couch-to-5K week.</p>}
      {other > 0 && <p className="muted small mt8">{p.otherCardio.inclineWalks} incline walk{p.otherCardio.inclineWalks === 1 ? '' : 's'} and {p.otherCardio.rides} ride{p.otherCardio.rides === 1 ? '' : 's'} import as cardio logs (Progress, Cardio), kept apart from your lifting.</p>}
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
      {p.ignored > 0 && <p className="muted small mt8">Skipped exercises and other cardio (rowing, swimming and so on) are left out ({p.ignored}).</p>}
    </div>
  );
}
