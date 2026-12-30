import {
  AccountStatus,
  Role,
} from '@fun-code/contracts';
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
import { resolveActiveTenantIdForRoles } from './lib/apiClient';
import { queryClient } from './lib/queryClient';
import {
  AuthenticatedRoute,
  lazyRoute,
  PublicRoute,
  RoleRoute,
} from './routes';

const LandingPageRoute = lazyRoute(async () => {
  const m = await import('./features/public/LandingPage');
  return { default: m.LandingPage };
});
const LoginPageRoute = lazyRoute(async () => {
  const m = await import('./features/auth/LoginPage');
  return { default: m.LoginPage };
});
const SignupPageRoute = lazyRoute(async () => {
  const m = await import('./features/auth/SignupPage');
  return { default: m.SignupPage };
});
const AcceptInviteRoute = lazyRoute(async () => {
  const m = await import('./features/auth/AcceptInvitePage');
  return { default: m.AcceptInvitePage };
});
const PublicVerifyCertificateRoute = lazyRoute(
  () => import('./features/certificates/PublicVerifyCertificateRoute'),
);
const StudentDashboardRoute = lazyRoute(
  () => import('./features/student-dashboard/StudentDashboardPage'),
);
const CodingWorkspaceRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.CodingWorkspaceRouteView };
});
const AiCoachRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.AiCoachRouteView };
});
const AssignmentsRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.AssignmentsRouteView };
});
const ContestsRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.ContestsRouteView };
});
const LeaderboardRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.LeaderboardRouteView };
});
const MyCertificatesRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.MyCertificatesRouteView };
});
const CertificateBuilderRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.CertificateBuilderRouteView };
});
const ProfileRoute = lazyRoute(
  () => import('./features/profile/ProfilePage'),
);
const SettingsRoute = lazyRoute(async () => {
  const m = await import('./routes/FeatureRouteWrappers');
  return { default: m.SettingsRouteView };
});
const AdminDashboardRoute = lazyRoute(
  () => import('./features/admin/AdminDashboardPage'),
);
const AdminUsersRoute = lazyRoute(
  () => import('./routes/AdminUsersRouteView'),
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
  scope?: 'global' | 'tenant' | 'any';
  children: ReactNode;
}

export function ActiveRoleGuard({
  allowedRoles,
  scope = 'any',
  children,
}: ActiveRoleGuardProps): ReactElement {
  const { user, memberships } = useAuth();
  const hasGlobal =
    user !== null &&
    user.status === AccountStatus.ACTIVE &&
    user.globalRole !== undefined &&
    allowedRoles.includes(user.globalRole);

  if (scope === 'global') {
    return (
      <RoleRoute allowedRoles={allowedRoles} scope="global">
        {children}
      </RoleRoute>
    );
  }

  if (scope === 'any' && hasGlobal) {
    return (
      <RoleRoute allowedRoles={allowedRoles} scope="global">
        {children}
      </RoleRoute>
    );
  }

  const activeTenantId = resolveActiveTenantIdForRoles(
    user,
    memberships,
    allowedRoles,
  );

  return (
    <RoleRoute
      allowedRoles={allowedRoles}
      scope="tenant"
      tenantId={activeTenantId}
    >
      {children}
    </RoleRoute>
  );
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
        {/* Public V1–V5 Routes */}
        <Route
          path="/"
          element={
            <PublicRoute>
              <LandingPageRoute />
            </PublicRoute>
          }
        />
        <Route
          path="/login"
          element={
            <PublicRoute guestOnly redirectTo="/dashboard">
              <LoginPageRoute />
            </PublicRoute>
          }
        />
        <Route
          path="/signup"
          element={
            <PublicRoute guestOnly redirectTo="/dashboard">
              <SignupPageRoute />
            </PublicRoute>
          }
        />
        <Route
          path="/invite/:token"
          element={
            <PublicRoute>
              <AcceptInviteRoute />
            </PublicRoute>
          }
        />
        <Route
          path="/certificates/verify/:certificateId"
          element={
            <PublicRoute>
              <PublicVerifyCertificateRoute />
            </PublicRoute>
          }
        />

        {/* Authenticated Student & Workspace Routes (V1–V5) */}
        <Route
          path="/dashboard"
          element={
            <AuthenticatedRoute>
              <StudentDashboardRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/problems"
          element={
            <AuthenticatedRoute>
              <CodingWorkspaceRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/problems/:slug"
          element={
            <AuthenticatedRoute>
              <CodingWorkspaceRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/workspace"
          element={
            <AuthenticatedRoute>
              <CodingWorkspaceRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/ai-mentor"
          element={
            <AuthenticatedRoute>
              <AiCoachRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/assignments"
          element={
            <AuthenticatedRoute>
              <AssignmentsRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/contests"
          element={
            <AuthenticatedRoute>
              <ContestsRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/leaderboard"
          element={
            <AuthenticatedRoute>
              <LeaderboardRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/certificates"
          element={
            <AuthenticatedRoute>
              <MyCertificatesRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/certificates/builder"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
              ]}
            >
              <CertificateBuilderRoute />
            </ActiveRoleGuard>
          }
        />
        <Route
          path="/profile"
          element={
            <AuthenticatedRoute>
              <ProfileRoute />
            </AuthenticatedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <AuthenticatedRoute>
              <SettingsRoute />
            </AuthenticatedRoute>
          }
        />

        {/* Stage 4 Admin & Mentor Dashboard Routes */}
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
          path="/admin/analytics"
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
          path="/admin/users"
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
              <AdminUsersRoute />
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
              scope="tenant"
              allowedRoles={[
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
