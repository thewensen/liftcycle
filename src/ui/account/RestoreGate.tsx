import { Loader2 } from 'lucide-react';
import { signOut } from '../../account/client';
import { syncController } from '../../sync/controller';
import { Button, Lockup, Notice } from '../components';
import type { RestoreView } from './restore';

const PROBLEM: Record<Exclude<RestoreView, 'loading' | 'empty'>, { title: string; text: string; action: string }> = {
  offline: { title: "You're offline", text: 'Connect to the internet and your training will download to this phone.', action: 'Try again' },
  update: { title: 'Update LiftCycle first', text: 'Your account holds data from a newer version of the app. Reload to get the latest version. Nothing has been changed or lost.', action: 'Reload' },
  mismatch: { title: 'This phone last used another account', text: 'It has no plan on it, so you can switch it to this account and download your training.', action: 'Use this account' },
  failed: { title: "Couldn't get your training", text: "We couldn't read your account just now. Nothing in it has changed.", action: 'Try again' },
};

/** Forget the (empty) sync state too, so the next account starts clean on this phone. Local data is kept. */
export async function switchAccount(): Promise<void> {
  await syncController.forget();
  await signOut();
}

/** Signed in on a phone with no plan: get the account's training first, and say so plainly when that fails. */
export function RestoreGate({ view, email, onSetUp }: { view: Exclude<RestoreView, 'empty'>; email?: string; onSetUp: () => void }) {
  const p = view === 'loading' ? null : PROBLEM[view];
  const act = () => {
    if (view === 'update') location.reload();
    else if (view === 'mismatch') void syncController.useThisAccount();
    else void syncController.start();
  };
  return (
    <main className="app" aria-busy={!p}>
      <section className="stack" style={{ paddingTop: 48 }}>
        <h1><Lockup className="lockup" /></h1>
        {p ? <Notice tone="warn" role="alert" title={p.title}>{p.text}</Notice>
          : <p className="row" role="status"><Loader2 className="spin" size={22} aria-hidden /><b>Getting your training…</b></p>}
        {email && <p className="muted">Signed in as {email}</p>}
        <div className="stack mt16">
          {p && <Button variant="primary" block onClick={act}>{p.action}</Button>}
          <Button block onClick={() => void switchAccount()}>Use a different account</Button>
          <Button variant="ghost" block onClick={onSetUp}>Set up a new plan instead</Button>
        </div>
      </section>
    </main>
  );
}
