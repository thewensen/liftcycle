import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'danger-soft' | 'on-dark';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

/** Spec 1.4 Button: 52 px default, 64 px for the session primary; loading keeps the label. */
export function Button({ variant = 'secondary', size = 'md', block, loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  const cls = ['btn', variant !== 'secondary' && variant, size !== 'md' && size, block && 'block', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Loader2 className="spin" size={22} aria-hidden /> : icon}
      {children}
    </button>
  );
}
