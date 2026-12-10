# LiftCycle

An installable, offline-first strength-training web app. It plans your training in cycles (mesocycles), sets the target weight, reps and effort for every session, and at the end of each cycle plans the next one from your goals and weak points.

- **Goal-driven:** mix hypertrophy, strength, general fitness and fat-loss support. The model (beginner linear progression, undulating, or strength blocks), rep ranges, volume and the review all follow your goal weights.
- **Beginner track:** simple linear progression; each lift graduates to the main model when its progress slows.
- **Autoregulation:** reps-in-reserve (RIR) feedback adjusts sets during a session, with missed-rep resets, pain flags and deloads.
- **End-of-cycle review:** volume per muscle group, strength ratios, stalls and adherence, ranked by your goals, with an explained plan for the next cycle.
- **Private:** no account and no server. Data lives in your browser (IndexedDB). Export and import a JSON backup to keep it safe or move devices.
- Australian defaults: kg, en-AU dates.

> LiftCycle provides general fitness information, not medical advice. Train at your own risk and stop any exercise that causes pain.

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
