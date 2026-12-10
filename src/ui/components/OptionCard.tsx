import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export interface Option<T> { value: T; title: string; desc?: string; icon?: ReactNode }

/** Radio group of 72 px option cards. Arrow keys move and select (spec 1.4, 5). */
export function OptionGroup<T extends string | number>({ label, options, value, onChange }: {
  label: string; options: Option<T>[]; value: T | null; onChange: (v: T) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  function onKey(e: KeyboardEvent, i: number) {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const j = (i + d + options.length) % options.length;
    onChange(options[j].value);
    refs.current[j]?.focus();
  }
  return (
    <div className="stack" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          type="button" key={String(o.value)} ref={(el) => { refs.current[i] = el; }} className="opt" role="radio"
          aria-checked={o.value === value} tabIndex={i === current ? 0 : -1} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}
        >
          {o.icon && <span className="ic" aria-hidden>{o.icon}</span>}
          <span><b>{o.title}</b>{o.desc && <span className="d">{o.desc}</span>}</span>
        </button>
      ))}
    </div>
  );
}
