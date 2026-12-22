import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// Runs phase 2: schedule beside lifting, skip and repeat, the FitRPG run import, run progress.
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const FITRPG = path.resolve('src/data/importers/fixtures/iron-ledger-export.json');
const violations: string[] = [];

async function shot(page: Page, name: string, theme: string, fullPage = true) {
  await page.waitForTimeout(250);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  for (const v of axe.violations) violations.push(`${theme}/${name}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage });
}
const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

async function onboard(page: Page) {
  await btn(page, 'Get started').click();
  for (const g of await page.getByRole('group').all()) await g.getByRole('button', { name: 'No', exact: true }).click();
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


const WED = JSON.stringify({ app: 'Iron Ledger', exported: '2026-12-16T01:00:00.000Z', docs: {
  'runs/2026-12-16_W1S1': { date: '2026-12-16', detail: '4 × (5 run / 2 walk)', minutes: 38, dist_km: 5, updated: '2026-12-16T01:00:00.000Z' },
} });

for (const theme of ['light', 'dark'] as const) {
  test(`link to program run, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Australia/Brisbane', colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-17T07:00:00+10:00') });
    await page.goto('./');
    await onboard(page);

    // Today's run was logged and counted as week 1 run 1.
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await btn(page, 'Log a cardio session').click();
    await btn(page.getByRole('dialog'), 'Save session').click();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 2');

    // The imported Wednesday run carries no program position.
    await page.goto('./#/settings');
    await page.getByRole('button', { name: /Backup and data/ }).click();
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles({ name: 'wed.json', mimeType: 'application/json', buffer: Buffer.from(WED) });
    await page.getByRole('dialog').getByRole('button', { name: /^Import/ }).click();
    await expect(page.getByText(/^Imported/)).toBeVisible();
    await page.goto('./#/runs'); // the old Cardio route opens Plan at the Cardio section
    await expect(page).toHaveURL(/#\/plan\/cardio$/);

    // One tap links it; today's run moves on.
    const sug = page.getByTestId('link-suggestion');
    await expect(sug).toContainText('Looks like Week 1 · Run 1. Link it?');
    await expect(sug).toContainText('moves to Week 1 · Run 2');
    await sug.scrollIntoViewIfNeeded();
    await shot(page, '75-link-suggestion', theme);

    // The picker on a log (History is under Progress, Cardio): change it by hand.
    await page.getByRole('link', { name: 'Cardio history' }).click();
    await page.getByTestId('run-history').getByRole('button').nth(1).click();
    await expect(page.getByTestId('program-run-value')).toHaveText('None');
    await btn(page.getByTestId('program-run-row'), 'Link').click();
    const dlg = page.getByRole('dialog', { name: 'Link to program run' });
    await page.clock.fastForward(10_000);
    await expect(page.getByText(/^Imported 1 cardio/)).toBeHidden();
    await expect(dlg).toContainText('Taken');
    await btn(dlg, /^Week 1 · Run 1/).click();
    await expect(dlg).toContainText('will move on to the next program run');
    await shot(page, '76-link-run-sheet', theme, false);
    await page.keyboard.press('Escape');

    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await btn(sug, 'Link it').click();
    await expect(page.getByText(/^Linked to Week 1 · Run 1/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 3');
    await expect(page.getByTestId('link-suggestion')).toBeHidden();
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => { expect(violations).toEqual([]); });
