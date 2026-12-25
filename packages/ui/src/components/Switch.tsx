import { type ReactElement, useId } from 'react';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  id,
  className = '',
}: SwitchProps): ReactElement {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const descriptionId = description ? `${switchId}-desc` : undefined;

  return (
    <div className={`flex items-start justify-between gap-4 ${className}`.trim()}>
      {label || description ? (
        <div className="min-w-0 flex-1 space-y-0.5">
          {label ? (
            <label
              htmlFor={switchId}
              className={`block text-sm font-semibold text-fc-ink ${
                disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
              }`}
            >
              {label}
            </label>
          ) : null}
          {description ? (
            <p
              id={descriptionId}
              className={`text-xs text-fc-ink-muted ${
                disabled ? 'opacity-60' : ''
              }`.trim()}
            >
              {description}
            </p>
          ) : null}
        </div>
      ) : null}

      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={descriptionId}
        disabled={disabled}
        onClick={() => {
          onCheckedChange(!checked);
        }}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-fc-card disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? 'bg-fc-primary' : 'bg-slate-300'
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 motion-reduce:transition-none ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}
