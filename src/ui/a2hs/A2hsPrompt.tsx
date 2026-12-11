import { useEffect, useState } from 'react';
import { A2hsSheet } from './A2hsSheet';
import { currentPlatform } from './platform';
import { loadState, markOnboarded, never, recordVisit, saveState, shouldAutoShow, snooze } from './schedule';
import type { A2hsState, KeyValueStore } from './schedule';

const local = (): KeyValueStore | null => { try { return window.localStorage; } catch { return null; } };
const VISIT_FLAG = 'liftcycle.a2hs.visit';

/** Counts this session as a visit once, then returns the stored state (null if storage is unusable). */
function startSession(): A2hsState | null {
  const store = local();
  let s = loadState(store);
  if (!s) return null;
  let counted = false;
  try { counted = sessionStorage.getItem(VISIT_FLAG) === '1'; sessionStorage.setItem(VISIT_FLAG, '1'); } catch { counted = true; }
  if (!counted) { s = recordVisit(s); saveState(store, s); }
  return s;
}

/** Pops the sheet up when the schedule allows; never during a session or run, and never blocks the app. */
export function A2hsPrompt({ onMainScreen, busy, onboarded }: { onMainScreen: boolean; busy: boolean; onboarded: number }) {
  const [state, setState] = useState<A2hsState | null>(() => startSession());
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!onboarded) return;
    setState((s) => { if (!s) return s; const n = markOnboarded(s); saveState(local(), n); return n; });
  }, [onboarded]);
  const platform = currentPlatform();
  if (hidden || !shouldAutoShow({ state, platform, now: Date.now(), busy, onMainScreen })) return null;
  const update = (f: (s: A2hsState) => A2hsState) => { const n = f(state!); saveState(local(), n); setState(n); setHidden(true); };
  return <A2hsSheet platform={platform} onClose={() => setHidden(true)} onNotNow={() => update((s) => snooze(s, Date.now()))} onNever={() => update(never)} />;
}
