import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Cloud, mockSupabase } from './cloud';
import { axeClean, bothThemes, btn, finishFirstSync, onboard, openAccount, signIn, signUp, syncStatus } from './helpers';

// Cloud sync (beta) UI against a stateful mock of the Supabase project. The real SDK, engine and Dexie run in the page.
// Mocked: the server (auth, `records`, push_records). Real: everything in the browser.
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const SEED = path.resolve('e2e/seed-backup.json');

async function newDevice(browser: Browser, cloud: Cloud, scheme: 'light' | 'dark' = 'light') {
  const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await mockSupabase(page, cloud);
  await page.goto('./');
  return { ctx, page };
}

/** Onboard, sign up, upload. Ends on Settings, Account, synced. */
async function uploaded(page: Page, seed = false) {
  await onboard(page);
  if (seed) await importSeed(page);
  await openAccount(page);
  await signUp(page);
  await finishFirstSync(page, 'Upload your data to your account', 'Upload my data');
  await expect(syncStatus(page)).toContainText('Synced');
}

async function importSeed(page: Page) {
  await page.getByRole('link', { name: /Settings/ }).click();
  const back = btn(page, 'Back to settings');
  const row = btn(page, /Backup and data/);
  await expect(back.or(row)).toBeVisible();
  if (await back.isVisible()) await back.click();
  await row.click();
  await page.getByLabel('Import backup').setInputFiles(SEED);
  await btn(page, 'Replace everything').click();
  await expect(page.getByText('Import complete')).toBeVisible();
  await expect(page.getByText('Import complete')).toBeHidden({ timeout: 10_000 });
  await btn(page, 'Back to settings').click();
}

async function setUnits(page: Page, units: 'kg' | 'lb') {
  await btn(page, 'Back to settings').click();
  await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: units, exact: true }).click();
  await btn(page, /^Account/).click();
}

type IdbOp = { op: 'countLogs' } | { op: 'dropLogs'; n: number } | { op: 'addCardio' } | { op: 'hasSyncState' };
/** Poke the app's IndexedDB directly (as another tab or a bug might). Plain code, because it runs in the page. */
const idb = (page: Page, o: IdbOp) => page.evaluate(async (o) => {
  const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('liftcycle'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = (tx: IDBTransaction) => new Promise<void>((res) => { tx.oncomplete = () => res(); });
  const get = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    if (o.op === 'countLogs') return await get(db.transaction('logs').objectStore('logs').count());
    if (o.op === 'hasSyncState') return await get(db.transaction('kv').objectStore('kv').count(IDBKeyRange.only('syncState')));
    if (o.op === 'dropLogs') {
      const tx = db.transaction('logs', 'readwrite');
      const keys = await get(tx.objectStore('logs').getAllKeys());
      for (const k of keys.slice(0, o.n)) tx.objectStore('logs').delete(k);
      await done(tx);
      return 0;
    }
    const now = new Date().toISOString();
    const tx = db.transaction('cardioCycles', 'readwrite');
    tx.objectStore('cardioCycles').put({ id: 'cc-e2e', index: 1, program: 'run', goal: 'run', weeks: 4, sessions: [], status: 'archived', origin: { at: now }, createdAt: now, updatedAt: now });
    await done(tx);
    return 0;
  } finally { db.close(); }
}, o);

for (const theme of ['light', 'dark'] as const) {
  test(`sync: sign up, first upload, status and Sync now, ${theme}`, async ({ browser }) => {
    const cloud = new Cloud();
    const { ctx, page } = await newDevice(browser, cloud, theme);
    await onboard(page);
    await openAccount(page);
    expect(cloud.supabaseCalls).toEqual([]);
    await signUp(page);

    // The first sync: say what will happen, offer a backup, change nothing until the button is pressed.
    const sheet = page.getByRole('dialog', { name: 'Upload your data to your account' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('To your account:');
    await expect(sheet).toContainText('Nothing on this phone changes.');
    expect(cloud.count('profile')).toBe(0);
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/sync-first-upload-${theme}.png` });
    const [download] = await Promise.all([page.waitForEvent('download'), btn(sheet, 'Download a backup first').click()]);
    expect(download.suggestedFilename()).toMatch(/^liftcycle-backup-.*\.json$/);
    await expect(btn(sheet, /Backup saved/)).toBeVisible();
    expect(cloud.count('profile')).toBe(0);

    await btn(sheet, 'Upload my data').click();
    const done = page.getByRole('dialog', { name: "You're all synced up" });
    await expect(done).toContainText('This phone keeps its own copy');
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/sync-first-done-${theme}.png` });
    await btn(done, 'Done').click();

    await expect(syncStatus(page)).toHaveText('Synced just now');
    await expect(page.getByText('Pending changes: 0')).toBeVisible();
    await expect(page.getByText(/Last sync: just now/)).toBeVisible();
    expect(cloud.count('profile')).toBe(1);
    expect(cloud.count('mesocycle')).toBeGreaterThan(0);
    expect(cloud.count('settings')).toBe(1);
    // Per-device settings never go up.
    const settings = cloud.list('settings')[0].data as Record<string, unknown>;
    for (const k of ['theme', 'sound', 'runBeep', 'runVibrate']) expect(settings).not.toHaveProperty(k);
    await axeClean(page);
    await page.screenshot({ path: `${OUT}/sync-panel-synced-${theme}.png` });

    // A local change shows as pending, then "Sync now" uploads it.
    await setUnits(page, 'lb');
    await expect(page.getByText('Pending changes: 1')).toBeVisible();
    await expect(syncStatus(page)).toHaveText('Waiting for changes to upload');
    await btn(page, 'Sync now').click();
    await expect(syncStatus(page)).toHaveText('Synced just now');
    await expect(page.getByText('Pending changes: 0')).toBeVisible();
    expect((cloud.list('settings')[0].data as { units: string }).units).toBe('lb');
    await ctx.close();
  });
}

test('sync: a change syncs by itself after a quiet moment, and "Syncing…" shows while it runs', async ({ browser }) => {
  const cloud = new Cloud();
  const { ctx, page } = await newDevice(browser, cloud);
  await uploaded(page);
  const before = cloud.pushCalls;
  await setUnits(page, 'lb');
  await expect(page.getByText('Pending changes: 1')).toBeVisible();
  // Debounced, and at most once every ~30 s: it goes up without pressing anything.
  await expect.poll(() => cloud.pushCalls, { timeout: 50_000 }).toBeGreaterThan(before);
  await expect(page.getByText('Pending changes: 0')).toBeVisible();
  // While a call is in flight the status says so and the button waits.
  let release!: () => void;
  cloud.gate = new Promise<void>((r) => { release = r; });
  await setUnits(page, 'kg');
  await btn(page, 'Sync now').click();
  await expect(syncStatus(page)).toHaveText('Syncing…');
  await expect(btn(page, 'Sync now')).toBeDisabled();
  release(); cloud.gate = null;
  await expect(syncStatus(page)).toHaveText('Synced just now');
  await ctx.close();
});

test('sync: a second phone downloads the data', async ({ browser }) => {
  const cloud = new Cloud();
  const a = await newDevice(browser, cloud);
  await uploaded(a.page);
  const b = await newDevice(browser, cloud);
  await expect(btn(b.page, 'Get started')).toBeVisible();
  await btn(b.page, 'I already have an account').click();
  await signIn(b.page);
  // The phone is empty, so the data comes down without a question.
  await btn(b.page.getByRole('dialog', { name: "You're all synced up" }), 'Done').click();
  // Straight into the app, no onboarding.
  await expect(btn(b.page, 'Get started')).toHaveCount(0);
  await expect(b.page.getByRole('link', { name: /Settings/ })).toBeVisible();
  await b.page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(b.page.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible();
  await openAccount(b.page);
  await expect(syncStatus(b.page)).toContainText('Synced');
  await expect(b.page.getByText('Pending changes: 0')).toBeVisible();
  await a.ctx.close(); await b.ctx.close();
});

test('sync: signing in never falls through to set-up when the account cannot be read, and says when it is empty', async ({ browser }) => {
  const cloud = new Cloud();
  const a = await newDevice(browser, cloud);
  await uploaded(a.page);
  await a.ctx.close();

  const b = await newDevice(browser, cloud);
  let release!: () => void;
  cloud.gate = new Promise<void>((r) => { release = r; });
  await btn(b.page, 'I already have an account').click();
  await signIn(b.page);
  await expect(b.page.getByText('Getting your training…')).toBeVisible();
  await expect(btn(b.page, 'Get started')).toHaveCount(0);
  // The read is cut off by losing the connection: explained, with set-up only as a choice.
  await b.ctx.setOffline(true);
  await expect(b.page.getByText("You're offline")).toBeVisible();
  await expect(btn(b.page, 'Get started')).toHaveCount(0);
  await bothThemes(b.page, async (t) => { await axeClean(b.page); await b.page.screenshot({ path: `${OUT}/restore-offline-${t}.png` }); });
  release(); cloud.gate = null;
  await b.ctx.setOffline(false);
  await btn(b.page.getByRole('dialog', { name: "You're all synced up" }), 'Done').click();
  await expect(b.page.getByRole('link', { name: 'Plan', exact: true })).toBeVisible();
  await b.ctx.close();

  // An account with nothing in it: said before set-up, and another account can be used.
  const empty = new Cloud();
  const c = await newDevice(browser, empty);
  await btn(c.page, 'I already have an account').click();
  await signIn(c.page);
  await expect(c.page.getByText('No plan saved in this account')).toBeVisible();
  await expect(c.page.getByRole('dialog')).toHaveCount(0);
  await bothThemes(c.page, async (t) => { await axeClean(c.page); await c.page.screenshot({ path: `${OUT}/restore-empty-${t}.png` }); });
  await btn(c.page, 'Use a different account').click();
  await expect(btn(c.page, 'I already have an account')).toBeVisible();
  await onboard(c.page);
  await expect(c.page.getByRole('link', { name: 'Plan', exact: true })).toBeVisible();
  await c.ctx.close();
});

test('sync: offline saves on the phone, reconnecting uploads', async ({ browser }) => {
  const cloud = new Cloud();
  const { ctx, page } = await newDevice(browser, cloud);
  await uploaded(page);
  await page.waitForTimeout(300);
  await ctx.setOffline(true);
  await setUnits(page, 'lb');
  await expect(syncStatus(page)).toHaveText('Offline: saved on this device');
  await expect(page.getByText('Pending changes: 1')).toBeVisible();
  const calls = cloud.supabaseCalls.length;
  await btn(page, 'Sync now').click();
  await page.waitForTimeout(500);
  expect(cloud.supabaseCalls.length).toBe(calls);
  await axeClean(page);
  await page.screenshot({ path: `${OUT}/sync-offline-light.png` });
  await ctx.setOffline(false);
  await expect(syncStatus(page)).toHaveText('Synced just now', { timeout: 20_000 });
  expect((cloud.list('settings')[0].data as { units: string }).units).toBe('lb');
  await ctx.close();
});

test('sync: a server without migration 0002 says so, never loops, and recovers after the migration', async ({ browser }) => {
  const cloud = new Cloud();
  cloud.kinds = cloud.kinds.filter((k) => k !== 'cardio_cycle');
  const { ctx, page } = await newDevice(browser, cloud);
  await onboard(page);
  await idb(page, { op: 'addCardio' });
  await openAccount(page);
  await signUp(page);
  await btn(page.getByRole('dialog', { name: 'Upload your data to your account' }), 'Upload my data').click();
  const msg = 'Syncing needs a server update';
  await expect(syncStatus(page)).toHaveText(msg);
  await expect(page.getByRole('alert').filter({ hasText: msg })).toBeVisible();
  expect(cloud.count('profile')).toBe(1); // everything else still went up
  expect(cloud.count('cardio_cycle')).toBe(0);
  await bothThemes(page, async (t) => { await axeClean(page); await page.screenshot({ path: `${OUT}/sync-migration-${t}.png` }); });
  // No loop: nothing more is sent while it waits.
  const pushes = cloud.pushCalls;
  await page.waitForTimeout(6000);
  expect(cloud.pushCalls).toBe(pushes);
  // After the SQL is run, Sync now finishes the job.
  cloud.kinds.push('cardio_cycle');
  await btn(page, 'Sync now').click();
  await expect(syncStatus(page)).toHaveText('Synced just now');
  expect(cloud.count('cardio_cycle')).toBe(1);
  await ctx.close();
});

test('sync: deleting many records asks first; Restore deleted keeps the cloud copy, Confirm deletes it', async ({ browser }) => {
  const cloud = new Cloud();
  const { ctx, page } = await newDevice(browser, cloud);
  await uploaded(page, true);
  expect(cloud.count('log')).toBe(10);
  const logs = () => idb(page, { op: 'countLogs' });
  const drop = (n: number) => idb(page, { op: 'dropLogs', n });

  await drop(8);
  expect(await logs()).toBe(2);
  await page.reload();
  // Opening the app notices the deletions and asks straight away, wherever you are.
  const sheet = page.getByRole('dialog', { name: 'Delete these from your account too?' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('8 workouts');
  await expect(sheet).toContainText('Restore deleted');
  await bothThemes(page, async (t) => { await axeClean(page); await page.screenshot({ path: `${OUT}/sync-confirm-deletes-${t}.png` }); });
  // Cancel pauses everything; nothing is deleted anywhere.
  await btn(sheet, 'Cancel').click();
  await expect(syncStatus(page)).toHaveText('Paused: check the deletions first');
  expect(cloud.list('log').filter((r) => r.deleted)).toHaveLength(0);
  // Restore deleted: the cloud copy comes back onto this phone.
  await btn(page, 'Review deletions').click();
  await btn(page.getByRole('dialog', { name: 'Delete these from your account too?' }), 'Restore deleted').click();
  await expect(syncStatus(page)).toHaveText('Synced just now');
  expect(await logs()).toBe(10);
  expect(cloud.list('log').filter((r) => r.deleted)).toHaveLength(0);
  // Delete again and confirm: now the cloud copy is deleted too.
  await drop(8);
  await page.reload();
  await btn(page.getByRole('dialog', { name: 'Delete these from your account too?' }), /Confirm and delete 8/).click();
  await openAccount(page);
  await expect(syncStatus(page)).toHaveText('Synced just now');
  expect(cloud.list('log').filter((r) => r.deleted)).toHaveLength(8);
  await ctx.close();
});

test('sync: quota and a different account are explained plainly', async ({ browser }) => {
  const cloud = new Cloud();
  const { ctx, page } = await newDevice(browser, cloud);
  await uploaded(page);
  await setUnits(page, 'lb');
  cloud.reject = 'quota';
  await btn(page, 'Sync now').click();
  await expect(syncStatus(page)).toHaveText('Cloud space full');
  await expect(page.getByText(/cloud space is full/i).first()).toBeVisible();
  await bothThemes(page, async () => { await axeClean(page); });
  cloud.reject = null;
  await btn(page, 'Sync now').click();
  await expect(syncStatus(page)).toHaveText('Synced just now');

  // Sign out keeps the data and stops syncing; the same account picks up where it left off, with no first-sync sheet.
  await btn(page, 'Sign out on this device').click();
  await setUnits(page, 'kg');
  const calls = cloud.supabaseCalls.length;
  await page.waitForTimeout(500);
  expect(cloud.supabaseCalls.length).toBe(calls);
  await btn(page, 'Sign in').click();
  await signIn(page);
  await expect(syncStatus(page)).toHaveText('Synced just now');
  expect(page.getByRole('dialog')).toHaveCount(0);
  expect((cloud.list('settings')[0].data as { units: string }).units).toBe('kg');

  // Another account on this phone: don't sync, explain, offer a backup.
  await btn(page, 'Sign out on this device').click();
  cloud.userId = 'u2';
  const rest = cloud.supabaseCalls.filter((c) => c.includes('/rest/')).length;
  await btn(page, 'Sign in').click();
  await signIn(page, 'other@example.com');
  await expect(syncStatus(page)).toContainText('Paused');
  const alert = page.getByText("This phone's data belongs to another account");
  await expect(alert).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(cloud.supabaseCalls.filter((c) => c.includes('/rest/')).length).toBe(rest);
  const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, 'Export a backup').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.json$/);
  await bothThemes(page, async (t) => { await axeClean(page); await page.screenshot({ path: `${OUT}/sync-mismatch-${t}.png` }); });
  // Use this account here: confirm, then the usual first-sync preview (a merge); nothing is deleted.
  await btn(page, 'Use this account on this phone').click();
  const use = page.getByRole('dialog', { name: 'Use this account on this phone?' });
  await expect(use).toContainText('merged into this account');
  await expect(btn(use, 'Download a backup first')).toBeVisible();
  await axeClean(page);
  await btn(use, 'Continue to the preview').click();
  await finishFirstSync(page, 'Merge this phone with your account', 'Merge my data');
  await expect(syncStatus(page)).toContainText('Synced');
  await ctx.close();
});

test('sync: delete account forgets the sync state and keeps the data, with the confirmation saying so', async ({ browser }) => {
  const cloud = new Cloud();
  const { ctx, page } = await newDevice(browser, cloud);
  await uploaded(page);
  await btn(page, 'Delete account').click();
  const del = page.getByRole('dialog', { name: /Delete your account/ });
  await expect(del).toContainText('training data stored in your account');
  await expect(del).toContainText('Your training data on this phone is kept.');
  await btn(del, 'Delete my account').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await idb(page, { op: 'hasSyncState' })).toBe(0);
  await page.getByRole('link', { name: /Today/ }).click();
  await expect(page.getByRole('heading', { name: /Today|Week/ }).first()).toBeVisible();
  await ctx.close();
});

test('sync: signed out makes no Supabase requests and loads neither the SDK nor the sync code', async ({ browser }) => {
  const cloud = new Cloud();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await mockSupabase(page, cloud);
  const loaded: string[] = [];
  page.on('request', (r) => { if (/\/assets\/(sdk|runtime)-/.test(r.url())) loaded.push(r.url()); });
  await page.goto('./');
  await onboard(page);
  await page.getByRole('link', { name: /Settings/ }).click();
  await page.waitForTimeout(1500);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(500);
  expect(cloud.supabaseCalls).toEqual([]);
  expect(loaded).toEqual([]);
  await ctx.close();

  // The SDK is its own chunk: not in the main bundle and not in the precache. The sync code is a separate precached chunk.
  const dist = path.resolve('dist');
  const assets = fs.readdirSync(path.join(dist, 'assets'));
  const main = assets.find((f) => /^index-.*\.js$/.test(f))!;
  const sdk = assets.find((f) => /^sdk-.*\.js$/.test(f))!;
  const runtime = assets.find((f) => /^runtime-.*\.js$/.test(f))!;
  const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  expect(sw).not.toContain(sdk);
  expect(sw).toContain(runtime);
  const mainText = fs.readFileSync(path.join(dist, 'assets', main), 'utf8');
  expect(mainText).not.toContain('GoTrueClient');
  expect(mainText).not.toContain('PostgrestClient');
  expect(mainText).not.toContain('push_records');
});
