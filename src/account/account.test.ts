import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The SDK is mocked: `./sdk` is the lazy chunk, so createClient is only called after a dynamic import.
const fake = vi.hoisted(() => {
  const auth = {
    signUp: vi.fn(), signInWithPassword: vi.fn(), signOut: vi.fn(), resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(), getSession: vi.fn(), onAuthStateChange: vi.fn(),
  };
  return { auth, rpc: vi.fn(), createClient: vi.fn() };
});
vi.mock('./sdk', () => ({ createClient: fake.createClient }));

import { deleteAccount, getAccountState, initAccount, resetAccountForTests, resetPassword, signIn, signOut, signUp } from './client';
import { accountEnabled, readConfig, storageKeyFor } from './config';
import { authMessage, emailError, NETWORK_MESSAGE, OFFLINE_MESSAGE, passwordError } from './messages';

const URL_ = 'https://abcdefghij.supabase.co';
const KEY = 'sb_publishable_' + 'abcdefghijklmnopqrstuvwx';
const store = new Map<string, string>();
const session = { user: { email: 'lifter@example.com' }, access_token: 'a', refresh_token: 'r' };
const fetchSpy = vi.fn();

function configure(on = true) {
  vi.stubEnv('VITE_SUPABASE_URL', on ? URL_ : '');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', on ? KEY : '');
}

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  fake.createClient.mockReturnValue({ auth: fake.auth, rpc: fake.rpc });
  fake.auth.getSession.mockResolvedValue({ data: { session }, error: null });
  fake.auth.signOut.mockResolvedValue({ error: null });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('location', { search: '', hash: '', pathname: '/liftcycle/', origin: 'https://thewensen.github.io' });
  vi.stubGlobal('history', { replaceState: vi.fn() });
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubEnv('BASE_URL', '/liftcycle/');
  resetAccountForTests();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('feature flag', () => {
  it('is off without both env vars, and never loads the SDK or touches the network', async () => {
    configure(false);
    expect(accountEnabled()).toBe(false);
    initAccount();
    expect(getAccountState().status).toBe('off');
    expect((await signIn('a@b.co', 'password1')).ok).toBe(false);
    expect((await signUp('a@b.co', 'password1')).ok).toBe(false);
    expect(fake.createClient).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('is off with only one var, or a non-https URL', () => {
    expect(readConfig({ VITE_SUPABASE_URL: URL_ })).toBeNull();
    expect(readConfig({ VITE_SUPABASE_PUBLISHABLE_KEY: KEY })).toBeNull();
    expect(readConfig({ VITE_SUPABASE_URL: 'http://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: KEY })).toBeNull();
    expect(readConfig({ VITE_SUPABASE_URL: URL_ + '/', VITE_SUPABASE_PUBLISHABLE_KEY: KEY })).toEqual({ url: URL_, key: KEY });
  });
});

describe('signed out: zero network calls', () => {
  it('configured with no stored session: no SDK, no fetch', () => {
    configure();
    initAccount();
    expect(getAccountState().status).toBe('signed-out');
    expect(fake.createClient).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('a blocked localStorage is treated as signed out', () => {
    configure();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(() => initAccount()).not.toThrow();
    expect(getAccountState().status).toBe('signed-out');
    expect(fake.createClient).not.toHaveBeenCalled();
  });
  it('a stored session loads the SDK and shows the stored email at once', async () => {
    configure();
    store.set(storageKeyFor(URL_), JSON.stringify(session));
    initAccount();
    expect(getAccountState()).toEqual({ status: 'signed-in', email: 'lifter@example.com' });
    await vi.waitFor(() => expect(fake.auth.getSession).toHaveBeenCalled());
    expect(fake.createClient).toHaveBeenCalledWith(URL_, KEY, expect.objectContaining({ auth: expect.objectContaining({ persistSession: true }) }));
  });
  it('stays as stored when the SDK cannot load (offline, chunk not cached)', async () => {
    configure();
    store.set(storageKeyFor(URL_), JSON.stringify(session));
    fake.createClient.mockImplementation(() => { throw new Error('boom'); });
    initAccount();
    await new Promise((r) => setTimeout(r, 0));
    expect(getAccountState().status).toBe('signed-in');
  });
});

describe('sign up, sign in, sign out', () => {
  beforeEach(() => configure());
  it('signs up (Confirm email off returns a session)', async () => {
    fake.auth.signUp.mockResolvedValue({ data: { session }, error: null });
    expect(await signUp(' lifter@example.com ', 'longenough')).toEqual({ ok: true });
    expect(fake.auth.signUp).toHaveBeenCalledWith({ email: 'lifter@example.com', password: 'longenough' });
    expect(getAccountState()).toEqual({ status: 'signed-in', email: 'lifter@example.com', recovery: undefined });
  });
  it('explains it plainly if the project still wants email confirmation', async () => {
    fake.auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    const r = await signUp('lifter@example.com', 'longenough');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/needs email confirmation/);
    expect(getAccountState().status).not.toBe('signed-in');
  });
  it('shows a clear error for an existing account', async () => {
    fake.auth.signUp.mockResolvedValue({ data: { session: null }, error: { code: 'user_already_exists', status: 422, message: 'User already registered' } });
    const r = await signUp('lifter@example.com', 'longenough');
    expect(!r.ok && r.message).toBe('There is already an account with that email. Try signing in instead.');
  });
  it('signs in', async () => {
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session }, error: null });
    expect((await signIn('lifter@example.com', 'longenough')).ok).toBe(true);
    expect(getAccountState().status).toBe('signed-in');
    expect(getAccountState().email).toBe('lifter@example.com');
  });
  it('wrong password gives a calm message and stays signed out', async () => {
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' } });
    const r = await signIn('lifter@example.com', 'wrongpass');
    expect(!r.ok && r.message).toBe("That email and password don't match. Check them and try again.");
    expect(getAccountState().status).not.toBe('signed-in');
  });
  it('a network failure shows a calm message', async () => {
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' } });
    const r = await signIn('lifter@example.com', 'longenough');
    expect(!r.ok && r.message).toBe(NETWORK_MESSAGE);
  });
  it('a thrown error (SDK chunk fails to load) shows a calm message', async () => {
    fake.createClient.mockImplementation(() => { throw new TypeError('Failed to fetch dynamically imported module'); });
    const r = await signIn('lifter@example.com', 'longenough');
    expect(!r.ok && r.message).toBe(NETWORK_MESSAGE);
  });
  it('offline: says so without calling the SDK', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const r = await signIn('lifter@example.com', 'longenough');
    expect(!r.ok && r.message).toBe(OFFLINE_MESSAGE);
    expect(fake.createClient).not.toHaveBeenCalled();
  });
  it('signs out this device only, and clears the stored session even if the SDK errors', async () => {
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session }, error: null });
    await signIn('lifter@example.com', 'longenough');
    store.set(storageKeyFor(URL_), JSON.stringify(session));
    fake.auth.signOut.mockRejectedValue(new Error('offline'));
    expect((await signOut()).ok).toBe(true);
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(store.has(storageKeyFor(URL_))).toBe(false);
    expect(getAccountState().status).toBe('signed-out');
  });
  it('requests a password reset back to the app URL', async () => {
    fake.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    expect((await resetPassword('lifter@example.com')).ok).toBe(true);
    expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith('lifter@example.com', { redirectTo: 'https://thewensen.github.io/liftcycle/' });
  });
  it('never logs tokens or passwords', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { code: 'invalid_credentials', status: 400 } });
    await signIn('lifter@example.com', 'hunter2hunter2');
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session }, error: null });
    await signIn('lifter@example.com', 'hunter2hunter2');
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
  });
});

describe('delete account (beta)', () => {
  beforeEach(async () => {
    configure();
    fake.auth.signInWithPassword.mockResolvedValue({ data: { session }, error: null });
    await signIn('lifter@example.com', 'longenough');
  });
  it('calls delete_me then signs out on this device', async () => {
    fake.rpc.mockResolvedValue({ error: null });
    const r = await deleteAccount();
    expect(fake.rpc).toHaveBeenCalledWith('delete_me');
    expect(r.ok && r.notice).toMatch(/training data on this phone is untouched/);
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(getAccountState().status).toBe('signed-out');
  });
  it('on failure: stays signed in, says nothing changed, and does not sign out', async () => {
    fake.rpc.mockResolvedValue({ error: { code: 'PGRST202', message: 'function not found' } });
    const r = await deleteAccount();
    expect(!r.ok && r.message).toMatch(/nothing has changed/);
    expect(fake.auth.signOut).not.toHaveBeenCalled();
    expect(getAccountState().status).toBe('signed-in');
  });
  it('on a network failure: calm message, stays signed in', async () => {
    fake.rpc.mockResolvedValue({ error: { message: 'TypeError: Failed to fetch', code: '' } });
    const r = await deleteAccount();
    expect(!r.ok && r.message).toBe(NETWORK_MESSAGE);
    expect(getAccountState().status).toBe('signed-in');
  });
});

describe('validation and messages', () => {
  it('checks email and the 8 character password rule', () => {
    expect(emailError('')).toBe('Enter your email address.');
    expect(emailError('nope')).toMatch(/doesn't look right/);
    expect(emailError('a@b.co')).toBeNull();
    expect(passwordError('')).toBe('Enter a password.');
    expect(passwordError('1234567')).toBe('Use at least 8 characters.');
    expect(passwordError('12345678')).toBeNull();
  });
  it('maps rate limits and server trouble, never leaking raw text', () => {
    expect(authMessage({ code: 'over_request_rate_limit', status: 429 })).toMatch(/Too many attempts/);
    expect(authMessage({ status: 503, message: 'secret internals' })).not.toMatch(/secret internals/);
    expect(authMessage({ message: 'weird' })).toBe('Something went wrong. Try again in a moment.');
  });
});
