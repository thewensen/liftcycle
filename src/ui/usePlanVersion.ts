import { useSyncExternalStore } from 'react';
import { planVersion, subscribePlan } from '../data/planEvents';

/**
 * Changes whenever anything the plan is derived from is written (see `data/planEvents.ts`). Put it in the deps of
 * every effect that reads a plan selector, so the screen re-reads straight away, wherever the change came from.
 */
export const usePlanVersion = (): number => useSyncExternalStore(subscribePlan, planVersion);
