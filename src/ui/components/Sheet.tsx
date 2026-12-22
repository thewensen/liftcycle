import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { useDismissToast } from './Toast';

/**
 * Bottom sheet (replaces alert/confirm): radius 24, drag handle, focus trapped, Esc closes,
 * focus returns to the opener, Cancel at the bottom.
 */
export function Sheet({ title, children, onClose, actions, cancelLabel = 'Cancel', hideCancel }: {
  title: string; children?: ReactNode; onClose: () => void; actions?: ReactNode; cancelLabel?: string; hideCancel?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;
  const dismissToast = useDismissToast();
  useEffect(() => { dismissToast(); }, [dismissToast]);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')];
    (focusables()[0] ?? el).focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); opener?.focus?.(); };
  }, []);
  return (
    <div className="backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref} tabIndex={-1}>
        <div className="handle" aria-hidden />
        <h2 id={id}>{title}</h2>
        {children}
        <div className="actions">
          {actions}
          {!hideCancel && <Button block onClick={onClose}>{cancelLabel}</Button>}
        </div>
      </div>
    </div>
  );
}
