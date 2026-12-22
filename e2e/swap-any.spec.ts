import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// Swap sheet: "Choose any exercise" (search, filters), equipment mismatch explained, scope, volume note.
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const violations: string[] = [];

async function shot(page: Page, name: string, theme: string) {
  await page.waitForTimeout(250);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  for (const v of axe.violations) violations.push(`${theme}/${name}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage: false });
}
const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

async function onboard(page: Page) {
  await btn(page, 'Get started').click();
  for (const g of await page.getByRole('group').all()) await g.getByRole('button', { name: 'No', exact: true }).click();
  await page.getByLabel('I understand and accept').check();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /Balanced/ }).click();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /Home gym/ }).click(); // no Smith machine
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /1–3 years/ }).click();
  await btn(page, 'Continue').click();
  await page.getByRole('radio', { name: /I know a recent set/ }).click();
  await btn(page, 'Build my plan').click();
  await btn(page, 'Why this plan?').click();
  await btn(page, 'Start training').click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`swap for any exercise, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Australia/Brisbane', colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('./');
    await onboard(page);
    await btn(page, /Start session/).click();
    await expect(btn(page, /Log set 1/)).toBeVisible();
    await btn(page, /Swap/).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByRole('heading', { name: 'Choose any exercise' })).toBeVisible();
    await expect(dlg.getByText(/^1\d\d exercises$/)).toBeVisible(); // the whole library, less the exercises already in the session

    // Search and filter, with 44 px targets.
    await dlg.getByLabel('Search').fill('smith');
    await expect(dlg.getByRole('list', { name: 'All exercises' }).getByRole('listitem').first()).toContainText('Smith');
    // Measure once the sheet has stopped sliding: mid-slide, a 44 px box can read 43.9999.
    await dlg.evaluate((el) => Promise.all(el.getAnimations().map((an) => an.finished)));
    const use = dlg.getByRole('button', { name: /^Use Smith/ }).first();
    expect((await use.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await dlg.getByLabel('Muscle').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await dlg.getByLabel('Muscle').selectOption('glutes');
    await expect(dlg.getByText(/Needs: Smith machine\. You haven't added it/).first()).toBeVisible();
    await shot(page, '21c-swap-any', theme);
    await dlg.getByLabel('Muscle').selectOption('');
    await dlg.getByLabel('Search').fill('zzzz');
    await expect(dlg.getByText(/Nothing matches/)).toBeVisible();
    await dlg.getByLabel('Search').fill('smith');

    // Mismatch: explained, "I have this" adds it, otherwise "Use anyway".
    await dlg.getByRole('button', { name: /^Use Smith/ }).first().click();
    await expect(dlg.getByText(/Needs: Smith machine\. You haven't added it/)).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Use anyway' })).toBeVisible();
    await shot(page, '21d-swap-mismatch', theme);
    await btn(dlg, 'I have this').click();
    await expect(dlg.getByText(/You haven't added it/)).toHaveCount(0);
    await expect(btn(dlg, 'Swap')).toBeVisible();
    await btn(dlg, 'Swap').click();
    await expect(page.getByText(/Swapped to Smith/)).toBeVisible();
    await expect(page.getByText('New exercise.', { exact: false })).toBeVisible();
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => {
  expect(violations, violations.join('\n')).toEqual([]);
});
