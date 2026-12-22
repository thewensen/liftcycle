import { LucideProvider } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { initAccount, useAccount } from './account/client';
import { syncController, useSyncUi } from './sync/controller';
import { RestoreGate } from './ui/account/RestoreGate';
import { restoreView } from './ui/account/restore';
import { SyncSheets } from './ui/account/SyncSheets';
import { getProfile, getRunDraft, getSettings } from './data/app';
import type { RunDraft } from './data/app';
import { DEFAULT_SETTINGS, DRAFT_KEY, getMeta } from './data/db';
import type { Settings as AppSettings } from './data/db';
import { customReady, db } from './data/instance';
import { ToastProvider } from './ui/components';
import { A2hsPrompt } from './ui/a2hs/A2hsPrompt';
import { Onboarding } from './ui/onboarding/Onboarding';
import { Plan } from './ui/Plan';
import { Progress } from './ui/Progress';
import { Review } from './ui/Review';
import { RunScreen } from './ui/runs/RunScreen';
import { Session } from './ui/session/Session';
import { Summary } from './ui/session/Summary';
import type { SummaryData } from './ui/session/Summary';
import { normaliseDraft } from './ui/session/draft';
import type { Draft } from './ui/session/draft';
import { openPlateSettings, Settings } from './ui/Settings';
import { TabBar } from './ui/TabBar';
import type { Tab } from './ui/TabBar';
import { parseRoute } from './ui/routes';
import type { Route } from './ui/routes';
import { Today } from './ui/Today';
import { UnitsContext, unitsApi } from './ui/util';

type View =
  | { kind: 'loading' } | { kind: 'onboarding' } | { kind: 'tab' }
  | { kind: 'session'; draft: Draft } | { kind: 'summary'; data: SummaryData } | { kind: 'review' } | { kind: 'run'; draft: RunDraft };

const routeFromHash = (): Route => {
  const r = parseRoute(location.hash);
  const canonical = `#/${r.tab}${r.sub ? `/${r.sub}` : ''}`;
  if (/^#\/?(cycle|runs)/.test(location.hash) && location.hash !== canonical) history.replaceState(null, '', canonical);
  return r;
};

/** Apply the theme override (System / Light / Dark) to the document. */
export function applyTheme(theme: AppSettings['theme']) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  // Browser chrome colour follows the app theme: the two media-scoped metas cover System; an override pins both.
  const colours = { light: '#F6F6F5', dark: '#0E0E0D' };
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes('dark') ? 'dark' : 'light';
    m.content = theme === 'system' ? colours[scheme] : colours[theme];
  });
}

let booted = false;

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [route, setRoute] = useState<Route>(routeFromHash);
  const tab = route.tab;
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [key, setKey] = useState(0);
  const [runLive, setRunLive] = useState(false);
  const [onboarded, setOnboarded] = useState(0);
  /** The sync data version the screens last read. */
  const [readVersion, setReadVersion] = useState(0);
  /** Why a signed-in phone without a plan went on to set-up. Kept once set, so a later sync never interrupts set-up. */
  const [setUp, setSetUp] = useState<'empty' | 'chosen' | null>(null);

  const refresh = useCallback(async () => {
    if (!booted) { await customReady; booted = true; } // custom exercises resolve before the first screen
    const version = syncController.getState().dataVersion;
    const [profile, s, d, run] = await Promise.all([getProfile(db), getSettings(db), getMeta<Draft>(db, DRAFT_KEY), getRunDraft(db)]);
    setReadVersion(version);
    setSettings(s);
    applyTheme(s.theme);
    setDraft(d ? normaliseDraft(d) : null);
    setRunLive(!!(run?.clock && !run.ended));
    setKey((k) => k + 1);
    // A run that was going when the app was closed or refreshed opens straight back on the timer.
    const live = run?.clock && !run.ended ? run : null;
    setView((v) => (!profile ? { kind: 'onboarding' } : v.kind === 'loading' && live ? { kind: 'run', draft: live } : v.kind === 'loading' || v.kind === 'onboarding' ? { kind: 'tab' } : v));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  // Accounts (beta) are off unless configured. This only loads the SDK for a stored session or an email link.
  const acct = useAccount();
  useEffect(() => { initAccount(); }, []);
  // Cloud sync only ever runs for a signed-in user; signed-out and local-only users never load or run it.
  useEffect(() => {
    if (acct.status === 'signed-in') void syncController.start(); else syncController.stop();
    return () => syncController.stop();
  }, [acct.status]);
  const syncUi = useSyncUi();
  const signedIn = acct.status === 'signed-in';
  const restore = view.kind === 'onboarding' && signedIn && !setUp ? restoreView(syncUi, syncUi.dataVersion !== readVersion) : null;
  useEffect(() => { if (!signedIn) setSetUp(null); else if (restore === 'empty') setSetUp('empty'); }, [signedIn, restore]);
  // Reload screens after sync changed data, but not while someone is typing in a field (a reload would clear it):
  // then it waits until the field loses focus.
  useEffect(() => {
    if (syncUi.dataVersion === 0) return;
    const typing = () => { const a = document.activeElement; return a instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(a.type) || a instanceof HTMLTextAreaElement; };
    if (!typing()) { refresh(); return; }
    const later = () => { refresh(); document.removeEventListener('focusout', later); };
    document.addEventListener('focusout', later);
    return () => document.removeEventListener('focusout', later);
  }, [syncUi.dataVersion, refresh]);
  useEffect(() => {
    if (!acct.recovery) return;
    try { sessionStorage.setItem('settingsPage', 'account'); } catch { /* private mode */ }
    location.hash = '#/settings';
  }, [acct.recovery]);
  useEffect(() => {
    const on = () => { setRoute(routeFromHash()); setView((v) => (v.kind === 'tab' ? v : v.kind === 'session' || v.kind === 'review' || v.kind === 'run' ? v : { kind: 'tab' })); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, view.kind, route.sub]);

  const units = useMemo(() => unitsApi(settings.units), [settings.units]);
  const goTab = (t: Tab, sub?: string) => { const h = `#/${t}${sub ? `/${sub}` : ''}`; if (location.hash !== h) location.hash = h.slice(1); setRoute({ tab: t, sub }); setView({ kind: 'tab' }); };
  const openRun = (d: RunDraft) => setView({ kind: 'run', draft: d });
  const resume = draft ? () => setView({ kind: 'session', draft }) : undefined;

  let body;
  if (view.kind === 'loading') body = <main className="app" aria-busy="true" />;
  else if (restore && restore !== 'empty') body = <RestoreGate view={restore} email={acct.email} onSetUp={() => setSetUp('chosen')} />;
  else if (view.kind === 'onboarding') body = <Onboarding accountEmpty={setUp === 'empty'} onDone={() => { setOnboarded((n) => n + 1); goTab('today'); refresh(); }} />;
  else if (view.kind === 'session') {
    body = (
      <Session
        draft={view.draft} settings={settings}
        onPause={() => { goTab('today'); refresh(); }}
        onFinished={(data) => { setView({ kind: 'summary', data }); refresh(); }}
        onPlates={() => { openPlateSettings(); goTab('settings'); refresh(); }}
      />
    );
  } else if (view.kind === 'summary') body = <Summary data={view.data} onDone={() => { goTab('today'); refresh(); }} />;
  else if (view.kind === 'run') {
    const toRuns = () => { goTab('plan', 'cardio'); refresh(); };
    body = <RunScreen key={view.draft.id} draft={view.draft} settings={settings} onLeave={toRuns} onSaved={toRuns} onDiscarded={toRuns} onSettingsChanged={refresh} />;
  } else if (view.kind === 'review') body = <Review onDone={() => { goTab('today'); refresh(); }} onCancel={() => setView({ kind: 'tab' })} />;
  else {
    body = (
      <>
        {tab === 'today' && <Today key={key} draft={draft} onStart={(d) => setView({ kind: 'session', draft: d })} onReview={() => setView({ kind: 'review' })} onChanged={refresh} onRun={openRun} />}
        {tab === 'plan' && <Plan key={key} settings={settings} sub={route.sub} focus={route.sub} onChanged={refresh} onReview={() => setView({ kind: 'review' })} onOpenRun={openRun} />}
        {tab === 'progress' && <Progress key={key} sub={route.sub} onGoToday={() => goTab('today')} />}
        {tab === 'settings' && <Settings key={key} settings={settings} onChanged={refresh} />}
        <TabBar tab={tab} onResume={resume} />
      </>
    );
  }
  return (
    <LucideProvider strokeWidth={1.75}>
      <UnitsContext.Provider value={units}>
        <ToastProvider>{body}{view.kind !== 'session' && view.kind !== 'run' && <SyncSheets ui={syncUi} />}<A2hsPrompt onMainScreen={view.kind === 'tab'} busy={!!draft || runLive || view.kind === 'session' || view.kind === 'run'} onboarded={onboarded} /></ToastProvider>
      </UnitsContext.Provider>
    </LucideProvider>
  );
}
