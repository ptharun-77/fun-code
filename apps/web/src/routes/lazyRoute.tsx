import {
  type ComponentType,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
} from 'react';
import { RouteLoading } from './RouteLoading';

export interface LazyRouteProps {
  children: ReactNode;
  fallback?: ReactNode;
  loadingLabel?: string;
}

export interface LazyRouteOptions {
  fallback?: ReactNode;
  loadingLabel?: string;
}

const DEFAULT_LAZY_LOADING_LABEL = 'Loading page...';

/**
 * Reusable Suspense boundary for lazy-loaded feature route components.
 * Uses RouteLoading with a route-loading label distinct from auth verification.
 */
export function LazyRoute({
  children,
  fallback,
  loadingLabel = DEFAULT_LAZY_LOADING_LABEL,
}: LazyRouteProps): ReactElement {
  return (
    <Suspense
      fallback={fallback ?? <RouteLoading label={loadingLabel} />}
    >
      {children}
    </Suspense>
  );
}

/**
 * Wraps a dynamically imported default-export React component in React.lazy()
 * and Suspense so it can be composed directly inside React Router v6 routes
 * and existing route guards while propagating load errors to ErrorBoundary.
 */
export function lazyRoute<TProps extends object = Record<string, never>>(
  loader: () => Promise<{ default: ComponentType<TProps> }>,
  options?: LazyRouteOptions,
): ComponentType<TProps> {
  const LazyComponent = lazy(loader) as unknown as ComponentType<TProps>;

  function LazyRouteComponent(props: TProps): ReactElement {
    return (
      <LazyRoute
        fallback={options?.fallback}
        loadingLabel={options?.loadingLabel}
      >
        <LazyComponent {...props} />
      </LazyRoute>
    );
  }

  return LazyRouteComponent;
}
