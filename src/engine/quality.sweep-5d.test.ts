// Plan quality sweep, 5 days a week (see quality.sweep.ts).
import { expect, it } from 'vitest';
import { runSweep } from './quality.sweep';

it('5 days: no hard findings, every soft finding repaired or reported, recommended length covers the plan', async () => {
  await expect(runSweep(5)).toMatchFileSnapshot('__snapshots__/sweep-5d.txt');
}, 300_000);
