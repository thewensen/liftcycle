import type { ReactNode } from 'react';

export interface SegOption<T> { value: T; label: ReactNode; aria?: string; disabled?: boolean }

/** 2-5 short options, aria-pressed buttons in a labelled group. */
export function Segmented<T extends string | number>({ label, options, value, onChange, scroll }: {
  label: string; options: SegOption<T>[]; value: T | null; onChange: (v: T) => void; scroll?: boolean;
}) {
  return (
    <div className={`seg${scroll ? ' scroll' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={String(o.value)} aria-pressed={o.value === value} aria-label={o.aria} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
