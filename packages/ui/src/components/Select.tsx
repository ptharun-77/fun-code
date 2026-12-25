import {
  forwardRef,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  options?: readonly SelectOption[];
  placeholder?: string;
  containerClassName?: string;
  children?: ReactNode;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    id,
    label,
    hint,
    error,
    options,
    placeholder,
    containerClassName = '',
    className = '',
    children,
    ...props
  },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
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
          htmlFor={selectId}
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
        className={`relative flex min-h-[40px] items-center rounded-xl border bg-fc-card transition-all duration-150 focus-within:ring-2 ${borderClasses}`}
      >
        <select
          ref={ref}
          id={selectId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`w-full appearance-none bg-transparent py-2 pl-3 pr-9 text-sm text-fc-ink focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${className}`.trim()}
          {...props}
        >
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options
            ? options.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                >
                  {option.label}
                </option>
              ))
            : children}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="none"
          className="pointer-events-none absolute right-3 h-4 w-4 text-fc-ink-muted"
        >
          <path
            d="M6 8l4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-fc-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
});
