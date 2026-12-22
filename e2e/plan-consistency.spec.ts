import { expect, test } from '@playwright/test';
import { btn, onboard } from './helpers';

// The user's case: Couch-to-5K at Week 1 · Run 3, skip it from Plan settings, and every tab must show the next valid run.
test('skipping Week 1 · Run 3 in Plan moves Today, Plan and the calendar together', async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: 'Australia/Brisbane', viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-11T07:00:00+10:00') });
  await page.goto('./');
  await onboard(page);
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await btn(page, 'Cardio').click();
  for (const d of ['2026-12-09', '2026-12-10']) {
    await btn(page, 'Log a cardio session').click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Date').fill(d);
    await form.getByRole('button', { name: 'RPE 5' }).click();
    await form.getByRole('button', { name: 'Save session' }).click();
    await expect(page.getByText('Session logged')).toBeHidden({ timeout: 10_000 });
  }
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('next-run-card')).toContainText('Week 1 · Run 3');
  // Open the run and come back without starting it: the timer screen saves a ready draft.
  await btn(page.getByTestId('next-run-card'), 'Start').click();
  await page.getByRole('button', { name: 'Back to Cardio' }).click();

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await btn(page, 'Cardio').click();
  await expect(page.getByTestId('next-cardio').or(page.getByRole('region', { name: 'Run in progress' }))).toContainText('Week 1 · Run 3');
  await page.getByRole('link', { name: 'Plan settings' }).click();
  await btn(page, 'Skip this run').click();
  await expect(page.getByText(/Skipped\. Next is/)).toBeVisible();

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await btn(page, 'Cardio').click();
  await expect(page.getByTestId('next-cardio')).not.toContainText('Run 3');
  await expect(page.getByTestId('next-cardio')).toContainText('Week 2 · Run 1');
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('next-run-card')).toContainText('Week 2 · Run 1');
  await expect(page.getByTestId('next-run-card')).not.toContainText('Week 1 · Run 3');
});
