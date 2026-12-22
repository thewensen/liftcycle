import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

// Cardio tab (Couch-to-5K): log Wednesday's run and Thursday's incline walk, then Saturday's week 1 run 2 on the timer.
// The browser clock is faked, so minutes pass instantly and the timestamp-based timer can be checked.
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

for (const theme of ['light', 'dark'] as const) {
  test(`runs, ${theme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-12T06:30:00+10:00') }); // Saturday morning
    await page.goto('./');
    await onboard(page);

    // Today shows the next run.
    const card = page.getByTestId('next-run-card');
    await expect(card).toContainText('Week 1 · Run 1');
    await expect(card).toContainText("38 min · 4 × (5' run + 2' walk)");

    // Plan tab, Cardio section, then log Wednesday's run after the fact.
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await btn(page, 'Cardio').click();
    await expect(page.getByRole('heading', { name: 'Cardio', exact: true })).toBeVisible();
    await shot(page, '60-runs-empty', theme);
    await btn(page, 'Log a cardio session').click();
    const form = page.getByRole('dialog');
    await expect(form.getByRole('group', { name: 'Cardio type' }).getByRole('button', { name: 'Running' })).toHaveAttribute('aria-pressed', 'true');
    await form.getByLabel('Date').fill('2026-12-09');
    await expect(form.getByRole('group', { name: 'Program week' }).getByRole('button', { name: 'Week 1' })).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByTestId('program-source')).toContainText('your own plan');
    await expect(form.getByRole('button', { name: /Duration: 38 min/ })).toBeVisible();
    await form.getByLabel('Distance (optional)').fill('4.1');
    await form.getByRole('button', { name: 'RPE 7' }).click();
    await shot(page, '61-runs-log-past', theme, false);
    await form.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(form.getByTestId('interval-editor')).toBeVisible();
    await expect(form.getByRole('button', { name: /Repeats, interval 1: 4 times/ })).toBeVisible();
    await form.getByRole('button', { name: 'Save session' }).click();
    await expect(page.getByText('Session logged')).toBeVisible();
    await expect(page.getByText('Session logged')).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('runs-week')).toContainText('1 session');
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 2');

    // Thursday's incline walk: no program or intervals, an incline instead. It never moves the program.
    await btn(page, 'Log a cardio session').click();
    await form.getByRole('group', { name: 'Cardio type' }).getByRole('button', { name: 'Incline walk' }).click();
    await expect(form.getByText('Part of Couch-to-5K')).toBeHidden();
    await form.getByLabel('Date').fill('2026-12-10');
    await form.getByLabel('Incline (optional)').fill('12');
    await form.getByLabel('Distance (optional)').fill('2.6');
    await form.getByRole('button', { name: 'RPE 5' }).click();
    await shot(page, '61b-cardio-log-walk', theme, false);
    await form.getByRole('button', { name: 'Save session' }).click();
    await expect(page.getByText('Session logged')).toBeVisible();
    await expect(page.getByText('Session logged')).toBeHidden({ timeout: 10_000 });
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 2');
    await shot(page, '62-runs-plan-cardio', theme);
    // History lives under Progress, Cardio.
    await page.getByRole('link', { name: 'Cardio history' }).click();
    const history = page.getByTestId('run-history');
    await expect(history.getByRole('listitem')).toHaveCount(2);
    await expect(history).toContainText('9 Dec 2026');
    await expect(history).toContainText('4.1 km · RPE 7');
    await expect(history.getByRole('listitem').first()).toContainText('Incline walk');
    await expect(history.getByRole('listitem').first()).toContainText('10 Dec 2026 · 12% incline');
    await shot(page, '62b-runs-history', theme);

    // Today: "Next run: Week 1 · Run 2".
    await page.getByRole('link', { name: 'Today' }).click();
    await expect(card).toContainText('Week 1 · Run 2');
    await card.scrollIntoViewIfNeeded();
    await shot(page, '63-today-next-run', theme, false);

    // The run screen, ready to go: 10 phases, 38 minutes.
    await btn(card, 'Start').click();
    await expect(page.getByTestId('run-phase')).toHaveText('Warm-up');
    await expect(page.getByTestId('phase-list').getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('group', { name: 'Run time' })).toContainText('38:00');
    await shot(page, '64-run-ready', theme);
    await btn(page, 'Change').click();
    await expect(page.getByRole('dialog', { name: 'Choose your run' })).toBeVisible();
    await shot(page, '65-run-change', theme, false);
    await btn(page.getByRole('dialog'), 'Use this run').click();

    // Start, then 6 minutes pass in one jump (as with a locked screen): first run, 4:00 left.
    await btn(page, 'Start timer').click();
    await page.clock.fastForward('06:00');
    await expect(page.getByTestId('run-phase')).toHaveText('Run');
    // The fake clock also keeps running in real time, so allow the few seconds the test itself takes.
    await expect(page.getByTestId('run-elapsed')).toHaveText(/^6:0\d$/);
    await expect(page.locator('.run-left')).toHaveText(/^(4:00|3:5\d)$/);
    await shot(page, '66-run-running', theme);

    // Pause: time stands still. A refresh keeps the run where it was.
    await btn(page, 'Pause').click();
    await expect(btn(page, 'Resume')).toBeVisible();
    const at = await page.getByTestId('run-elapsed').textContent();
    await page.clock.fastForward('05:00');
    await expect(page.getByTestId('run-elapsed')).toHaveText(at!);
    // The draft is saved asynchronously: wait until the paused state is stored, or the reload can race it.
    await expect.poll(() => page.evaluate(() => new Promise<boolean>((res) => {
      const r = indexedDB.open('liftcycle');
      r.onerror = () => res(false);
      r.onsuccess = () => {
        const g = r.result.transaction('kv').objectStore('kv').get('runDraft');
        g.onerror = () => res(false);
        g.onsuccess = () => { r.result.close(); res(g.result?.value?.clock?.pausedAt != null); };
      };
    }))).toBe(true);
    await page.reload();
    await expect(page.getByTestId('run-elapsed')).toHaveText(at!);
    await expect(btn(page, 'Resume')).toBeVisible();
    await shot(page, '67-run-paused', theme);
    await btn(page, 'About the run timer').click();
    await expect(page.getByRole('dialog')).toContainText('iPhone');
    await shot(page, '68-run-help', theme, false);
    await btn(page.getByRole('dialog'), 'Close').click();

    // Resume and run to the end (32 more minutes): the summary opens with the full 38:00.
    await btn(page, 'Resume').click();
    await page.clock.fastForward('19:00');
    await expect(page.getByTestId('run-phase')).toHaveText('Walk'); // 25:00: the third walk (24:00-26:00)
    await page.clock.fastForward('13:00');
    await page.clock.fastForward('00:02');
    await expect(page.getByRole('heading', { name: 'Run done. Nice work.' })).toBeVisible();
    await expect(page.getByTestId('run-duration')).toHaveText('38:00');
    await page.getByLabel('Distance (optional)').fill('4.3');
    await btn(page, 'RPE 6').click();
    await page.getByLabel('Notes').fill('Saturday, felt easier');
    await shot(page, '69-run-summary', theme);
    await btn(page, 'Save run').click();
    await expect(page.getByRole('heading', { name: 'Cardio', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Next run' })).toContainText('Week 1 · Run 3');
    await page.getByRole('link', { name: 'Cardio history' }).click();
    await expect(page.getByTestId('run-history').getByRole('listitem')).toHaveCount(3);

    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test.afterAll(() => {
  if (violations.length) console.log(`axe violations:\n${violations.join('\n')}`);
  expect(violations).toEqual([]);
});
