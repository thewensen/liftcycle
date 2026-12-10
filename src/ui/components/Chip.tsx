import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

export function Chip({ pressed, onClick, children, disabled }: { pressed: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return <button type="button" className="chip" aria-pressed={pressed} onClick={onClick} disabled={disabled}>{children}</button>;
}

/** 56 px toggle used in the equipment checklist. */
export function Toggle({ pressed, onClick, children, disabled }: { pressed: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className="btn tog" aria-pressed={pressed} onClick={onClick} disabled={disabled}>
      <span>{children}</span>
      <span className="tick" aria-hidden><Check size={14} strokeWidth={3} /></span>
    </button>
  );
}

export function Badge({ tone, icon, children }: { tone?: 'light' | 'go' | 'warn' | 'danger' | 'accent' | 'on-hero'; icon?: ReactNode; children: ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{icon}{children}</span>;
}
