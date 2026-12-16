// Strong and Hevy CSV exports -> the Iron Ledger file shape, so one importer (mapping, preview, ids, merge) serves all.
// Pure: no storage, no clock. Weights are kg unless the file says lb. Warm-up sets and non-lifting rows are skipped.
import { IRON_LEDGER_APP, ImportError } from './ironLedger';
import type { IronLedgerFile } from './ironLedger';

const LB = 0.45359237;

/** RFC 4180-ish parser: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** Looks like a Strong or Hevy export (by its header), as opposed to JSON. */
export function isHistoryCsv(text: string): boolean {
  const head = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0].toLowerCase();
  return (head.includes('exercise name') && head.includes('reps')) || (head.includes('exercise_title') && head.includes('reps'));
}

const col = (header: string[], ...names: string[]) => header.findIndex((h) => names.includes(h.trim().toLowerCase()));
const numOf = (s: string | undefined) => { const n = Number((s ?? '').trim()); return s && s.trim() !== '' && Number.isFinite(n) ? n : null; };

function dateOf(s: string): string | null {
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function csvToIronLedger(text: string, exported: string): IronLedgerFile {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  const iDate = col(header, 'date', 'start_time');
  const iName = col(header, 'workout name', 'title');
  const iEx = col(header, 'exercise name', 'exercise_title');
  const iReps = col(header, 'reps');
  const iKg = col(header, 'weight_kg');
  const iLb = col(header, 'weight_lbs', 'weight_lb');
  const iW = col(header, 'weight');
  const iUnit = col(header, 'weight unit');
  const iRpe = col(header, 'rpe');
  const iType = col(header, 'set_type');
  if (iDate < 0 || iEx < 0 || iReps < 0) throw new ImportError('This CSV is not a Strong or Hevy export. Export your workouts from the app and try again.');

  const docs: Record<string, unknown> = {};
  const counts = new Map<string, number>();
  for (const r of rows.slice(1)) {
    const date = dateOf(r[iDate] ?? '');
    const exercise = (r[iEx] ?? '').trim();
    const reps = numOf(r[iReps]);
    if (!date || !exercise || reps === null || reps <= 0) continue;
    if (iType >= 0 && /warm/i.test(r[iType] ?? '')) continue;
    const name = (iName >= 0 ? r[iName] : '').trim() || 'Workout';
    // Same date + name = one workout; a Strong file has no workout ids, so the path is the identity.
    const path = `sessions/${date}-${name.replace(/[^A-Za-z0-9]+/g, '-')}`;
    let kg = iKg >= 0 ? numOf(r[iKg]) : null;
    if (kg === null && iLb >= 0) { const lb = numOf(r[iLb]); kg = lb === null ? null : lb * LB; }
    if (kg === null && iW >= 0) {
      const w = numOf(r[iW]);
      const lb = iUnit >= 0 && /lb/i.test(r[iUnit] ?? '');
      kg = w === null ? null : lb ? w * LB : w;
    }
    const rpe = iRpe >= 0 ? numOf(r[iRpe]) : null;
    const set: Record<string, unknown> = { exercise, load_kg: Math.round((kg ?? 0) * 100) / 100, reps };
    if (rpe !== null && rpe >= 5 && rpe <= 10) set.rir = Math.round(10 - rpe);
    const doc = (docs[path] ??= { date, session: name, sets: [] }) as { sets: unknown[] };
    doc.sets.push(set);
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  if (!counts.size) throw new ImportError('No lifting sets were found in this CSV.');
  return { app: IRON_LEDGER_APP, exported, docs };
}
