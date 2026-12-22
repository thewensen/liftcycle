// Dev script: builds the app icons in public/ from the chosen logo (design/logo/a-ring, option A "Cadence Ring").
// Usage: node scripts/build-icons.mjs   (uses CHROME_PATH or /usr/bin/google-chrome, else Playwright's Chromium)
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const src = (n) => readFileSync(new URL(`../design/logo/a-ring/${n}.svg`, import.meta.url), 'utf8');
const out = (n) => new URL(`../public/${n}`, import.meta.url);

// Every icon uses the dark variant: near-black (#111110) tile, white and grey ring, gold for the current week.
writeFileSync(out('icon.svg'), src('icon-dark'));

const jobs = [
  ['icon-192.png', 'icon-dark', 192],
  ['icon-512.png', 'icon-dark', 512],
  ['icon-maskable-192.png', 'icon-maskable-dark', 192],
  ['icon-maskable-512.png', 'icon-maskable-dark', 512],
  ['apple-touch-icon.png', 'icon-maskable-dark', 180], // iOS rounds the corners itself
  ['favicon-32.png', 'icon-dark', 32],
];

const browser = await chromium.launch(process.env.CHROME_PATH !== '' ? { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' } : {});
const page = await browser.newPage();
for (const [file, name, size] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  const svg = src(name).replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setContent(`<body style="margin:0;background:transparent">${svg}</body>`);
  writeFileSync(out(file), await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
  console.log('wrote public/' + file);
}
await browser.close();
