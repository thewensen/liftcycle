import { LucideProvider } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getProfile, getSettings } from './data/app';
import { DEFAULT_SETTINGS, DRAFT_KEY, getMeta } from './data/db';
import type { Settings as AppSettings } from './data/db';
import { db } from './data/instance';
import { ToastProvider } from './ui/components';
import { Cycle } from './ui/Cycle';
import { Onboarding } from './ui/onboarding/Onboarding';
import { Progress } from './ui/Progress';
import { Review } from './ui/Review';
import { Session } from './ui/session/Session';
import { Summary } from './ui/session/Summary';
import type { SummaryData } from './ui/session/Summary';
import { normaliseDraft } from './ui/session/draft';
import type { Draft } from './ui/session/draft';
import { openPlateSettings, Settings } from './ui/Settings';
import { TabBar } from './ui/TabBar';
import type { Tab } from './ui/TabBar';
import { Today } from './ui/Today';
import { UnitsContext, unitsApi } from './ui/util';

type View =
  | { kind: 'loading' } | { kind: 'onboarding' } | { kind: 'tab' }
  | { kind: 'session'; draft: Draft } | { kind: 'summary'; data: SummaryData } | { kind: 'review' };

const TABS: Tab[] = ['today', 'cycle', 'progress', 'settings'];
const tabFromHash = (): Tab => {
  const t = location.hash.replace(/^#\/?/, '') as Tab;
  return TABS.includes(t) ? t : 'today';
};

/** Apply the theme override (System / Light / Dark) to the document. */
export function applyTheme(theme: AppSettings['theme']) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  // Browser chrome colour follows the app theme: the two media-scoped metas cover System; an override pins both.
  const colours = { light: '#F4F0E8', dark: '#131311' };
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes('dark') ? 'dark' : 'light';
    m.content = theme === 'system' ? colours[scheme] : colours[theme];
  });
}

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [key, setKey] = useState(0);

  const refresh = useCallback(async () => {
    const [profile, s, d] = await Promise.all([getProfile(db), getSettings(db), getMeta<Draft>(db, DRAFT_KEY)]);
    setSettings(s);
    applyTheme(s.theme);
    setDraft(d ? normaliseDraft(d) : null);
    setKey((k) => k + 1);
    setView((v) => (!profile ? { kind: 'onboarding' } : v.kind === 'loading' || v.kind === 'onboarding' ? { kind: 'tab' } : v));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const on = () => { setTab(tabFromHash()); setView((v) => (v.kind === 'tab' ? v : v.kind === 'session' || v.kind === 'review' ? v : { kind: 'tab' })); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, view.kind]);

  const units = useMemo(() => unitsApi(settings.units), [settings.units]);
  const goTab = (t: Tab) => { if (location.hash !== `#/${t}`) location.hash = `/${t}`; setTab(t); setView({ kind: 'tab' }); };
  const resume = draft ? () => setView({ kind: 'session', draft }) : undefined;

  let body;
  if (view.kind === 'loading') body = <main className="app" aria-busy="true" />;
  else if (view.kind === 'onboarding') body = <Onboarding onDone={() => { goTab('today'); refresh(); }} />;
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
  else if (view.kind === 'review') body = <Review onDone={() => { goTab('today'); refresh(); }} onCancel={() => setView({ kind: 'tab' })} />;
  else {
    body = (
      <>
        {tab === 'today' && <Today key={key} draft={draft} onStart={(d) => setView({ kind: 'session', draft: d })} onReview={() => setView({ kind: 'review' })} onChanged={refresh} />}
        {tab === 'cycle' && <Cycle key={key} onReview={() => setView({ kind: 'review' })} />}
        {tab === 'progress' && <Progress key={key} onGoToday={() => goTab('today')} />}
        {tab === 'settings' && <Settings key={key} settings={settings} onChanged={refresh} onReview={() => setView({ kind: 'review' })} />}
        <TabBar tab={tab} onResume={resume} />
      </>
    );
  }
  return (
    <LucideProvider strokeWidth={1.75}>
      <UnitsContext.Provider value={units}>
        <ToastProvider>{body}</ToastProvider>
      </UnitsContext.Provider>
    </LucideProvider>
  );
}
