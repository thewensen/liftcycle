import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// "Add to Home Screen" sheet with emulated user agents. Screenshots go to $SHOTS_DIR (default test-results/screens, gitignored).
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const UA = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
};
const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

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

for (const [name, ua] of Object.entries(UA)) {
  for (const theme of ['light', 'dark'] as const) {
    test(`add to home screen, ${name}, ${theme}`, async ({ browser }) => {
      const ctx = await browser.newContext({ userAgent: ua, hasTouch: true, isMobile: true, colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto('./');
      await expect(page.getByRole('dialog')).toHaveCount(0); // not on the first onboarding screen
      await onboard(page);
      const dialog = page.getByRole('dialog', { name: 'Add LiftCycle to your Home Screen' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('works offline');
      if (name === 'ios') await expect(dialog).toContainText('Add to Home Screen');
      else await expect(dialog).toContainText('Install app');
      await page.waitForTimeout(400);
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);
      await page.screenshot({ path: `${OUT}/a2hs-${name}-${theme}.png` });
      for (const b of await dialog.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await btn(dialog, 'Not now').click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await page.waitForTimeout(500);
      await expect(page.getByRole('dialog')).toHaveCount(0); // snoozed
      // Settings row opens it any time; Esc closes it.
      await page.getByRole('link', { name: /Settings/ }).click();
      await btn(page, /How to add to Home Screen/).click();
      await expect(page.getByRole('dialog', { name: 'Add LiftCycle to your Home Screen' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await ctx.close();
    });
  }
}

test('never nags on desktop', async ({ page }) => {
  await page.goto('./');
  await onboard(page);
  await expect(page.getByRole('heading', { name: /Today|Week/ }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
