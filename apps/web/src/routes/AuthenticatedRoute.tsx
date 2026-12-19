import { AccountStatus } from '@fun-code/contracts';
import type { ReactElement, ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { RouteLoading } from './RouteLoading';

export interface AuthenticatedRouteProps {
  children?: ReactNode;
  redirectTo?: string;
  loadingFallback?: ReactNode;
}

/**
 * Requires an active Firebase session and a verified ACTIVE backend user profile.
 * Redirects unauthenticated or profile-less sessions to `/login` while preserving
 * the attempted location in router state (`state.from`).
 */
export function AuthenticatedRoute({
  children,
  redirectTo = '/login',
  loadingFallback,
}: AuthenticatedRouteProps): ReactElement {
  const { firebaseUser, user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <>{loadingFallback ?? <RouteLoading />}</>;
  }

  const isAuthorized =
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  if (!isAuthorized) {
    return <Navigate to={redirectTo} replace state={{ from: location }} />;
  }

  return <>{children ?? <Outlet />}</>;
}
