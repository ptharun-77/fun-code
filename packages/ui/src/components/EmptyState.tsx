import type { ReactElement, ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className = '',
}: EmptyStateProps): ReactElement {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-fc-border bg-fc-canvas-warm px-6 py-10 text-center ${className}`.trim()}
    >
      {icon ? (
        <div
          aria-hidden="true"
          className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-fc-primary-soft text-fc-primary"
        >
          {icon}
        </div>
      ) : null}
      <h3 className="font-display text-base font-bold text-fc-ink">{title}</h3>
      {description ? (
        <p className="mt-1.5 max-w-sm text-sm text-fc-ink-secondary">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
