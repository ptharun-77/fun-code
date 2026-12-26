import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  useId,
} from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leadingIcon?: ReactNode;
  trailingSlot?: ReactNode;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    id,
    label,
    hint,
    error,
    leadingIcon,
    trailingSlot,
    containerClassName = '',
    className = '',
    ...props
  },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy =
    [errorId, hintId].filter((value): value is string => Boolean(value)).join(' ') ||
    undefined;

  const borderClasses = error
    ? 'border-fc-danger focus-within:border-fc-danger focus-within:ring-fc-danger/20'
    : 'border-fc-border hover:border-fc-primary/40 focus-within:border-fc-primary focus-within:ring-fc-primary/20';

  return (
    <div className={`space-y-1.5 ${containerClassName}`.trim()}>
      {label ? (
        <label
          htmlFor={inputId}
          className="block text-xs font-semibold tracking-tight text-fc-ink-secondary"
        >
          {label}
        </label>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-xs text-fc-ink-muted">
          {hint}
        </p>
      ) : null}
      <div
        className={`flex min-h-[40px] items-center gap-2 rounded-xl border bg-fc-card px-3 transition-all duration-150 focus-within:ring-2 ${borderClasses}`}
      >
        {leadingIcon ? (
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center text-slate-400"
          >
            {leadingIcon}
          </span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`w-full bg-transparent py-2 text-sm text-fc-ink placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${className}`.trim()}
          {...props}
        />
        {trailingSlot ? (
          <span className="inline-flex shrink-0 items-center">{trailingSlot}</span>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-fc-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
});
