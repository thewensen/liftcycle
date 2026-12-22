import { useState } from 'react';
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Sheet } from './Sheet';

/** One short row in an info sheet: a bold label and one line. */
export interface InfoRow { label: string; text: ReactNode }

/**
 * The (i) button: a 44 px target that opens a bottom sheet with 2-4 short rows. Cards show at most one
 * line of muted text; the reasons live here. Focus returns to the button on close (Sheet).
 */
export function InfoButton({ about, title, rows, testId, label }: { about: string; title: string; rows: InfoRow[]; testId?: string; /** Text (or a badge) shown beside the icon, so the button says what it explains. */ label?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={label ? 'info-chip' : 'btn icon info-btn'} aria-label={label ? undefined : `About ${about}`} onClick={() => setOpen(true)} data-testid={testId}>
        {label}<Info size={label ? 18 : 20} aria-hidden />
      </button>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)} cancelLabel="Close">
          <ul className="info-rows">
            {rows.map((r) => <li key={r.label}><b>{r.label}</b><span className="muted">{r.text}</span></li>)}
          </ul>
        </Sheet>
      )}
    </>
  );
}
