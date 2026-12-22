// Run timer cues: a short beep (WebAudio) and vibration. Both are best effort: browsers only allow audio
// after a tap, iOS has no vibration API, and a locked screen or a background tab may delay or drop them.

let ctx: AudioContext | null = null;

/** Create or resume the audio context. Call from a tap (Start / Resume) so later beeps are allowed. */
export function unlockAudio() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    ctx ??= new Ctx();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch { /* audio unavailable */ }
}

function tone(freq: number, secs: number, at = 0, gain = 0.25) {
  if (!ctx) return;
  try {
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + secs);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + secs);
  } catch { /* audio unavailable */ }
}

/** iPhones have no vibration API for web apps, so the vibrate controls are hidden there. */
export const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

const vibrate = (pattern: number | number[]) => { try { navigator.vibrate?.(pattern); } catch { /* not supported */ } };

export interface CueSettings { beep: boolean; vibrate: boolean }

/** Phase change: two high beeps into a run, one lower beep into a walk. */
export function phaseCue(kind: 'run' | 'walk' | 'warmup' | 'cooldown', s: CueSettings) {
  if (s.beep) {
    if (kind === 'run') { tone(988, 0.18); tone(988, 0.3, 0.24); } else tone(660, 0.45);
  }
  if (s.vibrate) vibrate(kind === 'run' ? [250, 100, 250] : [400]);
}

/** One tick of the 3-2-1 countdown. */
export function countdownCue(s: CueSettings) {
  if (s.beep) tone(784, 0.08, 0, 0.18);
  if (s.vibrate) vibrate(40);
}

/** The run is over. */
export function finishCue(s: CueSettings) {
  if (s.beep) { tone(784, 0.2); tone(988, 0.2, 0.22); tone(1175, 0.4, 0.44); }
  if (s.vibrate) vibrate([300, 100, 300, 100, 600]);
}
