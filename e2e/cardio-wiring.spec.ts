import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// Cardio wiring: the Cardio section of Plan prescribes from the cardio engine. A Couch-to-5K user with week 1 runs 1 and 2
// logged sees Week 1 · Run 3; then sets up a cycling base block, moves a session on the shared calendar, starts it
// on the timer, previews a rebuild, sets a weekly time budget (accessories trimmed) and goes back to Couch-to-5K
// at the same run.
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens');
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

async function logProgramRun(page: Page, day: string) {
  await btn(page, 'Log a cardio session').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Date').fill(day);
  await form.getByRole('button', { name: 'RPE 5' }).click();
  await form.getByRole('button', { name: 'Save session' }).click();
  await expect(page.getByText('Session logged')).toBeVisible();
  await expect(page.getByText('Session logged')).toBeHidden({ timeout: 10_000 });
}

for (const theme of ['light', 'dark'] as const) {
  test(`cardio wiring, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Australia/Brisbane', colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-11T07:00:00+10:00') }); // a Friday
    await page.goto('./');
    await onboard(page);

    // Couch-to-5K: week 1 runs 1 and 2 logged, so the prescription is Week 1 · Run 3, with its phases, effort and reasons.
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await logProgramRun(page, '2026-12-09');
    await logProgramRun(page, '2026-12-10');
    const hero = page.getByRole('region', { name: 'Next run' });
    await expect(hero).toContainText('Week 1 · Run 3');
    await expect(hero.getByTestId('rx-target')).toContainText('Target RPE 5');
    await expect(hero.getByTestId('rx-phases').getByRole('listitem')).toHaveCount(3);
    await shot(page, '77-cardio-this-week-c25k', theme);

    // Program setup lives in Plan settings: incline walk and cycling only for a base; preview shows the plan, the notes and that C25K is kept.
    await page.getByRole('link', { name: 'Plan settings' }).click();
    await btn(page, 'Change program').click();
    const setup = page.getByRole('dialog', { name: 'Change cardio program' });
    await setup.getByRole('radio', { name: /Build a base/ }).click();
    await setup.getByRole('group', { name: 'Cardio type' }).getByRole('button', { name: 'Cycling' }).click();
    await btn(setup.getByRole('group', { name: 'Sessions a week' }), '2 sessions a week').click();
    await shot(page, '78-cardio-setup', theme, false);
    await btn(setup, 'Preview plan').click();
    const pv = page.getByTestId('cardio-setup-preview');
    await expect(pv).toContainText('Build a base · Cycling');
    await expect(pv).toContainText('Couch-to-5K place is kept');
    await expect(pv).toContainText('Steady ride');
    await shot(page, '79-cardio-setup-preview', theme, false);
    await btn(page.getByRole('dialog'), 'Start this plan').click();
    await expect(page.getByText('New cardio plan saved')).toBeVisible();
    await expect(page.getByText('New cardio plan saved')).toBeHidden({ timeout: 10_000 });
    await btn(page, 'Back to plan').click();

    const next = page.getByRole('region', { name: 'Next session' });
    await expect(next).toContainText('Week 1 · Steady ride');
    await expect(next.getByTestId('rx-target')).toContainText('Target RPE 4');
    await shot(page, '80-cardio-this-week-base', theme);

    // Shared calendar: tap a session, move it to a free day; the choice is remembered.
    const agenda = page.getByTestId('week-agenda');
    await agenda.getByRole('button', { name: /Ride · Week 1/ }).first().click();
    const move = page.getByRole('dialog', { name: /^Move Week 1/ });
    await shot(page, '81-cardio-move-session', theme, false);
    const free = move.getByRole('group', { name: 'Move to' }).locator('button:not([disabled])[aria-pressed="false"]').first();
    const to = ((await free.textContent()) ?? '').slice(0, 3);
    await free.click();
    await expect(page.getByText(/^Moved to /)).toBeVisible();
    await expect(page.getByText(/^Moved to /)).toBeHidden({ timeout: 10_000 });
    await expect(agenda.getByTestId(`agenda-${to.toLowerCase()}`)).toContainText('Ride · Week 1');
    await expect(page.getByTestId('weekly-load')).toBeVisible();
    await agenda.scrollIntoViewIfNeeded();
    await shot(page, '82-cardio-calendar', theme);

    // The timer runs any structured session: a ride with its own phase names.
    await btn(next, 'Start session').click();
    await expect(page.getByTestId('run-target')).toContainText('RPE 4');
    await expect(page.getByTestId('run-phase')).toHaveText('Ride');
    await expect(page.getByText("30' ride")).toBeVisible();
    await shot(page, '83-cardio-timer-ride', theme);
    await btn(page, 'Cancel').click();

    // Rebuild cardio plan (Plan settings): preview first, logs kept.
    await page.getByRole('link', { name: 'Plan settings' }).click();
    await btn(page, 'Rebuild cardio plan').click();
    await expect(page.getByTestId('cardio-setup-preview')).toContainText('Sessions you\'ve logged stay');
    await shot(page, '84-cardio-rebuild-preview', theme, false);
    await btn(page.getByRole('dialog'), 'Cancel').click();

    // Plan settings: a weekly time budget with trimming on; Today shows the trims with reasons.
    const budget = page.getByTestId('time-budget');
    await budget.getByLabel('Weekly time budget in minutes').fill('90');
    await budget.getByLabel('Weekly time budget in minutes').press('Enter');
    await expect(page.getByText('Weekly time budget: 90 min')).toBeVisible();
    await expect(page.getByText('Weekly time budget: 90 min')).toBeHidden({ timeout: 10_000 });
    await expect(budget.getByLabel('Trim accessories if over budget')).toBeChecked();
    await budget.scrollIntoViewIfNeeded();
    await shot(page, '85-settings-time-budget', theme, false);
    await page.getByRole('button', { name: 'Back to plan' }).click();
    await page.getByRole('link', { name: 'Today' }).click();
    await expect(page.getByTestId('trim-notice')).toContainText('Main lifts are kept');
    await expect(page.getByTestId('week-strip')).toBeVisible();
    await shot(page, '86-today-week-and-trims', theme);
    await page.getByTestId('week-strip').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(page, '86b-today-week-strip', theme, false);

    // Plan tab: the same week, once.
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await expect(page.getByTestId('week-agenda')).toContainText('Ride · Week 1');
    await expect(page.getByTestId('week-agenda')).toHaveCount(1);
    await page.getByTestId('week-agenda').scrollIntoViewIfNeeded();
    await shot(page, '87-plan-calendar', theme, false);

    // Back to Couch-to-5K: same run as before.
    await page.getByRole('link', { name: 'Plan settings' }).click();
    await btn(page, 'Change program').click();
    await page.getByRole('dialog').getByRole('radio', { name: /Couch to 5K/ }).click();
    await btn(page.getByRole('dialog'), 'Preview plan').click();
    await expect(page.getByTestId('cardio-setup-preview')).toContainText('You stay at Week 1 · Run 3');
    await btn(page.getByRole('dialog'), 'Back to Couch-to-5K').click();
    await btn(page, 'Back to plan').click();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 3');

    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => { expect(violations).toEqual([]); });
