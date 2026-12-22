import path from 'node:path';
import { expect, test } from '@playwright/test';
import { axeClean, btn, onboard } from './helpers';

const SEED = path.resolve('e2e/seed-backup.json');
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');

// Plan settings, Split: picking Push / Legs / Pull / Upper leaves this cycle alone and the next one uses it.
test.setTimeout(45_000);

test('picks the Push / Legs / Pull / Upper split for the next cycle', async ({ page }) => {
  await page.goto('./');
  await onboard(page);
  await page.goto('./#/settings');
  await btn(page, /Backup and data/).click();
  await page.getByLabel('Import backup').setInputFiles(SEED);
  await btn(page, 'Replace everything').click();
  await expect(page.getByText('Import complete')).toBeVisible();

  await page.goto('./#/plan/settings');
  await page.getByRole('group', { name: 'Training days per week' }).getByRole('button', { name: '4', exact: true }).click();
  const split = page.getByTestId('split');
  await expect(split.getByRole('radio', { name: /Upper \/ Lower/ })).toBeChecked();
  await split.getByRole('radio', { name: /Push \/ Legs/ }).click();
  await expect(split.getByRole('radio', { name: /Push \/ Legs/ })).toBeChecked();
  await axeClean(page);
  await split.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/split-settings.png` });

  await btn(page, /End cycle early and review|See your review/).click();
  if (await btn(page, 'Review now').isVisible()) await btn(page, 'Review now').click();
  for (let i = 0; i < 3; i++) await btn(page, 'Continue').click();
  await btn(page, /^Start cycle/).click();
  await btn(page, 'Go to Today').click();
  await page.goto('./#/plan');
  for (const name of ['Day 1 · Push', 'Day 2 · Lower body', 'Day 3 · Pull', 'Day 4 · Upper body']) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await page.screenshot({ path: `${OUT}/split-plan.png`, fullPage: true });
});
