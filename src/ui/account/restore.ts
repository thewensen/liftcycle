import type { SyncUi } from '../../sync/controller';

export type RestoreView = 'loading' | 'empty' | 'offline' | 'update' | 'mismatch' | 'failed';

/**
 * What a signed-in phone with no plan shows instead of going straight to set-up. 'empty' (the account was read and
 * holds no plan) is the only answer that leads to set-up by itself: a failed read must never look like an empty account.
 * `reloading`: sync changed local data and the screens have not re-read it yet.
 */
export function restoreView(ui: SyncUi, reloading: boolean): RestoreView {
  if (!ui.online || ui.status === 'offline' || ui.previewFailed === 'offline') return 'offline';
  if (!ui.active || ui.starting || ui.running || ui.previewing || reloading) return 'loading';
  if (ui.status === 'paused-update') return 'update';
  if (ui.status === 'account-mismatch') return 'mismatch';
  if (ui.problem || ui.previewFailed || ui.preview || ui.inSession) return 'failed';
  if (ui.status === null || ui.status === 'needs-first-sync') return 'loading';
  return ui.status === 'synced' || ui.status === 'pending' ? 'empty' : 'failed';
}
