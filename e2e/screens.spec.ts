import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
const SEED = path.resolve('e2e/seed-backup.json');
const FITRPG = path.resolve('src/data/importers/fixtures/iron-ledger-export.json');
const violations: string[] = [];

async function shot(page: Page, name: string, theme: string, fullPage = true) {
  await page.waitForTimeout(250);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  for (const v of axe.violations) violations.push(`${theme}/${name}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage });
}

const btn = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

for (const theme of ['light', 'dark'] as const) {
  test(`every screen, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('./');

    // Onboarding
    await shot(page, '01-onboarding-welcome', theme);
    await btn(page, 'Get started').click();
    for (const g of await page.getByRole('group').all()) await g.getByRole('button', { name: 'No', exact: true }).click();
    await page.getByLabel('I understand and accept').check();
    await shot(page, '02-onboarding-safety', theme);
    await btn(page, 'Continue').click();
    await page.getByRole('radio', { name: /Balanced/ }).click();
    await shot(page, '03-onboarding-goals', theme);
    await btn(page, 'Continue').click();
    await shot(page, '04-onboarding-equipment', theme);
    await expect(page.getByTestId('equipment-checklist')).toBeVisible(); // every preset shows the checklist
    // Plates: a commercial gym has 25s; a home gym starts without them, and any size can be toggled.
    const plates = page.getByTestId('plates');
    await expect(plates.getByRole('button', { name: '25 kg plates', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('radio', { name: /Home gym/ }).click();
    await expect(plates.getByRole('button', { name: '25 kg plates', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(plates.getByRole('button', { name: '20 kg plates', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await plates.getByRole('button', { name: '1.25 kg plates', exact: true }).click();
    await expect(plates.getByRole('button', { name: '1.25 kg plates', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await plates.getByRole('button', { name: /only have a few pairs/ }).click();
    await expect(page.getByTestId('plate-pairs').getByText('Enough').first()).toBeVisible();
    await plates.scrollIntoViewIfNeeded();
    await shot(page, '04c-onboarding-plates', theme, false);
    // Home gym: what's excluded is visible and can be added in one tap.
    await expect(page.getByText(/Not included: .*Machines/)).toBeVisible();
    await shot(page, '04b-onboarding-equipment-home', theme);
    await page.getByRole('button', { name: /^I have machines/ }).click();
    await expect(page.getByTestId('equipment-checklist').getByRole('button', { name: 'Leg press', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('equipment-group-upper').getByRole('button', { name: 'Chest press machine', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // Custom keeps the current ticks instead of resetting to bodyweight only.
    await page.getByRole('radio', { name: /Custom list/ }).click();
    await expect(page.getByTestId('equipment-checklist').getByRole('button', { name: 'Dumbbells', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('equipment-checklist').getByRole('button', { name: 'Leg press', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('equipment-group-free').getByRole('button', { name: 'Smith machine', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('radio', { name: /Commercial gym/ }).click();
    await expect(page.getByTestId('equipment-group-free').getByRole('button', { name: 'Smith machine', exact: true })).toHaveAttribute('aria-pressed', 'true'); // a commercial gym has everything
    await btn(page, 'Continue').click();
    await page.getByRole('radio', { name: /1–3 years/ }).click();
    await shot(page, '05-onboarding-about', theme);
    await btn(page, 'Continue').click();
    await shot(page, '06-onboarding-baseline', theme);
    await page.getByRole('radio', { name: /Import history from FitRPG/ }).click();
    await page.locator('input[type=file]').setInputFiles(FITRPG);
    await expect(page.getByTestId('il-preview')).toBeVisible();
    await expect(page.getByText(/exercises matched/)).toBeVisible();
    await expect(page.getByText(/not matched/)).toHaveCount(0); // every fixture exercise now maps
    // Weaknesses found in the history pre-select the priority muscles.
    await expect(page.getByTestId('priority-picker')).toBeVisible();
    await expect(page.getByTestId('priority-picker').locator('[aria-pressed="true"]').first()).toBeVisible();
    await shot(page, '06b-onboarding-import', theme);
    await page.getByRole('radio', { name: /I know a recent set/ }).click();
    await btn(page, 'Build my plan').click();
    await expect(page.getByRole('heading', { name: 'Your plan is ready' })).toBeVisible();
    await shot(page, '07-onboarding-plan', theme);
    await btn(page, 'Why this plan?').click();
    await expect(page.getByTestId('plan-explained')).toBeVisible();
    await expect(page.getByTestId('weekly-volume')).toBeVisible();
    await expect(page.getByTestId('weekly-volume').getByText('Priority', { exact: true }).first()).toBeVisible();
    // The long caption moved behind the (i): one line on the card, the detail in a sheet.
    await expect(page.getByTestId('weekly-volume').getByText('Outlined band is your target.')).toBeVisible();
    await page.getByRole('button', { name: 'About weekly volume' }).click();
    await expect(page.getByText('a half set counts for a muscle worked secondarily', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await shot(page, '08-onboarding-explained', theme);
    await page.getByTestId('weekly-volume').getByRole('button', { name: /^Peak/ }).click();
    await expect(page.getByTestId('weekly-volume').getByRole('button', { name: /^Peak/ })).toHaveAttribute('aria-pressed', 'true');
    await btn(page, 'Start training').click();

    // Today
    await expect(btn(page, /Start session/)).toBeEnabled();
    await shot(page, '10-today', theme);
    await page.getByRole('group', { name: 'Readiness' }).getByRole('button', { name: /Low/ }).click();
    await shot(page, '11-today-light-day', theme);

    // Session
    await btn(page, /Start session/).click();
    await expect(btn(page, /Log set 1/)).toBeVisible();
    await shot(page, '20-session', theme, false);
    // The exercise name keeps its own row: Swap and Superset sit below it and never squeeze it.
    const nameBox = (await page.getByRole('heading', { level: 2, name: 'Back Squat' }).boundingBox())!;
    const actionsBox = (await page.getByTestId('exercise-actions').boundingBox())!;
    expect(nameBox.width).toBeGreaterThan(200);
    expect(actionsBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
    // How-to: first-time prompt and (i) button open the same sheet; cues are bundled and the search link is built.
    await expect(page.getByRole('button', { name: /New exercise\. See how/ })).toBeVisible();
    await page.getByRole('button', { name: /New exercise\. See how/ }).click();
    const howto = page.getByRole('dialog');
    await expect(howto.getByRole('heading', { name: 'Set up' })).toBeVisible();
    await expect(howto.getByRole('heading', { name: 'Common mistakes' })).toBeVisible();
    await expect(howto.getByRole('link', { name: /Watch how/ })).toHaveAttribute('href', /youtube\.com\/results\?search_query=how%20to%20do%20.*%20proper%20form/);
    await shot(page, '20b-session-howto', theme, false);
    await howto.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: /^How to do / }).first().click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Set up' })).toBeVisible();
    await page.keyboard.press('Escape');
    // First encounter: "Set my starting weight" seeds the lift from the user's own set and re-prescribes it.
    await btn(page, /Set my starting weight/).click();
    await expect(page.getByRole('dialog')).toContainText('Set my starting weight');
    await shot(page, '20d-session-starting-weight', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: 'Use this starting weight' }).click();
    await expect(page.getByText(/Starting weight saved/)).toBeVisible();
    await page.getByText(/^Why /).click();
    await expect(page.getByText(/From the starting weight you set/)).toBeVisible();
    // Warm-up: general card with ticks, and ramp sets that are quick to log or skip.
    const warmCard = page.locator('details.wu-card');
    await expect(warmCard.getByRole('heading', { name: 'Warm-up' })).toBeVisible();
    await warmCard.getByRole('checkbox').first().check();
    await expect(warmCard).toContainText(/1 of \d/);
    const rampDone = page.getByRole('button', { name: /^Log warm-up set 1/ });
    if (await rampDone.count()) {
      await shot(page, '20c-session-warmup', theme, false);
      await rampDone.click();
      await expect(page.getByRole('button', { name: 'Undo warm-up set 1' })).toBeVisible();
    }
    // Plate card: only owned plates; "Can't load this?" opens the plate settings and the session can be resumed.
    const plateCard = page.getByTestId('plate-card'); // the first exercise is a back squat
    await expect(plateCard).toContainText('per side');
    await btn(plateCard, "Can't load this?").click();
    await expect(page.getByRole('heading', { name: 'Equipment and weights' })).toBeVisible();
    await expect(page.getByTestId('plates')).toBeInViewport();
    await btn(page, 'Back to settings').click();
    await page.getByRole('button', { name: /Session in progress/ }).click();
    await expect(btn(page, /Log set 1/)).toBeVisible();
    await btn(page, /Swap/).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await shot(page, '21-session-swap', theme, false);
    // Second step: scope, defaulting to today only.
    await page.getByRole('dialog').getByRole('button', { name: /^Use / }).first().click();
    await expect(page.getByRole('radio', { name: /Today only/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radio', { name: /For the rest of this cycle/ })).toHaveAttribute('aria-checked', 'false');
    await shot(page, '21b-session-swap-scope', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: 'Swap', exact: true }).click();
    await expect(page.getByText(/for today/)).toBeVisible();
    await btn(page, /Log set 1/).click();
    await expect(page.getByRole('timer')).toBeVisible();
    // The first set closes the warm-up and brings the exercise into view.
    await expect(warmCard).not.toHaveAttribute('open', '');
    await expect(page.getByRole('heading', { level: 2, name: 'Smith Machine Squat' })).toBeInViewport();
    await shot(page, '22-session-rest', theme, false);
    await btn(page, 'Skip').click();
    // Swap is hidden once a set of this exercise is logged (logged sets stay with their exercise).
    await expect(btn(page, /Log set 2/)).toBeVisible();
    await expect(btn(page, 'Swap')).toHaveCount(0);
    await btn(page, /Increase weight/).click();
    await btn(page, /Increase weight/).click();
    await btn(page, /Increase weight/).click();
    await btn(page, /Increase weight/).click();
    await btn(page, /Increase weight/).click();
    await btn(page, /Log set 2/).click();
    if (await page.getByRole('dialog').isVisible()) {
      await expect(page.locator('.toast')).toHaveCount(0); // an old message never covers the question
      await shot(page, '23-session-override', theme, false);
      await btn(page, /^Use /).click();
    }
    await page.waitForTimeout(700);
    if (await btn(page, 'Skip').isVisible()) await btn(page, 'Skip').click();
    await btn(page, /Flag pain/).click();
    await shot(page, '24-session-pain', theme, false);
    await page.keyboard.press('Escape');
    await btn(page, 'Finish').click();
    await shot(page, '25-session-finish-confirm', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: 'Finish session' }).click();
    await expect(page.getByRole('heading', { name: 'Session done' })).toBeVisible();
    // Next time's weights lead; what was missed is one line.
    const nextTime = (await page.getByRole('heading', { name: 'Next time' }).boundingBox())!;
    const missed = (await page.getByTestId('below-target').boundingBox())!;
    expect(nextTime.y).toBeLessThan(missed.y);
    await shot(page, '26-session-summary', theme);
    await btn(page, 'Done').click();
    // Today after the session: the lift card is in its done state (never "Start session" for the session just logged).
    await expect(page.getByRole('region', { name: 'Lifting, done' })).toBeVisible();
    await shot(page, '27-today-after-session', theme);

    // Load a richer history, then the tabs
    await page.goto('./#/settings');
    await expect(page.getByRole('main').getByRole('listitem').first()).toContainText('Never backed up'); // no copy yet: the backup row leads
    await shot(page, '40-settings', theme);
    await page.getByRole('button', { name: /Equipment and weights/ }).click();
    await page.getByRole('radio', { name: /Home gym/ }).click();
    await shot(page, '41-settings-equipment', theme);
    await btn(page, 'Back to settings').click();
    await page.getByRole('button', { name: /Backup and data/ }).click();
    await page.getByLabel('Import backup').setInputFiles(SEED);
    await expect(page.getByRole('dialog')).toBeVisible();
    await shot(page, '42-settings-import-preview', theme, false);
    await btn(page, 'Replace everything').click();
    await expect(page.getByText('Import complete')).toBeVisible();
    await expect(page.getByText('Import complete')).toBeHidden({ timeout: 10_000 }); // the screen remounts after an import
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles(FITRPG);
    await expect(page.getByTestId('il-preview')).toBeVisible();
    await shot(page, '43-settings-import-fitrpg', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await btn(page, 'Back to settings').click();

    await page.goto('./#/today');
    await page.reload();
    await expect(btn(page, /Start session/)).toBeVisible();
    await shot(page, '12-today-with-history', theme);
    // No % cap: the seed's lifts progress from their sets, so none needs the "outgrown" advice (unit-tested in progression).
    await expect(page.getByTestId('outgrown-hint')).toHaveCount(0);
    // Four tabs. The old Cycle and Cardio routes land on Plan.
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText([/Today/, /Plan/, /Progress/, /Settings/]);
    await page.goto('./#/cycle');
    await expect(page).toHaveURL(/#\/plan$/);
    await page.goto('./#/runs');
    await expect(page).toHaveURL(/#\/plan\/cardio$/);
    await expect(page.getByRole('heading', { name: 'Cardio', exact: true })).toBeVisible();
    await page.goto('./#/plan');
    await expect(page.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible();
    await expect(page.getByTestId('weekly-volume')).toBeVisible();
    // One week calendar and one weekly load for both tracks; the plan inputs live in Plan settings only.
    await expect(page.getByTestId('week-agenda')).toHaveCount(1);
    await expect(page.getByTestId('weekly-load')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Rebuild plan|Edit equipment|Edit schedule/ })).toHaveCount(0);
    await expect(page.getByTestId('lifting-section')).toBeVisible();
    await expect(page.getByTestId('cardio-section')).toHaveCount(0); // one track at a time
    await expect(page.getByTestId('plan-reentry')).toHaveCount(1); // the seed's last session is weeks old: next one is lighter, as on Today
    await shot(page, '30-plan', theme);
    await btn(page, 'Cardio').click();
    await expect(page).toHaveURL(/#\/plan\/cardio$/);
    await expect(page.getByTestId('cardio-section')).toBeVisible();
    await expect(page.getByTestId('lifting-section')).toHaveCount(0);
    await page.getByTestId('cardio-section').scrollIntoViewIfNeeded();
    await shot(page, '30b-plan-cardio', theme, false);
    // Plan settings, then Rebuild plan: preview diff, then confirm.
    await page.getByRole('link', { name: 'Plan settings' }).click();
    await expect(page.getByRole('heading', { name: 'Plan settings' })).toBeVisible();
    await shot(page, '32-plan-settings', theme);
    await page.getByRole('button', { name: 'Rebuild plan' }).first().click();
    await expect(page.getByTestId('rebuild-preview')).toBeVisible();
    await shot(page, '31-plan-rebuild-preview', theme, false);
    await page.getByRole('dialog').getByRole('button', { name: /^Rebuild from week \d+$/ }).click();
    await expect(page.getByText('Plan rebuilt from this week')).toBeVisible();
    await page.goto('./#/progress');
    await expect(page.getByRole('heading', { name: 'Progress' })).toBeVisible();
    await expect(btn(page, 'Strength')).toHaveAttribute('aria-pressed', 'true');
    // Ranks: ask once for the comparison group and bodyweight, then rank each lift.
    await btn(page, 'Show my ranks').click();
    await btn(page.getByRole('dialog'), 'Men').click();
    await btn(page.getByRole('dialog'), 'Save').click();
    await expect(page.getByText(/^Compared with men at \d+ kg/)).toBeVisible();
    await page.getByTestId('ranks').getByRole('button', { name: /^Bench press/ }).click();
    await expect(page.getByRole('dialog', { name: 'Bench press' })).toContainText('who compete in powerlifting');
    await shot(page, '35b-rank-detail', theme, false);
    await btn(page.getByRole('dialog'), 'Close').click();
    await shot(page, '35-progress', theme);
    await btn(page, 'Cardio').click();
    await expect(page.getByRole('heading', { name: 'No cardio logged yet' })).toBeVisible(); // no cardio imported yet at this point
    await shot(page, '36-progress-cardio', theme);

    // Review, from Plan settings
    await page.goto('./#/plan/settings');
    await btn(page, /End cycle early and review/).click();
    await btn(page, 'Review now').click();
    await expect(page.getByRole('heading', { name: 'Report card' })).toBeVisible();
    await shot(page, '50-review-report', theme);
    await btn(page, 'Continue').click();
    await shot(page, '51-review-findings', theme);
    await btn(page, 'Continue').click();
    await shot(page, '52-review-changes', theme);
    await btn(page, 'Continue').click();
    await shot(page, '53-review-confirm', theme);

    // Re-importing the same FitRPG export: the preview reports nothing to change.
    await page.goto('./#/settings');
    await page.reload(); // leave the review flow
    await page.getByRole('button', { name: /Backup and data/ }).click();
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles(FITRPG);
    await page.getByRole('dialog').getByRole('button', { name: /^Import \d+ sessions?( and \d+ cardio sessions?)?$/ }).click();
    await expect(page.getByText(/^Imported \d+ sessions?( and \d+ cardio sessions?)?$/)).toBeVisible();
    await expect(page.getByText(/^Imported/)).toBeHidden({ timeout: 10_000 });
    await page.getByLabel('Import from FitRPG / Iron Ledger').setInputFiles(FITRPG);
    await expect(page.getByTestId('il-conflicts')).toHaveText(/0 new · 0 sessions updated \/ \d+ unchanged \/ 0 skipped \(older\)/);
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Nothing new to import' })).toBeDisabled();
    await shot(page, '44-settings-reimport-fitrpg', theme, false);

    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => {
  if (violations.length) console.log(`axe violations:\n${violations.join('\n')}`);
  expect(violations).toEqual([]);
});
