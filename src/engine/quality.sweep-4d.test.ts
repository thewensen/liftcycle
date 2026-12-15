// Plan quality sweep, 4 days a week (see quality.sweep.ts).
import { expect, it } from 'vitest';
import { runSweep } from './quality.sweep';

it('4 days: no hard findings, every soft finding repaired or reported, recommended length covers the plan', async () => {
  await expect(runSweep(4)).toMatchFileSnapshot('__snapshots__/sweep-4d.txt');
}, 300_000);
