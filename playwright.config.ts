import { defineConfig } from '@playwright/test';

// a11y and visual QA (spec P2-15): every screen at 390x844, light and dark, checked with axe.
// Uses an installed Chrome (CHROME_PATH or /usr/bin/google-chrome) or Playwright's own Chromium.
// E2E_PORT lets several checkouts (git worktrees) run the suite at once without reusing each other's server.
const PORT = Number(process.env.E2E_PORT ?? 4173);
const ACCOUNT_ENV = 'VITE_SUPABASE_URL=https://e2eproject.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_e2eonlyfakekey000000';

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}/liftcycle/`,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    launchOptions: process.env.CHROME_PATH !== '' ? { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' } : {},
  },
  // The build gets fake public Account values so the Account UI is on; account.spec.ts answers that origin with mocks.
  webServer: { command: `${ACCOUNT_ENV} npm run build && npx vite preview --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/liftcycle/`, reuseExistingServer: true, timeout: 120_000 },
});
