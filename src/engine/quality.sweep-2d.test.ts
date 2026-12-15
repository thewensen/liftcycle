// Plan quality sweep, 2 days a week (see quality.sweep.ts).
import { expect, it } from 'vitest';
import { runSweep } from './quality.sweep';

it('2 days: no hard findings, every soft finding repaired or reported, recommended length covers the plan', async () => {
  await expect(runSweep(2)).toMatchFileSnapshot('__snapshots__/sweep-2d.txt');
}, 300_000);
