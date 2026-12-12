/** Validation and calm, plain-English error messages (en-AU). Never include a token or password. */
export const MIN_PASSWORD = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const emailError = (email: string): string | null =>
  !email.trim() ? 'Enter your email address.' : EMAIL.test(email.trim()) ? null : 'That email address doesn\'t look right.';

export const passwordError = (password: string): string | null =>
  !password ? 'Enter a password.' : password.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : null;

export const OFFLINE_MESSAGE = 'You\'re offline. Connect to the internet and try again. LiftCycle still works without it.';
export const NETWORK_MESSAGE = 'We couldn\'t reach the account service. Check your connection and try again. LiftCycle still works without it.';

interface ErrLike { name?: string; code?: string; status?: number; message?: string }

/** Map a Supabase auth error to a message for people. Unknown errors get a generic line, never raw text. */
export function authMessage(e: unknown, action: 'signin' | 'signup' | 'reset' | 'delete' | 'password' = 'signin'): string {
  const err = (e ?? {}) as ErrLike;
  if (err.name === 'AuthRetryableFetchError' || err.status === 0 || err.name === 'TypeError') return NETWORK_MESSAGE;
  if (err.name === 'ChunkLoadError' || /failed to fetch|network|load failed/i.test(err.message ?? '')) return NETWORK_MESSAGE;
  switch (err.code) {
    case 'invalid_credentials': return 'That email and password don\'t match. Check them and try again.';
    case 'user_already_exists': case 'email_exists': return 'There is already an account with that email. Try signing in instead.';
    case 'weak_password': return `Choose a stronger password of at least ${MIN_PASSWORD} characters.`;
    case 'over_request_rate_limit': case 'over_email_send_rate_limit': return 'Too many attempts. Wait a few minutes and try again.';
    case 'signup_disabled': case 'email_provider_disabled': return 'Sign-ups are closed right now. This beta is invite-only.';
    case 'validation_failed': case 'email_address_invalid': return 'That email address isn\'t accepted. Check it and try again.';
    case 'same_password': return 'Choose a password different from your old one.';
    case 'session_not_found': case 'refresh_token_not_found': case 'session_expired': return 'Your sign-in has expired. Sign in again.';
    default:
  }
  if (err.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (err.status && err.status >= 500) return 'The account service is having trouble. Try again in a little while.';
  if (action === 'delete') return 'We couldn\'t delete your account, so nothing has changed. Try again, or leave it for now.';
  return 'Something went wrong. Try again in a moment.';
}
