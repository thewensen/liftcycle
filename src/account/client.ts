import { useSyncExternalStore } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { readConfig, storageKeyFor } from './config';
import { authMessage, NETWORK_MESSAGE, OFFLINE_MESSAGE } from './messages';

/**
 * Optional account (beta). Nothing here touches the network unless accounts are configured AND the user has a stored
 * session or has opened Account. The SDK is a dynamic import (its own chunk) and keeps the session in its default
 * storage (localStorage). Tokens and passwords are never logged or stored by us.
 */
export interface AccountState { status: 'off' | 'signed-out' | 'signed-in'; email?: string; recovery?: boolean }
export type Result = { ok: true; notice?: string } | { ok: false; message: string };

let state: AccountState = { status: 'off' };
let started = false;
const listeners = new Set<() => void>();
const set = (s: AccountState) => { state = s; listeners.forEach((l) => l()); };
export const getAccountState = () => state;
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useAccount = (): AccountState => useSyncExternalStore(subscribe, getAccountState, getAccountState);

/** Test hook: forget everything so each test starts clean. */
export function resetAccountForTests() { state = { status: 'off' }; started = false; clientPromise = null; }

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
const storedEmail = (raw: string | null): string | undefined => {
  try { return (JSON.parse(raw ?? 'null') as { user?: { email?: string } } | null)?.user?.email; } catch { return undefined; }
};
const hasStoredSession = (url: string) => read(storageKeyFor(url)) !== null;
const returningFromEmail = () => /[?&]code=/.test(location.search) || /type=recovery/.test(location.hash);

let clientPromise: Promise<SupabaseClient> | null = null;

/** Load the SDK chunk and create the client once. A failed load can be retried. */
export function getClient(): Promise<SupabaseClient> {
  const cfg = readConfig();
  if (!cfg) return Promise.reject(new Error('Accounts are not configured'));
  clientPromise ??= import('./sdk').then(({ createClient }) => {
    const c = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } });
    c.auth.onAuthStateChange((event, session) => onAuthEvent(event, session, cfg.url));
    return c;
  }).catch((e) => { clientPromise = null; throw e; });
  return clientPromise;
}

function onAuthEvent(event: string, session: Session | null, url: string) {
  if (event === 'PASSWORD_RECOVERY') { set({ status: 'signed-in', email: session?.user.email, recovery: true }); return; }
  if (session) { set({ status: 'signed-in', email: session.user.email, recovery: state.recovery }); return; }
  // A null INITIAL_SESSION while offline can just mean the refresh couldn't run; trust storage until it is really gone.
  if (event === 'INITIAL_SESSION' && hasStoredSession(url)) return;
  set({ status: 'signed-out' });
}

/** Call once at start-up. Off when unconfigured; loads the SDK only for a stored session or an email link. */
export function initAccount(): void {
  if (started) return;
  started = true;
  const cfg = readConfig();
  if (!cfg) { set({ status: 'off' }); return; }
  const stored = hasStoredSession(cfg.url);
  if (!stored && !returningFromEmail()) { set({ status: 'signed-out' }); return; }
  set(stored ? { status: 'signed-in', email: storedEmail(read(storageKeyFor(cfg.url))) } : { status: 'signed-out' });
  // Restore in the background. Offline or blocked: keep the stored state; the app never waits on this.
  getClient().then((c) => c.auth.getSession()).then(() => {
    if (/[?&]code=/.test(location.search)) { try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* ignore */ } }
  }).catch(() => { /* offline or chunk not cached: stay as stored */ });
}

/** Opening Account warms the SDK so submit is quick. Failure is fine; submit retries. */
export function warmAccount(): void { if (readConfig()) getClient().catch(() => {}); }

async function client(): Promise<SupabaseClient | Result> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, message: OFFLINE_MESSAGE };
  try { return await getClient(); } catch { return { ok: false, message: NETWORK_MESSAGE }; }
}
const isResult = (x: SupabaseClient | Result): x is Result => 'ok' in x;

async function guarded(action: 'signin' | 'signup' | 'reset' | 'delete' | 'password', run: (c: SupabaseClient) => Promise<Result>): Promise<Result> {
  const c = await client();
  if (isResult(c)) return c;
  try { return await run(c); } catch (e) { return { ok: false, message: authMessage(e, action) }; }
}

const ok = (s: Session | null) => { set({ status: 'signed-in', email: s?.user.email }); return { ok: true } as const; };

export const signUp = (email: string, password: string) => guarded('signup', async (c) => {
  const { data, error } = await c.auth.signUp({ email: email.trim(), password });
  if (error) return { ok: false, message: authMessage(error, 'signup') };
  // "Confirm email" is meant to be OFF, which returns a session at once. If the project still has it on, say so plainly.
  if (!data.session) return { ok: false, message: 'Your account was created but needs email confirmation, which isn\'t supported yet. Please contact the person who runs LiftCycle.' };
  return ok(data.session);
});

export const signIn = (email: string, password: string) => guarded('signin', async (c) => {
  const { data, error } = await c.auth.signInWithPassword({ email: email.trim(), password });
  return error ? { ok: false, message: authMessage(error, 'signin') } : ok(data.session);
});

export const resetPassword = (email: string) => guarded('reset', async (c) => {
  const { error } = await c.auth.resetPasswordForEmail(email.trim(), { redirectTo: new URL(import.meta.env.BASE_URL, location.origin).href });
  return error ? { ok: false, message: authMessage(error, 'reset') } : { ok: true };
});

export const setNewPassword = (password: string) => guarded('password', async (c) => {
  const { error } = await c.auth.updateUser({ password });
  if (error) return { ok: false, message: authMessage(error, 'password') };
  set({ ...state, recovery: false });
  return { ok: true };
});

export function dismissRecovery() { set({ ...state, recovery: false }); }

/** Sign out this device only. Local training data is never touched. Works offline (the SDK removes the session first). */
export async function signOut(): Promise<Result> {
  const cfg = readConfig();
  if (clientPromise) {
    try { await (await clientPromise).auth.signOut({ scope: 'local' }); } catch { /* fall through to the storage clean-up */ }
  }
  if (cfg) { try { localStorage.removeItem(storageKeyFor(cfg.url)); } catch { /* storage blocked */ } }
  set({ status: 'signed-out' });
  return { ok: true };
}

/** Beta: delete the account through the `delete_me()` RPC, then sign out here. Local data is never deleted. */
export async function deleteAccount(): Promise<Result> {
  const r = await guarded('delete', async (c) => {
    const { error } = await c.rpc('delete_me');
    return error ? { ok: false, message: authMessage(error, 'delete') } : { ok: true };
  });
  if (!r.ok) return r;
  await signOut();
  return { ok: true, notice: 'Your account was deleted. Your training data on this phone is untouched.' };
}
