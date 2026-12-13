import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { PROGRAM_WEEKS, RUNS_PER_WEEK, takenBy } from '../../engine';
import type { RunLog, RunProgramRef } from '../../engine';
import { linkRunToProgram, suggestRunLink } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Segmented, Sheet, useToast } from '../components';
import { fmtDate } from '../util';
import { programLabel } from './RunForms';

const ref = (week: number, run: number): RunProgramRef => ({ program: 'c25k', week, run });
export const linkText = (r: Pick<RunLog, 'planned'>) => (r.planned ? programLabel(r.planned) : 'none');

/** Apply a link (or clear it) and offer to undo it. Shared by the picker and the suggestion card. */
export function useLinkRun(onChanged: () => void) {
  const toast = useToast();
  return async (id: string, to: RunProgramRef | null): Promise<boolean> => {
    const r = await linkRunToProgram(db, id, to, new Date().toISOString());
    if (!r.ok) { toast({ message: r.message }); return false; }
    onChanged();
    if (!r.changed.length) return true;
    const moved = r.changed.length - 1;
    toast({
      message: `${to ? `Linked to ${programLabel(to)}` : 'Link removed'}${moved > 0 ? `. ${moved} later run${moved > 1 ? 's' : ''} moved on` : ''}`,
      undo: async () => { await db.runs.bulkPut(r.before); onChanged(); },
    });
    return true;
  };
}

/** Row for a log's detail/edit sheet: "Program run: Week 1 · Run 2" (or none) with a Change button. */
export function ProgramRunRow({ log, onChange }: { log: RunLog; onChange: () => void }) {
  return (
    <div className="card flat" data-testid="program-run-row">
      <div className="row between">
        <div className="grow"><p className="eyebrow">Program run</p><p className="num" data-testid="program-run-value">{log.planned ? programLabel(log.planned) : 'None'}</p></div>
        <button type="button" className="link" onClick={onChange}>{log.planned ? 'Change' : 'Link'}</button>
      </div>
    </div>
  );
}

/** Pick the program week and run a log followed, with a note of which are already taken. Set, change or clear. */
export function LinkRunSheet({ log, runs, onClose, onChanged }: { log: RunLog; runs: RunLog[]; onClose: () => void; onChanged: () => void }) {
  const link = useLinkRun(onChanged);
  const [pick, setPick] = useState<RunProgramRef | null>(log.planned ?? null);
  const [week, setWeek] = useState(log.planned?.week ?? 1);
  const taken = takenBy(runs, log.id);
  const apply = async (to: RunProgramRef | null) => { if (await link(log.id, to)) onClose(); };
  return (
    <Sheet title="Link to program run" onClose={onClose} actions={<>
      <Button variant="primary" block disabled={!pick || (log.planned?.week === pick.week && log.planned?.run === pick.run)} onClick={() => pick && apply(pick)}>{pick ? `Link to ${programLabel(pick)}` : 'Pick a run'}</Button>
      {log.planned && <Button variant="danger-soft" block onClick={() => apply(null)}>Remove link</Button>}
    </>}>
      <div className="stack" data-testid="link-run-sheet">
        <p className="muted small">{fmtDate(log.date)} · Program run: {log.planned ? programLabel(log.planned) : 'none'}. The next run follows your linked sessions.</p>
        <div>
          <p className="lbl">Program week</p>
          <Segmented label="Program week" scroll value={week} onChange={setWeek}
            options={Array.from({ length: PROGRAM_WEEKS }, (_, i) => ({ value: i + 1, label: String(i + 1), aria: `Week ${i + 1}` }))} />
        </div>
        <div className="stack" role="group" aria-label={`Week ${week} runs`}>
          {Array.from({ length: RUNS_PER_WEEK }, (_, i) => i + 1).map((run) => {
            const by = taken.get(`${week}.${run}`);
            const on = pick?.week === week && pick.run === run;
            return (
              <button type="button" key={run} className="list-row card flat" aria-pressed={on} onClick={() => setPick(ref(week, run))} style={on ? { outline: '2px solid var(--accent)' } : undefined}>
                <span className="grow"><b className="num">{programLabel(ref(week, run))}</b>
                  <span className="muted small" style={{ display: 'block' }}>{by ? `Taken: ${by.map((b) => fmtDate(b.date)).join(', ')}` : 'Free'}</span></span>
              </button>
            );
          })}
        </div>
        {pick && (taken.get(`${pick.week}.${pick.run}`) ?? []).some((b) => b.date > log.date) && <p className="muted small">A run you did later holds this spot and will move on to the next program run.</p>}
      </div>
    </Sheet>
  );
}

/** Cardio section: "Looks like Week 1 · Run 1. Link it?" for an unlinked imported run that fits the next program run. One tap, never automatic. */
export function LinkSuggestion({ runs, onChanged }: { runs: RunLog[]; onChanged: () => void }) {
  const link = useLinkRun(onChanged);
  const [skip, setSkip] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('linkSkip') ?? '[]') as string[]; } catch { return []; } });
  const [s, setS] = useState<Awaited<ReturnType<typeof suggestRunLink>>>(null);
  const key = `${runs.map((r) => `${r.id}${r.updatedAt}`).join('|')}#${skip.join(',')}`;
  const [seen, setSeen] = useState('');
  if (seen !== key) { setSeen(key); suggestRunLink(db, new Set(skip)).then(setS).catch(() => setS(null)); }
  if (!s) return null;
  const not = () => { const next = [...skip, s.log.id]; setSkip(next); try { localStorage.setItem('linkSkip', JSON.stringify(next)); } catch { /* private mode */ } };
  return (
    <Card className="mt12" aria-label="Link suggestion" data-testid="link-suggestion">
      <div className="row">
        <span className="run-ic" aria-hidden><Link2 size={22} /></span>
        <div className="grow">
          <p className="eyebrow">Imported run · {fmtDate(s.log.date)}</p>
          <h3 className="num">Looks like {programLabel(s.ref)}. Link it?</h3>
          <p className="muted small">Imported runs don't move your program on by themselves. Link it so your program follows what you've done.</p>
          {s.moved.length > 0 && <p className="muted small">Your later run moves to {programLabel(s.moved[0].to)}.</p>}
        </div>
      </div>
      <div className="row mt12"><Button variant="primary" onClick={() => link(s.log.id, s.ref)}>Link it</Button><Button onClick={not}>Not this one</Button></div>
    </Card>
  );
}
