import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  C25K, C25K_STANDARD_WEEK1, cloneStructure, describeBlocks, programRun, PROGRAM_WEEKS, RUNS_PER_WEEK, structureError, totalSecs,
} from '../../engine';
import type { CardioModality, RunBlock, RunLog, RunProgramRef, RunStructure } from '../../engine';
import { Button, Segmented, Stepper } from '../components';
import { fmtClock } from '../util';

export const fmtMins = (secs: number) => {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return s ? `${m}:${String(s).padStart(2, '0')}` : `${m}`;
};
/** "38 min" or "37:30 min". */
export const minsText = (secs: number) => `${fmtMins(Math.round(secs))} min`;

/** Short summary of a structure: "5' walk · 4 × (5' run + 2' walk) · 5' walk". */
export function structureText(s: RunStructure, words?: { run: string; walk: string }) {
  const parts = [s.warmup ? `${fmtMins(s.warmup)}' warm-up` : '', describeBlocks(s, words), s.cooldown ? `${fmtMins(s.cooldown)}' cool-down` : ''];
  return parts.filter(Boolean).join(' · ');
}

/** Where a program week comes from, for the picker. */
export function programSource(week: number): string {
  const w = C25K[week - 1];
  if (!w) return '';
  if (w.source === 'user-example') return "Week 1 follows your own plan: 4 × (5' run + 2' walk). The NHS Couch to 5K week 1 is gentler: 7 × (1' jog + 1'30\" walk), then a 1' jog.";
  return w.verified
    ? `Week ${week} follows the NHS Couch to 5K plan.${week <= 4 ? ' It is easier than your own week 1: adjust the intervals if you like.' : ''}`
    : `Week ${week} is from the common Couch to 5K plan and has not been checked against the NHS page: check against your program. You can edit the intervals.`;
}

/** A short warning for the next-run card when the week's intervals are unverified, else null. */
export const unverifiedNote = (week: number) => (C25K[week - 1] && !C25K[week - 1].verified ? 'Not verified: check against your program.' : null);

export const programLabel = (p: RunProgramRef) => `Week ${p.week} · Run ${p.run}`;

const parseClock = (t: string) => {
  const m = t.trim().match(/^(\d+)(?::(\d{1,2}))?$/);
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : NaN;
};
const secStep = (unit: number, min = 0) => (v: number, dir: 1 | -1) => Math.max(min, (Math.round(v / unit) + dir) * unit);

/** Program week and run picker; `onPick` loads that run's template. */
export function ProgramPicker({ value, onPick }: { value: RunProgramRef; onPick: (p: RunProgramRef) => void }) {
  return (
    <div className="stack">
      <div>
        <p className="lbl">Program week</p>
        <Segmented label="Program week" scroll value={value.week}
          onChange={(w) => onPick({ program: 'c25k', week: w, run: value.run })}
          options={Array.from({ length: PROGRAM_WEEKS }, (_, i) => ({ value: i + 1, label: String(i + 1), aria: `Week ${i + 1}` }))} />
      </div>
      <div>
        <p className="lbl">Run</p>
        <Segmented label="Run" value={value.run} onChange={(r) => onPick({ program: 'c25k', week: value.week, run: r })}
          options={Array.from({ length: RUNS_PER_WEEK }, (_, i) => ({ value: i + 1, label: `Run ${i + 1}` }))} />
      </div>
      <p className="muted small" data-testid="program-source">{programSource(value.week)}</p>
    </div>
  );
}

/** Edit warm-up, intervals and cool-down. */
export function IntervalEditor({ value, onChange, week }: { value: RunStructure; onChange: (s: RunStructure) => void; week?: number }) {
  const set = (patch: Partial<RunStructure>) => onChange({ ...value, ...patch });
  const setBlock = (i: number, patch: Partial<RunBlock>) => set({ blocks: value.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const err = structureError(value);
  const clockStepper = (label: string, v: number, unit: number, onV: (n: number) => void, min = 0) => (
    <Stepper label={label} value={v} unit="min"
      step={secStep(unit, min)} onChange={(n) => onV(Math.max(min, Math.round(n)))} min={min}
      format={fmtMins} parse={parseClock} describe={(n) => `${label} ${fmtClock(n)}`} />
  );
  return (
    <div className="stack" data-testid="interval-editor">
      <div className="steppers">
        <div><p className="lbl">Warm-up walk</p>{clockStepper('Warm-up walk', value.warmup, 60, (n) => set({ warmup: n }))}</div>
        <div><p className="lbl">Cool-down walk</p>{clockStepper('Cool-down walk', value.cooldown, 60, (n) => set({ cooldown: n }))}</div>
      </div>
      {value.blocks.map((b, i) => (
        <div key={i} className="run-block">
          <div className="row between">
            <h3>Interval {value.blocks.length > 1 ? i + 1 : ''}</h3>
            {value.blocks.length > 1 && <button type="button" className="link danger" onClick={() => set({ blocks: value.blocks.filter((_, j) => j !== i) })}><Trash2 size={18} aria-hidden />Remove</button>}
          </div>
          <div className="steppers mt8">
            <div><p className="lbl">Run</p>{clockStepper(`Run, interval ${i + 1}`, b.run, 30, (n) => setBlock(i, { run: n }), 30)}</div>
            <div><p className="lbl">Walk</p>{clockStepper(`Walk, interval ${i + 1}`, b.walk, 30, (n) => setBlock(i, { walk: n }))}</div>
          </div>
          <p className="lbl mt12">Repeats</p>
          <Stepper label={`Repeats, interval ${i + 1}`} value={b.reps} unit="times" min={1} step={(v, d) => Math.min(30, Math.max(1, v + d))}
            onChange={(n) => setBlock(i, { reps: Math.min(30, Math.max(1, Math.round(n))) })} describe={(n) => `${n} repeats`} />
        </div>
      ))}
      <Button block icon={<Plus aria-hidden />} onClick={() => set({ blocks: [...value.blocks, { run: 300, walk: 0, reps: 1 }] })}>Add an interval</Button>
      {week === 1 && (
        <Button block variant="ghost" onClick={() => onChange(cloneStructure(C25K_STANDARD_WEEK1))}>Use the NHS week 1: 7 × (1' jog + 1'30" walk), then 1' jog</Button>
      )}
      {err ? <p className="field-error" role="alert">{err}</p> : <p className="muted num">Total {minsText(totalSecs(value))}</p>}
    </div>
  );
}

export interface RunFormValue {
  date: string; modality: CardioModality; planned?: RunProgramRef; structure: RunStructure; durationSecs: number;
  distance: string; /** Incline walks: treadmill incline in percent, as typed. */ incline: string; rpe: number | null; notes: string;
}

export const MODALITY_LABEL: Record<CardioModality, string> = { run: 'Running', 'incline-walk': 'Incline walk', cycle: 'Cycling' };

/** Running / Incline walk / Cycling. */
export function ModalityPicker({ value, onChange }: { value: CardioModality; onChange: (m: CardioModality) => void }) {
  return (
    <div>
      <p className="lbl">Type</p>
      <Segmented label="Cardio type" value={value} onChange={onChange}
        options={(['run', 'incline-walk', 'cycle'] as const).map((m) => ({ value: m, label: MODALITY_LABEL[m] }))} />
    </div>
  );
}

export const RPE_HELP = '1 very easy · 5 steady, can talk · 8 hard · 10 all-out';

/** RPE 1-10 picker (two rows of five). */
export function RpePicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div>
      <p className="lbl" id="rpe-l">Effort (RPE)</p>
      <div className="faces rpe" role="group" aria-labelledby="rpe-l">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
          <button type="button" key={v} aria-pressed={value === v} aria-label={`RPE ${v}`} onClick={() => onChange(value === v ? null : v)}><b className="num">{v}</b></button>
        ))}
      </div>
      <p className="muted small mt8">{RPE_HELP}</p>
    </div>
  );
}

/** Distance (optional, km) and notes. */
export function DistanceNotes({ v, set }: { v: RunFormValue; set: (p: Partial<RunFormValue>) => void }) {
  return (
    <>
      <div>
        <label className="lbl" htmlFor="run-dist" style={{ display: 'block' }}>Distance (optional)</label>
        <div className="row"><input id="run-dist" className="text-input num" inputMode="decimal" autoComplete="off" placeholder="e.g. 3.8" value={v.distance}
          onChange={(e) => set({ distance: e.target.value })} /><span className="muted">km</span></div>
      </div>
      <div>
        <label className="lbl" htmlFor="run-notes" style={{ display: 'block' }}>Notes</label>
        <textarea id="run-notes" className="text-input" rows={3} value={v.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="How did it feel?" />
      </div>
    </>
  );
}

/** Incline text to percent (0-40, one decimal), or undefined when blank. NaN when not a valid incline. */
export function parseIncline(t: string): number | undefined {
  const s = t.trim().replace(',', '.').replace(/%$/, '');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 40 ? Math.round(n * 10) / 10 : NaN;
}

/** Distance text to km, or undefined when blank. NaN when not a number. */
export function parseKm(t: string): number | undefined {
  const s = t.trim().replace(',', '.');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/**
 * Form value to a log. Runs keep their intervals and program run (no `modality`: absent means run, as in every
 * older log); incline walks and rides are one continuous block. `existing` keeps fields the form doesn't edit
 * (an imported log's source time, the cycle link is recomputed when saved).
 */
export function toRunLog(v: RunFormValue, id: string, source: RunLog['source'], existing?: RunLog): Omit<RunLog, 'updatedAt'> {
  const km = parseKm(v.distance);
  const running = v.modality === 'run';
  const keep: Partial<RunLog> = {};
  if (existing?.sourceUpdatedAt) keep.sourceUpdatedAt = existing.sourceUpdatedAt;
  if (existing?.mixed && running) keep.mixed = true;
  for (const k of ['sessionType', 'plan', 'stoppedEarly', 'pain', 'avgHr'] as const) if (existing?.[k] !== undefined) (keep as Record<string, unknown>)[k] = existing[k];
  const r: Omit<RunLog, 'updatedAt'> = {
    id, date: v.date, ...(running ? {} : { modality: v.modality }), structure: running ? v.structure : { warmup: 0, blocks: [{ run: Math.round(v.durationSecs), walk: 0, reps: 1 }], cooldown: 0 },
    durationSecs: Math.round(v.durationSecs), source, ...keep,
  };
  if (v.planned && running) r.planned = v.planned;
  const incline = parseIncline(v.incline);
  if (v.modality === 'incline-walk' && incline !== undefined) r.inclinePct = incline;
  if (km !== undefined) r.distanceKm = km;
  if (v.rpe !== null) r.rpe = v.rpe;
  if (v.notes.trim()) r.notes = v.notes.trim();
  return r;
}

/** Local yyyy-mm-dd for a date input. */
export const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** A date input's day at 7 am local time (a past run has no time of day). */
export const dayToIso = (day: string) => new Date(`${day}T07:00:00`).toISOString();

/** "Log a cardio session" / edit a logged session: running (with Couch-to-5K and intervals), incline walk or cycling. */
export function PastRunForm({ initial, onChange }: { initial: RunFormValue; onChange: (v: RunFormValue) => void }) {
  const [v, setV] = useState(initial);
  const [editIntervals, setEditIntervals] = useState(false);
  const set = (p: Partial<RunFormValue>) => { const next = { ...v, ...p }; setV(next); onChange(next); };
  const running = v.modality === 'run';
  return (
    <div className="stack" data-testid="past-run-form">
      <ModalityPicker value={v.modality} onChange={(modality) => {
        // Back to running: the program run (if any) sets the time again. Walks and rides keep the time typed.
        if (modality === 'run') set({ modality, durationSecs: totalSecs(v.structure) });
        else set({ modality });
      }} />
      <div>
        <label className="lbl" htmlFor="run-date" style={{ display: 'block' }}>Date</label>
        <input id="run-date" type="date" className="text-input" value={localDay(v.date)} max={localDay(new Date().toISOString())}
          onChange={(e) => { if (e.target.value) set({ date: dayToIso(e.target.value) }); }} />
      </div>
      {running && <>
      <label className="check"><input type="checkbox" checked={!!v.planned} onChange={(e) => {
        const planned = e.target.checked ? { program: 'c25k' as const, week: 1, run: 1 } : undefined;
        set(planned ? { planned, structure: programRun(1, 1), durationSecs: totalSecs(programRun(1, 1)) } : { planned });
      }} /><span>Part of Couch-to-5K</span></label>
      {v.planned && (
        <ProgramPicker value={v.planned} onPick={(p) => { const s = programRun(p.week, p.run); set({ planned: p, structure: s, durationSecs: totalSecs(s) }); }} />
      )}
      <div className="card flat">
        <div className="row between">
          <div className="grow"><p className="eyebrow">Intervals</p><p className="num">{structureText(v.structure)}</p></div>
          <button type="button" className="link" aria-expanded={editIntervals} onClick={() => setEditIntervals(!editIntervals)}>{editIntervals ? 'Done' : 'Edit'}</button>
        </div>
        {editIntervals && <div className="mt12"><IntervalEditor value={v.structure} week={v.planned?.week}
          onChange={(s) => set({ structure: s, durationSecs: structureError(s) ? v.durationSecs : totalSecs(s) })} /></div>}
      </div>
      </>}
      <div>
        <p className="lbl">Duration</p>
        <Stepper label="Duration" value={v.durationSecs} unit="min" min={60} step={secStep(60, 60)} format={fmtMins} parse={parseClock}
          onChange={(n) => set({ durationSecs: Math.max(60, Math.round(n)) })} describe={(n) => `Duration ${fmtClock(n)}`} />
      </div>
      {v.modality === 'incline-walk' && (
        <div>
          <label className="lbl" htmlFor="run-incline" style={{ display: 'block' }}>Incline (optional)</label>
          <div className="row"><input id="run-incline" className="text-input num" inputMode="decimal" autoComplete="off" placeholder="e.g. 12" value={v.incline}
            onChange={(e) => set({ incline: e.target.value })} /><span className="muted">%</span></div>
        </div>
      )}
      <DistanceNotes v={v} set={set} />
      <RpePicker value={v.rpe} onChange={(rpe) => set({ rpe })} />
    </div>
  );
}
