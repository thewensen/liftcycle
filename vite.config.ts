import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// With accounts configured, let the page talk to that one Supabase origin and nothing else.
function supabaseCsp(env: Record<string, string>): Plugin {
  return {
    name: 'supabase-csp',
    transformIndexHtml: (html) => {
      // Same rule as src/account/config.ts: both values present and an https URL, else accounts are off.
      if (!env.VITE_SUPABASE_URL?.trim() || !env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()) return html;
      try {
        const u = new URL(env.VITE_SUPABASE_URL.trim());
        return u.protocol === 'https:' ? html.replace("connect-src 'self'", `connect-src 'self' ${u.origin}`) : html;
      } catch { return html; }
    },
  };
}

// Served from GitHub Pages at https://<owner>.github.io/liftcycle/
export default defineConfig(({ mode }) => ({
  base: '/liftcycle/',
  plugins: [
    react(),
    supabaseCsp(loadEnv(mode, '.', 'VITE_')),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'],
      manifest: {
        name: 'LiftCycle',
        short_name: 'LiftCycle',
        description: 'Goal-driven periodised strength training that works offline.',
        lang: 'en-AU',
        start_url: '/liftcycle/',
        scope: '/liftcycle/',
        display: 'standalone',
        background_color: '#111110',
        theme_color: '#F6F6F5',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        // The Supabase SDK chunk is only for people who use Account: it stays out of the precache and is cached the
        // first time it is used. API calls to Supabase are never cached.
        globIgnores: ['**/sdk-*.js'],
        runtimeCaching: [{ urlPattern: ({ url }) => url.origin === self.location.origin && /\/assets\/sdk-[^/]+\.js$/.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'account-sdk' } }],
        navigateFallback: '/liftcycle/index.html',
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // CI runners are slower than local machines; the plan sweeps need more than the 5 s default.
    testTimeout: 30000,
  },
}));
