import type { HTMLAttributes, ReactElement, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function Card({
  className = '',
  children,
  ...props
}: CardProps): ReactElement {
  return (
    <div
      className={`bg-fc-card border border-fc-border rounded-2xl shadow-fc-card p-6 ${className}`.trim()}
      {...props}
    >
      {children}
    </div>
  );
}
