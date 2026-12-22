import { useState } from 'react';
import { useAccount } from '../../account/client';
import { accountEnabled } from '../../account/config';
import { Button, Notice, Sheet, useToast } from '../components';
import { AuthSheet } from './AuthSheet';
import type { AuthDraft, AuthMode } from './AuthSheet';
import { PrivacyContent } from './PrivacyContent';
import { switchAccount } from './RestoreGate';

/** On a new phone: sign in to an existing account before building a plan, so the data can come down. Off unless configured. */
export function WelcomeSignIn({ accountEmpty }: { accountEmpty?: boolean }) {
  const acct = useAccount();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [mode, setMode] = useState<AuthMode>('signin');
  const [draft, setDraft] = useState<AuthDraft>({ email: '', password: '' });
  if (!accountEnabled()) return null;
  if (acct.status === 'signed-in') {
    return (
      <div className="stack mt16">
        {accountEmpty && (
          <Notice tone="info" role="status" title="No plan saved in this account">
            {acct.email ? `${acct.email} has no plan stored yet.` : 'This account has no plan stored yet.'} Expected your training here? Check the email address. If you have a LiftCycle backup file, set up first, then import it in Settings.
          </Notice>
        )}
        <Button block onClick={() => void switchAccount()}>Use a different account</Button>
      </div>
    );
  }
  return (
    <>
      <div className="mt16"><Button variant="ghost" onClick={() => { setMode('signin'); setOpen(true); }}>I already have an account</Button></div>
      {open && !privacy && (
        <AuthSheet mode={mode} onMode={setMode} draft={draft} onDraft={setDraft} onClose={() => setOpen(false)}
          onDone={(m) => { setOpen(false); if (m) toast({ message: m }); }} onPrivacy={() => setPrivacy(true)} />
      )}
      {privacy && <Sheet title="Privacy" onClose={() => setPrivacy(false)} cancelLabel="Close"><PrivacyContent accounts /></Sheet>}
    </>
  );
}
