import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// Account (beta) UI. The real SDK runs in the page; the Supabase origin the build was given is answered by mocks here.
// Screenshots go to $SHOTS_DIR (default test-results/screens, gitignored).
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const ORIGIN = 'https://e2eproject.supabase.co';
const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const session = (email: string) => ({
  access_token: `x.${b64({ sub: 'u1', aud: 'authenticated', exp: 9999999999 })}.y`, token_type: 'bearer', expires_in: 3600, expires_at: 9999999999, refresh_token: 'r1',
  user: { id: 'u1', aud: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
});
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

async function onboard(page: Page) {
  await btn(page, 'Get started').click();
  await page.getByLabel('I understand and accept').check();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /Balanced/ }).click();
  await btn(page, 'Continue').click();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /1–3 years/ }).click();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /I know a recent set/ }).click();
  await btn(page, 'Build my plan').click();
  await btn(page, 'Why this plan?').click();
  await btn(page, 'Start training').click();
}

async function axeClean(page: Page) {
  await page.waitForTimeout(400); // sheet animation
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

interface Mock { calls: string[]; deleteFails: boolean }
async function mockSupabase(page: Page): Promise<Mock> {
  const m: Mock = { calls: [], deleteFails: false };
  await page.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    m.calls.push(`${req.method()} ${u.pathname}`);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = req.postDataJSON?.() ?? {};
    if (u.pathname === '/auth/v1/signup') {
      if (body.email === 'taken@example.com') return route.fulfill(json(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' }));
      return route.fulfill(json(200, session(body.email)));
    }
    if (u.pathname === '/auth/v1/token') {
      if (body.password === 'wrongpassword') return route.fulfill(json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }));
      return route.fulfill(json(200, session(body.email)));
    }
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (u.pathname === '/auth/v1/recover') return route.fulfill(json(200, {}));
    if (u.pathname === '/auth/v1/user') return route.fulfill(json(200, session('lifter@example.com').user));
    if (u.pathname === '/rest/v1/rpc/delete_me') return route.fulfill(m.deleteFails ? json(500, { code: 'XX000', message: 'boom', details: null, hint: null }) : { status: 204, headers: { 'access-control-allow-origin': '*' } });
    return route.fulfill(json(404, {}));
  });
  return m;
}

for (const theme of ['light', 'dark'] as const) {
  test(`account: sign up, sign in, sign out, delete, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const mock = await mockSupabase(page);
    await page.goto('./');
    await onboard(page);

    // Signed out: browsing the app, opening Settings, makes no calls to Supabase.
    await page.getByRole('link', { name: /Settings/ }).click();
    const row = btn(page, /Account \(beta\)/);
    await expect(row).toContainText('Local-only');
    await page.waitForTimeout(300);
    expect(mock.calls).toEqual([]);

    await row.click();
    await expect(page.getByRole('heading', { name: 'Account (beta)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Local-only' }).first()).toBeVisible();
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-signed-out-${theme}.png` });

    // Sign up: warning, consent, inline validation.
    await btn(page, 'Create account').click();
    const dialog = page.getByRole('dialog', { name: 'Create account' });
    await expect(dialog).toContainText("Check your email address.");
    await expect(dialog).toContainText("We don't verify it, so we can't recover your account if it's wrong.");
    await expect(dialog).toContainText('upload your training data to a Supabase server in Sydney');
    await expect(dialog).toContainText('Nothing is uploaded in this version');
    await btn(dialog, 'Create account').click();
    await expect(dialog.getByText('Enter your email address.')).toBeVisible();
    await expect(dialog.getByText('Enter a password.')).toBeVisible();
    await expect(dialog.getByText('Tick the box to continue.')).toBeVisible();
    await dialog.getByLabel('Email').fill('not-an-email');
    await dialog.getByLabel('Password', { exact: true }).fill('short');
    await expect(dialog.getByText("That email address doesn't look right.")).toBeVisible();
    await expect(dialog.getByText('Use at least 8 characters.')).toBeVisible();
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-signup-errors-${theme}.png` });
    // Show / hide password.
    const pw = dialog.getByLabel('Password', { exact: true });
    await expect(pw).toHaveAttribute('type', 'password');
    await btn(dialog, 'Show password').click();
    await expect(pw).toHaveAttribute('type', 'text');
    await btn(dialog, 'Hide password').click();
    await expect(pw).toHaveAttribute('type', 'password');
    // Privacy page opens over the form and the typed email is kept.
    await dialog.getByLabel('Email').fill('lifter@example.com');
    await btn(dialog, 'Read the privacy page').click();
    const privacy = page.getByRole('dialog', { name: 'Privacy' });
    await expect(privacy).toContainText('What is stored, and where');
    await expect(privacy).toContainText('A lawyer needs to review it before public launch');
    await expect(privacy).toContainText('Sydney');
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-privacy-${theme}.png` });
    await btn(privacy, 'Close').click();
    await expect(page.getByRole('dialog', { name: 'Create account' }).getByLabel('Email')).toHaveValue('lifter@example.com');
    expect(mock.calls).toEqual([]); // still no network use while signed out
    // Existing account.
    const d2 = page.getByRole('dialog', { name: 'Create account' });
    await d2.getByLabel('Email').fill('taken@example.com');
    await d2.getByLabel('Password', { exact: true }).fill('longenough1');
    await d2.getByLabel(/I understand this/).check();
    await btn(d2, 'Create account').click();
    await expect(d2.getByRole('alert')).toContainText('There is already an account with that email. Try signing in instead.');
    // Success.
    await d2.getByLabel('Email').fill('lifter@example.com');
    await btn(d2, 'Create account').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Signed in' }).first()).toBeVisible();
    await expect(page.getByText('lifter@example.com')).toBeVisible();
    await expect(page.getByText('Nothing is synced yet')).toBeVisible();
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-signed-in-${theme}.png` });
    expect(mock.calls.filter((c) => c.includes('/auth/v1/signup'))).toHaveLength(2);

    // The session survives a reload (SDK default storage) and the Account row says so.
    await page.reload();
    await page.getByRole('link', { name: /Settings/ }).click();
    // Settings reopens on the page it was left on (Account), already signed in from the stored session.
    await expect(page.getByText('lifter@example.com')).toBeVisible();
    await btn(page, 'Back to settings').click();
    await expect(btn(page, /Account \(beta\)/)).toContainText('Signed in');
    await btn(page, /Account \(beta\)/).click();

    // Sign out (this device), then sign in: wrong password, then right.
    await btn(page, 'Sign out on this device').click();
    await expect(page.getByRole('heading', { name: 'Local-only' }).first()).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sb-')))).toEqual([]);
    await btn(page, 'Sign in').click();
    const si = page.getByRole('dialog', { name: 'Sign in' });
    await si.getByLabel('Email').fill('lifter@example.com');
    await si.getByLabel('Password', { exact: true }).fill('wrongpassword');
    await btn(si, 'Sign in').click();
    await expect(si.getByRole('alert')).toContainText("That email and password don't match.");
    await axeClean(page);
    await si.getByLabel('Password', { exact: true }).fill('rightpassword');
    await btn(si, 'Sign in').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Signed in' }).first()).toBeVisible();

    // Delete: a failure keeps you signed in and says nothing changed; then it succeeds.
    mock.deleteFails = true;
    await btn(page, 'Delete account (beta)').click();
    const del = page.getByRole('dialog', { name: /Delete your account/ });
    await expect(del).toContainText('Your training data on this phone is not deleted.');
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-delete-${theme}.png` });
    await btn(del, 'Delete my account').click();
    await expect(del.getByRole('alert')).toContainText('nothing has changed');
    mock.deleteFails = false;
    await btn(del, 'Delete my account').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Local-only' }).first()).toBeVisible();
    expect(mock.calls).toContain('POST /rest/v1/rpc/delete_me');
    // Local data is untouched.
    await page.getByRole('link', { name: /Today/ }).click();
    await expect(page.getByRole('heading', { name: /Today|Week/ }).first()).toBeVisible();

    // Forgot password carries the beta email caveat.
    await page.getByRole('link', { name: /Settings/ }).click(); // reopens on the Account page
    await btn(page, 'Sign in').click();
    const si2 = page.getByRole('dialog', { name: 'Sign in' });
    await btn(si2, 'Forgot password').click();
    const rp = page.getByRole('dialog', { name: 'Reset password' });
    await expect(rp).toContainText('only delivers to project team members during the beta');
    await rp.getByLabel('Email').fill('lifter@example.com');
    await btn(rp, 'Send reset link').click();
    await expect(rp.getByRole('status')).toContainText('a reset link is on its way');
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/account-reset-${theme}.png` });
    await ctx.close();
  });
}

test('account: offline shows a calm message and the app keeps working', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const mock = await mockSupabase(page);
  await page.goto('./');
  await onboard(page);
  await page.getByRole('link', { name: /Settings/ }).click();
  await btn(page, /Account \(beta\)/).click();
  await page.waitForTimeout(300); // let the SDK chunk load while online
  await ctx.setOffline(true);
  await btn(page, 'Sign in').click();
  const si = page.getByRole('dialog', { name: 'Sign in' });
  await si.getByLabel('Email').fill('lifter@example.com');
  await si.getByLabel('Password', { exact: true }).fill('rightpassword');
  await btn(si, 'Sign in').click();
  await expect(si.getByRole('alert')).toContainText("You're offline.");
  await expect(si.getByRole('alert')).toContainText('LiftCycle still works');
  await expect(btn(si, 'Sign in').first()).toBeEnabled(); // no blocking spinner
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /Today/ }).click();
  await expect(page.getByRole('heading', { name: /Today|Week/ }).first()).toBeVisible();
  expect(mock.calls).toEqual([]);
  await ctx.close();
});
