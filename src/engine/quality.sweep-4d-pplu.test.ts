// Plan quality sweep for the Push / Legs / Pull / Upper split (see quality.sweep.ts).
import { expect, it } from 'vitest';
import { runSweep } from './quality.sweep';

it('Push / Legs / Pull / Upper: no hard findings, every soft finding repaired or reported', async () => {
  await expect(runSweep(4, 'pplu')).toMatchFileSnapshot('__snapshots__/sweep-4d-pplu.txt');
}, 300_000);
