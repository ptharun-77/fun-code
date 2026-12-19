import { AccountStatus } from '@fun-code/contracts';
import type { ReactElement, ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { RouteLoading } from './RouteLoading';

export interface PublicRouteProps {
  children?: ReactNode;
  guestOnly?: boolean;
  redirectTo?: string;
  loadingFallback?: ReactNode;
}

function extractPathname(target: string): string {
  const queryIndex = target.indexOf('?');
  const hashIndex = target.indexOf('#');
  const cutIndex =
    queryIndex === -1
      ? hashIndex
      : hashIndex === -1
        ? queryIndex
        : Math.min(queryIndex, hashIndex);
  return cutIndex === -1 ? target : target.slice(0, cutIndex);
}

/**
 * Route wrapper for public pages. When `guestOnly` is true and the user has
 * an active authenticated session and backend profile, redirects to `redirectTo`
 * unless already at that destination (preventing redirect loops).
 */
export function PublicRoute({
  children,
  guestOnly = false,
  redirectTo = '/',
  loadingFallback,
}: PublicRouteProps): ReactElement {
  const { firebaseUser, user, loading } = useAuth();
  const location = useLocation();

  if (guestOnly && loading) {
    return <>{loadingFallback ?? <RouteLoading />}</>;
  }

  const isAuthenticated =
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  if (guestOnly && isAuthenticated) {
    const targetPathname = extractPathname(redirectTo);
    if (location.pathname !== targetPathname) {
      return <Navigate to={redirectTo} replace />;
    }
  }

  return <>{children ?? <Outlet />}</>;
}
