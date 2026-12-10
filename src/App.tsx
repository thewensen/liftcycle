import { useEffect, useState } from 'react';
import { getProfile } from './data/app';
import { getMeta } from './data/db';
import { db } from './data/instance';
import { DataScreen } from './ui/DataScreen';
import { Onboarding } from './ui/Onboarding';
import { Progress } from './ui/Progress';
import { Review } from './ui/Review';
import { DRAFT_KEY, Session } from './ui/Session';
import type { Draft } from './ui/Session';
import { Today } from './ui/Today';

type Tab = 'today' | 'progress' | 'data';
type View = { kind: 'loading' } | { kind: 'onboarding' } | { kind: 'tab'; tab: Tab } | { kind: 'session'; draft: Draft } | { kind: 'review' };

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [key, setKey] = useState(0);

  useEffect(() => {
    (async () => {
      const profile = await getProfile(db);
      if (!profile) return setView({ kind: 'onboarding' });
      const draft = await getMeta<Draft>(db, DRAFT_KEY);
      setView(draft ? { kind: 'session', draft } : { kind: 'tab', tab: 'today' });
    })();
  }, [key]);

  const reload = () => setKey((k) => k + 1);
  const tab = (t: Tab) => setView({ kind: 'tab', tab: t });

  if (view.kind === 'loading') return <main className="screen"><p className="muted">Loading…</p></main>;
  if (view.kind === 'onboarding') return <Onboarding onDone={reload} />;
  if (view.kind === 'session') return <Session draft={view.draft} onExit={() => tab('today')} />;
  if (view.kind === 'review') return <Review onDone={() => tab('today')} onCancel={() => tab('today')} />;

  return (
    <>
      {view.tab === 'today' && <Today key={key} onStart={(draft) => setView({ kind: 'session', draft })} onReview={() => setView({ kind: 'review' })} />}
      {view.tab === 'progress' && <Progress />}
      {view.tab === 'data' && <DataScreen onChanged={reload} />}
      <nav className="tabs" aria-label="Main">
        {(['today', 'progress', 'data'] as Tab[]).map((t) => (
          <button key={t} aria-current={view.tab === t ? 'page' : undefined} onClick={() => tab(t)}>
            {t === 'today' ? 'Today' : t === 'progress' ? 'Progress' : 'Data'}
          </button>
        ))}
      </nav>
    </>
  );
}
