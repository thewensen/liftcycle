// node design/theme/shoot.mjs  -> design/theme/shots/*.png (390x844 @2x). Uses the repo's Playwright.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url'; import path from 'node:path'; import fs from 'node:fs';
const dir = path.dirname(fileURLToPath(import.meta.url)); fs.mkdirSync(dir + '/shots', { recursive: true });
const pages = [['today','today.html'],['session','session.html'],['session-rest','session.html?state=rest'],['session-swap','session.html?state=sheet'],['cycle','cycle.html'],['progress','progress.html'],['kit','components.html']];
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined }); 
for (const theme of ['light','dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
  for (const [n, p] of pages) {
    const pg = await ctx.newPage(); const q = p.includes('?') ? '&' : '?';
    await pg.goto('file://' + dir + '/' + p + q + 'theme=' + theme + '&shot');
    await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(300);
    await pg.screenshot({ path: `${dir}/shots/${n}-${theme}.png`, fullPage: n === 'kit' || n === 'progress' });
    const ov = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (ov) console.log('HORIZONTAL OVERFLOW', n, theme);
    await pg.close();
  }
}
await b.close();
