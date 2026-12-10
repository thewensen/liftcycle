import { defineConfig } from '@playwright/test';

// a11y and visual QA (spec P2-15): every screen at 390x844, light and dark, checked with axe.
// Uses an installed Chrome (CHROME_PATH or /usr/bin/google-chrome) or Playwright's own Chromium.
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/liftcycle/',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    launchOptions: process.env.CHROME_PATH !== '' ? { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' } : {},
  },
  webServer: { command: 'npm run build && npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/liftcycle/', reuseExistingServer: true, timeout: 120_000 },
});
