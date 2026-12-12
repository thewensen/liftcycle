import { useEffect, useState } from 'react';
import { KeyRound, Smartphone } from 'lucide-react';
import { deleteAccount, dismissRecovery, setNewPassword, signOut, useAccount, warmAccount } from '../../account/client';
import { MIN_PASSWORD, passwordError } from '../../account/messages';
import { Badge, Button, Card, Notice, Sheet, useToast } from '../components';
import { AuthSheet } from './AuthSheet';
import type { AuthDraft, AuthMode } from './AuthSheet';
import { PrivacyContent } from './PrivacyContent';
import { storedInAccount, SyncPanel } from './SyncPanel';
import { syncController, useSyncUi } from '../../sync/controller';

function DeleteSheet({ onClose, onDeleted }: { onClose: () => void; onDeleted: (notice?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true); setError(null);
    const r = await deleteAccount();
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    try { await syncController.forget(); onDeleted(r.notice); } catch {
      setError("Your account was deleted, but we couldn't reset syncing on this phone. Your training data here is untouched. Sign in again later to start fresh.");
    }
  }
  return (
    <Sheet title="Delete your account? (beta)" onClose={onClose} actions={<Button variant="danger" block loading={busy} onClick={go}>Delete my account</Button>}>
      <p className="muted">This deletes your sign-in and all the training data stored in your account on the server, and can't be undone. You'll be signed out here and syncing stops.</p>
      <p className="muted mt8">Your training data on this phone is kept. Only the copy in your account is deleted.</p>
      {error && <div className="mt12"><Notice tone="warn" role="alert" title="Not deleted">{error}</Notice></div>}
    </Sheet>
  );
}

function NewPasswordSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const err = passwordError(pw);
  async function save() {
    setTouched(true);
    if (err) return;
    setBusy(true); setError(null);
    const r = await setNewPassword(pw);
    setBusy(false);
    if (r.ok) { toast({ message: 'Password updated' }); onClose(); } else setError(r.message);
  }
  return (
    <Sheet title="Set a new password" onClose={() => { dismissRecovery(); onClose(); }} actions={<Button variant="primary" block loading={busy} onClick={save}>Save password</Button>}>
      <label className="lbl" htmlFor="new-pw">New password</label>
      <input id="new-pw" className="text-input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={touched && !!err} />
      <p className="muted">At least {MIN_PASSWORD} characters.</p>
      {touched && err && <p className="field-error">{err}</p>}
      {error && <div className="mt12"><Notice tone="warn" role="alert" title="Couldn't save it">{error}</Notice></div>}
    </Sheet>
  );
}

/** Settings, Account (beta). Content only; Settings wraps it in its sub-page chrome. */
export function AccountPanel() {
  const acct = useAccount();
  const sync = useSyncUi();
  const toast = useToast();
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [draft, setDraft] = useState<AuthDraft>({ email: '', password: '' });
  const [privacy, setPrivacy] = useState(false);
  const [del, setDel] = useState(false);
  const [recovering, setRecovering] = useState(false);
  useEffect(() => { warmAccount(); }, []);
  useEffect(() => { if (acct.recovery) setRecovering(true); }, [acct.recovery]);
  const signedIn = acct.status === 'signed-in';

  return (
    <>
      <Card className="stack">
        <div className="row between">
          <h3>{signedIn ? 'Signed in' : 'Local-only'}</h3>
          <Badge tone={signedIn ? 'go' : 'light'} icon={signedIn ? <KeyRound size={14} aria-hidden /> : <Smartphone size={14} aria-hidden />}>{signedIn ? 'Signed in' : 'Local-only'}</Badge>
        </div>
        {signedIn ? (
          <>
            <p><span className="muted">Email</span><br /><b className="break">{acct.email ?? 'Unknown'}</b></p>
            <p className="muted">{storedInAccount(sync) ? 'Your training is stored in your account, and this phone keeps its own copy.' : 'Your training is on this phone. It will be stored in your account once the first sync is done.'}</p>
          </>
        ) : (
          <p className="muted">LiftCycle works fully without an account, online or offline. Accounts are a closed beta. Without one, your training stays on this phone and nothing is uploaded. If you sign in, your training data is uploaded to your account.</p>
        )}
      </Card>
      {signedIn && <div className="mt12"><SyncPanel ui={sync} /></div>}
      <div className="stack mt12">
        {signedIn ? (
          <>
            <Button block onClick={async () => { await signOut(); toast({ message: 'Signed out on this device' }); }}>Sign out on this device</Button>
            <Button block variant="danger-soft" onClick={() => setDel(true)}>Delete account (beta)</Button>
          </>
        ) : (
          <>
            <Button block variant="primary" onClick={() => setMode('signup')}>Create account</Button>
            <Button block onClick={() => setMode('signin')}>Sign in</Button>
          </>
        )}
        <Button block variant="ghost" onClick={() => setPrivacy(true)}>Privacy</Button>
      </div>
      {mode && !privacy && (
        <AuthSheet mode={mode} onMode={setMode} draft={draft} onDraft={setDraft} onClose={() => setMode(null)}
          onDone={(m) => { setMode(null); if (m) toast({ message: m }); }} onPrivacy={() => setPrivacy(true)} />
      )}
      {privacy && <Sheet title="Privacy" onClose={() => setPrivacy(false)} cancelLabel="Close"><PrivacyContent accounts /></Sheet>}
      {del && <DeleteSheet onClose={() => setDel(false)} onDeleted={(m) => { setDel(false); if (m) toast({ message: m }); }} />}
      {recovering && <NewPasswordSheet onClose={() => setRecovering(false)} />}
    </>
  );
}
