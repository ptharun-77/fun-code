import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import {
  Component,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
} from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  homePath?: string;
  onReset?: () => void;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

function sanitizeDiagnosticText(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g, '[REDACTED_JWT]')
    .replace(/(token|secret|password|apikey|api_key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const safeName = sanitizeDiagnosticText(error.name || 'Error');
    const safeMessage = sanitizeDiagnosticText(error.message || 'Unknown render error');
    const topComponentFrame = errorInfo.componentStack
      ? errorInfo.componentStack
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .slice(0, 3)
          .join(' | ')
      : undefined;

    console.error('[ErrorBoundary] Uncaught render error', {
      name: safeName,
      message: safeMessage,
      componentStackPreview: topComponentFrame,
    });
  }

  private readonly handleReset = (): void => {
    this.setState({ hasError: false });
    try {
      this.props.onReset?.();
    } catch {
      // Keep fallback safe from callback errors
    }
  };

  private readonly handleGoHome = (): void => {
    this.setState({ hasError: false });
    try {
      if (this.props.onGoHome) {
        this.props.onGoHome();
        return;
      }
      const target = this.props.homePath ?? '/';
      if (typeof window !== 'undefined') {
        window.location.assign(target);
      }
    } catch {
      // Keep fallback safe from navigation errors
    }
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    return (
      <main
        role="alert"
        aria-live="assertive"
        className="min-h-screen bg-fc-canvas flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-2xl border border-fc-border bg-fc-card p-6 shadow-sm space-y-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <AlertTriangle aria-hidden="true" className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">
              Something went wrong
            </h1>
            <p className="text-sm text-slate-600">
              An unexpected error occurred while rendering this page. Please try
              again or return to the home page.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-fc-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fc-primary-hover"
            >
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              Try again
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-fc-border bg-fc-card px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <Home aria-hidden="true" className="h-4 w-4" />
              Go to home
            </button>
          </div>
        </div>
      </main>
    );
  }
}

export function AppErrorBoundary({
  children,
  onNavigateHome,
}: {
  children: ReactNode;
  onNavigateHome: () => void;
}): ReactElement {
  return (
    <ErrorBoundary homePath="/" onGoHome={onNavigateHome}>
      {children}
    </ErrorBoundary>
  );
}
