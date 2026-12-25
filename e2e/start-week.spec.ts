import path from 'node:path';
import { expect, test } from '@playwright/test';
import { axeClean, btn, onboard } from './helpers';

const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');

// Rebuild plan, Starting week: a plan rebuilt on a Friday can wait for next Monday, so this week does not look missed.
test('rebuilds the plan to start next week, then moves it back to this week', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T15:00:00'));
  await page.goto('./');
  await onboard(page);
  await page.goto('./#/plan');
  await expect(page.getByTestId('week-agenda').getByText(/^Day \d/).first()).toBeVisible();

  await page.goto('./#/plan/settings');
  await btn(page, /^Rebuild plan/).click();
  const sheet = page.getByRole('dialog', { name: 'Rebuild your plan?' });
  await btn(sheet, 'Week of Mon 28 Dec').click();
  await expect(sheet.getByTestId('rebuild-start')).toContainText('Week 1 starts Mon 28 Dec');
  await axeClean(page);
  await page.screenshot({ path: `${OUT}/start-week-rebuild.png` });
  await btn(sheet, /^Rebuild from week/).click();

  await page.goto('./#/plan');
  await expect(page.getByTestId('plan-start')).toContainText('Your lifting plan starts Mon 28 Dec');
  await expect(page.getByTestId('week-agenda').getByText(/^Day \d/)).toHaveCount(0);
  await axeClean(page);
  await page.screenshot({ path: `${OUT}/start-week-plan.png`, fullPage: true });

  await page.goto('./#/today');
  await expect(page.getByTestId('lift-card')).toContainText('Week of Mon 28 Dec');
  await expect(btn(page, 'Start early')).toBeVisible();
  await axeClean(page);
  await page.screenshot({ path: `${OUT}/start-week-today.png`, fullPage: true });

  await page.getByTestId('plan-start').getByRole('button', { name: 'Change' }).click();
  await btn(page, 'This week').click();
  await btn(page, 'Save').click();
  await expect(page.getByTestId('plan-start')).toHaveCount(0);
  await expect(btn(page, 'Start session')).toBeVisible();
});
