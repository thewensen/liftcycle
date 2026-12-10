import type { HTMLAttributes, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Feather, Info, OctagonAlert } from 'lucide-react';

export function Card({ hero, flush, className, ...rest }: HTMLAttributes<HTMLElement> & { hero?: boolean; flush?: boolean }) {
  return <section className={['card', hero && 'hero', flush && 'flush', className].filter(Boolean).join(' ')} {...rest} />;
}

const ICONS = { light: Feather, warn: AlertTriangle, danger: OctagonAlert, go: CheckCircle2, info: Info };

/** Soft notice card with an icon left and a bold first line (status is never colour alone). */
export function Notice({ tone, title, children, action, role }: {
  tone: keyof typeof ICONS; title: ReactNode; children?: ReactNode; action?: ReactNode; role?: string;
}) {
  const Icon = ICONS[tone];
  return (
    <div className={`notice ${tone}`} role={role}>
      <Icon size={22} aria-hidden />
      <div className="grow">
        <b>{title}</b>
        {children && <div className="muted" style={{ color: 'var(--text)' }}>{children}</div>}
        {action && <div className="mt8">{action}</div>}
      </div>
    </div>
  );
}
