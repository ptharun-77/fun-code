import { AccountStatus, type Membership, type Role, type User } from '@fun-code/contracts';
import type { ReactElement, ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { RouteLoading } from './RouteLoading';

export type RoleCheckScope = 'global' | 'tenant' | 'any';

export interface RoleRouteProps {
  allowedRoles: readonly Role[];
  scope?: RoleCheckScope;
  tenantId?: string | null;
  children?: ReactNode;
  loginRedirectTo?: string;
  unauthorizedRedirectTo?: string;
  loadingFallback?: ReactNode;
  unauthorizedFallback?: ReactNode;
}

function hasAuthorizedGlobalRole(
  user: User,
  allowedRoles: readonly Role[],
): boolean {
  return (
    user.globalRole !== undefined && allowedRoles.includes(user.globalRole)
  );
}

function hasAuthorizedTenantMembership(
  user: User,
  memberships: readonly Membership[],
  tenantId: string | null | undefined,
  allowedRoles: readonly Role[],
): boolean {
  if (!tenantId || tenantId.trim().length === 0) {
    return false;
  }

  return memberships.some(
    (membership) =>
      membership.tenantId === tenantId &&
      membership.userId === user.id &&
      membership.status === AccountStatus.ACTIVE &&
      allowedRoles.includes(membership.role),
  );
}

function DefaultUnauthorized(): ReactElement {
  return (
    <div
      role="alert"
      className="min-h-screen bg-fc-canvas flex items-center justify-center p-6"
    >
      <div className="max-w-md w-full rounded-xl border border-fc-border bg-fc-card p-6 text-center shadow-sm space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">Access Denied</h2>
        <p className="text-sm text-slate-600">
          You do not have permission to view this page.
        </p>
      </div>
    </div>
  );
}

/**
 * Protects routes by global role or tenant-scoped ACTIVE membership role.
 * Never grants Super Admin emergency tenant access in the frontend and treats
 * missing/inactive memberships as unauthorized. Backend guards remain authoritative.
 */
export function RoleRoute({
  allowedRoles,
  scope = 'any',
  tenantId,
  children,
  loginRedirectTo = '/login',
  unauthorizedRedirectTo,
  loadingFallback,
  unauthorizedFallback,
}: RoleRouteProps): ReactElement {
  const { firebaseUser, user, memberships, loading } = useAuth();
  const location = useLocation();
  const params = useParams<{ tenantId?: string }>();

  if (loading) {
    return <>{loadingFallback ?? <RouteLoading />}</>;
  }

  const isAuthenticated =
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  if (!isAuthenticated) {
    return <Navigate to={loginRedirectTo} replace state={{ from: location }} />;
  }

  const resolvedTenantId =
    tenantId !== undefined ? tenantId : (params.tenantId ?? null);

  let isRoleAuthorized = false;
  if (scope === 'global') {
    isRoleAuthorized = hasAuthorizedGlobalRole(user, allowedRoles);
  } else if (scope === 'tenant') {
    isRoleAuthorized = hasAuthorizedTenantMembership(
      user,
      memberships,
      resolvedTenantId,
      allowedRoles,
    );
  } else {
    isRoleAuthorized =
      resolvedTenantId !== null && resolvedTenantId.trim().length > 0
        ? hasAuthorizedTenantMembership(
            user,
            memberships,
            resolvedTenantId,
            allowedRoles,
          )
        : hasAuthorizedGlobalRole(user, allowedRoles);
  }

  if (!isRoleAuthorized) {
    if (
      unauthorizedRedirectTo !== undefined &&
      location.pathname !== unauthorizedRedirectTo
    ) {
      return <Navigate to={unauthorizedRedirectTo} replace />;
    }
    return <>{unauthorizedFallback ?? <DefaultUnauthorized />}</>;
  }

  return <>{children ?? <Outlet />}</>;
}
