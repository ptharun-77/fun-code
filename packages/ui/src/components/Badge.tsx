import type { HTMLAttributes, ReactElement, ReactNode } from 'react';

export type BadgeVariant = 'indigo' | 'success' | 'warning' | 'danger' | 'sky';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  indigo: 'bg-fc-primary-soft text-fc-primary border border-fc-primary/15',
  success: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border border-amber-200',
  danger: 'bg-red-50 text-red-700 border border-red-200',
  sky: 'bg-sky-50 text-sky-700 border border-sky-200',
};

export function Badge({
  variant = 'indigo',
  className = '',
  children,
  ...props
}: BadgeProps): ReactElement {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${BADGE_CLASSES[variant]} ${className}`.trim()}
      {...props}
    >
      {children}
    </span>
  );
}
