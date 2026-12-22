import type { Tab } from './TabBar';

/** Hash routes for the places other screens link to. */
export const PLAN_HASH = '#/plan';
export const PLAN_SETTINGS_HASH = '#/plan/settings';

const TABS: Tab[] = ['today', 'plan', 'progress', 'settings'];
export interface Route { tab: Tab; sub?: string }

/**
 * `#/<tab>[/<sub>]`. The old Cycle and Cardio routes land on Plan so bookmarks keep working: `#/cycle` is Plan,
 * `#/cycle/settings` is Plan settings and `#/runs` is Plan with Cardio selected. They are rewritten to the new route in place.
 */
export function parseRoute(hash: string): Route {
  const [seg, sub] = hash.replace(/^#\/?/, '').split('/');
  if (seg === 'cycle') return { tab: 'plan', sub: sub === 'settings' ? 'settings' : undefined };
  if (seg === 'runs') return { tab: 'plan', sub: 'cardio' };
  return TABS.includes(seg as Tab) ? { tab: seg as Tab, sub: sub || undefined } : { tab: 'today' };
}
