// node design/logo/shoot.mjs  (needs playwright-core; CHROME_PATH or /usr/bin/google-chrome)
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ deviceScaleFactor: 1 });
const jobs = [['board-options', 'options'], ['board-a-ring', 'option-a-ring'], ['board-b-arc', 'option-b-arc'], ['board-c-numeral', 'option-c-numeral']];
for (const [src, out] of jobs) {
  await p.setViewportSize({ width: 1700, height: 900 });
  await p.goto('file://' + path.join(here, src + '.html'));
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(here, '..', 'logo', out + '.png'), fullPage: true });
}
await b.close();
