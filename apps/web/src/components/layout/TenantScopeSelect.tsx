import type { ReactElement } from 'react';

export interface TenantScopeOption {
  id: string;
  name: string;
}

export interface TenantScopeSelectProps {
  activeTenantId?: string | null;
  options: readonly TenantScopeOption[];
  onChange: (nextTenantId: string) => void;
}

export function TenantScopeSelect({
  activeTenantId,
  options,
  onChange,
}: TenantScopeSelectProps): ReactElement | null {
  if (options.length === 0) {
    return null;
  }

  return (
    <label className="flex items-center gap-2 text-xs text-fc-ink-muted">
      <span className="hidden sm:inline font-medium">Scope:</span>
      <select
        aria-label="Active tenant scope"
        value={activeTenantId ?? ''}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className="min-h-[36px] rounded-xl border border-fc-border bg-fc-card px-2.5 py-1 text-xs font-semibold text-fc-ink focus:border-fc-primary focus:outline-none focus:ring-2 focus:ring-fc-primary/25"
      >
        {options.map((tenant) => (
          <option key={tenant.id} value={tenant.id}>
            {tenant.name}
          </option>
        ))}
      </select>
    </label>
  );
}
