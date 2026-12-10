import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

export function EmptyState({ icon, title, help, action }: { icon: ReactNode; title: string; help?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h2>{title}</h2>
      {help && <p className="muted">{help}</p>}
      {action}
    </div>
  );
}

/** Skeleton blocks, shown only if loading takes longer than 150 ms. */
export function Skeleton({ blocks = [120, 64, 64, 64] }: { blocks?: number[] }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShow(true), 150); return () => clearTimeout(t); }, []);
  if (!show) return null;
  return (
    <div className="stack" aria-busy="true" aria-label="Loading">
      {blocks.map((h, i) => <div key={i} className="skel" style={{ height: h }} />)}
    </div>
  );
}
