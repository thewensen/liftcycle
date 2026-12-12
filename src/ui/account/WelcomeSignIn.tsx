import { useState } from 'react';
import { accountEnabled } from '../../account/config';
import { Button, Sheet, useToast } from '../components';
import { AuthSheet } from './AuthSheet';
import type { AuthDraft, AuthMode } from './AuthSheet';
import { PrivacyContent } from './PrivacyContent';

/** On a new phone: sign in to an existing account before building a plan, so the data can come down. Off unless configured. */
export function WelcomeSignIn() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [mode, setMode] = useState<AuthMode>('signin');
  const [draft, setDraft] = useState<AuthDraft>({ email: '', password: '' });
  if (!accountEnabled()) return null;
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
