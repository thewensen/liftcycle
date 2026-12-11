import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

/**
 * Big stepper (Cadence): 52x76 buttons, tick ruler under the value, value centred. `step(value, dir)` returns the next real
 * value (e.g. the next achievable load for the equipment). Long-press repeats after 400 ms at 8/s;
 * tap the value to type it.
 */
export function Stepper({ label, value, unit, step, onChange, format = (v) => String(v), parse = Number, describe, min = 0 }: {
  label: string; value: number; unit: string; step: (v: number, dir: 1 | -1) => number; onChange: (v: number) => void;
  format?: (v: number) => string; parse?: (s: string) => number; describe: (v: number, dir: 1 | -1) => string; min?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const latest = useRef(value);
  latest.current = value;
  const timers = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});

  const bump = (dir: 1 | -1) => {
    const next = step(latest.current, dir);
    if (next !== latest.current && next >= min) {
      latest.current = next;
      onChange(next);
      navigator.vibrate?.(10);
    }
  };
  const stop = () => { clearTimeout(timers.current.t); clearInterval(timers.current.i); };
  const start = (dir: 1 | -1) => {
    stop();
    timers.current.t = setTimeout(() => { timers.current.i = setInterval(() => bump(dir), 125); }, 400);
  };
  useEffect(() => stop, []);

  const btn = (dir: 1 | -1) => (
    <button
      type="button" aria-label={describe(step(value, dir), dir)} disabled={dir < 0 ? step(value, -1) >= value || value <= min : step(value, 1) <= value}
      onClick={() => bump(dir)} onPointerDown={() => start(dir)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {dir < 0 ? <Minus aria-hidden /> : <Plus aria-hidden />}
    </button>
  );

  return (
    <div className="step num">
      {btn(-1)}
      {editing ? (
        <input
          autoFocus inputMode="decimal" aria-label={`${label} in ${unit}`} value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { const v = parse(text); if (Number.isFinite(v) && v >= min) onChange(v); setEditing(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false); }}
        />
      ) : (
        <button type="button" className="v" onClick={() => { setText(format(value)); setEditing(true); }} aria-label={`${label}: ${format(value)} ${unit}. Tap to type`}>
          <b aria-live="polite">{format(value)}</b><small>{unit}</small>
        </button>
      )}
      {btn(1)}
      <span className="ruler" aria-hidden />
    </div>
  );
}
