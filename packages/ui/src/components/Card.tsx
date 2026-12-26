import type { HTMLAttributes, ReactElement, ReactNode } from 'react';

export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: CardPadding;
  interactive?: boolean;
  children: ReactNode;
}

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: 'p-0',
  sm: 'p-4',
  md: 'p-6',
  lg: 'p-8',
};

export function Card({
  padding = 'md',
  interactive = false,
  className = '',
  children,
  ...props
}: CardProps): ReactElement {
  const interactiveClasses = interactive
    ? 'transition-all duration-200 hover:-translate-y-0.5 hover:border-fc-primary/35 hover:shadow-fc-card-hover motion-reduce:transform-none'
    : '';

  return (
    <div
      className={`bg-fc-card border border-fc-border rounded-2xl shadow-fc-card ${PADDING_CLASSES[padding]} ${interactiveClasses} ${className}`.trim()}
      {...props}
    >
      {children}
    </div>
  );
}
