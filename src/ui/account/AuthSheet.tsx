import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { resetPassword, signIn, signUp } from '../../account/client';
import { emailError, MIN_PASSWORD, passwordError } from '../../account/messages';
import { Button, Notice, Sheet } from '../components';

export type AuthMode = 'signin' | 'signup' | 'reset';
export interface AuthDraft { email: string; password: string }

/** Sign up / sign in / forgot-password sheet. Form values live in the parent so the privacy page can open and come back. */
export function AuthSheet({ mode, onMode, draft, onDraft, onClose, onDone, onPrivacy }: {
  mode: AuthMode; onMode: (m: AuthMode) => void; draft: AuthDraft; onDraft: (d: AuthDraft) => void;
  onClose: () => void; onDone: (notice?: string) => void; onPrivacy: () => void;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  const [agree, setAgree] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const eErr = emailError(draft.email);
  const pErr = mode === 'reset' ? null : passwordError(draft.password);
  const cErr = mode === 'signup' && !agree ? 'Tick the box to continue.' : null;
  const title = mode === 'signup' ? 'Create account' : mode === 'signin' ? 'Sign in' : 'Reset password';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (eErr || pErr || cErr) return;
    setBusy(true);
    const r = mode === 'signup' ? await signUp(draft.email, draft.password) : mode === 'signin' ? await signIn(draft.email, draft.password) : await resetPassword(draft.email);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    if (mode === 'reset') { setSent(true); return; }
    onDraft({ email: draft.email, password: '' });
    onDone(mode === 'signup' ? 'Account created. You\'re signed in.' : 'Signed in.');
  }

  return (
    <Sheet title={title} onClose={onClose} hideCancel={false} cancelLabel="Close">
      <form onSubmit={submit} noValidate className="stack">
        {mode === 'signup' && <Notice tone="warn" title="Check your email address.">We don't verify it, so we can't recover your account if it's wrong.</Notice>}
        {mode === 'reset' && (
          <Notice tone="info" title="Heads up for the beta">The built-in email sender only delivers to project team members during the beta, so a reset email may not arrive.</Notice>
        )}
        <div>
          <label className="lbl" htmlFor={`${id}-e`}>Email</label>
          <input id={`${id}-e`} className="text-input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
            value={draft.email} onChange={(e) => onDraft({ ...draft, email: e.target.value })}
            aria-invalid={touched && !!eErr} aria-describedby={touched && eErr ? `${id}-ee` : undefined} />
          {touched && eErr && <p className="field-error" id={`${id}-ee`}>{eErr}</p>}
        </div>
        {mode !== 'reset' && (
          <div>
            <label className="lbl" htmlFor={`${id}-p`}>Password</label>
            <div className="pw-wrap">
              <input id={`${id}-p`} className="text-input" type={show ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={draft.password} onChange={(e) => onDraft({ ...draft, password: e.target.value })}
                aria-invalid={touched && !!pErr} aria-describedby={`${id}-ph${touched && pErr ? ` ${id}-pe` : ''}`} />
              <button type="button" className="btn icon pw-toggle" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((s) => !s)}>
                {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </button>
            </div>
            <p className="muted" id={`${id}-ph`}>{mode === 'signup' ? `At least ${MIN_PASSWORD} characters.` : ' '}</p>
            {touched && pErr && <p className="field-error" id={`${id}-pe`}>{pErr}</p>}
          </div>
        )}
        {mode === 'signup' && (
          <div>
            <p className="muted">If you create an account, your training data is uploaded to your account on a Supabase server in Sydney, Australia, and this phone keeps its own copy.{' '}
              <button type="button" className="link inline" onClick={onPrivacy}>Read the privacy page</button></p>
            <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} aria-invalid={touched && !!cErr} /><span>I understand this, and that this is a beta.</span></label>
            {touched && cErr && <p className="field-error">{cErr}</p>}
          </div>
        )}
        {mode === 'reset' && sent && <Notice tone="go" role="status" title="Request sent">If that address can receive our email, a reset link is on its way.</Notice>}
        {error && <Notice tone="warn" role="alert" title="Couldn't do that">{error}</Notice>}
        <div className="stack">
          <Button type="submit" variant="primary" block loading={busy}>{mode === 'signup' ? 'Create account' : mode === 'signin' ? 'Sign in' : 'Send reset link'}</Button>
          {mode === 'signin' && <Button block variant="ghost" onClick={() => { setError(null); setTouched(false); onMode('reset'); }}>Forgot password</Button>}
          {mode !== 'signup' && <Button block variant="ghost" onClick={() => { setError(null); setTouched(false); onMode('signup'); }}>Create an account instead</Button>}
          {mode !== 'signin' && <Button block variant="ghost" onClick={() => { setError(null); setTouched(false); setSent(false); onMode('signin'); }}>I already have an account</Button>}
        </div>
      </form>
    </Sheet>
  );
}
