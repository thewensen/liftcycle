/** Where the app is running, for the "Add to Home Screen" sheet. Pure: everything comes in as arguments. */
export type A2hsPlatform = 'standalone' | 'ios-safari' | 'ios-other' | 'android-chrome' | 'android-other' | 'desktop';

export interface PlatformEnv {
  ua: string;
  /** `navigator.platform` (iPadOS 13+ reports "MacIntel" with a touch screen). */
  platform?: string;
  maxTouchPoints?: number;
  /** `matchMedia('(display-mode: standalone)').matches` or `navigator.standalone`. */
  standalone?: boolean;
}

export function detectPlatform(env: PlatformEnv): A2hsPlatform {
  if (env.standalone) return 'standalone';
  const ua = env.ua;
  const ipadOs = /Macintosh/.test(ua) && (env.maxTouchPoints ?? 0) > 1; // iPadOS asks for the desktop site by default
  if (/iPhone|iPad|iPod/.test(ua) || ipadOs) {
    // Chrome, Firefox, Edge, Opera and Brave on iOS are all WebKit with their own tokens.
    return /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\//.test(ua) ? 'ios-other' : 'ios-safari';
  }
  if (/Android/.test(ua)) {
    // Samsung Internet, Opera, Firefox and Edge install differently, so only plain Chrome gets the Chrome steps.
    return /Chrome\//.test(ua) && !/SamsungBrowser|OPR\/|Firefox|EdgA|Edg\//.test(ua) ? 'android-chrome' : 'android-other';
  }
  return 'desktop';
}

export function currentPlatform(): A2hsPlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  let standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  try { standalone = standalone || matchMedia('(display-mode: standalone)').matches; } catch { /* old browser */ }
  return detectPlatform({ ua: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints, standalone });
}

/** Phones and tablets only; desktop is never nagged. */
export const isMobile = (p: A2hsPlatform) => p !== 'desktop' && p !== 'standalone';
