// Plan quality sweep, 6 days a week (see quality.sweep.ts).
import { expect, it } from 'vitest';
import { runSweep } from './quality.sweep';

it('6 days: no hard findings, every soft finding repaired or reported, recommended length covers the plan', async () => {
  await expect(runSweep(6)).toMatchFileSnapshot('__snapshots__/sweep-6d.txt');
}, 300_000);
