import type { Page } from '@playwright/test';

// A stateful stand-in for the Supabase project the e2e build points at (auth + the `records` table + push_records).
// Several browser contexts can share one `Cloud`, which is how a "second device" is played.
export const ORIGIN = 'https://e2eproject.supabase.co';
export const USER_ID = 'u1';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const session = (email: string, id = USER_ID) => ({
  access_token: `x.${b64({ sub: id, aud: 'authenticated', exp: 9999999999 })}.y`, token_type: 'bearer', expires_in: 3600, expires_at: 9999999999, refresh_token: 'r1',
  user: { id, aud: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
});
const CORS = { 'access-control-allow-origin': '*' };
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });

interface Row { kind: string; id: string; data: unknown; deleted: boolean; updated_at: string; v: number; seq: number }

export class Cloud {
  rows = new Map<string, Row>();
  seq = 0;
  /** The `records.kind` check. Drop 'cardio_cycle' to play a server where 0002 has not been run. */
  kinds = ['profile', 'settings', 'mesocycle', 'log', 'lift', 'review', 'run', 'cardio_cycle'];
  calls: string[] = [];
  pushCalls = 0;
  deleteFails = false;
  /** Who signs in (change it to play a second account). */
  userId = USER_ID;
  /** Make push_records refuse every row with this reason ('quota', 'future', ...). */
  reject: string | null = null;
  /** Hold every push_records / records call (to show the Syncing state) until released. */
  gate: Promise<void> | null = null;
  list(kind?: string) { return [...this.rows.values()].filter((r) => !kind || r.kind === kind); }
  count(kind: string) { return this.list(kind).filter((r) => !r.deleted).length; }
  get supabaseCalls() { return this.calls.filter((c) => !c.startsWith('OPTIONS')); }
  /** Seed a row as another device would have pushed it. */
  put(r: Omit<Row, 'seq'>) { this.rows.set(`${r.kind}/${r.id}`, { ...r, seq: ++this.seq }); }
}

export async function mockSupabase(page: Page, cloud: Cloud = new Cloud()): Promise<Cloud> {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    cloud.calls.push(`${req.method()} ${u.pathname}`);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = req.postDataJSON?.() ?? {};
    if (u.pathname === '/auth/v1/signup') {
      if (body.email === 'taken@example.com') return route.fulfill(json(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' }));
      return route.fulfill(json(200, session(body.email, cloud.userId)));
    }
    if (u.pathname === '/auth/v1/token') {
      if (body.password === 'wrongpassword') return route.fulfill(json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }));
      return route.fulfill(json(200, session(body.email, cloud.userId)));
    }
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });
    if (u.pathname === '/auth/v1/recover') return route.fulfill(json(200, {}));
    if (u.pathname === '/auth/v1/user') return route.fulfill(json(200, session('lifter@example.com', cloud.userId).user));
    if (u.pathname === '/rest/v1/rpc/delete_me') return route.fulfill(cloud.deleteFails ? json(500, { code: 'XX000', message: 'boom', details: null, hint: null }) : { status: 204, headers: CORS });
    if (u.pathname === '/rest/v1/rpc/push_records') {
      await cloud.gate;
      cloud.pushCalls++;
      const rows = body.rows as Omit<Row, 'seq'>[];
      if (rows.some((r) => !cloud.kinds.includes(r.kind))) {
        return route.fulfill(json(400, { code: '23514', message: 'new row for relation "records" violates check constraint "records_kind_check"', details: null, hint: null }));
      }
      const rejected: { kind: string; id: string; reason: string }[] = [];
      if (cloud.reject) return route.fulfill(json(200, rows.map((r) => ({ kind: r.kind, id: r.id, reason: cloud.reject }))));
      for (const r of rows) {
        const cur = cloud.rows.get(`${r.kind}/${r.id}`);
        if (cur && !(Date.parse(r.updated_at) > Date.parse(cur.updated_at))) { rejected.push({ kind: r.kind, id: r.id, reason: 'stale' }); continue; }
        cloud.put({ kind: r.kind, id: r.id, data: r.deleted ? null : r.data, deleted: r.deleted === true, updated_at: r.updated_at, v: r.v });
      }
      return route.fulfill(json(200, rejected));
    }
    if (u.pathname === '/rest/v1/records' && req.method() === 'GET') {
      await cloud.gate;
      const after = Number((u.searchParams.get('seq') ?? 'gt.0').replace('gt.', ''));
      const limit = Number(u.searchParams.get('limit') ?? 1000);
      const out = cloud.list().filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, limit);
      return route.fulfill(json(200, out));
    }
    return route.fulfill(json(404, {}));
  });
  return cloud;
}
