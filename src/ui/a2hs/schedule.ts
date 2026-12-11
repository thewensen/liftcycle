/** When to offer the "Add to Home Screen" sheet. Pure functions plus a tiny storage wrapper; time and storage are injected. */
import { isMobile } from './platform';
import type { A2hsPlatform } from './platform';

export const A2HS_KEY = 'liftcycle.a2hs';
export const SNOOZE_DAYS = 14;
const DAY = 86400000;

export interface A2hsState {
  /** Separate sessions (visits) in this browser. */
  visits: number;
  /** Set when onboarding finishes in this browser. */
  onboarded?: boolean;
  /** Epoch ms until which "Not now" hides the sheet. */
  snoozeUntil?: number;
  /** "Don't show again". */
  never?: boolean;
}

export interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

export const EMPTY: A2hsState = { visits: 0 };

export function loadState(store: KeyValueStore | null): A2hsState | null {
  try {
    if (!store) return null;
    const raw = store.getItem(A2HS_KEY);
    if (!raw) return { ...EMPTY };
    const o = JSON.parse(raw) as Partial<A2hsState>;
    return {
      visits: Number.isFinite(o.visits) ? Math.max(0, Math.floor(o.visits as number)) : 0,
      onboarded: o.onboarded === true || undefined,
      snoozeUntil: typeof o.snoozeUntil === 'number' ? o.snoozeUntil : undefined,
      never: o.never === true || undefined,
    };
  } catch { return null; }
}

/** Returns false when storage is unavailable, so callers can fall back to showing nothing. */
export function saveState(store: KeyValueStore | null, s: A2hsState): boolean {
  try { if (!store) return false; store.setItem(A2HS_KEY, JSON.stringify(s)); return true; } catch { return false; }
}

export const recordVisit = (s: A2hsState): A2hsState => ({ ...s, visits: s.visits + 1 });
export const markOnboarded = (s: A2hsState): A2hsState => ({ ...s, onboarded: true });
export const snooze = (s: A2hsState, now: number): A2hsState => ({ ...s, snoozeUntil: now + SNOOZE_DAYS * DAY });
export const never = (s: A2hsState): A2hsState => ({ ...s, never: true });

export interface ShowContext {
  /** null when storage failed: show nothing rather than nag on every load. */
  state: A2hsState | null;
  platform: A2hsPlatform;
  now: number;
  /** A workout session (live or paused) or a run is active. */
  busy: boolean;
  /** The user is on a normal screen (not onboarding, a session, a run or a review). */
  onMainScreen: boolean;
}

/** Whether to pop the sheet up on its own. The Settings row opens it regardless. */
export function shouldAutoShow(c: ShowContext): boolean {
  const s = c.state;
  if (!s || !isMobile(c.platform)) return false;
  if (c.busy || !c.onMainScreen) return false;
  if (s.never) return false;
  if (s.snoozeUntil !== undefined && c.now < s.snoozeUntil) return false;
  return s.onboarded === true || s.visits >= 2;
}
