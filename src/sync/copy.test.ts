import { describe, expect, it } from 'vitest';
import type { SyncUi } from './controller';
import { canRetry, issueText, kindCount, needsAttention, OUT_OF_DATE, statusLine } from './copy';

const NOW = Date.parse('2027-03-01T12:00:00Z');
const ui = (p: Partial<SyncUi> = {}): SyncUi => ({
  active: true, starting: false, running: false, online: true, status: 'synced', issues: [], problem: null, inSession: false, pending: 0,
  lastSyncAt: new Date(NOW - 2 * 60_000).toISOString(), previewing: false, previewFailed: null,
  deletes: null, deletesOpen: false, retryAt: null, dataVersion: 0, ...p,
});

describe('status copy', () => {
  it('says whether the training is saved, in every state, without talking about syncing', () => {
    const t = (p: Partial<SyncUi>) => statusLine(ui(p)).text;
    expect(t({})).toBe('Saved to your account');
    expect(t({ running: true })).toBe('Saving…');
    expect(t({ previewing: true })).toBe('Getting your training…');
    expect(t({ status: 'offline' })).toMatch(/^Offline/);
    expect(t({ online: false })).toMatch(/^Offline/);
    expect(t({ status: 'pending', pending: 4 })).toBe('Saving soon');
    expect(t({ pending: 2 })).toBe('Saving soon');
    expect(t({ problem: 'migration' })).toBe(OUT_OF_DATE);
    for (const status of ['paused-update', 'quota', 'confirm-deletes', 'account-mismatch', 'needs-first-sync', 'deferred', 'auth', 'error', null] as const) {
      expect(t({ status })).not.toBe('Saved to your account');
      expect(t({ status })).not.toMatch(/sync/i);
    }
  });
  it('offers "Try again" only when something went wrong', () => {
    expect(canRetry(ui())).toBe(false);
    expect(canRetry(ui({ pending: 3, status: 'pending' }))).toBe(false);
    expect(canRetry(ui({ status: 'error' }))).toBe(true);
    expect(canRetry(ui({ status: 'error', online: false }))).toBe(false);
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
