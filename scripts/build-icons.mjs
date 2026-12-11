// Dev script: builds the app icons in public/ from the chosen logo (design/logo/a-ring, option A "Cadence Ring").
// Usage: node scripts/build-icons.mjs   (uses CHROME_PATH or /usr/bin/google-chrome, else Playwright's Chromium)
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const src = (n) => readFileSync(new URL(`../design/logo/a-ring/${n}.svg`, import.meta.url), 'utf8');
const out = (n) => new URL(`../public/${n}`, import.meta.url);

// Adaptive favicon: the light icon, recoloured to the dark variant under prefers-color-scheme: dark.
const light = src('icon-light');
const style = '<style>@media (prefers-color-scheme:dark){rect{fill:#131311}path[stroke="#A6EBDD"]{stroke:#62C8B8}path[stroke="#B3A9EC"]{stroke:#B3A9EC}}</style>';
writeFileSync(out('icon.svg'), light.replace('>', `>${style}`));

const jobs = [
  ['icon-192.png', 'icon-light', 192],
  ['icon-512.png', 'icon-light', 512],
  ['icon-maskable-192.png', 'icon-maskable-light', 192],
  ['icon-maskable-512.png', 'icon-maskable-light', 512],
  ['apple-touch-icon.png', 'icon-maskable-light', 180], // iOS rounds the corners itself
  ['favicon-32.png', 'icon-light', 32],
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
