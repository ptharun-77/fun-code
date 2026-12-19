import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  durationMs: number;
}

export interface ToastContextValue {
  toasts: readonly ToastItem[];
  toast: (input: ToastInput) => string;
  success: (title: string, description?: string, durationMs?: number) => string;
  error: (title: string, description?: string, durationMs?: number) => string;
  warning: (title: string, description?: string, durationMs?: number) => string;
  info: (title: string, description?: string, durationMs?: number) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
}

const DEFAULT_TOAST_DURATION_MS = 5000;

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_STYLES: Record<
  ToastVariant,
  { container: string; iconClass: string; Icon: typeof Info }
> = {
  success: {
    container: 'border-emerald-200 bg-fc-card text-slate-900',
    iconClass: 'text-emerald-600',
    Icon: CheckCircle2,
  },
  error: {
    container: 'border-rose-200 bg-fc-card text-slate-900',
    iconClass: 'text-rose-600',
    Icon: AlertCircle,
  },
  warning: {
    container: 'border-amber-200 bg-fc-card text-slate-900',
    iconClass: 'text-amber-600',
    Icon: AlertTriangle,
  },
  info: {
    container: 'border-fc-border bg-fc-card text-slate-900',
    iconClass: 'text-fc-primary',
    Icon: Info,
  },
};

export function ToastProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const mountedRef = useRef(true);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;

    return () => {
      mountedRef.current = false;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const dismiss = useCallback((id: string): void => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }

    if (!mountedRef.current) {
      return;
    }

    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAll = useCallback((): void => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();

    if (!mountedRef.current) {
      return;
    }

    setToasts([]);
  }, []);

  const toast = useCallback(
    (input: ToastInput): string => {
      if (!mountedRef.current) {
        return '';
      }

      const id = `toast-${String(nextIdRef.current++)}`;
      const variant: ToastVariant = input.variant ?? 'info';
      const durationMs = input.durationMs ?? DEFAULT_TOAST_DURATION_MS;

      const item: ToastItem = {
        id,
        title: input.title,
        description: input.description,
        variant,
        durationMs,
      };

      setToasts((prev) => [...prev, item]);

      if (Number.isFinite(durationMs) && durationMs > 0) {
        const timer = setTimeout(() => {
          dismiss(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [dismiss],
  );

  const success = useCallback(
    (title: string, description?: string, durationMs?: number): string =>
      toast({ title, description, variant: 'success', durationMs }),
    [toast],
  );

  const error = useCallback(
    (title: string, description?: string, durationMs?: number): string =>
      toast({ title, description, variant: 'error', durationMs }),
    [toast],
  );

  const warning = useCallback(
    (title: string, description?: string, durationMs?: number): string =>
      toast({ title, description, variant: 'warning', durationMs }),
    [toast],
  );

  const info = useCallback(
    (title: string, description?: string, durationMs?: number): string =>
      toast({ title, description, variant: 'info', durationMs }),
    [toast],
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      toasts,
      toast,
      success,
      error,
      warning,
      info,
      dismiss,
      clearAll,
    }),
    [toasts, toast, success, error, warning, info, dismiss, clearAll],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
      >
        {toasts.map((item) => {
          const style = VARIANT_STYLES[item.variant];
          const IconComponent = style.Icon;
          const isError = item.variant === 'error';

          return (
            <div
              key={item.id}
              role={isError ? 'alert' : 'status'}
              aria-live={isError ? 'assertive' : 'polite'}
              aria-atomic="true"
              data-variant={item.variant}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-4 shadow-lg ${style.container}`}
            >
              <IconComponent
                aria-hidden="true"
                className={`mt-0.5 h-5 w-5 shrink-0 ${style.iconClass}`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-5">{item.title}</p>
                {item.description ? (
                  <p className="mt-1 text-xs leading-4 text-slate-600">
                    {item.description}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label={`Dismiss ${item.title}`}
                onClick={() => {
                  dismiss(item.id);
                }}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </section>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
