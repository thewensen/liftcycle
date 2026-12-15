import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { axeClean, btn, onboard } from './helpers';

// Quick workout (where, equipment, build, start, done) and a custom plan (customise, edit, check, save), axe clean
// in light and dark.

async function start(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await onboard(page);
  return errors;
}

for (const theme of ['light', 'dark'] as const) {
  test(`Quick workout: hotel gym, build it for me, counts as today's session (${theme})`, async ({ page }) => {
    const errors = await start(page, theme);
    await page.getByTestId('quick-workout').click();
    let dlg = page.getByRole('dialog', { name: 'Where are you training?' });
    await expect(dlg.getByRole('radio', { name: /Usual gym/ })).toHaveAttribute('aria-checked', 'true');
    await axeClean(page);
    await dlg.getByRole('radio', { name: /Pick equipment/ }).click();
    await btn(dlg, 'Next').click();

    dlg = page.getByRole('dialog', { name: 'What do you have?' });
    await btn(dlg, 'Dumbbells only').click();
    await dlg.getByLabel('Save as a location').check();
    await btn(dlg, 'Next').click();
    await expect(dlg.getByText('Give it a name')).toBeVisible();
    await axeClean(page);
    await dlg.getByLabel('Name').fill('Hotel gym');
    await btn(dlg, 'Next').click();

    dlg = page.getByRole('dialog', { name: 'How do you want to build it?' });
    await expect(dlg.getByRole('radio', { name: /Build it for me/ })).toHaveAttribute('aria-checked', 'true');
    await axeClean(page);
    await btn(dlg, 'Next').click();

    dlg = page.getByRole('dialog', { name: 'Your workout' });
    await expect(dlg.getByTestId('quick-preview').getByRole('listitem').first()).toBeVisible();
    await expect(dlg.getByText('Hotel gym')).toBeVisible();
    // The default depends on whether today is a training day; choose it explicitly.
    await btn(dlg, "Today's session").click();
    await expect(dlg.getByRole('button', { name: "Today's session" })).toHaveAttribute('aria-pressed', 'true');
    await axeClean(page);
    await btn(dlg, 'Start').click();

    await expect(page.getByText('Quick workout · Hotel gym')).toBeVisible();
    await btn(page, /Log set 1/).click();
    await btn(page, 'Finish').click();
    await btn(page.getByRole('dialog'), 'Finish session').click();
    await expect(page.getByRole('heading', { name: 'Quick workout done' })).toBeVisible();
    await expect(page.getByTestId('quick-done').getByText("Counted as today's session")).toBeVisible();
    await axeClean(page);
    await btn(page.getByTestId('quick-done'), 'An extra').click();
    await expect(page.getByTestId('quick-done').getByText('Counted as an extra')).toBeVisible();
    await btn(page, 'Done').click();
    // As an extra, today's planned session is still there to start.
    await expect(page.getByTestId('lift-card')).toBeVisible();
    await expect(page.getByText('Quick workout · extra')).toBeVisible();
    await axeClean(page);

    // The location is saved for next time.
    await page.getByTestId('quick-workout').click();
    await expect(page.getByRole('dialog', { name: 'Where are you training?' }).getByRole('radio', { name: /Hotel gym/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`Custom plan: start from the app's plan, pin a range, check and save (${theme})`, async ({ page }) => {
    const errors = await start(page, theme);
    await page.goto('./#/plan/settings');
    const card = page.getByTestId('plan-type');
    await expect(card.getByRole('button', { name: 'App-built' })).toHaveAttribute('aria-pressed', 'true');
    await axeClean(page);
    await btn(card, 'Customise this plan').click();

    await expect(page.getByTestId('custom-step-1')).toBeVisible();
    await page.getByRole('radio', { name: /Start from the app's plan/ }).click();
    await axeClean(page);
    await btn(page, 'Next').click();

    await expect(page.getByTestId('custom-step-2')).toBeVisible();
    await expect(page.getByText('Looks good so far.')).toBeVisible();
    await axeClean(page);
    const first = page.getByRole('button', { name: /Auto, the app chooses\. Edit sets and reps/ }).first();
    await first.click();
    const edit = page.getByRole('dialog');
    await btn(edit, '8–12').click();
    await btn(edit, 'More sets').click();
    await axeClean(page);
    await btn(edit, 'Done').click();
    await expect(page.getByRole('button', { name: /3 × 8–12/ }).first()).toBeVisible();
    await btn(page, 'Next: review').click();

    await expect(page.getByTestId('custom-step-3')).toBeVisible();
    await expect(page.getByText('No blockers')).toBeVisible();
    await axeClean(page);
    await btn(page, 'Save plan').click();
    const save = page.getByRole('dialog', { name: 'Start your custom plan?' });
    await axeClean(page);
    await btn(save, 'Start from this week').click();
    await expect(page.getByText('Custom plan started')).toBeVisible();

    await page.goto('./#/plan/settings');
    await expect(page.getByTestId('plan-type').getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
    // Switch back keeps the custom plan to restore.
    await btn(page.getByTestId('plan-type'), 'App-built').click();
    await btn(page.getByRole('dialog', { name: 'Switch to app-built?' }), 'Switch to app-built').click();
    await expect(page.getByText('App-built plan restored')).toBeVisible();
    await expect(btn(page.getByTestId('plan-type'), 'Restore my custom plan')).toBeVisible();
    expect(errors).toEqual([]);
  });
}
