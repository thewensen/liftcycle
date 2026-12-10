import { describe, expect, it } from 'vitest';
import { rootOf, withSwap } from './draft';

describe('session swaps', () => {
  it('chained same-day swaps A -> B -> C store the final mapping A -> C', () => {
    let d = withSwap({}, rootOf({}, 'bench'), 'db_bench', 'today');
    expect(d).toEqual({ swapsToday: { bench: 'db_bench' }, swapsCycle: {} });
    d = withSwap(d, rootOf(d, 'db_bench'), 'incline_db', 'today');
    expect(d).toEqual({ swapsToday: { bench: 'incline_db' }, swapsCycle: {} });
  });
  it('moving a chain to the cycle scope keeps one mapping, keyed on the planned exercise', () => {
    let d = withSwap({}, 'bench', 'db_bench', 'today');
    d = withSwap(d, rootOf(d, 'db_bench'), 'incline_db', 'cycle');
    expect(d).toEqual({ swapsToday: {}, swapsCycle: { bench: 'incline_db' } });
  });
  it('swapping back to the planned exercise clears the mapping', () => {
    const d = withSwap({ swapsToday: { bench: 'db_bench' } }, rootOf({ swapsToday: { bench: 'db_bench' } }, 'db_bench'), 'bench', 'today');
    expect(d).toEqual({ swapsToday: {}, swapsCycle: {} });
  });
});
