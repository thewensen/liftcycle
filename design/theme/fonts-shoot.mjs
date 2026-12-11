// node design/theme/fonts-shoot.mjs -> design/theme/shots/fonts/<opt>-<screen>-<theme>.png (390x844 @2x)
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url'; import path from 'node:path'; import fs from 'node:fs';
const dir = path.dirname(fileURLToPath(import.meta.url)); const out = dir + '/shots/fonts'; fs.mkdirSync(out, { recursive: true });
const opts = ['fraunces','barlow','grotesk','archivo'];
const pages = [['today','today.html'],['session','session.html'],['rest','session.html?state=rest'],['progress','progress.html']];
const css = fs.readFileSync(dir + '/fonts-opts.css', 'utf8').replace(/url\(fonts\//g, `url(file://${dir}/fonts/`);
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
for (const theme of ['light','dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
  for (const o of opts) for (const [n, p] of pages) {
    const pg = await ctx.newPage(); const q = p.includes('?') ? '&' : '?';
    await pg.goto('file://' + dir + '/' + p + q + 'theme=' + theme + '&shot');
    await pg.addStyleTag({ content: css });
    if (o !== 'fraunces') await pg.evaluate(v => document.documentElement.dataset.num = v, o);
    await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(300);
    await pg.screenshot({ path: `${out}/${o}-${n}-${theme}.png`, fullPage: n === 'progress' });
    if (await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth)) console.log('OVERFLOW', o, n, theme);
    await pg.close();
  }
}
await b.close();
