# LiftCycle

An installable, offline-first strength-training web app. It plans your training in cycles (mesocycles), sets the target weight, reps and effort for every session, and at the end of each cycle plans the next one from your goals and weak points.

- **Goal-driven:** mix hypertrophy, strength, general fitness and fat-loss support. The model (beginner linear progression, undulating, or strength blocks), rep ranges, volume and the review all follow your goal weights.
- **Beginner track:** simple linear progression; each lift graduates to the main model when its progress slows.
- **Autoregulation:** reps-in-reserve (RIR) feedback adjusts sets during a session, with missed-rep resets, pain flags and deloads.
- **End-of-cycle review:** volume per muscle group, strength ratios, stalls and adherence, ranked by your goals, with an explained plan for the next cycle.
- **Private:** no account and no server. Data lives in your browser (IndexedDB). Export and import a JSON backup to keep it safe or move devices.
- Australian defaults: kg, en-AU dates.

> LiftCycle provides general fitness information, not medical advice. Train at your own risk and stop any exercise that causes pain.

## Importing your FitRPG (Iron Ledger) history

1. Open FitRPG and sign in, so your latest sessions sync.
2. Go to **Settings → Your data → Export my data**. FitRPG downloads `iron-ledger-YYYY-MM-DD.json`
   (`{ "app": "Iron Ledger", "exported": …, "docs": { … } }`).
3. In LiftCycle, either pick **Import history from FitRPG** on the onboarding "Your starting point" step
   (skips baseline testing), or go to **Settings → Backup and data → Import from FitRPG / Iron Ledger**.
4. Check the preview (sessions, date range, matched and unmatched exercises), then confirm. History is
   merged into what you already have; nothing is replaced, and importing the same file twice adds nothing.

If the export button isn't available (for example an older FitRPG build), open FitRPG in a desktop
browser while signed in, open the developer console on that page and run:

```js
const s = await import('./js/store.js');
const j = await s.exportAll();
const a = Object.assign(document.createElement('a'), {
  href: URL.createObjectURL(new Blob([JSON.stringify(j)], { type: 'application/json' })),
  download: 'iron-ledger-export.json',
});
a.click();
```

What is imported: lifting sessions (`sessions/<date>_<name>`) with each set's weight, reps and RIR (or
RPE, converted as RIR = 10 − RPE). Runs, cardio and skipped exercises are left out. Exercises without a
LiftCycle equivalent are listed in the preview and not imported. Lift states and estimated maxes are
rebuilt by replaying the history through the normal progression rules, so the safety caps apply.

## Development

Requires Node 22+.

```sh
npm install
npm run dev        # dev server at http://localhost:5173/liftcycle/
npm test           # unit tests (Vitest)
npm run typecheck
npm run build      # typecheck + production build to dist/
npm run preview    # serve the production build (service worker active)
```

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds and deploys `dist/` to GitHub Pages at `https://<owner>.github.io/liftcycle/`. Enable Pages once in the repo settings with **Source: GitHub Actions**.

## Structure

| Path | Purpose |
|---|---|
| `src/engine/` | Pure TypeScript periodisation engine (no DOM, storage or network). All training logic lives here. |
| `src/data/` | Dexie/IndexedDB storage, backup format and merge, app services that connect engine and storage. |
| `src/ui/` | React screens: onboarding, today, session, review, progress, data. |
| `public/` | PWA icons. |

The product and training-science rationale (with sources and evidence-quality flags) is in the planning document that this MVP implements: goal blend table, novice track, progression, autoregulation, deloads, weakness detection and next-cycle generation.
