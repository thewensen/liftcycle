// Importer for exports from FitRPG ("Iron Ledger"): Settings -> Your data -> Export my data, which
// downloads `{ app: "Iron Ledger", exported, docs }` (js/store.js exportAll). Pure: no storage, no clock.
//
// Doc paths used (fitrpg js/train.js, js/program.js):
//   sessions/<YYYY-MM-DD>_<SessionName>  { date, session, week, sets: [{ exercise, muscle, set, load_kg,
//                                          bodyweight?, reps, rir?, skipped?, cardio?, minutes?, km? }], done, started, updated }
//   program/routine                      { rot, days, deloadUntil? }  (deload week = the 7 days ending deloadUntil)
//   runs/*, program/targets, settings/*, coach/*: not training history, ignored.
import { estimate1RM, getExercise, hasExercise } from '../../engine';
import type { LiftState, LoggedSession, LoggedSet, Mesocycle, PlannedExercise, PlannedSession } from '../../engine';

export const IRON_LEDGER_APP = 'Iron Ledger';
export const IMPORT_SOURCE = 'iron-ledger';
export const IMPORT_MESO_ID = 'iron-ledger-history';

export interface IronLedgerFile {
  app: typeof IRON_LEDGER_APP;
  exported: string;
  docs: Record<string, unknown>;
}

interface ILSet {
  exercise?: unknown; load_kg?: unknown; reps?: unknown; rir?: unknown; rpe?: unknown;
  skipped?: unknown; cardio?: unknown; bodyweight?: unknown;
}
interface ILSession { date?: unknown; session?: unknown; sets?: unknown; updated?: unknown }

export class ImportError extends Error {}

/** Whether parsed JSON looks like an Iron Ledger export. */
export function isIronLedger(x: unknown): x is IronLedgerFile {
  if (!x || typeof x !== 'object') return false;
  const d = x as Partial<IronLedgerFile>;
  return d.app === IRON_LEDGER_APP && !!d.docs && typeof d.docs === 'object' && !Array.isArray(d.docs);
}

/** Parse the export text. Throws ImportError with a user-facing message. */
export function parseIronLedger(text: string): IronLedgerFile {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ImportError('This file is not valid JSON.'); }
  if (!isIronLedger(data)) throw new ImportError('This is not a FitRPG / Iron Ledger export. In FitRPG open Settings, then "Export my data".');
  return data;
}

// ---- Exercise mapping ----

/** Explicit names (normalised) seen in FitRPG's defaults, plans and exercise library. */
const EXPLICIT: Record<string, string> = {
  'barbell squat': 'squat', 'back squat': 'squat', 'squat': 'squat', 'barbell full squat': 'squat', 'high bar squat': 'squat', 'low bar squat': 'squat',
  'front squat': 'front_squat', 'barbell front squat': 'front_squat',
  'deadlift': 'deadlift', 'conventional deadlift': 'deadlift', 'barbell deadlift': 'deadlift',
  'bench press': 'bench', 'barbell bench press': 'bench', 'barbell bench press medium grip': 'bench', 'flat bench press': 'bench',
  'close grip bench press': 'cg_bench', 'close grip barbell bench press': 'cg_bench',
  'overhead press': 'ohp', 'barbell shoulder press': 'ohp', 'standing barbell press': 'ohp', 'military press': 'ohp', 'ohp': 'ohp',
  'bent over row': 'row', 'barbell row': 'row', 'bent over barbell row': 'row', 'pendlay row': 'row',
  'romanian deadlift': 'rdl', 'rdl': 'rdl', 'barbell romanian deadlift': 'rdl',
  'leg press': 'leg_press', 'bulgarian split squat': 'bulgarian_split_squat', 'dumbbell split squat': 'split_squat',
  'leg curl': 'leg_curl', 'lying leg curl': 'leg_curl', 'seated leg curl': 'leg_curl',
  'leg extension': 'leg_ext', 'leg extensions': 'leg_ext',
  'hip thrust': 'hip_thrust', 'barbell hip thrust': 'hip_thrust', 'barbell glute bridge': 'hip_thrust',
  'standing calf raise': 'calf_raise', 'calf raise': 'calf_raise', 'standing calf raise machine': 'calf_raise',
  'lat pulldown': 'pulldown', 'lat pull down': 'pulldown', 'wide grip lat pulldown': 'pulldown',
  'dumbbell row': 'db_row', 'one arm dumbbell row': 'db_row',
  'incline dumbbell press': 'incline_db', 'incline dumbbell bench press': 'incline_db',
  'seated dumbbell press': 'db_ohp', 'dumbbell shoulder press': 'db_ohp', 'arnold dumbbell press': 'db_ohp',
  'lateral raise': 'lateral_raise', 'dumbbell lateral raise': 'lateral_raise', 'side lateral raise': 'lateral_raise',
  // Equipment variants map to the exact variant the user did, not the dumbbell default.
  'cable lateral raise': 'cable_lateral', 'machine lateral raise': 'machine_lateral',
  'cable curl': 'cable_curl', 'bayesian cable curl': 'cable_curl', 'barbell curl': 'barbell_curl',
  'cable leg curl': 'cable_leg_curl', 'cable leg extension': 'cable_leg_ext', 'machine incline press': 'machine_incline', 'incline machine press': 'machine_incline',
  'overhead cable triceps extension': 'cable_triceps_ext', 'cable overhead triceps extension': 'cable_triceps_ext',
  'dumbbell fly': 'db_fly', 'dumbbell flyes': 'db_fly', 'pec deck': 'pec_deck', 'machine fly': 'pec_deck',
  // Equipment-specific variants (library 1.5): the exact kit the user trained on.
  'seated calf raise': 'seated_calf_raise', 'seated calf raise machine': 'seated_calf_raise', 'leg press calf raise': 'leg_press_calf', 'calf press': 'leg_press_calf',
  'smith standing calf raise': 'smith_calf_raise', 'smith calf raise': 'smith_calf_raise', 'smith machine calf raise': 'smith_calf_raise',
  'barbell calf raise': 'barbell_calf_raise', 'standing barbell calf raise': 'barbell_calf_raise', 'dumbbell calf raise': 'db_calf_raise',
  'seated dumbbell calf raise': 'db_seated_calf_raise',
  'smith squat': 'smith_squat', 'smith machine squat': 'smith_squat', 'smith bench press': 'smith_bench', 'smith machine bench press': 'smith_bench',
  'smith incline bench press': 'smith_incline', 'smith machine incline press': 'smith_incline', 'smith shoulder press': 'smith_ohp',
  'smith machine shoulder press': 'smith_ohp', 'smith overhead press': 'smith_ohp', 'smith row': 'smith_row', 'smith machine row': 'smith_row',
  'smith split squat': 'smith_split_squat', 'smith hip thrust': 'smith_hip_thrust', 'smith romanian deadlift': 'smith_rdl',
  'hack squat': 'hack_squat', 'machine hack squat': 'hack_squat', 'trap bar deadlift': 'hex_deadlift', 'hex bar deadlift': 'hex_deadlift',
  'kettlebell goblet squat': 'kb_goblet_squat', 'kettlebell swing': 'kb_swing', 'kettlebell press': 'kb_press', 'kettlebell shoulder press': 'kb_press',
  'barbell lunge': 'barbell_lunge', 'barbell walking lunge': 'barbell_lunge', 'step up': 'db_step_up', 'dumbbell step up': 'db_step_up',
  'good morning': 'good_morning', 'back extension': 'back_extension', 'hyperextension': 'back_extension', '45 degree back extension': 'back_extension',
  'cable pull through': 'cable_pull_through', 'hip abduction': 'hip_abduction', 'hip abduction machine': 'hip_abduction', 'seated hip abduction': 'hip_abduction',
  'cable kickback': 'cable_kickback', 'cable glute kickback': 'cable_kickback', 'glute bridge': 'glute_bridge', 'dumbbell glute bridge': 'db_glute_bridge',
  'dumbbell hip thrust': 'db_hip_thrust', 'machine hip thrust': 'machine_hip_thrust', 'glute drive': 'machine_hip_thrust',
  'ez bar curl': 'ez_curl', 'ez curl': 'ez_curl', 'incline dumbbell curl': 'incline_db_curl', 'machine curl': 'machine_curl', 'machine biceps curl': 'machine_curl',
  'skull crusher': 'skull_crusher', 'skullcrusher': 'skull_crusher', 'lying triceps extension': 'skull_crusher', 'ez bar skullcrusher': 'skull_crusher',
  'dumbbell skull crusher': 'db_skull_crusher', 'machine triceps extension': 'machine_triceps_ext', 'triceps extension machine': 'machine_triceps_ext',
  'dumbbell floor press': 'db_floor_press', 'cable chest press': 'cable_chest_press', 'landmine press': 'landmine_press',
  'machine shoulder press': 'machine_shoulder_press', 'shoulder press machine': 'machine_shoulder_press',
  'reverse pec deck': 'machine_rear_delt', 'rear delt machine': 'machine_rear_delt', 'reverse machine fly': 'machine_rear_delt',
  'dumbbell rear delt fly': 'db_rear_delt_fly', 'bent over dumbbell reverse fly': 'db_rear_delt_fly', 'reverse dumbbell fly': 'db_rear_delt_fly',
  'close grip lat pulldown': 'neutral_pulldown', 'neutral grip lat pulldown': 'neutral_pulldown', 'straight arm pulldown': 'straight_arm_pulldown',
  'machine row': 'machine_row', 'seated machine row': 'machine_row', 'hammer strength row': 'machine_row', 'chest supported dumbbell row': 'cs_db_row',
  't bar row': 'landmine_row', 'landmine row': 'landmine_row', 'dumbbell shrug': 'db_shrug', 'shrug': 'db_shrug', 'barbell shrug': 'barbell_shrug',
  'hanging leg raise': 'hanging_leg_raise', 'hanging knee raise': 'hanging_leg_raise', 'captains chair leg raise': 'hanging_leg_raise',
  'leg raise': 'lying_leg_raise', 'lying leg raise': 'lying_leg_raise', 'weighted crunch': 'weighted_crunch', 'machine crunch': 'machine_crunch',
  'ab crunch machine': 'machine_crunch', 'dumbbell side bend': 'db_side_bend', 'side bend': 'db_side_bend', 'landmine twist': 'landmine_twist',
  'chest dip': 'dip', 'weighted dips': 'dip', 'tricep dips': 'dip',
  'face pull': 'face_pull', 'rear delt fly': 'face_pull', 'cable reverse fly': 'face_pull',
  'dumbbell curl': 'curl', 'hammer curl': 'db_hammer_curl', 'dumbbell hammer curl': 'db_hammer_curl', 'alternate hammer curl': 'db_hammer_curl', 'preacher curl': 'curl',
  'triceps pushdown': 'pushdown', 'tricep pushdown': 'pushdown', 'cable triceps pushdown': 'pushdown',
  'overhead triceps extension': 'db_triceps_ext',
  'dumbbell bench press': 'db_bench', 'machine chest press': 'machine_chest', 'chest press': 'machine_chest',
  'push up': 'push_up', 'push ups': 'push_up', 'pushups': 'push_up',
  'goblet squat': 'goblet_squat', 'walking lunge': 'db_lunge', 'dumbbell lunges': 'db_lunge', 'dumbbell lunge': 'db_lunge',
  'seated cable row': 'cable_row', 'single arm cable row': 'cable_row', 'cable row': 'cable_row',
  'inverted row': 'inverted_row', 'pull up': 'pull_up', 'pull ups': 'pull_up', 'chin up': 'chin_up', 'chin ups': 'chin_up',
  'incline barbell bench press': 'incline_bench', 'incline bench press': 'incline_bench', 'barbell incline bench press medium grip': 'incline_bench',
  'cable crunch': 'cable_crunch', 'kneeling cable crunch': 'cable_crunch',
  'cable crossover fly': 'cable_fly', 'cable crossover': 'cable_fly', 'cable fly': 'cable_fly', 'cable flye': 'cable_fly',
  'low to high cable fly': 'low_high_fly', 'low to high cable flye': 'low_high_fly', 'low cable fly': 'low_high_fly',
  'cable rope hammer curl': 'rope_hammer_curl', 'rope hammer curl': 'rope_hammer_curl', 'cable hammer curl': 'rope_hammer_curl',
  'dips': 'dip', 'dip': 'dip', 'bench dips': 'bench_dip', 'band pull apart': 'band_pull_apart', 'pike push up': 'pike_push_up',
};

/** Lower-case, drop punctuation and plurals noise, expand common abbreviations. */
export function normaliseName(name: string): string {
  return name.toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\bdb\b/g, 'dumbbell').replace(/\bbb\b/g, 'barbell').replace(/\bdumbbells\b/g, 'dumbbell')
    .replace(/\btricep\b/g, 'triceps').replace(/\bpullup(s)?\b/g, 'pull up').replace(/\bchinup(s)?\b/g, 'chin up')
    .replace(/\s+/g, ' ').trim();
}

const STOP = new Set(['the', 'a', 'with', 'on', 'medium', 'grip', 'standing', 'seated', 'one', 'arm', 's']);
const tokens = (s: string) => new Set(normaliseName(s).split(' ').filter((t) => t && !STOP.has(t)).map((t) => t.replace(/s$/, '')));
/** Variation words: a name carrying one only maps to a candidate that has it too (incline bench != bench). */
const MODIFIERS = ['incline', 'decline', 'close', 'wide', 'front', 'sumo', 'smith', 'single', 'pause', 'deficit', 'reverse', 'crossover', 'fly', 'crunch'];
const EQUIP_WORDS: Record<string, string[]> = { dumbbell: ['dumbbell'], barbell: ['barbell'], cable: ['stack'], machine: ['stack'], kettlebell: ['kettlebell'], band: ['band'] };

let fuzzyIndex: { id: string; toks: Set<string>; load: string }[] | null = null;
function index() {
  if (fuzzyIndex) return fuzzyIndex;
  const names: [string, string][] = [];
  for (const [k, id] of Object.entries(EXPLICIT)) names.push([k, id]);
  fuzzyIndex = names.map(([n, id]) => ({ id, toks: tokens(n), load: getExercise(id).loadType }));
  for (const id of new Set(Object.values(EXPLICIT))) fuzzyIndex.push({ id, toks: tokens(getExercise(id).name), load: getExercise(id).loadType });
  return fuzzyIndex;
}

/**
 * Map a FitRPG exercise name to a LiftCycle exercise id: explicit table first, then a fuzzy token
 * match (Jaccard >= 0.6) that never crosses an equipment word (a "dumbbell" name only maps to a
 * dumbbell exercise). Returns null when nothing is close enough; the caller reports it.
 */
export function mapExercise(name: string): string | null {
  const n = normaliseName(name);
  if (!n) return null;
  if (EXPLICIT[n]) return EXPLICIT[n];
  const src = tokens(name);
  const wants = Object.entries(EQUIP_WORDS).filter(([w]) => src.has(w)).flatMap(([, l]) => l);
  let best: { id: string; s: number } | null = null;
  for (const c of index()) {
    if (wants.length && !wants.includes(c.load)) continue;
    if (MODIFIERS.some((m) => src.has(m) && !c.toks.has(m))) continue;
    let inter = 0;
    for (const t of src) if (c.toks.has(t)) inter++;
    const s = inter / (src.size + c.toks.size - inter || 1);
    if (!best || s > best.s) best = { id: c.id, s };
  }
  return best && best.s >= 0.6 && hasExercise(best.id) ? best.id : null;
}

// ---- Conversion ----

export interface ImportPreview {
  /** Workouts that become LiftCycle logs (at least one mapped set). */
  sessions: number;
  sets: number;
  from: string | null;
  to: string | null;
  mapped: { name: string; id: string; sets: number }[];
  unmapped: { name: string; sets: number }[];
  /** Cardio / run entries and skipped exercises, not imported. */
  ignored: number;
}

export interface IronLedgerImport {
  preview: ImportPreview;
  meso: Mesocycle | null;
  logs: LoggedSession[];
  /** Starting states for each imported lift; replay over `logs` fills in the rest. */
  lifts: LiftState[];
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : typeof x === 'string' && x.trim() !== '' && Number.isFinite(+x) ? +x : null);
const isDate = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

/** RIR from the set: `rir` if present, else from RPE (RIR = 10 - RPE), clamped 0..5. */
function rirOf(s: ILSet): number | undefined {
  const rir = num(s.rir);
  if (rir !== null) return Math.max(0, Math.min(5, rir));
  const rpe = num(s.rpe);
  if (rpe !== null && rpe > 0 && rpe <= 10) return Math.max(0, Math.min(5, 10 - rpe));
  return undefined;
}

function deloadWindow(docs: Record<string, unknown>): [string, string] | null {
  const r = docs['program/routine'] as { deloadUntil?: unknown } | undefined;
  if (!r || !isDate(r.deloadUntil)) return null;
  const end = r.deloadUntil;
  const start = new Date(Date.parse(`${end}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  return [start, end];
}

/**
 * Convert an Iron Ledger export into LiftCycle records: one archived "imported history" cycle with
 * a planned session per workout (what was done), a log per workout, and a starting lift state per
 * exercise (origin = the first workout's best set). `now` stamps the records so the import wins a
 * merge; ids are derived from the source paths so importing the same file twice adds nothing.
 */
export function convertIronLedger(file: IronLedgerFile, now: string): IronLedgerImport {
  const deload = deloadWindow(file.docs);
  const mapped = new Map<string, { id: string; sets: number }>();
  const unmapped = new Map<string, number>();
  let ignored = 0;
  const workouts: { path: string; date: string; name: string; sets: LoggedSet[]; changed: string }[] = [];

  for (const [path, raw] of Object.entries(file.docs)) {
    if (!path.startsWith('sessions/') || !raw || typeof raw !== 'object') continue;
    const doc = raw as ILSession;
    const date = isDate(doc.date) ? doc.date : path.slice(9, 19);
    if (!isDate(date) || !Array.isArray(doc.sets)) continue;
    const name = typeof doc.session === 'string' ? doc.session : path.slice(20) || 'Workout';
    const sets: LoggedSet[] = [];
    for (const s of doc.sets as ILSet[]) {
      if (!s || typeof s !== 'object' || typeof s.exercise !== 'string') continue;
      if (s.skipped || s.cardio) { ignored++; continue; }
      const reps = num(s.reps);
      if (reps === null || reps <= 0) { ignored++; continue; }
      const id = mapExercise(s.exercise);
      if (!id) { unmapped.set(s.exercise, (unmapped.get(s.exercise) ?? 0) + 1); continue; }
      const m = mapped.get(s.exercise) ?? { id, sets: 0 };
      m.sets++;
      mapped.set(s.exercise, m);
      const load = getExercise(id).loadType === 'bodyweight' || getExercise(id).loadType === 'band' ? 0 : Math.max(0, num(s.load_kg) ?? 0);
      const rir = rirOf(s);
      sets.push({ exerciseId: id, load, reps: Math.round(reps), ...(rir !== undefined ? { rir } : {}) });
    }
    // FitRPG stamps every session doc with `updated` (ISO) on each change; older docs fall back to the export time.
    const changed = typeof doc.updated === 'string' && !Number.isNaN(Date.parse(doc.updated)) ? new Date(doc.updated).toISOString() : file.exported;
    if (sets.length) workouts.push({ path, date, name, sets, changed });
  }
  workouts.sort((a, b) => (a.date === b.date ? (a.path < b.path ? -1 : 1) : a.date < b.date ? -1 : 1));

  const preview: ImportPreview = {
    sessions: workouts.length,
    sets: workouts.reduce((a, w) => a + w.sets.length, 0),
    from: workouts[0]?.date ?? null,
    to: workouts.at(-1)?.date ?? null,
    mapped: [...mapped].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.sets - a.sets),
    unmapped: [...unmapped].map(([name, sets]) => ({ name, sets })).sort((a, b) => b.sets - a.sets),
    ignored,
  };
  if (!workouts.length) return { preview, meso: null, logs: [], lifts: [] };

  const t0 = Date.parse(`${workouts[0].date}T00:00:00Z`);
  const sessions: PlannedSession[] = [];
  const logs: LoggedSession[] = [];
  for (const w of workouts) {
    // The full source path is unique per doc ("Push A" and "Push-A" on one day are different docs).
    const id = `il:${w.path}`;
    const ids = [...new Set(w.sets.map((s) => s.exerciseId))];
    const exercises: PlannedExercise[] = ids.map((exId) => {
      const xs = w.sets.filter((s) => s.exerciseId === exId);
      const reps = xs.map((s) => s.reps);
      return {
        exerciseId: exId, scheme: getExercise(exId).main ? 'dup' : 'dp', sets: xs.length,
        repMin: Math.min(...reps), repMax: Math.max(...reps), targetRir: 2, reasons: ['Imported from Iron Ledger'],
      };
    });
    const isDeload = !!deload && w.date >= deload[0] && w.date <= deload[1];
    const week = Math.floor((Date.parse(`${w.date}T00:00:00Z`) - t0) / (7 * 86400000)) + 1;
    sessions.push({ id, week, day: sessions.filter((s) => s.week === week).length + 1, deload: isDeload, exercises });
    logs.push({
      id, mesoId: IMPORT_MESO_ID, plannedSessionId: id, date: `${w.date}T12:00:00.000Z`, sets: w.sets,
      source: IMPORT_SOURCE, sourceUpdatedAt: w.changed, updatedAt: `${w.date}T12:00:00.000Z`, ...(isDeload ? { deload: true } : {}),
    });
  }

  const meso: Mesocycle = {
    id: IMPORT_MESO_ID, index: 0, model: 'dup', goals: { hyp: 0.5, str: 0.5, fit: 0, fat: 0 },
    weeks: Math.max(...sessions.map((s) => s.week)), sessions, engineVersion: 'import', startE1rm: {},
    adjustments: { swaps: {}, added: [], extraSets: {}, repShift: [] }, status: 'archived', source: IMPORT_SOURCE,
    createdAt: logs[0].date, updatedAt: logs.at(-1)!.date,
  };

  // Origin per lift: its best set (highest estimated max) in its first workout.
  const lifts: LiftState[] = [];
  for (const exId of new Set(logs.flatMap((l) => l.sets.map((s) => s.exerciseId)))) {
    const first = logs.find((l) => l.sets.some((s) => s.exerciseId === exId))!;
    const best = first.sets.filter((s) => s.exerciseId === exId)
      .map((s) => ({ s, e: s.load > 0 ? estimate1RM(s.load, s.reps, s.rir ?? 2) ?? 0 : 0 }))
      .sort((a, b) => b.e - a.e)[0].s;
    const baseline = best.load > 0 ? { load: best.load, reps: best.reps, ...(best.rir !== undefined ? { rir: best.rir } : {}) } : null;
    lifts.push({
      exerciseId: exId, origin: { track: 'main', baseline, at: first.date }, track: 'main', workingLoad: best.load,
      e1rm: null, e1rmHistory: [], outcomes: [], missStreak: 0, resets: 0, painFlag: false, updatedAt: now,
    });
  }
  return { preview, meso, logs, lifts };
}

/** Best recent set per lift (for onboarding baselines when history is imported). */
export function recentBest(imp: IronLedgerImport, ids: string[], weeks = 6): Record<string, { load: number; reps: number; rir?: number } | null> {
  const out: Record<string, { load: number; reps: number; rir?: number } | null> = {};
  const last = imp.logs.at(-1)?.date;
  const since = last ? new Date(Date.parse(last) - weeks * 7 * 86400000).toISOString() : '';
  for (const id of ids) {
    let best: { load: number; reps: number; rir?: number } | null = null;
    let bestE = 0;
    for (const l of imp.logs) {
      if (l.date < since || l.deload) continue;
      for (const s of l.sets) {
        if (s.exerciseId !== id || s.load <= 0) continue;
        const e = estimate1RM(s.load, s.reps, s.rir ?? 2) ?? 0;
        if (e > bestE) { bestE = e; best = { load: s.load, reps: s.reps, ...(s.rir !== undefined ? { rir: s.rir } : {}) }; }
      }
    }
    out[id] = best;
  }
  return out;
}

// ---- Conflict resolution against what is already stored ----

export interface ImportResolution {
  /** Logs to merge: new ones, and existing ones that gained sets or were updated by a newer source. */
  logs: LoggedSession[];
  meso: Mesocycle | null;
  counts: { added: number; updated: number; unchanged: number; skippedOlder: number };
}

/** Key of a set within a log: its exercise and position among that exercise's sets. */
function setKeys(sets: LoggedSet[]): string[] {
  const seen = new Map<string, number>();
  return sets.map((s) => {
    const n = seen.get(s.exerciseId) ?? 0;
    seen.set(s.exerciseId, n + 1);
    return `${s.exerciseId}#${n}`;
  });
}

/**
 * Decide, session by session, what an import may change. Pure. (A newer source replaces each of its
 * exercises' sets wholesale; see below.)
 * - Not stored yet: added.
 * - Source older than the stored copy (`sourceUpdatedAt`): skipped, nothing changes.
 * - Same source time (e.g. the same file again): only sets the stored copy lacks are added
 *   (sets the library could not match before); nothing is removed or overwritten.
 * - Newer source: its sets replace the matching stored sets (FitRPG edits), sets it lacks are kept,
 *   and new sets are added. Existing sets are never removed.
 * Changed logs and the import cycle are stamped `now` so they win the merge; untouched ones keep
 * their stored timestamps, so importing the same file twice is a no-op.
 */
export function resolveImport(local: { logs: LoggedSession[]; mesocycles: Mesocycle[] }, imp: IronLedgerImport, now: string): ImportResolution {
  const counts = { added: 0, updated: 0, unchanged: 0, skippedOlder: 0 };
  const stored = new Map(local.logs.map((l) => [l.id, l]));
  const logs: LoggedSession[] = [];
  const changedIds = new Set<string>();
  for (const inc of imp.logs) {
    const cur = stored.get(inc.id);
    if (!cur) { counts.added++; logs.push(inc); changedIds.add(inc.id); continue; }
    const curT = cur.sourceUpdatedAt ?? '';
    const incT = inc.sourceUpdatedAt ?? '';
    if (incT < curT) { counts.skippedOlder++; continue; }
    const curKeys = setKeys(cur.sets);
    const incKeys = setKeys(inc.sets);
    const curByKey = new Map(curKeys.map((k, i) => [k, cur.sets[i]]));
    const incByKey = new Map(incKeys.map((k, i) => [k, inc.sets[i]]));
    const newer = incT > curT;
    let sets: LoggedSet[];
    if (newer) {
      // Newer source: for every exercise it has, its sets replace ours wholesale. Matching by position
      // would shift after a set deleted in FitRPG ([100,105,110] -> [100,110] left a stale 110), and
      // FitRPG's own `set` numbers are not stable either (a delete does not renumber). Exercises the
      // source lacks (e.g. matched only by an older import) are kept.
      const srcIds = new Set(inc.sets.map((s) => s.exerciseId));
      sets = [...inc.sets, ...cur.sets.filter((s) => !srcIds.has(s.exerciseId))];
    } else {
      // Same source time: only add sets the stored copy lacks; never change or remove stored ones.
      sets = curKeys.map((k) => curByKey.get(k)!);
      for (const k of incKeys) if (!curByKey.has(k)) sets.push(incByKey.get(k)!);
    }
    if (JSON.stringify(sets) === JSON.stringify(cur.sets)) { counts.unchanged++; continue; }
    counts.updated++;
    changedIds.add(inc.id);
    logs.push({ ...cur, sets, sourceUpdatedAt: newer ? incT : curT, updatedAt: now });
  }
  // The import cycle: keep stored sessions, add new ones, and give changed sessions every exercise
  // their merged sets use (replay needs a planned exercise for each).
  let meso = imp.meso;
  const storedMeso = imp.meso ? local.mesocycles.find((m) => m.id === imp.meso!.id) : undefined;
  if (imp.meso && storedMeso) {
    const incSessions = new Map(imp.meso.sessions.map((s) => [s.id, s]));
    const sessions = storedMeso.sessions.map((s) => {
      const inc = incSessions.get(s.id);
      if (!inc || !changedIds.has(s.id)) return s;
      const have = new Set(s.exercises.map((e) => e.exerciseId));
      return { ...s, exercises: [...s.exercises, ...inc.exercises.filter((e) => !have.has(e.exerciseId))] };
    });
    for (const s of imp.meso.sessions) if (!sessions.some((x) => x.id === s.id) && changedIds.has(s.id)) sessions.push(s);
    sessions.sort((a, b) => (a.id < b.id ? -1 : 1));
    meso = JSON.stringify(sessions) === JSON.stringify(storedMeso.sessions) ? storedMeso
      : { ...storedMeso, sessions, weeks: Math.max(storedMeso.weeks, imp.meso.weeks), updatedAt: now };
  }
  return { logs, meso, counts };
}
