import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

export const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

export async function onboard(page: Page) {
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

export async function axeClean(page: Page) {
  await page.waitForTimeout(400); // sheet animation
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

/** Run `fn` once in the light scheme and once in dark (System theme follows the media query live). */
export async function bothThemes(page: Page, fn: (theme: 'light' | 'dark') => Promise<void>) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(150);
    await fn(theme);
  }
}

export async function openAccount(page: Page) {
  await page.getByRole('link', { name: /Settings/ }).click();
  const row = btn(page, /Account \(beta\)/);
  const heading = page.getByRole('heading', { name: 'Account (beta)' });
  await expect(row.or(heading)).toBeVisible();
  if (await row.isVisible()) await row.click();
  await expect(page.getByRole('heading', { name: 'Account (beta)' })).toBeVisible();
}

/** Create an account from Settings, Account (beta). Leaves the first-sync sheet open. */
export async function signUp(page: Page, email = 'lifter@example.com') {
  await btn(page, 'Create account').click();
  const d = page.getByRole('dialog', { name: 'Create account' });
  await d.getByLabel('Email').fill(email);
  await d.getByLabel('Password', { exact: true }).fill('longenough1');
  await d.getByLabel(/I understand this/).check();
  await btn(d, 'Create account').click();
}

export async function signIn(page: Page, email = 'lifter@example.com') {
  const d = page.getByRole('dialog', { name: 'Sign in' });
  await d.getByLabel('Email').fill(email);
  await d.getByLabel('Password', { exact: true }).fill('rightpassword');
  await btn(d, 'Sign in').click();
}

/** Accept the first-sync sheet, close the success sheet. */
export async function finishFirstSync(page: Page, title: string, action: string) {
  const sheet = page.getByRole('dialog', { name: title });
  await expect(sheet).toBeVisible();
  await btn(sheet, action).click();
  await btn(page.getByRole('dialog', { name: "You're all synced up" }), 'Done').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export const syncStatus = (page: Page) => page.locator('p[role="status"]').filter({ has: page.locator('b') }).first();
