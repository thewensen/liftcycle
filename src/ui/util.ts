import { createContext, useContext } from 'react';

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const LB_PER_KG = 2.20462;
const trim = (n: number) => Number(n.toFixed(2)).toLocaleString('en-AU', { maximumFractionDigits: 2 });

export type Units = 'kg' | 'lb';

/** Display layer for loads. Storage is always kg; lb is converted at display (spec P2-14). */
export function unitsApi(u: Units) {
  const toDisplay = (kgv: number) => (u === 'kg' ? kgv : Math.round(kgv * LB_PER_KG * 2) / 2);
  return {
    u,
    toDisplay,
    fromDisplay: (v: number) => (u === 'kg' ? v : v / LB_PER_KG),
    /** "72.5 kg" */
    fmt: (kgv: number) => `${trim(toDisplay(kgv))} ${u}`,
    num: (kgv: number) => trim(toDisplay(kgv)),
  };
}
export type UnitsApi = ReturnType<typeof unitsApi>;
export const UnitsContext = createContext<UnitsApi>(unitsApi('kg'));
export const useUnits = () => useContext(UnitsContext);

/** Legacy kg formatter. */
export const kg = (n: number) => `${trim(n)} kg`;

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtShort = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
/** Local calendar day of a date or ISO time, as YYYY-MM-DD. */
export function localDay(d: string | Date): string {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
/** "Sat 12 Dec" for a YYYY-MM-DD day. */
export const fmtDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

export const fmtClock = (secs: number) => `${Math.floor(Math.max(0, secs) / 60)}:${String(Math.max(0, Math.round(secs)) % 60).padStart(2, '0')}`;

export function daysAgo(iso: string, now = new Date()): string {
  const d = Math.floor((now.getTime() - Date.parse(iso)) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Share a file where Web Share supports it (mobile), else download it. */
export async function shareOrDownload(name: string, text: string, type: string) {
  const file = typeof File !== 'undefined' ? new File([text], name, { type }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  download(name, text, type);
}
