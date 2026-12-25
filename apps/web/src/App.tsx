import { Role } from '@fun-code/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { RealtimeProvider } from './contexts/RealtimeContext';
import { ToastProvider } from './contexts/ToastContext';
import { isGlobalAdminRole, resolveActiveTenantId } from './lib/apiClient';
import { queryClient } from './lib/queryClient';
import {
  AuthenticatedRoute,
  lazyRoute,
  PublicRoute,
  RoleRoute,
} from './routes';

const LoginPageRoute = lazyRoute(() => import('./features/auth/LoginPage'));
const AdminDashboardRoute = lazyRoute(
  () => import('./features/admin/AdminDashboardPage'),
);
const RosterImportRoute = lazyRoute(
  () => import('./features/admin/RosterImportPage'),
);
const TenantManagementRoute = lazyRoute(
  () => import('./features/admin/TenantManagementPage'),
);
const AuditLogsRoute = lazyRoute(
  () => import('./features/admin/AuditLogsPage'),
);
const MentorDashboardRoute = lazyRoute(
  () => import('./features/mentor/MentorDashboardPage'),
);

interface ActiveRoleGuardProps {
  allowedRoles: readonly Role[];
  scope?: 'global' | 'any';
  children: ReactNode;
}

function ActiveRoleGuard({
  allowedRoles,
  scope = 'any',
  children,
}: ActiveRoleGuardProps): ReactElement {
  const { user, memberships } = useAuth();
  const hasGlobal =
    user?.globalRole !== undefined && allowedRoles.includes(user.globalRole);
  const activeTenantId =
    scope === 'any' && !hasGlobal
      ? resolveActiveTenantId(user, memberships)
      : undefined;

  return (
    <RoleRoute
      allowedRoles={allowedRoles}
      scope={scope}
      tenantId={activeTenantId}
    >
      {children}
    </RoleRoute>
  );
}

function HomeRedirect(): ReactElement {
  const { user, memberships } = useAuth();
  if (isGlobalAdminRole(user)) {
    return <Navigate to="/admin/dashboard" replace />;
  }
  const activeTenantId = resolveActiveTenantId(user, memberships);
  const membership = memberships.find((m) => m.tenantId === activeTenantId);
  if (membership?.role === Role.MENTOR) {
    return <Navigate to="/mentor/dashboard" replace />;
  }
  return <Navigate to="/admin/dashboard" replace />;
}

export function AppRoutes(): ReactElement {
  const navigate = useNavigate();

  return (
    <ErrorBoundary
      homePath="/"
      onGoHome={() => {
        navigate('/', { replace: true });
      }}
    >
      <Routes>
        <Route
          path="/login"
          element={
            <PublicRoute guestOnly redirectTo="/">
              <LoginPageRoute />
            </PublicRoute>
          }
        />

        <Route
          path="/"
          element={
            <AuthenticatedRoute>
              <HomeRedirect />
            </AuthenticatedRoute>
          }
        />

        <Route
          path="/admin/dashboard"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
              ]}
            >
              <AdminDashboardRoute />
            </ActiveRoleGuard>
          }
        />

        <Route
          path="/admin/rosterimport"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
              ]}
            >
              <RosterImportRoute />
            </ActiveRoleGuard>
          }
        />

        <Route
          path="/admin/roster-import"
          element={<Navigate to="/admin/rosterimport" replace />}
        />

        <Route
          path="/admin/tenants"
          element={
            <ActiveRoleGuard
              scope="global"
              allowedRoles={[Role.SUPER_ADMIN, Role.PLATFORM_ADMIN]}
            >
              <TenantManagementRoute />
            </ActiveRoleGuard>
          }
        />

        <Route
          path="/admin/audit-logs"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
              ]}
            >
              <AuditLogsRoute />
            </ActiveRoleGuard>
          }
        />

        <Route
          path="/mentor/dashboard"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
                Role.MENTOR,
              ]}
            >
              <MentorDashboardRoute />
            </ActiveRoleGuard>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

export function App(): ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <RealtimeProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </RealtimeProvider>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
