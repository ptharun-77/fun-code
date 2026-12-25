import type { ReactElement, ReactNode } from 'react';

export interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  actions?: ReactNode;
  headingId?: string;
  className?: string;
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  headingId,
  className = '',
}: PageHeaderProps): ReactElement {
  return (
    <div
      className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${className}`.trim()}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow ? (
          <p className="text-xs font-semibold uppercase tracking-wider text-fc-primary">
            {eyebrow}
          </p>
        ) : null}
        <h1
          id={headingId}
          tabIndex={headingId ? -1 : undefined}
          className="font-display text-2xl font-bold tracking-tight text-fc-ink focus:outline-none"
        >
          {title}
        </h1>
        {description ? (
          <p className="text-sm text-fc-ink-secondary">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
