import { useEffect, useRef, useState } from 'react';
import { Button } from '../components';
import { fmtClock } from '../util';

function tone() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch { /* audio unavailable */ }
}

/**
 * Rest timer bar (spec 1.4). Counts down from a stored end timestamp so it survives backgrounding.
 * Announces only at 10 s and 0 for screen readers.
 */
export function RestTimer({ endsAt, onAdjust, onDone, sound }: { endsAt: string; onAdjust: (secs: number) => void; onDone: () => void; sound: boolean }) {
  const left = () => Math.ceil((Date.parse(endsAt) - Date.now()) / 1000);
  const [secs, setSecs] = useState(left);
  const [announce, setAnnounce] = useState('');
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    let said10 = false;
    const tick = () => {
      const s = left();
      setSecs(s);
      if (s <= 10 && s > 0 && !said10) { said10 = true; setAnnounce('10 seconds of rest left'); }
      if (s <= 0) {
        clearInterval(iv);
        setAnnounce('Rest over');
        if (sound) { navigator.vibrate?.([200, 100, 200]); tone(); }
        done.current();
      }
    };
    const iv = setInterval(tick, 250);
    tick();
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, sound]);
  return (
    <div className="timer" role="timer" aria-label="Rest timer">
      <div className="inner">
        <div className="grow">
          <small style={{ opacity: 0.75, fontWeight: 600 }}>Rest</small>
          <div className="t num" aria-hidden>{fmtClock(secs)}</div>
        </div>
        <Button variant="on-dark" onClick={() => onAdjust(-30)} aria-label="30 seconds less rest">−30s</Button>
        <Button variant="on-dark" onClick={() => onAdjust(30)} aria-label="30 seconds more rest">+30s</Button>
        <Button variant="on-dark" onClick={onDone}>Skip</Button>
      </div>
      <span className="sr-only" aria-live="assertive">{announce}</span>
    </div>
  );
}
