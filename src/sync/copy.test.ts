import { describe, expect, it } from 'vitest';
import type { SyncUi } from './controller';
import { agoText, issueText, kindCount, needsAttention, OUT_OF_DATE, statusLine } from './copy';

const NOW = Date.parse('2027-03-01T12:00:00Z');
const ui = (p: Partial<SyncUi> = {}): SyncUi => ({
  active: true, starting: false, running: false, online: true, status: 'synced', issues: [], problem: null, inSession: false, pending: 0,
  lastSyncAt: new Date(NOW - 2 * 60_000).toISOString(), preview: null, previewing: false, previewFailed: null, firstSyncOpen: false, firstSyncDone: null,
  deletes: null, deletesOpen: false, retryAt: null, dataVersion: 0, ...p,
});

describe('status copy', () => {
  it('says when it last synced', () => {
    expect(statusLine(ui(), NOW).text).toBe('Synced 2 min ago');
    expect(agoText(new Date(NOW - 10_000).toISOString(), NOW)).toBe('just now');
    expect(agoText(new Date(NOW - 3 * 3600_000).toISOString(), NOW)).toBe('3 h ago');
    expect(agoText(new Date(NOW - 30 * 3600_000).toISOString(), NOW)).toBe('yesterday');
    expect(agoText(null, NOW)).toBe('never');
  });
  it('covers every state', () => {
    const t = (p: Partial<SyncUi>) => statusLine(ui(p), NOW).text;
    expect(t({ running: true })).toBe('Syncing…');
    expect(t({ status: 'offline' })).toBe('Offline: saved on this device');
    expect(t({ online: false })).toBe('Offline: saved on this device');
    expect(t({ status: 'pending', pending: 4 })).toBe('Waiting for changes to upload');
    expect(t({ pending: 2 })).toBe('Waiting for changes to upload');
    expect(t({ status: 'paused-update' })).toBe('Needs an app update');
    expect(t({ status: 'quota' })).toBe('Cloud space full');
    expect(t({ status: 'confirm-deletes' })).toMatch(/^Paused/);
    expect(t({ status: 'account-mismatch' })).toMatch(/^Paused/);
    expect(t({ status: 'needs-first-sync' })).toMatch(/^Paused/);
    expect(t({ status: 'deferred' })).toMatch(/^Paused/);
    expect(t({ inSession: true })).toMatch(/^Paused/);
    expect(t({ status: 'auth' })).toBe('Sign in again to keep syncing');
    expect(t({ status: 'error' })).toMatch(/Trying again soon/);
    expect(t({ problem: 'migration' })).toBe(OUT_OF_DATE);
    expect(t({ status: null, lastSyncAt: null })).toBe('Waiting to sync');
  });
  it('explains every issue plainly', () => {
    for (const kind of ['quota', 'clock', 'too-large', 'invalid', 'bad-id', 'pulled-invalid'] as const) {
      const text = issueText({ kind, keys: ['a', 'b'] });
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/undefined|\[object/);
    }
    expect(issueText({ kind: 'clock', keys: ['a'] })).toMatch(/date and time/);
  });
  it('flags what needs attention and names kinds', () => {
    expect(needsAttention(ui())).toBe(false);
    expect(needsAttention(ui({ status: 'confirm-deletes' }))).toBe(true);
    expect(needsAttention(ui({ problem: 'migration' }))).toBe(true);
    expect(needsAttention(ui({ active: false, status: 'auth' }))).toBe(false);
    expect(kindCount('log', 1)).toBe('1 workout');
    expect(kindCount('log', 6)).toBe('6 workouts');
  });
});
