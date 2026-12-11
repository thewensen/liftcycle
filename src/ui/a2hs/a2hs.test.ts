import { describe, expect, it } from 'vitest';
import { detectPlatform } from './platform';
import { A2HS_KEY, loadState, markOnboarded, never, recordVisit, saveState, shouldAutoShow, snooze, SNOOZE_DAYS } from './schedule';
import type { A2hsState, KeyValueStore, ShowContext } from './schedule';

const IOS_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IOS_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const IPADOS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

describe('detectPlatform', () => {
  it('classifies browsers', () => {
    expect(detectPlatform({ ua: IOS_SAFARI })).toBe('ios-safari');
    expect(detectPlatform({ ua: IOS_CHROME })).toBe('ios-other');
    expect(detectPlatform({ ua: ANDROID_CHROME })).toBe('android-chrome');
    expect(detectPlatform({ ua: SAMSUNG })).toBe('android-other');
    expect(detectPlatform({ ua: DESKTOP })).toBe('desktop');
    expect(detectPlatform({ ua: IPADOS, maxTouchPoints: 5 })).toBe('ios-safari');
    expect(detectPlatform({ ua: IPADOS, maxTouchPoints: 0 })).toBe('desktop');
  });
  it('standalone wins over everything', () => {
    expect(detectPlatform({ ua: IOS_SAFARI, standalone: true })).toBe('standalone');
    expect(detectPlatform({ ua: ANDROID_CHROME, standalone: true })).toBe('standalone');
  });
});

const NOW = Date.parse('2026-12-11T00:00:00Z');
const DAY = 86400000;
const ctx = (state: A2hsState | null, over: Partial<ShowContext> = {}): ShowContext => ({ state, platform: 'ios-safari', now: NOW, busy: false, onMainScreen: true, ...over });
const fakeStore = (initial?: string) => {
  const m = new Map<string, string>(initial ? [[A2HS_KEY, initial]] : []);
  return { m, store: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } } as KeyValueStore };
};

describe('shouldAutoShow', () => {
  it('waits for onboarding to finish or a second visit', () => {
    expect(shouldAutoShow(ctx({ visits: 1 }))).toBe(false);
    expect(shouldAutoShow(ctx(markOnboarded({ visits: 1 })))).toBe(true);
    expect(shouldAutoShow(ctx(recordVisit({ visits: 1 })))).toBe(true);
  });
  it('snoozes for 14 days, then returns', () => {
    const s = snooze({ visits: 3 }, NOW);
    expect(s.snoozeUntil).toBe(NOW + SNOOZE_DAYS * DAY);
    expect(shouldAutoShow(ctx(s, { now: NOW + 13 * DAY }))).toBe(false);
    expect(shouldAutoShow(ctx(s, { now: NOW + 14 * DAY }))).toBe(true);
  });
  it('never means never', () => {
    expect(shouldAutoShow(ctx(never({ visits: 9, onboarded: true }), { now: NOW + 900 * DAY }))).toBe(false);
  });
  it('stays quiet while a session or run is active, off the main screens, on desktop, standalone or without storage', () => {
    const ok: A2hsState = { visits: 5 };
    expect(shouldAutoShow(ctx(ok, { busy: true }))).toBe(false);
    expect(shouldAutoShow(ctx(ok, { onMainScreen: false }))).toBe(false);
    expect(shouldAutoShow(ctx(ok, { platform: 'desktop' }))).toBe(false);
    expect(shouldAutoShow(ctx(ok, { platform: 'standalone' }))).toBe(false);
    expect(shouldAutoShow(ctx(null))).toBe(false);
    expect(shouldAutoShow(ctx(ok))).toBe(true);
  });
});

describe('storage', () => {
  it('round-trips and survives bad data', () => {
    const { store, m } = fakeStore();
    expect(loadState(store)).toEqual({ visits: 0 });
    expect(saveState(store, snooze(recordVisit({ visits: 0 }), NOW))).toBe(true);
    expect(loadState(store)?.visits).toBe(1);
    m.set(A2HS_KEY, '{not json');
    expect(loadState(store)).toBeNull();
  });
  it('reports failure when storage throws or is missing', () => {
    const boom: KeyValueStore = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
    expect(loadState(boom)).toBeNull();
    expect(saveState(boom, { visits: 1 })).toBe(false);
    expect(loadState(null)).toBeNull();
    expect(saveState(null, { visits: 1 })).toBe(false);
  });
});
