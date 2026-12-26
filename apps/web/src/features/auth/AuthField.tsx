import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  useId,
} from 'react';

export interface AuthFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
  leadingIcon?: ReactNode;
  trailingSlot?: ReactNode;
}

export const AuthField = forwardRef<HTMLInputElement, AuthFieldProps>(
  function AuthField(
    {
      label,
      error,
      hint,
      leadingIcon,
      trailingSlot,
      id,
      className = '',
      ...props
    },
    ref,
  ) {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const hintId = `${inputId}-hint`;
    const describedBy = error
      ? errorId
      : hint
        ? hintId
        : undefined;

    return (
      <div className="space-y-1.5">
        <label
          htmlFor={inputId}
          className="block text-xs font-semibold text-slate-800"
        >
          {label}
        </label>
        <div className="relative flex items-center">
          {leadingIcon ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3 text-slate-400"
            >
              {leadingIcon}
            </span>
          ) : null}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            className={[
              'w-full rounded-xl border bg-white py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors',
              'focus:outline-none focus:ring-2',
              leadingIcon ? 'pl-9' : 'pl-3.5',
              trailingSlot ? 'pr-10' : 'pr-3.5',
              error
                ? 'border-red-300 focus:border-fc-danger focus:ring-red-200'
                : 'border-fc-border focus:border-fc-primary focus:ring-fc-primary/20',
              className,
            ].join(' ')}
            {...props}
          />
          {trailingSlot ? (
            <span className="absolute right-2 flex items-center">
              {trailingSlot}
            </span>
          ) : null}
        </div>
        {error ? (
          <p id={errorId} role="alert" className="text-xs font-medium text-fc-danger">
            {error}
          </p>
        ) : hint ? (
          <p id={hintId} className="text-xs text-slate-500">
            {hint}
          </p>
        ) : null}
      </div>
    );
  },
);
