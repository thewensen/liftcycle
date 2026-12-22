import { describe, expect, it } from 'vitest';
import { createSyncController } from '../../sync/controller';
import type { SyncUi } from '../../sync/controller';
import type { FirstSyncPreview } from '../../sync/index';
import { restoreView } from './restore';

const idle = createSyncController({ open: async () => null }).getState();
const ui = (p: Partial<SyncUi>): SyncUi => ({ ...idle, active: true, ...p });

describe('restoreView: a signed-in phone with no plan', () => {
  it('waits while the account is being read or downloaded', () => {
    expect(restoreView(idle, false)).toBe('loading');
    expect(restoreView(ui({ starting: true }), false)).toBe('loading');
    expect(restoreView(ui({ running: true }), false)).toBe('loading');
    expect(restoreView(ui({ status: 'needs-first-sync', previewing: true }), false)).toBe('loading');
    expect(restoreView(ui({ status: 'needs-first-sync' }), false)).toBe('loading');
  });
  it('waits for the screen to reload after a download, so set-up never flashes', () => {
    expect(restoreView(ui({ status: 'synced' }), true)).toBe('loading');
  });
  it('says the account is empty only after a good read', () => {
    expect(restoreView(ui({ status: 'synced' }), false)).toBe('empty');
    expect(restoreView(ui({ status: 'pending' }), false)).toBe('empty');
  });
  it('never treats a failure as an empty account', () => {
    for (const status of ['error', 'auth', 'confirm-deletes', 'quota', 'deferred'] as const) expect(restoreView(ui({ status }), false)).toBe('failed');
    expect(restoreView(ui({ status: 'needs-first-sync', previewFailed: 'error' }), false)).toBe('failed');
    expect(restoreView(ui({ status: 'synced', problem: 'setup' }), false)).toBe('failed');
    expect(restoreView(ui({ status: 'needs-first-sync', preview: {} as FirstSyncPreview }), false)).toBe('failed');
  });
  it('names offline, an old app and another account', () => {
    expect(restoreView(ui({ online: false }), false)).toBe('offline');
    expect(restoreView(ui({ status: 'offline' }), false)).toBe('offline');
    expect(restoreView(ui({ status: 'needs-first-sync', previewFailed: 'offline' }), false)).toBe('offline');
    expect(restoreView(ui({ status: 'paused-update' }), false)).toBe('update');
    expect(restoreView(ui({ status: 'account-mismatch' }), false)).toBe('mismatch');
  });
});
