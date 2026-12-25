import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-fc-primary text-white hover:bg-fc-primary-hover shadow-sm hover:shadow-md hover:-translate-y-[1px] active:translate-y-0 motion-reduce:transform-none',
  secondary:
    'bg-fc-primary-soft text-fc-primary hover:bg-fc-primary/15 border border-fc-primary/15',
  ghost:
    'bg-transparent text-fc-ink-secondary hover:bg-fc-surface-hover hover:text-fc-ink',
  danger:
    'bg-fc-danger text-white hover:brightness-95 shadow-sm hover:shadow-md hover:-translate-y-[1px] active:translate-y-0 motion-reduce:transform-none',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[32px] px-3 py-1.5 text-xs rounded-lg',
  md: 'min-h-[38px] px-4 py-2 text-sm rounded-xl',
  lg: 'min-h-[44px] px-5 py-2.5 text-base rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  type = 'button',
  children,
  ...props
}: ButtonProps): ReactElement {
  const isDisabled = Boolean(disabled) || isLoading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={isLoading || undefined}
      className={`inline-flex items-center justify-center gap-2 font-display font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-fc-card disabled:opacity-50 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`.trim()}
      {...props}
    >
      {isLoading ? (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!isLoading ? rightIcon : null}
    </button>
  );
}
