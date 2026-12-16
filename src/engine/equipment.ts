// Equipment and load increments. Pure: which exercises a lifter can do and which loads they can
// actually put on the bar, dumbbell rack or stack.
import { EXERCISES, getExercise } from './exercises';
import type { BarType, Bars, Equipment, EquipmentProfile, Exercise, PlateStock } from './types';

/** Equipment checklist, grouped for the UI (also the canonical order of `ALL_EQUIPMENT`). */
export const EQUIPMENT_GROUPS: { id: string; label: string; items: Equipment[] }[] = [
  { id: 'free', label: 'Barbells, racks and benches', items: ['barbell', 'rack', 'flat_bench', 'adj_bench', 'smith', 'ez_bar', 'hex_bar', 'landmine'] },
  { id: 'weights', label: 'Dumbbells and kettlebells', items: ['dumbbell', 'kettlebell'] },
  { id: 'stations', label: 'Cables, bands and bodyweight', items: ['cable', 'band', 'pullup_bar', 'dip_station', 'bodyweight'] },
  { id: 'legs', label: 'Machines: legs and glutes', items: ['m_leg_press', 'm_hack_squat', 'm_leg_ext', 'm_leg_curl', 'm_calf', 'm_seated_calf', 'm_hip_thrust', 'm_abductor', 'm_back_ext'] },
  { id: 'upper', label: 'Machines: upper body and core', items: ['m_chest_press', 'm_incline_press', 'm_pec_deck', 'm_shoulder_press', 'm_lateral', 'm_lat_pulldown', 'm_row', 'm_curl', 'm_triceps', 'm_ab'] },
];

export const ALL_EQUIPMENT: Equipment[] = EQUIPMENT_GROUPS.flatMap((g) => g.items);

/** Every specific machine (the old single "machines" item expanded). */
export const MACHINES: Equipment[] = EQUIPMENT_GROUPS.filter((g) => g.id === 'legs' || g.id === 'upper').flatMap((g) => g.items);
export const isMachine = (e: Equipment): boolean => MACHINES.includes(e);

/** Equipment that adds no load by itself (so a kit of only these is a bodyweight kit). */
const NON_LOADING: Equipment[] = ['rack', 'flat_bench', 'adj_bench', 'landmine', 'pullup_bar', 'dip_station', 'band', 'bodyweight'];

/** Typical kettlebell set (kg), used when the profile lists none. */
export const DEFAULT_KETTLEBELLS = [4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32];

/** Items that existed before the equipment split; anything else is new. */
const LEGACY_ITEMS = ['barbell', 'rack', 'flat_bench', 'adj_bench', 'dumbbell', 'cable', 'machine', 'pullup_bar', 'band', 'bodyweight'];

/** Commercial-gym plate sizes in kg (IWF / Australian gyms). */
export const STANDARD_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];
/** Typical home-gym plate sizes in kg (no 25s). */
export const HOME_PLATES = [20, 15, 10, 5, 2.5, 1.25];
/** Every kg size offered in the plate picker: the standard ones plus optional 2, 1.5 and 1 kg change plates and 0.5 / 0.25 kg microplates. */
export const PLATE_CHOICES = [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5, 0.25];
/** Pound plates (45, 35, 25, 10, 5, 2.5 lb) stored in kg, for gyms with lb plates. The app is kg-only for now. */
export const LB_PLATE_SET: { lb: number; kg: number }[] = [45, 35, 25, 10, 5, 2.5].map((lb) => ({ lb, kg: Number((lb * 0.45359237).toFixed(2)) }));
/** Label for a plate size: lb plates show their lb value. */
export function plateLabel(kg: number): string {
  const lb = LB_PLATE_SET.find((p) => Math.abs(p.kg - kg) < 1e-6);
  return lb ? `${lb.lb} lb` : `${kg} kg`;
}

/** Bar presets for the main barbell (kg). */
export const BARBELL_PRESETS = [{ label: 'Olympic', kg: 20 }, { label: "Women's", kg: 15 }];
/** Default weights of the other bars (kg); all editable in Settings. */
export const DEFAULT_BARS: Bars = { ez: 10, smith: 20, trap: 25 };

/** Inventory with enough pairs of each size. */
export const plateStock = (kgs: number[]): PlateStock[] => kgs.map((kg) => ({ kg }));

/** Plate set whose smallest plate is `smallest` (e.g. 2.5 drops the 1.25s; 0.5 or 1 adds that size), from `base` sizes. */
export function platesFor(smallest: number, base: number[] = STANDARD_PLATES): PlateStock[] {
  const s = new Set(base.filter((p) => p >= smallest && (p >= 2.5 || p === smallest)));
  s.add(smallest);
  return plateStock([...s].sort((a, b) => b - a));
}

/** Typical commercial dumbbell rack: 1 kg steps to 10 kg, then 2.5 kg steps to 50 kg. */
export const COMMERCIAL_DUMBBELLS: number[] = [
  ...Array.from({ length: 10 }, (_, i) => i + 1),
  ...Array.from({ length: 16 }, (_, i) => 12.5 + i * 2.5),
];

/**
 * Commercial gym: everything, 1.25 kg plates, a realistic uneven dumbbell rack (1 kg steps to 10 kg,
 * then 2.5 kg steps to 50 kg) and 2.5 kg stacks.
 */
export const DEFAULT_EQUIPMENT: EquipmentProfile = {
  gymType: 'commercial',
  available: [...ALL_EQUIPMENT],
  barWeight: 20,
  bars: { ...DEFAULT_BARS },
  plates: plateStock(STANDARD_PLATES),
  microplates: false,
  dumbbells: { step: 1, max: 50, custom: [...COMMERCIAL_DUMBBELLS] },
  stackStep: 2.5,
};

/** Commercial defaults as they behaved before per-bar weights (every bar 20 kg), for profiles from before equipment existed. */
export const LEGACY_DEFAULT_EQUIPMENT: EquipmentProfile = { ...DEFAULT_EQUIPMENT, bars: { ez: 20, smith: 20, trap: 20 } };

/** Typical home gym: barbell, stands, flat bench, dumbbells to 20 kg. */
export const HOME_DEFAULT: EquipmentProfile = {
  gymType: 'home',
  available: ['barbell', 'rack', 'flat_bench', 'dumbbell', 'bodyweight'],
  barWeight: 20,
  bars: { ...DEFAULT_BARS },
  plates: plateStock(HOME_PLATES),
  microplates: false,
  dumbbells: { step: 2, max: 20 },
  stackStep: 5,
};

/**
 * Migrate an equipment profile saved before the equipment split (when "machines" was one item).
 * A profile with `machine` gets every specific machine; a commercial gym also gets every new item
 * (Smith machine, EZ bar, hex bar, landmine, kettlebells, dip station), except machines it never had.
 * Anything the user had unticked stays out. Pure and idempotent.
 */
export function migrateLegacyEquipment<T extends { gymType?: unknown; available?: unknown }>(raw: T): T {
  const old = Array.isArray(raw.available) ? (raw.available as string[]) : [];
  const hadMachines = old.includes('machine');
  const out = old.filter((e) => e !== 'machine');
  if (hadMachines) out.push(...MACHINES);
  if (raw.gymType === 'commercial') {
    for (const e of ALL_EQUIPMENT) if (!LEGACY_ITEMS.includes(e) && (!isMachine(e) || hadMachines)) out.push(e);
  }
  return { ...raw, available: [...new Set(out)] };
}

/**
 * Migrate a profile saved before the plate inventory (schema < 4), whose `plates` was a list of sizes
 * with unlimited pairs and whose only bar weight was `barWeight`. The plate list is derived from the old
 * smallest plate plus the defaults for the gym type (a home gym gets no 25s, which never changes the
 * totals it can load); every other bar keeps the old `barWeight`, so no prescription moves. A profile
 * already in the new shape is returned unchanged. Pure and idempotent.
 */
export function migratePlateInventory<T extends { gymType?: unknown; plates?: unknown; barWeight?: unknown; bars?: unknown }>(raw: T): T {
  const old = Array.isArray(raw.plates) ? raw.plates : [];
  const legacy = old.some((p) => typeof p === 'number');
  const bar = okNum(raw.barWeight) ? raw.barWeight : DEFAULT_EQUIPMENT.barWeight;
  const out: T = { ...raw };
  if (legacy || !Array.isArray(raw.plates)) {
    const sizes = old.filter((p): p is number => okNum(p));
    const smallest = sizes.length ? Math.min(...sizes) : 1.25;
    out.plates = platesFor(smallest, raw.gymType === 'home' ? HOME_PLATES : STANDARD_PLATES);
  }
  if (!raw.bars || typeof raw.bars !== 'object') out.bars = { ez: bar, smith: bar, trap: bar };
  return out;
}

/** Normalise a profile: bodyweight always available, no duplicates. */
export function normaliseEquipment(eq: EquipmentProfile): EquipmentProfile {
  const available = ALL_EQUIPMENT.filter((e) => e === 'bodyweight' || eq.available.includes(e));
  return { ...eq, available };
}

const okNum = (x: unknown, min = 0): x is number => typeof x === 'number' && Number.isFinite(x) && x > min;

/** Valid plate stock only: positive sizes, whole positive pair counts (0 pairs drops the size), one entry per size. */
function sanitisePlates(raw: unknown): PlateStock[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<number, PlateStock>();
  for (const p of raw) {
    if (!p || typeof p !== 'object' || !okNum((p as PlateStock).kg)) continue;
    const kg = Number((p as PlateStock).kg.toFixed(2));
    const pairs = (p as PlateStock).pairs;
    if (pairs === undefined || pairs === null) out.set(kg, { kg });
    else if (typeof pairs === 'number' && Number.isFinite(pairs) && Math.floor(pairs) >= 1) out.set(kg, { kg, pairs: Math.floor(pairs) });
  }
  return [...out.values()].sort((a, b) => b.kg - a.kg);
}

/**
 * Repair an equipment profile from an untrusted source (backup file, older record). Any missing or
 * invalid field (0 or negative steps, NaN bar weight, empty plate or dumbbell lists) falls back to the
 * commercial-gym default, so no prescription can come out as 0 kg or NaN.
 */
export function sanitiseEquipment(raw: unknown): EquipmentProfile {
  const d = DEFAULT_EQUIPMENT;
  if (!raw || typeof raw !== 'object') return { ...d, bars: { ...d.bars }, plates: d.plates.map((p) => ({ ...p })), dumbbells: { ...d.dumbbells } };
  const e1 = (Array.isArray((raw as { available?: unknown }).available) && ((raw as { available: unknown[] }).available).includes('machine')
    ? migrateLegacyEquipment(raw as { gymType?: unknown; available?: unknown })
    : raw) as Record<string, unknown>;
  const e = (Array.isArray(e1.plates) && e1.plates.some((p) => typeof p === 'number') ? migratePlateInventory(e1) : e1) as Partial<EquipmentProfile>;
  const gymType = e.gymType === 'home' || e.gymType === 'custom' || e.gymType === 'commercial' ? e.gymType : d.gymType;
  const available = Array.isArray(e.available) ? e.available.filter((x) => ALL_EQUIPMENT.includes(x)) : d.available;
  const plates = sanitisePlates(e.plates);
  const barWeight = okNum(e.barWeight) ? e.barWeight : d.barWeight;
  const rawBars = (e.bars && typeof e.bars === 'object' ? e.bars : {}) as Partial<Bars>;
  const bars: Bars = { ez: okNum(rawBars.ez) ? rawBars.ez : barWeight, smith: okNum(rawBars.smith) ? rawBars.smith : barWeight, trap: okNum(rawBars.trap) ? rawBars.trap : barWeight };
  const db = e.dumbbells && typeof e.dumbbells === 'object' ? e.dumbbells : d.dumbbells;
  const custom = Array.isArray(db.custom) ? db.custom.filter((x) => okNum(x)) : [];
  const step = okNum(db.step) ? db.step : d.dumbbells.step;
  const max = okNum(db.max) && db.max >= step ? db.max : Math.max(step, d.dumbbells.max);
  const dumbbells = custom.length ? { step, max: Math.max(...custom), custom } : Array.isArray(db.custom) && db.custom.length === 0 && !okNum(db.step)
    ? { ...d.dumbbells } : { step, max };
  return normaliseEquipment({
    gymType,
    available,
    barWeight,
    bars,
    plates: plates.length ? plates : d.plates.map((p) => ({ ...p })),
    microplates: e.microplates === true,
    dumbbells,
    ...(Array.isArray(e.kettlebells) && e.kettlebells.some((x) => okNum(x)) ? { kettlebells: e.kettlebells.filter((x) => okNum(x)) } : {}),
    stackStep: okNum(e.stackStep) ? e.stackStep : d.stackStep,
    ...(okNum(e.stackMax) ? { stackMax: e.stackMax } : {}),
  });
}

export function canDo(ex: Exercise | string, eq: EquipmentProfile): boolean {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  return e.requires.some((group) => group.every((item) => item === 'bodyweight' || eq.available.includes(item)));
}

/** Nothing to load: no barbell, Smith, dumbbells, kettlebells, machines or cables. */
export function bodyweightOnly(eq: EquipmentProfile): boolean {
  return !eq.available.some((e) => !NON_LOADING.includes(e));
}

const r2 = (x: number) => Number(x.toFixed(2));
const EPS = 1e-6;

// ---- Plates: fewest-plates change-making on a 0.01 kg grid, honouring pair counts, cached per inventory ----

const MAX_PER_SIDE = 250;
const U = 100;
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Every plate the lifter can load, heaviest first, with pairs (Infinity = enough pairs). Microplates add 0.5 and 0.25. */
export function plateInventory(eq: EquipmentProfile): { kg: number; pairs: number }[] {
  const m = new Map<number, number>();
  for (const p of eq.plates) {
    if (!(p.kg > 0)) continue;
    const pairs = p.pairs === undefined ? Infinity : Math.floor(p.pairs);
    if (pairs < 1) continue;
    const kg = r2(p.kg);
    m.set(kg, Math.max(m.get(kg) ?? 0, pairs));
  }
  if (eq.microplates) for (const kg of [0.5, 0.25]) m.set(kg, Infinity);
  return [...m.entries()].map(([kg, pairs]) => ({ kg, pairs })).sort((a, b) => b.kg - a.kg);
}

export function plateSizes(eq: EquipmentProfile): number[] {
  return plateInventory(eq).map((p) => p.kg);
}

/**
 * Per side: `count[v]` = fewest plates making v grid units (-1 = impossible). Stages go lightest size
 * first; `take[i][v]` = plates of stage i used for v, so the plan can be read back. Ties keep more of
 * the heavier sizes (25 + 25 + 10 rather than 20 + 20 + 20).
 */
interface PlateTable { unit: number; sizes: number[]; steps: number[]; take: Int32Array[]; count: Int32Array; loads: Map<number, number[]> }
const plateCache = new Map<string, PlateTable>();

function plateTable(eq: EquipmentProfile): PlateTable {
  const inv = plateInventory(eq).reverse(); // lightest first
  const key = inv.map((p) => `${p.kg}x${p.pairs}`).join(',');
  const hit = plateCache.get(key);
  if (hit) return hit;
  const units = inv.map((p) => Math.round(p.kg * U));
  const unit = units.length ? units.reduce(gcd) : 1;
  const steps = units.map((u) => u / unit);
  const reach = inv.reduce((a, p, i) => a + (Number.isFinite(p.pairs) ? p.pairs * steps[i] : Infinity), 0);
  const n = Math.min(Math.floor((MAX_PER_SIDE * U) / unit), reach);
  let count = new Int32Array(n + 1).fill(-1);
  count[0] = 0;
  const take: Int32Array[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const limit = inv[i].pairs;
    const next = Int32Array.from(count);
    const k = new Int32Array(n + 1);
    if (!Number.isFinite(limit)) {
      // Enough pairs: unbounded, in place (next[v - s] already allows any number of this size).
      for (let v = s; v <= n; v++) {
        const prev = next[v - s];
        if (prev >= 0 && (next[v] < 0 || prev + 1 <= next[v])) { next[v] = prev + 1; k[v] = k[v - s] + 1; }
      }
    } else {
      for (let v = s; v <= n; v++) {
        for (let c = 1; c <= limit && c * s <= v; c++) {
          const prev = count[v - c * s];
          if (prev >= 0 && (next[v] < 0 || prev + c <= next[v])) { next[v] = prev + c; k[v] = c; }
        }
      }
    }
    take.push(k);
    count = next;
  }
  const table = { unit, sizes: inv.map((p) => p.kg), steps, take, count, loads: new Map<number, number[]>() };
  plateCache.set(key, table);
  return table;
}

/** Plates per side for `v` grid units, heaviest first. */
function readPlan(t: PlateTable, v: number): number[] {
  const out: number[] = [];
  for (let i = t.steps.length - 1; i >= 0 && v > 0; i--) {
    const c = t.take[i][v];
    for (let j = 0; j < c; j++) out.push(t.sizes[i]);
    v -= c * t.steps[i];
  }
  return out.sort((a, b) => b - a);
}

/** Which bar a barbell-loaded exercise uses: Smith, EZ or trap bar when its (first possible) setup needs one, else the barbell. */
export function barFor(ex: Exercise | string, eq: EquipmentProfile): BarType {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  const group = e.requires.find((g) => g.every((item) => item === 'bodyweight' || eq.available.includes(item))) ?? e.requires[0];
  if (group.includes('smith')) return 'smith';
  if (group.includes('ez_bar')) return 'ez';
  if (group.includes('hex_bar')) return 'trap';
  return 'barbell';
}

/**
 * Asymmetric (landmine) lifts: every setup needs the landmine, so plates go on the one end only.
 * Their loads are bar + one set of plates, not bar + 2 x plates.
 */
export function platesOnOneSide(ex: Exercise | string): boolean {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  return e.loadType === 'barbell' && e.requires.every((g) => g.includes('landmine'));
}

/** Weight of a bar type in kg (profiles without `bars` use `barWeight` for every bar). */
export function barWeightOf(eq: EquipmentProfile, bar: BarType): number {
  return bar === 'barbell' ? eq.barWeight : eq.bars?.[bar] ?? eq.barWeight;
}

/** Empty-bar weight for an exercise (its bar type), or the barbell when none is given. */
export function barWeightFor(ex: Exercise | string | undefined, eq: EquipmentProfile): number {
  return ex === undefined ? eq.barWeight : barWeightOf(eq, barFor(ex, eq));
}

/**
 * Plates per side for a bar total, using the fewest plates and only plates the lifter owns (pair
 * counts honoured). When `total` can't be made, the nearest loadable total is used instead (ties go
 * down) and `exact` is false. `bar` defaults to the main barbell.
 */
export function plateBreakdown(eq: EquipmentProfile, total: number, bar: number = eq.barWeight, sides: 1 | 2 = 2): { perSide: number[]; achieved: number; exact: boolean } {
  const side = (total - bar) / sides;
  if (side <= EPS) return { perSide: [], achieved: r2(bar), exact: Math.abs(total - bar) < EPS };
  const t = plateTable(eq);
  const target = (side * U) / t.unit;
  let lo = Math.min(t.count.length - 1, Math.floor(target + EPS));
  while (lo > 0 && t.count[lo] < 0) lo--;
  let hi = Math.ceil(target - EPS);
  while (hi < t.count.length && t.count[hi] < 0) hi++;
  const v = hi < t.count.length && hi - target < target - lo - EPS ? hi : lo;
  const perSide = readPlan(t, v);
  const achieved = r2(bar + sides * perSide.reduce((a, b) => a + b, 0));
  return { perSide, achieved, exact: Math.abs(achieved - total) < EPS };
}

// ---- Loadable weights per load type ----

/** Every total the bar can be loaded to: bar + 2 x a set of owned plates, ascending. */
function barbellLoads(eq: EquipmentProfile, bar: number, sides: 1 | 2 = 2): number[] {
  const t = plateTable(eq);
  const key = sides === 1 ? -(bar + 1) : bar;
  const cached = t.loads.get(key);
  if (cached) return cached;
  const out: number[] = [];
  for (let v = 0; v < t.count.length; v++) if (t.count[v] >= 0) out.push(r2(bar + (sides * v * t.unit) / U));
  t.loads.set(key, out);
  return out;
}

export function dumbbellLoads(eq: EquipmentProfile): number[] {
  const { custom, step, max } = eq.dumbbells;
  if (custom && custom.length) return [...new Set(custom.filter((x) => x > 0).map(r2))].sort((a, b) => a - b);
  if (!(step > 0)) return [];
  const out: number[] = [];
  for (let k = 1; k * step <= max + EPS; k++) out.push(r2(k * step));
  return out;
}

export function kettlebellLoads(eq: EquipmentProfile): number[] {
  const list = eq.kettlebells?.length ? eq.kettlebells : DEFAULT_KETTLEBELLS;
  return [...new Set(list.filter((x) => x > 0).map(r2))].sort((a, b) => a - b);
}

function stackLoads(eq: EquipmentProfile): number[] {
  const step = eq.stackStep > 0 ? eq.stackStep : 5;
  const max = eq.stackMax && eq.stackMax > 0 ? eq.stackMax : 300;
  const out: number[] = [];
  for (let k = 1; k * step <= max + EPS; k++) out.push(r2(k * step));
  return out;
}

/** Every load the lifter can set up for this exercise, ascending. Bodyweight and bands: [0]. */
export function loadableLoads(ex: Exercise | string, eq: EquipmentProfile): number[] {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  switch (e.loadType) {
    case 'barbell': return barbellLoads(eq, barWeightFor(e, eq), platesOnOneSide(e) ? 1 : 2);
    case 'dumbbell': return dumbbellLoads(eq);
    case 'kettlebell': return kettlebellLoads(eq);
    case 'stack': return stackLoads(eq);
    default: return [0];
  }
}

/** Index of the largest load <= x (or -1). */
function floorIndex(list: number[], x: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= x + EPS) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/**
 * Snap a target to a loadable weight. `round` = nearest (ties go up), `floor` = heaviest not above
 * the target. Never below the lightest loadable weight (empty bar, lightest dumbbell) and never above
 * the heaviest.
 */
export function snapLoad(ex: Exercise | string, eq: EquipmentProfile, target: number, mode: 'round' | 'floor' = 'round'): number {
  const list = loadableLoads(ex, eq);
  if (list.length === 0) return 0;
  if (target <= list[0]) return list[0];
  const last = list[list.length - 1];
  if (target >= last) return last;
  const i = floorIndex(list, target);
  const lo = list[i];
  if (mode === 'floor' || Math.abs(lo - target) < EPS) return lo;
  const hi = list[i + 1];
  return target - lo < hi - target ? lo : hi;
}

/** Next loadable weight above (dir 1) or below (dir -1) `load`; `load` itself if there is none. */
export function nextLoad(ex: Exercise | string, eq: EquipmentProfile, load: number, dir: 1 | -1): number {
  const list = loadableLoads(ex, eq);
  if (dir > 0) return list.find((x) => x > load + EPS) ?? load;
  const i = floorIndex(list, load - 2 * EPS);
  return i >= 0 ? list[i] : load;
}

/** Smallest increase available from `load`, or null when nothing heavier can be loaded. */
export function smallestJump(ex: Exercise | string, eq: EquipmentProfile, load: number): number | null {
  const up = nextLoad(ex, eq, load, 1);
  return up > load + EPS ? r2(up - load) : null;
}

export function lightestLoad(ex: Exercise | string, eq: EquipmentProfile): number {
  return loadableLoads(ex, eq)[0] ?? 0;
}

/** Whether this exercise's load can change at all (false for bodyweight and bands). */
export function isLoadable(ex: Exercise | string): boolean {
  const e = typeof ex === 'string' ? getExercise(ex) : ex;
  return e.loadType === 'barbell' || e.loadType === 'dumbbell' || e.loadType === 'kettlebell' || e.loadType === 'stack';
}

// ---- Alternatives ----

const LOAD_RANK: Record<Exercise['loadType'], number> = { barbell: 3, dumbbell: 3, kettlebell: 3, stack: 3, band: 1, bodyweight: 0 };

function overlap(a: Exercise, b: Exercise): number {
  let s = 0;
  for (const ma of a.muscles) for (const mb of b.muscles) if (ma.group === mb.group) s += Math.min(ma.weight, mb.weight);
  return s;
}

function candidates(ex: Exercise, exclude: string[]): Exercise[] {
  const primary = ex.muscles[0].group;
  return EXERCISES.filter((c) => c.id !== ex.id && !exclude.includes(c.id)
    && c.muscles.some((mm) => mm.group === primary && mm.weight >= 1));
}

/**
 * Exercises that can replace `exId` with this equipment: same primary muscle, those with the same
 * movement pattern first, then main-for-main / accessory-for-accessory, muscle overlap, and loadable
 * before bodyweight.
 */
export function alternativesFor(exId: string, eq: EquipmentProfile, exclude: string[] = []): string[] {
  const ex = getExercise(exId);
  const score = (c: Exercise) => (ex.movement && c.movement === ex.movement ? 5000 : 0) // same movement, other kit
    + (c.pattern === ex.pattern ? 1000 : 0) + (c.main === ex.main ? 50 : 0)
    + overlap(ex, c) * 100 + LOAD_RANK[c.loadType];
  return candidates(ex, exclude)
    .filter((c) => canDo(c, eq))
    .map((c, i) => ({ c, s: score(c), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c.id);
}

/** Same-pattern alternatives the equipment rules out, with what is missing (for the swap sheet). */
export function blockedAlternatives(exId: string, eq: EquipmentProfile): { id: string; missing: Equipment[] }[] {
  const ex = getExercise(exId);
  return candidates(ex, [])
    .filter((c) => c.pattern === ex.pattern && !canDo(c, eq))
    .map((c) => {
      const gaps = c.requires.map((g) => g.filter((item) => item !== 'bodyweight' && !eq.available.includes(item)));
      return { id: c.id, missing: gaps.reduce((a, b) => (b.length < a.length ? b : a)) };
    });
}

/** Smallest set of equipment items that would make `exId` possible (empty when it already is). */
export function missingFor(exId: string, eq: EquipmentProfile): Equipment[] {
  if (canDo(exId, eq)) return [];
  const gaps = getExercise(exId).requires.map((g) => g.filter((item) => item !== 'bodyweight' && !eq.available.includes(item)));
  return gaps.reduce((a, b) => (b.length < a.length ? b : a));
}

/** Every exercise of the same movement (including `exId`), in library order. */
export function variantsOf(exId: string): string[] {
  const mv = getExercise(exId).movement;
  return mv ? EXERCISES.filter((e) => e.movement === mv).map((e) => e.id) : [exId];
}

/**
 * The exercise itself when possible; else the same movement on available equipment (preferring
 * variants in `prefer`, e.g. ones from the user's history); else the best other movement; else null.
 */
export function substitute(exId: string, eq: EquipmentProfile, exclude: string[] = [], prefer: string[] = []): string | null {
  if (canDo(exId, eq)) return exId;
  const ex = getExercise(exId);
  const variants = variantsOf(exId).filter((id) => id !== exId && !exclude.includes(id) && canDo(id, eq));
  // The user's own history first, then anything with weight to load before bands and bodyweight, then the same kind of load
  // as the original (stack for stack, barbell for barbell), then library order (stable sort).
  const key = (id: string) => {
    const c = getExercise(id);
    return [rank(prefer, id), LOAD_RANK[c.loadType] >= 3 ? 0 : 1, c.loadType === ex.loadType ? 0 : 1];
  };
  const ranked = [...variants].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
  });
  return ranked[0] ?? alternativesFor(exId, eq, exclude)[0] ?? null;
}

const rank = (prefer: string[], id: string) => (prefer.includes(id) ? prefer.indexOf(id) : prefer.length + 1);

/** The variant of `exId`'s movement the user actually does (in `prefer`, possible, not excluded), if any. */
export function preferredVariant(exId: string, eq: EquipmentProfile, prefer: string[], exclude: string[] = []): string | null {
  const own = variantsOf(exId).filter((id) => prefer.includes(id) && canDo(id, eq) && !exclude.includes(id));
  return own.sort((a, b) => rank(prefer, a) - rank(prefer, b))[0] ?? null;
}
