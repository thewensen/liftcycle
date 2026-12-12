import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storageKeyFor } from './config';

// The REAL SDK with only the network (fetch) and localStorage faked, to check what actually goes over the wire.
const URL_ = 'https://abcdefghij.supabase.co';
const KEY = 'sb_publishable_' + 'abcdefghijklmnopqrstuvwx';
const store = new Map<string, string>();
const fetchSpy = vi.fn();
const jwt = (o: object) => 'x.' + btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.y';

beforeEach(() => {
  store.clear();
  fetchSpy.mockReset();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('window', globalThis); // the SDK only uses localStorage when it believes it is in a browser
  vi.stubGlobal('document', {});
});
afterEach(() => vi.unstubAllGlobals());

describe('real SDK, faked network', () => {
  it('creating a client and reading the session while signed out makes no requests', async () => {
    const { createClient } = await import('./sdk');
    const c = createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    expect((await c.auth.getSession()).data.session).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
    await c.auth.signOut({ scope: 'local' });
  });

  it('sign-in goes only to the project URL, and the session lands under the key we look for', async () => {
    const { createClient } = await import('./sdk');
    const body = { access_token: jwt({ sub: 'u1', exp: 9999999999, aud: 'authenticated' }), token_type: 'bearer', expires_in: 3600, expires_at: 9999999999, refresh_token: 'r', user: { id: 'u1', aud: 'authenticated', email: 'lifter@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    const c = createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await c.auth.signInWithPassword({ email: 'lifter@example.com', password: 'longenough' });
    expect(error).toBeNull();
    expect(data.session?.user.email).toBe('lifter@example.com');
    const urls = fetchSpy.mock.calls.map((a) => String(a[0] instanceof Request ? a[0].url : a[0]));
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u.startsWith(URL_ + '/auth/v1/')).toBe(true);
    expect(store.has(storageKeyFor(URL_))).toBe(true);
    await c.auth.signOut({ scope: 'local' });
  });
});
