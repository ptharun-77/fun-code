import type { ReactElement } from 'react';

export interface RouteLoadingProps {
  label?: string;
}

export function RouteLoading({
  label = 'Verifying session...',
}: RouteLoadingProps): ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-screen bg-fc-canvas flex items-center justify-center p-6"
    >
      <div className="flex items-center gap-3 rounded-xl border border-fc-border bg-fc-card px-5 py-4 shadow-sm">
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-fc-primary border-t-transparent"
        />
        <span className="text-sm font-medium text-slate-700">{label}</span>
      </div>
    </div>
  );
}
