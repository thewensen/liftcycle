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

for (const theme of ['light', 'dark'] as const) {
  test(`runs phase 2, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Australia/Brisbane', colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-16T07:00:00+10:00') }); // a Wednesday
    await page.goto('./');
    await onboard(page);

    // Today: the next-run card follows the schedule.
    await expect(page.getByTestId('next-run-when')).toContainText('Next run ·');

    // Plan settings: the one cardio schedule card, then edit it. The sheet has no lifting days.
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await page.getByRole('link', { name: 'Plan settings' }).click();
    const card = page.getByTestId('run-schedule');
    await expect(card).toContainText('3 runs a week');
    await expect(page.getByRole('button', { name: /Edit schedule/ })).toHaveCount(0);
    await btn(card, 'Edit cardio schedule').click();
    const dlg = page.getByRole('dialog', { name: 'Cardio schedule' });
    await expect(dlg.getByTestId('lift-days-note')).toBeVisible();
    await expect(dlg.getByRole('group', { name: 'Lifting days' })).toHaveCount(0);
    for (const d of ['Tue', 'Thu', 'Sat']) await btn(dlg.getByRole('group', { name: 'Cardio days' }), d).click();
    await expect(dlg.getByTestId('run-days-summary')).toContainText('Running Tue, Thu, Sat');
    await shot(page, '70-run-schedule-sheet', theme, false);
    await btn(dlg, 'Save schedule').click();
    await expect(page.getByText('Cardio schedule saved')).toBeVisible();
    await expect(card.getByTestId('schedule-summary')).toHaveText('3 runs a week · Tue, Thu, Sat');
    await expect(card).toContainText('Next planned: Thu 17 Dec');
    await card.scrollIntoViewIfNeeded();
    await shot(page, '71-runs-schedule', theme);

    // Lifting days are set here too (Plan settings), once.
    await expect(page.getByTestId('lift-days').getByRole('group', { name: 'Lifting days' })).toBeVisible();

    // Skip, undo-able; then repeat.
    await btn(card, 'Skip this run').click();
    await expect(page.getByText(/^Skipped\. Next is Week 1 · Run 2\./)).toBeVisible();
    await btn(page, 'Undo').click();
    await btn(page, 'Back to plan').click();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 1');
    await page.getByRole('link', { name: 'Plan settings' }).click();
    await btn(card, 'Skip this run').click();
    await btn(card, /^Repeat week 1$/).click();
    await btn(page, 'Back to plan').click();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 1');

    // Program weeks name their source (weeks 2-9: the NHS plan).
    await btn(page, 'Log a cardio session').click();
    const form = page.getByRole('dialog');
    await form.getByRole('group', { name: 'Program week' }).getByRole('button', { name: 'Week 6' }).click();
    await expect(form.getByTestId('program-source')).toContainText('NHS Couch to 5K');
    await form.getByRole('group', { name: 'Program week' }).getByRole('button', { name: 'Week 3' }).click();
    await expect(form.getByTestId('program-source')).toContainText('NHS Couch to 5K');
    await shot(page, '72-run-program-source', theme, false);
    await page.keyboard.press('Escape');

    // Plan: this week's runs beside the lifting sessions, on the one calendar.
    const agenda = page.getByTestId('week-agenda');
    await expect(agenda).toBeVisible();
    await expect(agenda.getByTestId('agenda-thu')).toContainText('Run · Week 1 · Run 1');
    await expect(agenda.getByTestId('agenda-wed')).toContainText('Day');
    await agenda.scrollIntoViewIfNeeded();
    await shot(page, '73-plan-week-agenda', theme);

    // FitRPG import: runs are counted in the preview, incline walks beside them, and everything is imported once.
    await page.goto('./#/settings');
    await page.getByRole('button', { name: /Backup and data/ }).click();
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles(FITRPG);
    await expect(page.getByTestId('il-runs')).toContainText('2 · 7.3 km');
    await expect(page.getByTestId('il-other-cardio')).toContainText('7 · 70 min');
    await shot(page, '74-import-fitrpg-runs', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: /^Import \d+ sessions? and 9 cardio sessions$/ }).click();
    await expect(page.getByText(/^Imported \d+ sessions? and 9 cardio sessions$/)).toBeVisible();
    await expect(page.getByText(/^Imported/)).toBeHidden({ timeout: 10_000 });
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles(FITRPG);
    await expect(page.getByTestId('il-run-conflicts')).toHaveText('Cardio: 0 new · 0 updated / 9 unchanged / 0 skipped (older)');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    // Progress: cardio section, kept apart from the lifting charts. Incline walks never count as the longest run.
    await page.goto('./#/progress/cardio');
    const prog = page.getByTestId('run-progress');
    await expect(prog).toBeVisible();
    await expect(prog.getByTestId('run-longest')).toHaveText('25 min');
    await expect(prog.getByTestId('c25k-progress')).toContainText('0 of 9 weeks done');
    await prog.scrollIntoViewIfNeeded();
    await shot(page, '75-progress-runs', theme);
    await btn(prog, 'Show as table').click();
    await expect(prog.getByRole('table')).toBeVisible();

    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => {
  if (violations.length) console.log(`axe violations:\n${violations.join('\n')}`);
});
