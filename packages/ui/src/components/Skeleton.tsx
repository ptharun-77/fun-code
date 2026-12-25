import type { HTMLAttributes, ReactElement } from 'react';

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  rounded?: 'md' | 'lg' | 'xl' | 'full';
}

const ROUNDED_CLASSES: Record<NonNullable<SkeletonProps['rounded']>, string> = {
  md: 'rounded-md',
  lg: 'rounded-lg',
  xl: 'rounded-xl',
  full: 'rounded-full',
};

export function Skeleton({
  rounded = 'xl',
  className = '',
  ...props
}: SkeletonProps): ReactElement {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse motion-reduce:animate-none bg-fc-border/80 ${ROUNDED_CLASSES[rounded]} ${className}`.trim()}
      {...props}
    />
  );
}
